"""Assessments service (prototype `src/store/assessments.ts`): versioned set-ups, runs, scores, sittings.

An assessment is a training with no teaching: people sit `count` tests (one per period). Each test is scored
per sub-topic; sub-topics sit in groups with a weight and a pass mark. A run pins the live version it started
from (`assessment_version_id`), so later edits never change a run. The arithmetic is in `math.py`.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import bindparam, select, text
from sqlalchemy.orm import Session

from app.modules.approvals import service as approvals
from app.modules.approvals.service import PartIn
from app.modules.assessments import math as amath
from app.modules.assessments.models import (
    Assessment,
    AssessmentRun,
    AssessmentRunMember,
    AssessmentScore,
    AssessmentSitting,
    AssessmentVersion,
    AssessmentVersionCategory,
)
from app.modules.assessments.schemas import AssessmentContent, Entry
from app.modules.papers import common, versioning
from app.modules.papers import service as papers
from app.modules.papers.common import Actor, now
from app.modules.papers.scoring import meets_mark
from app.modules.workflows import service as workflows

EVALUATOR_ROLES = frozenset({"central", "ct", "cc", "sup", "lic"})
SHARE_MODES = frozenset({"devices", "desk", "paper", "screen"})
MAX_LIMIT_MIN = 240


# ---------------------------------------------------------------- content and definitions
def normalize(content: AssessmentContent | Mapping[str, Any]) -> dict[str, Any]:
    model = content if isinstance(content, AssessmentContent) else AssessmentContent.model_validate(content)
    return model.model_dump(mode="json", by_alias=True)


def blank_content(code: str) -> dict[str, Any]:
    """A new assessment (prototype `blankAssessment`): one empty sub-topic in Group A, 12 monthly tests."""
    s1 = papers.new_key("as")
    return normalize(
        {
            "code": code,
            "name": "",
            "mode": "marks",
            "freq": "Monthly",
            "count": 12,
            "subtopics": [{"subtopic_key": s1, "title": ""}],
            "groups": [
                {"group_key": papers.new_key("g"), "name": "Group A", "weight": 100, "pass": 50, "subtopic_keys": [s1]}
            ],
            "overall_pass": 65,
            "basis": "overall",
            "points": [],
            "approver_role_codes": [],
        }
    )


def def_of(content: Mapping[str, Any]) -> amath.ADef:
    """The scoring definition of a content dict (API shape)."""
    return amath.ADef(
        subtopics=tuple(
            amath.ASub(s["subtopic_key"], s.get("title", ""), s.get("marks")) for s in content.get("subtopics", [])
        ),
        groups=tuple(
            amath.AGroup(
                g["group_key"],
                g.get("name", ""),
                float(g.get("weight", 0)),
                float(g.get("pass", 0)),
                tuple(g.get("subtopic_keys", [])),
            )
            for g in content.get("groups", [])
        ),
        overall_pass=float(content.get("overall_pass", 0)),
        basis=content.get("basis", "overall"),
        mode=content.get("mode", "marks"),
        count=int(content.get("count", 1)),
    )


def points_of(raw: Iterable[Mapping[str, Any]]) -> list[amath.Point]:
    return [amath.Point(p["point_key"], p["subtopic_key"], float(p.get("marks", 0)), p.get("title", "")) for p in raw]


def version_content(session: Session, v: AssessmentVersion) -> dict[str, Any]:
    cats = session.scalars(
        select(AssessmentVersionCategory.category_id).where(AssessmentVersionCategory.assessment_version_id == v.id)
    ).all()
    roles = common.role_codes(session, [v.evaluator_role_id])
    a = session.get(Assessment, v.assessment_id)
    return normalize(
        {
            "code": a.code if a else None,
            "name": v.name,
            "category_ids": [str(c) for c in cats],
            "mode": v.mode,
            "freq": v.freq,
            "count": v.test_count,
            "subtopics": v.subtopics,
            "groups": v.groups,
            "overall_pass": float(v.overall_pass),
            "basis": v.basis,
            "points": v.points,
            "evaluator_role_code": roles.get(v.evaluator_role_id) if v.evaluator_role_id else None,
            "approver_role_codes": v.approver_role_codes,
            "reward_ids": v.reward_codes,
            "station_specific": v.station_specific,
            "station_codes": v.station_codes,
        }
    )


def live_content(session: Session, a: Assessment) -> dict[str, Any] | None:
    v = session.get(AssessmentVersion, a.live_version_id) if a.live_version_id else None
    return version_content(session, v) if v else None


def to_document(session: Session, a: Assessment) -> dict[str, Any]:
    return {
        "id": a.id,
        "plant_id": a.plant_id,
        "shop_id": a.shop_id,
        "code": a.code,
        "meta": versioning.meta(a, a.updated_at),
        "live": live_content(session, a),
        "draft": a.draft,
        "created_at": a.created_at,
        "updated_at": a.updated_at,
        "created_by": a.created_by,
    }


# ---------------------------------------------------------------- documents
def get_assessment(session: Session, plant_id: uuid.UUID, assessment_id: uuid.UUID) -> Assessment:
    a = session.get(Assessment, assessment_id)
    if a is None or a.plant_id != plant_id or a.deleted_at is not None:
        raise common.not_found("assessment")
    return a


def list_assessments(
    session: Session,
    actor: Actor,
    *,
    shop_id: uuid.UUID | None = None,
    state: str | None = None,
    code: str | None = None,
    cursor: str | None = None,
    limit: int = 50,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Assessment).where(Assessment.plant_id == actor.plant_id, Assessment.deleted_at.is_(None))
    if shop_id:
        stmt = stmt.where(Assessment.shop_id == shop_id)
    if code:
        stmt = stmt.where(Assessment.code == code)
    rows = list(session.scalars(stmt.order_by(Assessment.code, Assessment.id)).all())
    if state:
        rows = [a for a in rows if versioning.doc_state(a) == state]
    chunk, page = common.slice_page(rows, cursor, limit)
    return [to_document(session, a) for a in chunk], page


def next_code(session: Session, shop_id: uuid.UUID) -> str:
    """The next `AS-nnn` code of the shop."""
    codes = session.scalars(
        select(Assessment.code).where(Assessment.shop_id == shop_id, Assessment.deleted_at.is_(None))
    ).all()
    used = [int(c.split("-")[-1]) for c in codes if c.startswith("AS-") and c.split("-")[-1].isdigit()]
    return f"AS-{max([0, *used]) + 1:03d}"


def create(session: Session, actor: Actor, shop_id: uuid.UUID, content: AssessmentContent | None) -> Assessment:
    common.shop_row(session, actor.plant_id, shop_id)
    code = next_code(session, shop_id)
    draft = normalize({**normalize(content), "code": code}) if content else blank_content(code)
    a = Assessment(
        id=uuid.uuid4(),
        plant_id=actor.plant_id,
        created_by=actor.user_id,
        shop_id=shop_id,
        code=code,
        version=0,
        minor=0,
        draft=draft,
    )
    session.add(a)
    session.flush()
    return a


def _locked(a: Assessment) -> None:
    if a.request_id:
        raise common.conflict("the assessment is in review", "document-locked")


def _etag(a: Assessment, if_match: str) -> None:
    if not versioning.etag_matches(a, if_match):
        raise common.ServiceError(412, "etag-mismatch", "the assessment changed since it was read")


def save_draft(
    session: Session, actor: Actor, assessment_id: uuid.UUID, content: AssessmentContent, if_match: str
) -> Assessment:
    a = get_assessment(session, actor.plant_id, assessment_id)
    _etag(a, if_match)
    _locked(a)
    versioning.edit_draft(a, normalize({**normalize(content), "code": a.code}), live_content(session, a))
    session.flush()
    return a


def discard_draft(session: Session, actor: Actor, assessment_id: uuid.UUID, if_match: str) -> None:
    a = get_assessment(session, actor.plant_id, assessment_id)
    _etag(a, if_match)
    _locked(a)
    a.draft = None
    versioning.clear_sent_back(a)
    if a.live_version_id is None:
        a.deleted_at, a.deleted_by = now(), actor.user_id
    session.flush()


def issues(content: Mapping[str, Any]) -> list[str]:
    """Set-up issues (prototype `issuesOf`) plus OK/NG points that name an unknown sub-topic."""
    out = amath.issues_of(str(content.get("name", "")), def_of(content))
    if content.get("mode") == "okng":
        keys = {s["subtopic_key"] for s in content.get("subtopics", [])}
        if any(p["subtopic_key"] not in keys for p in content.get("points", [])):
            out.append("A point has a sub-topic that is not in the assessment")
    return out


def publish(session: Session, actor: Actor, assessment_id: uuid.UUID, note: str) -> dict[str, Any]:
    """Send the draft through the shop's configuration workflow; with none it is live at once."""
    a = get_assessment(session, actor.plant_id, assessment_id)
    _locked(a)
    if a.draft is None:
        raise common.conflict("the assessment has no draft to send")
    problems = issues(a.draft)
    if problems:
        raise common.invalid("; ".join(problems))
    _check_refs(session, actor.plant_id, a.draft)
    name = a.draft.get("name") or a.code
    groups = ", ".join(f"{g.get('name')} {g.get('weight')}%" for g in a.draft.get("groups", []))
    diff = [
        {
            "kind": "changed" if a.live_version_id else "added",
            "section": "Assessment",
            "label": name,
            "after": f"{groups} · total {a.draft.get('overall_pass')}%",
        }
    ]
    part = PartIn(
        "assessment",
        a.id,
        f"{'Edit' if a.live_version_id else 'Add'} · {name}",
        f"v{a.version + 1}",
        "Edit" if a.live_version_id else "Add",
    )
    req = approvals.submit(
        session,
        actor.plant_id,
        papers.approver(session, actor),
        a.shop_id,
        "assessment",
        [part],
        name,
        f"v{a.version + 1}",
        "/assessments",
        diff,
        note,
        workflows.flow_steps(session, actor.plant_id, "configuration", a.shop_id),
    )
    if req.status == "pending":
        a.request_id = req.id
        versioning.clear_sent_back(a)
    session.flush()
    return {
        "status": "pending" if req.status == "pending" else "done",
        "approval_request_id": req.id,
        "resource_id": a.id,
    }


def _check_refs(session: Session, plant_id: uuid.UUID, content: Mapping[str, Any]) -> None:
    codes = [c for c in [content.get("evaluator_role_code"), *content.get("approver_role_codes", [])] if c]
    found = common.role_ids(session, plant_id, codes)
    missing = sorted(set(codes) - set(found))
    if missing:
        raise common.invalid(f"Unknown role: {', '.join(missing)}. Add the role in Masters > Roles first.")
    cats = [uuid.UUID(str(c)) for c in content.get("category_ids", [])]
    if cats:
        stmt = text("SELECT id FROM category WHERE plant_id = :p AND id IN :i AND deleted_at IS NULL").bindparams(
            bindparam("i", expanding=True)
        )
        have = {r.id for r in session.execute(stmt, {"p": plant_id, "i": cats})}
        if set(cats) - have:
            raise common.invalid("An employee category of the assessment does not exist. Pick the categories again.")


def write_version(
    session: Session,
    a: Assessment,
    content: Mapping[str, Any],
    *,
    kind: str,
    note: str,
    request_id: uuid.UUID | None,
    user_id: uuid.UUID | None,
) -> AssessmentVersion:
    c = normalize(content)
    roles = common.role_ids(session, a.plant_id, [c["evaluator_role_code"]] if c.get("evaluator_role_code") else [])
    v = AssessmentVersion(
        id=uuid.uuid4(),
        plant_id=a.plant_id,
        created_by=user_id,
        assessment_id=a.id,
        version=a.version + 1,
        minor=0,
        kind=kind,
        note=note,
        request_id=request_id,
        name=c["name"],
        mode=c["mode"],
        freq=c["freq"],
        test_count=c["count"],
        basis=c["basis"],
        overall_pass=Decimal(str(c["overall_pass"])),
        subtopics=c["subtopics"],
        groups=c["groups"],
        points=c["points"],
        evaluator_role_id=roles.get(c["evaluator_role_code"]) if c.get("evaluator_role_code") else None,
        approver_role_codes=c["approver_role_codes"],
        reward_codes=c["reward_ids"],
        station_specific=c["station_specific"],
        station_codes=c["station_codes"],
    )
    session.add(v)
    session.flush()
    for cat in c["category_ids"]:
        session.add(
            AssessmentVersionCategory(
                plant_id=a.plant_id, created_by=user_id, assessment_version_id=v.id, category_id=uuid.UUID(cat)
            )
        )
    a.version += 1
    a.minor = 0
    a.live_version_id = v.id
    a.draft = None
    a.request_id = None
    versioning.clear_sent_back(a)
    session.flush()
    return v


def _docs(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> list[Assessment]:
    return [a for a in (session.get(Assessment, i) for i in ids) if a is not None and a.plant_id == plant_id]


def approve_assessments(
    session: Session,
    plant_id: uuid.UUID,
    ids: Iterable[uuid.UUID],
    user_id: uuid.UUID | None,
    note: str,
    request_id: uuid.UUID | None,
) -> None:
    """Approval handler `assessment.onApproved` (W2-3 calls it on the last step)."""
    for a in _docs(session, plant_id, ids):
        if a.draft is None:
            a.request_id = None
            continue
        write_version(
            session,
            a,
            a.draft,
            kind="approved",
            note=note or "Assessment updated",
            request_id=request_id,
            user_id=user_id,
        )


def send_back_assessments(
    session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID], user_id: uuid.UUID | None, note: str
) -> None:
    for a in _docs(session, plant_id, ids):
        a.request_id = None
        a.sent_back_by, a.sent_back_at, a.sent_back_note = user_id, now(), note
    session.flush()


def withdraw_assessments(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> None:
    for a in _docs(session, plant_id, ids):
        a.request_id = None
    session.flush()


def _on_approved(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    approve_assessments(session, req.plant_id, ids, actor.user_id, req.note or "Assessment updated", req.id)


def _on_sent_back(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor, note: str) -> None:
    send_back_assessments(session, req.plant_id, ids, actor.user_id, note)


def _on_withdrawn(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    withdraw_assessments(session, req.plant_id, ids)


approvals.register_handler("assessment", approvals.Handler(_on_approved, _on_sent_back, _on_withdrawn))


# ---------------------------------------------------------------- runs
def get_run(session: Session, plant_id: uuid.UUID, run_id: uuid.UUID) -> AssessmentRun:
    r = session.get(AssessmentRun, run_id)
    if r is None or r.plant_id != plant_id:
        raise common.not_found("run")
    return r


def run_version(session: Session, run: AssessmentRun) -> AssessmentVersion:
    v = session.get(AssessmentVersion, run.assessment_version_id)
    if v is None:
        raise common.not_found("assessment version")
    return v


def run_def(session: Session, run: AssessmentRun) -> tuple[amath.ADef, list[amath.Point], dict[str, Any]]:
    """The run's scoring definition (OK/NG: sub-topics weigh their points' marks) and its OK/NG points."""
    content = version_content(session, run_version(session, run))
    pts = points_of(run.points if run.points is not None else content["points"])
    return amath.def_with_point_marks(def_of(content), pts), pts, content


def may_evaluate(actor: Actor, run: AssessmentRun) -> None:
    """x-roles central, ct, cc, sup, lic or `@evaluator` (the run's named evaluator)."""
    from app.core import fnstate

    if fnstate.granted() or (actor.roles & EVALUATOR_ROLES and not fnstate.denied()):
        return
    if actor.user_id is not None and run.evaluator_id == actor.user_id:
        return
    raise common.ServiceError(403, "forbidden", "only the evaluator of this run may do this")


def start_run(
    session: Session,
    actor: Actor,
    *,
    assessment_id: uuid.UUID,
    employee_ids: Sequence[uuid.UUID],
    start_on: date,
    name: str = "",
    evaluator_id: uuid.UUID | None = None,
) -> AssessmentRun:
    """Start a run on the live version. OK/NG: the sheet is copied from the assessment's live paper."""
    a = get_assessment(session, actor.plant_id, assessment_id)
    if a.live_version_id is None:
        raise common.conflict("the assessment is not live yet")
    v = session.get(AssessmentVersion, a.live_version_id)
    assert v is not None  # noqa: S101 - FK guarantees it
    ids = list(dict.fromkeys(employee_ids))
    unknown = set(ids) - common.existing_employees(session, actor.plant_id, ids)
    if unknown:
        raise common.invalid(f"unknown employee: {', '.join(sorted(str(u) for u in unknown))}")
    points: list[dict[str, Any]] | None = None
    if v.mode == "okng":
        points = sheet_from_paper(session, a, v)
    run = AssessmentRun(
        id=uuid.uuid4(),
        plant_id=actor.plant_id,
        created_by=actor.user_id,
        shop_id=a.shop_id,
        name=name.strip() or v.name,
        assessment_version_id=v.id,
        evaluator_id=evaluator_id,
        test_dates=amath.test_dates(start_on, v.freq, v.test_count),
        closed_count=0,
        is_done=False,
        is_final=False,
        points=points,
    )
    session.add(run)
    session.flush()
    t0 = now()
    for i, e in enumerate(ids):
        # shortcut: member order is kept through created_at (no seq column); add one if members get reordered.
        member = AssessmentRunMember(plant_id=actor.plant_id, created_by=actor.user_id, run_id=run.id, employee_id=e)
        member.created_at = t0 + timedelta(microseconds=i)
        session.add(member)
    session.flush()
    return run


def sheet_from_paper(session: Session, a: Assessment, v: AssessmentVersion) -> list[dict[str, Any]] | None:
    """OK/NG points from the live assessment paper (prototype `sheetPoints`); None when it has no live paper."""
    paper = papers.assessment_paper(session, a.id)
    if paper is None or paper.live_version_id is None:
        return None
    subs = [amath.ASub(s["subtopic_key"], s.get("title", "")) for s in v.subtopics]
    qs = [
        amath.SheetQ(q.question_key, q.question_text, float(q.marks), q.subtopic)
        for q in papers.live_questions(session, paper.live_version_id)
    ]
    return [
        {"point_key": p.id, "subtopic_key": p.sub_id, "title": p.title, "marks": p.marks}
        for p in amath.sheet_points(qs, subs)
    ]


def list_runs(
    session: Session,
    actor: Actor,
    *,
    shop_id: uuid.UUID | None = None,
    assessment_id: uuid.UUID | None = None,
    employee_id: uuid.UUID | None = None,
    open_only: bool | None = None,
    cursor: str | None = None,
    limit: int = 50,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(AssessmentRun).where(AssessmentRun.plant_id == actor.plant_id)
    if shop_id:
        stmt = stmt.where(AssessmentRun.shop_id == shop_id)
    if assessment_id:
        stmt = stmt.where(
            AssessmentRun.assessment_version_id.in_(
                select(AssessmentVersion.id).where(AssessmentVersion.assessment_id == assessment_id)
            )
        )
    if employee_id:
        stmt = stmt.where(
            AssessmentRun.id.in_(
                select(AssessmentRunMember.run_id).where(AssessmentRunMember.employee_id == employee_id)
            )
        )
    if open_only is not None:
        stmt = stmt.where(AssessmentRun.is_final.is_(not open_only))
    pg = common.page_of(cursor, limit)
    rows = list(
        session.scalars(
            stmt.order_by(AssessmentRun.created_at.desc(), AssessmentRun.id).offset(pg.offset).limit(pg.limit + 1)
        ).all()
    )
    return [run_view(session, r) for r in rows[: pg.limit]], common.page_meta(pg, len(rows))


def members(session: Session, run: AssessmentRun) -> list[uuid.UUID]:
    return list(
        session.scalars(
            select(AssessmentRunMember.employee_id)
            .where(AssessmentRunMember.run_id == run.id)
            .order_by(AssessmentRunMember.created_at, AssessmentRunMember.id)
        ).all()
    )


def scores(session: Session, run: AssessmentRun) -> dict[tuple[uuid.UUID, int], AssessmentScore]:
    rows = session.scalars(select(AssessmentScore).where(AssessmentScore.run_id == run.id)).all()
    return {(s.employee_id, s.test_index): s for s in rows}


def current_test(run: AssessmentRun, count: int) -> int | None:
    return run.closed_count if run.closed_count < count else None


def sitting(session: Session, run: AssessmentRun, test_index: int) -> AssessmentSitting | None:
    return session.scalars(
        select(AssessmentSitting).where(AssessmentSitting.run_id == run.id, AssessmentSitting.test_index == test_index)
    ).first()


def answering(session: Session, sit: AssessmentSitting | None) -> set[uuid.UUID]:
    """People with an open in-app attempt in a sitting (attempt rows are written by W2-5)."""
    if sit is None:
        return set()
    rows = session.execute(
        text(
            "SELECT employee_id FROM attempt WHERE sitting_id = :s AND status = 'Answering' AND superseded_at IS NULL"
        ),
        {"s": sit.id},
    )
    return {r.employee_id for r in rows}


def cell_state(entry: AssessmentScore | None, test_index: int, closed: int, in_app: bool) -> str:
    """scored / absent / left (test finished without them, may sit later) / answering / open."""
    if entry is not None:
        return "scored" if entry.subs is not None else "absent"
    if test_index < closed:
        return "left"
    return "answering" if in_app else "open"


def left_of(
    emps: Sequence[uuid.UUID], sc: Mapping[tuple[uuid.UUID, int], AssessmentScore], closed: int
) -> list[tuple[uuid.UUID, int]]:
    return [(e, i) for e in emps for i in range(closed) if (e, i) not in sc]


def tests_of(sc: Mapping[tuple[uuid.UUID, int], AssessmentScore], emp: uuid.UUID, closed: int) -> list[amath.Subs]:
    """What a person scored in each finished test (None = missed or absent)."""
    out: list[amath.Subs] = []
    for i in range(closed):
        e = sc.get((emp, i))
        out.append(e.subs if e is not None and e.subs is not None else None)
    return out


def steps_of(session: Session, run: AssessmentRun) -> list[dict[str, Any]]:
    rows = session.execute(
        text(
            "SELECT s.id, s.seq, s.status, s.acted_by, s.acted_at, r.code FROM result_approval_step s "
            "JOIN role r ON r.id = s.role_id WHERE s.run_id = :r ORDER BY s.seq"
        ),
        {"r": run.id},
    ).mappings()
    return [dict(r) for r in rows]


def run_view(session: Session, run: AssessmentRun) -> dict[str, Any]:
    d, _pts, content = run_def(session, run)
    v = run_version(session, run)
    emps = members(session, run)
    sc = scores(session, run)
    cur = current_test(run, d.count)
    busy = answering(session, sitting(session, run, cur)) if cur is not None else set()
    ready = cur is not None and all(
        cell_state(sc.get((e, cur)), cur, run.closed_count, e in busy) not in ("open", "answering") for e in emps
    )
    finals = []
    for e in emps:
        f = amath.final_of(d, tests_of(sc, e, run.closed_count), meets_mark, d.count)
        finals.append({"employee_id": e, "verdict": f.verdict, "avg": f.avg, "held": f.held, "why": f.why})
    return {
        "id": run.id,
        "plant_id": run.plant_id,
        "assessment_id": v.assessment_id,
        "assessment_version": v.version,
        "shop_id": run.shop_id,
        "name": run.name,
        "employee_ids": emps,
        "evaluator_id": run.evaluator_id,
        "dates": list(run.test_dates),
        "closed": run.closed_count,
        "scores": [
            {
                "employee_id": s.employee_id,
                "test_index": s.test_index,
                "entry": {"subs": s.subs, "answers": s.answers, "absent": s.absent},
            }
            for s in sorted(sc.values(), key=lambda x: (str(x.employee_id), x.test_index))
        ],
        "open_session_id": open_session_id(session, run),
        "done": run.is_done,
        "approvals": [
            {"role_code": s["code"], "status": s["status"], "by_id": s["acted_by"], "at": s["acted_at"]}
            for s in steps_of(session, run)
        ],
        "final": run.is_final,
        "current_test": cur,
        "test_ready": ready,
        "left": [{"employee_id": e, "test_index": i} for e, i in left_of(emps, sc, run.closed_count)],
        "finals": finals,
        "created_at": run.created_at,
        "updated_at": run.updated_at,
        "created_by": run.created_by,
    }


def _results_sent(session: Session, run: AssessmentRun) -> bool:
    if run.is_final:
        return True
    n = session.execute(text("SELECT count(*) FROM result_approval_step WHERE run_id = :r"), {"r": run.id}).scalar()
    return bool(n)


def _member(session: Session, run: AssessmentRun, employee_id: uuid.UUID) -> None:
    if employee_id not in members(session, run):
        raise common.not_found("person in this run")


def entry_subs(d: amath.ADef, pts: Sequence[amath.Point], entry: Entry) -> dict[str, float] | None:
    """The sub-topic % to store. OK/NG with answers: computed from the sheet on the server."""
    if entry.absent:
        return None
    keys = {s.id for s in d.subtopics}
    if d.mode == "okng" and entry.answers is not None:
        known = {p.id for p in pts}
        if set(entry.answers) - known:
            raise common.invalid("an answer names a point that is not on the sheet")
        return amath.okng_subs(pts, entry.answers)
    if entry.subs is None:
        raise common.invalid("give subs, OK/NG answers, or absent")
    if set(entry.subs) - keys:
        raise common.invalid("a score names a sub-topic that is not in the assessment")
    return dict(entry.subs)


def set_score(
    session: Session, actor: Actor, run_id: uuid.UUID, employee_id: uuid.UUID, test_index: int, entry: Entry
) -> AssessmentRun:
    """Score one person in one test (prototype `score` / `absent`).

    The current test can be scored until it is finished; an earlier test only for a person with no result in it
    ("test left"). Nothing changes once the results went for approval.
    """
    run = get_run(session, actor.plant_id, run_id)
    may_evaluate(actor, run)
    _member(session, run, employee_id)
    d, pts, _content = run_def(session, run)
    if _results_sent(session, run):
        raise common.conflict("results were sent for approval", "batch-not-editable")
    if not 0 <= test_index < d.count:
        raise common.invalid("no such test")
    cur = current_test(run, d.count)
    sc = scores(session, run)
    old = sc.get((employee_id, test_index))
    if test_index == cur and not run.is_done:
        pass
    elif test_index < run.closed_count and (old is None or old.subs is None):
        pass
    else:
        raise common.conflict("this test cannot be scored now")
    subs = entry_subs(d, pts, entry)
    if old is None:
        old = AssessmentScore(
            plant_id=run.plant_id,
            created_by=actor.user_id,
            run_id=run.id,
            employee_id=employee_id,
            test_index=test_index,
        )
        session.add(old)
    old.subs, old.answers, old.absent = subs, entry.answers, subs is None
    session.flush()
    return run


def reopen_score(session: Session, actor: Actor, run_id: uuid.UUID, employee_id: uuid.UUID, test_index: int) -> None:
    """Clear a result of the current test; a person who sat in the app starts again (prototype `reopen`)."""
    run = get_run(session, actor.plant_id, run_id)
    may_evaluate(actor, run)
    _member(session, run, employee_id)
    d, _pts, _c = run_def(session, run)
    if _results_sent(session, run):
        raise common.conflict("results were sent for approval", "batch-not-editable")
    if test_index != current_test(run, d.count):
        raise common.conflict("only the current test can be reopened")
    old = scores(session, run).get((employee_id, test_index))
    if old is not None:
        session.delete(old)
    sit = sitting(session, run, test_index)
    if sit is not None:
        session.execute(
            text(
                "UPDATE attempt SET superseded_at = now() WHERE sitting_id = :s AND employee_id = :e "
                "AND superseded_at IS NULL"
            ),
            {"s": sit.id, "e": employee_id},
        )
    session.flush()


def finish_test(session: Session, actor: Actor, run_id: uuid.UUID, absent_ids: Sequence[uuid.UUID]) -> AssessmentRun:
    """End the current test. Listed people with no result are absent (count 0); others keep "test left"."""
    run = get_run(session, actor.plant_id, run_id)
    may_evaluate(actor, run)
    d, _pts, _c = run_def(session, run)
    cur = current_test(run, d.count)
    if cur is None:
        raise common.conflict("every test is finished")
    emps = set(members(session, run))
    sc = scores(session, run)
    for e in dict.fromkeys(absent_ids):
        if e in emps and (e, cur) not in sc:
            session.add(
                AssessmentScore(
                    plant_id=run.plant_id,
                    created_by=actor.user_id,
                    run_id=run.id,
                    employee_id=e,
                    test_index=cur,
                    subs=None,
                    answers=None,
                    absent=True,
                )
            )
    run.closed_count += 1
    run.is_done = run.closed_count >= d.count
    sit = sitting(session, run, cur)
    if sit is not None:
        sit.status = "closed"
    session.flush()
    return run


def send_results(session: Session, actor: Actor, run_id: uuid.UUID) -> AssessmentRun:
    """All tests held and nobody has a test left: results go to the approver roles in order (none = final)."""
    run = get_run(session, actor.plant_id, run_id)
    may_evaluate(actor, run)
    if not run.is_done:
        raise common.conflict("tests remain", "tests-remaining")
    if _results_sent(session, run):
        raise common.conflict("results were already sent")
    if left_of(members(session, run), scores(session, run), run.closed_count):
        raise common.conflict("someone still has a test left", "tests-remaining")
    v = run_version(session, run)
    chain = list(dict.fromkeys(c for c in v.approver_role_codes if c))
    ids = common.role_ids(session, run.plant_id, chain)
    missing = [c for c in chain if c not in ids]
    if missing:
        raise common.invalid(f"unknown approver role: {', '.join(missing)}")
    for seq, code in enumerate(chain):
        session.execute(
            text(
                "INSERT INTO result_approval_step (plant_id, created_by, run_id, seq, role_id, status) "
                "VALUES (:p, :u, :r, :s, :role, :st)"
            ),
            {
                "p": run.plant_id,
                "u": actor.user_id,
                "r": run.id,
                "s": seq,
                "role": ids[code],
                "st": "pending" if seq == 0 else "waiting",
            },
        )
    run.is_final = not chain
    session.flush()
    return run


def approve_results(session: Session, actor: Actor, run_id: uuid.UUID, note: str) -> AssessmentRun:
    """The pending approver signs; the last one makes the results final. Holder of the step's role, or central."""
    run = get_run(session, actor.plant_id, run_id)
    steps = steps_of(session, run)
    pending = next((s for s in steps if s["status"] == "pending"), None)
    if pending is None:
        raise common.conflict("no approval is waiting")
    if pending["code"] not in actor.roles and "central" not in actor.roles:
        raise common.ServiceError(403, "forbidden", "this step waits for another role")
    session.execute(
        text(
            "UPDATE result_approval_step SET status = 'approved', acted_by = :u, acted_at = now(), "
            "note = :n WHERE id = :id"
        ),
        {"u": actor.user_id, "n": note or None, "id": pending["id"]},
    )
    nxt = next((s for s in steps if s["seq"] > pending["seq"]), None)
    if nxt is not None:
        session.execute(text("UPDATE result_approval_step SET status = 'pending' WHERE id = :id"), {"id": nxt["id"]})
    else:
        run.is_final = True
    session.flush()
    return run


# ---------------------------------------------------------------- sittings (called by W2-5 exam sessions)
def open_sitting(
    session: Session, actor: Actor, run_id: uuid.UUID, share_mode: str, limit_min: float | None
) -> AssessmentSitting:
    """Hold the current test in the app: pins the live paper version and the optional time limit (1-240 min).

    Only marks assessments, once per test, and only with a live paper.
    """
    run = get_run(session, actor.plant_id, run_id)
    may_evaluate(actor, run)
    d, _pts, _c = run_def(session, run)
    cur = current_test(run, d.count)
    if cur is None or run.is_done:
        raise common.conflict("every test is finished")
    if d.mode != "marks":
        raise common.conflict("OK/NG assessments are marked on the sheet, not sat in the app")
    if share_mode not in SHARE_MODES:
        raise common.invalid("unknown share mode")
    if sitting(session, run, cur) is not None:
        raise common.conflict("this test is already open")
    paper = papers.assessment_paper(session, run_version(session, run).assessment_id)
    if paper is None or paper.live_version_id is None:
        raise common.conflict("the assessment has no live paper", "paper-missing")
    limit = min(MAX_LIMIT_MIN, round(limit_min)) if limit_min and limit_min > 0 else None
    sit = AssessmentSitting(
        plant_id=run.plant_id,
        created_by=actor.user_id,
        run_id=run.id,
        test_index=cur,
        share_mode=share_mode,
        status="open",
        limit_min=limit,
        opened_at=now(),
        paper_version_id=paper.live_version_id,
    )
    session.add(sit)
    session.flush()
    return sit


def submit_sitting(
    session: Session,
    run_id: uuid.UUID,
    employee_id: uuid.UUID,
    test_index: int,
    subs: Mapping[str, float],
    user_id: uuid.UUID | None = None,
) -> bool:
    """A person submitted in the app: their sub-topic % become their score, unless they already have one.

    Returns False when nothing was stored (already scored, or the test is closed and not left for them).
    """
    run = session.get(AssessmentRun, run_id)
    if run is None:
        raise common.not_found("run")
    sit = sitting(session, run, test_index)
    if sit is None:
        raise common.conflict("this test is not held in the app")
    sc = scores(session, run)
    if (employee_id, test_index) in sc:
        return False
    if sit.status != "open" and test_index >= run.closed_count:
        return False
    session.add(
        AssessmentScore(
            plant_id=run.plant_id,
            created_by=user_id,
            run_id=run.id,
            employee_id=employee_id,
            test_index=test_index,
            subs=dict(subs),
            absent=False,
        )
    )
    session.flush()
    return True


def results_sent(session: Session, run: AssessmentRun) -> bool:
    """Scores are fixed once the results went for approval (or are final)."""
    return _results_sent(session, run)


def update_sitting_score(
    session: Session, run: AssessmentRun, employee_id: uuid.UUID, test_index: int, subs: Mapping[str, float]
) -> bool:
    """The evaluator changed marks of an in-app attempt: its score follows, until the results are sent.
    A score typed on the sheet (answers set) or marked absent is left alone."""
    sc = scores(session, run).get((employee_id, test_index))
    if sc is None or sc.absent or sc.answers is not None or _results_sent(session, run):
        return False
    sc.subs = dict(subs)
    session.flush()
    return True


def open_session_id(session: Session, run: AssessmentRun) -> uuid.UUID | None:
    """The run's open exam session (exam engine, W2-5), if a test is being held in the app now."""
    sid = session.execute(
        text("SELECT id FROM exam_session WHERE run_id = :r AND status = 'open' LIMIT 1"), {"r": run.id}
    ).scalar()
    return uuid.UUID(str(sid)) if sid is not None else None


def sitting_subs(
    session: Session, run: AssessmentRun, marks: Sequence[tuple[str | None, float, float]]
) -> dict[str, float]:
    """Sub-topic % (by key) of an in-app sitting from scored questions (subtopic title, got, total)."""
    content = version_content(session, run_version(session, run))
    return amath.subs_from_marks(
        [amath.ASub(s["subtopic_key"], s.get("title", "")) for s in content["subtopics"]], marks
    )
