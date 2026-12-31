"""Papers service: versioned question papers and OJT checklists (prototype `src/store/papers.ts`).

One paper per training in a shop (plus one checklist per OJT station, plus a refresher variant), or one per
assessment. Key: `<shop code>#<training or assessment code>#<station code>#<variant>`. The draft is the whole
`PaperContent` as JSON; each approved version is a `paper_version` row with `paper_question` rows.
The answer key (`correct`, `okng`, `answer_key`) is returned only to paper authors and evaluators.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, select, text
from sqlalchemy.orm import Session

from app.modules.approvals import org as approvals_org
from app.modules.approvals import service as approvals
from app.modules.approvals.service import PartIn, StepDef
from app.modules.assessments.models import Assessment, AssessmentVersion
from app.modules.papers import common, versioning
from app.modules.papers.common import Actor, now
from app.modules.papers.models import Paper, PaperQuestion, PaperVersion
from app.modules.papers.schemas import PaperContent, Question
from app.modules.papers.scoring import checklist_issues, paper_issues, strip_answer_key
from app.modules.workflows import service as workflows

# Fields with a column of their own. Option media (issue 26/27) have none: they live in paper_question.extra.
QUESTION_FIELDS = frozenset(Question.model_fields) - {"option_images", "option_audio"}
SETTINGS_COLUMNS = {"attempt": "attempt_mode", "shuffle": "shuffle", "out_lang": "out_lang"}
DEFAULT_LANG = "Hinglish"  # shortcut: the shop's paper language is not in the schema yet; add it with masters.


def make_key(shop_code: str, owner_code: str, station_code: str | None, variant: str) -> str:
    return f"{shop_code}#{owner_code}#{station_code or ''}#{variant}"


def parse_key(key: str) -> tuple[str, str, str | None, str]:
    shop, code, station, variant = (key.split("#") + ["", "", "", ""])[:4]
    return shop, code, station or None, variant or "first"


def new_key(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


def normalize(content: PaperContent | dict[str, Any]) -> dict[str, Any]:
    """The canonical JSON of a paper (validated, defaults filled)."""
    model = content if isinstance(content, PaperContent) else PaperContent.model_validate(content)
    return model.model_dump(mode="json")


# ---------------------------------------------------------------- reads
def get_paper(session: Session, plant_id: uuid.UUID, paper_id: uuid.UUID) -> Paper:
    p = session.get(Paper, paper_id)
    if p is None or p.plant_id != plant_id or p.deleted_at is not None:
        raise common.not_found("paper")
    return p


def live_version(session: Session, paper: Paper) -> PaperVersion | None:
    return session.get(PaperVersion, paper.live_version_id) if paper.live_version_id else None


def version_content(session: Session, v: PaperVersion) -> dict[str, Any]:
    """Rebuild the PaperContent of an approved version from its rows."""
    qs = session.scalars(
        select(PaperQuestion).where(PaperQuestion.paper_version_id == v.id).order_by(PaperQuestion.seq)
    ).all()
    settings: dict[str, Any] = {"attempt": v.attempt_mode, "shuffle": v.shuffle, "out_lang": v.out_lang}
    settings.update(v.settings_extra or {})
    return normalize(
        {
            "questions": [question_dict(q) for q in qs],
            "groups": v.groups or [],
            "overall_pass": float(v.overall_pass),
            "settings": settings,
            "checklist": v.checklist,
            "copied_from": v.copied_from,
            "draw": v.draw,
        }
    )


def question_dict(q: PaperQuestion) -> dict[str, Any]:
    d: dict[str, Any] = dict(q.extra or {})
    d.update(
        question_key=q.question_key,
        type=q.q_type,
        text=q.question_text,
        lang=q.lang,
        op_text=q.op_text,
        input=q.input_kind,
        image=q.image_path,
        audio=q.audio_path,
        options=list(q.options or []),
        correct=list(q.correct or []),
        okng=q.okng,
        answer_key=q.answer_key,
        written=q.written,
        voice=q.voice,
        voice_eval=q.voice_eval,
        evidence=q.evidence,
        marks=float(q.marks),
        mandatory=q.mandatory,
        subtopic=q.subtopic,
        skill=q.skill,
        group_key=q.group_key,
        ai=q.ai_source,
        translations=q.translations,
    )
    return d


def live_content(session: Session, paper: Paper) -> dict[str, Any] | None:
    v = live_version(session, paper)
    return version_content(session, v) if v else None


def working_content(session: Session, paper: Paper) -> dict[str, Any] | None:
    return paper.draft if paper.draft is not None else live_content(session, paper)


def _out(content: dict[str, Any] | None, sees_key: bool) -> dict[str, Any] | None:
    if content is None or sees_key:
        return content
    return {**content, "questions": [strip_answer_key(q) for q in content.get("questions", [])]}


def to_document(session: Session, paper: Paper, actor: Actor) -> dict[str, Any]:
    stations = common.station_codes(session, [paper.station_id] if paper.station_id else [])
    return {
        "id": paper.id,
        "plant_id": paper.plant_id,
        "shop_id": paper.shop_id,
        "paper_key": paper.paper_key,
        "training_id": paper.training_id,
        "assessment_id": paper.assessment_id,
        "variant": paper.variant,
        "station_code": stations.get(paper.station_id) if paper.station_id else None,
        "meta": versioning.meta(paper, paper.updated_at),
        "live": _out(live_content(session, paper), actor.sees_key),
        "draft": _out(paper.draft, actor.sees_key),
        "created_at": paper.created_at,
        "updated_at": paper.updated_at,
        "created_by": paper.created_by,
    }


def state_filter(state: str) -> Any:
    """SQL form of `versioning.doc_state`."""
    open_ = Paper.request_id.is_(None)
    sent = Paper.sent_back_at.is_not(None)
    has_draft = Paper.draft.is_not(None)
    has_live = Paper.live_version_id.is_not(None)
    return {
        "review": ~open_,
        "changes": and_(open_, has_draft, sent),
        "draft": and_(open_, has_draft, ~sent, has_live),
        "live": and_(open_, ~has_draft, has_live),
        "new": and_(open_, ~sent, ~has_live),
    }[state]


def list_papers(
    session: Session,
    actor: Actor,
    *,
    shop_id: uuid.UUID | None = None,
    training_id: uuid.UUID | None = None,
    assessment_id: uuid.UUID | None = None,
    variant: str | None = None,
    station_code: str | None = None,
    state: str | None = None,
    mine: bool = False,
    cursor: str | None = None,
    limit: int = 50,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Paper).where(Paper.plant_id == actor.plant_id, Paper.deleted_at.is_(None))
    if shop_id:
        stmt = stmt.where(Paper.shop_id == shop_id)
    if training_id:
        stmt = stmt.where(Paper.training_id == training_id)
    if assessment_id:
        stmt = stmt.where(Paper.assessment_id == assessment_id)
    if variant:
        stmt = stmt.where(Paper.variant == variant)
    if station_code:
        stmt = stmt.where(Paper.paper_key.like(f"%#{station_code}#%"))
    if state:
        stmt = stmt.where(state_filter(state))
    stmt = stmt.order_by(Paper.paper_key, Paper.id)
    if mine:
        # shortcut: owner caps are checked in Python over the filtered list; fine for hundreds of papers per plant.
        caps = common.caps_of(session, actor.plant_id, actor.roles)
        rows = [p for p in session.scalars(stmt).all() if owner_cap_of(session, p) in caps]
        chunk, page = common.slice_page(rows, cursor, limit)
    else:
        pg = common.page_of(cursor, limit)
        fetched = list(session.scalars(stmt.offset(pg.offset).limit(pg.limit + 1)).all())
        chunk, page = fetched[: pg.limit], common.page_meta(pg, len(fetched))
    return [to_document(session, p, actor) for p in chunk], page


def owner_cap(training: common.TrainingInfo | None, variant: str) -> str:
    """The capability that writes a paper (prototype `ownerCap`). Assessment papers: classroom paper owners."""
    if training is None:
        return "paper.classroom"
    if variant == "refresher" or training.refresher_for_id:
        return "paper.refresher"
    return f"paper.{training.paper_type}"


def owner_cap_of(session: Session, paper: Paper) -> str:
    t = common.training_info(session, paper.plant_id, paper.training_id) if paper.training_id else None
    return owner_cap(t, paper.variant)


def list_versions(
    session: Session, plant_id: uuid.UUID, paper_id: uuid.UUID, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    get_paper(session, plant_id, paper_id)
    rows = session.scalars(
        select(PaperVersion)
        .where(PaperVersion.paper_id == paper_id)
        .order_by(PaperVersion.version.desc(), PaperVersion.minor.desc())
    ).all()
    chunk, page = common.slice_page(rows, cursor, limit)
    names = common.user_names(session, [v.created_by for v in chunk])
    return [version_entry(v, names) for v in chunk], page


def version_entry(v: Any, names: dict[uuid.UUID, str]) -> dict[str, Any]:
    by = names.get(v.created_by, "") if v.created_by else ""
    return {
        "version": v.version,
        "minor": v.minor,
        "at": v.created_at,
        "by": by,
        "note": v.note,
        "kind": v.kind,
        "request_id": v.request_id,
    }


# ---------------------------------------------------------------- start, edit, discard, restore
@dataclass(frozen=True)
class Owner:
    shop_id: uuid.UUID
    shop_code: str
    code: str
    label: str
    training: common.TrainingInfo | None
    assessment: Assessment | None


def _owner(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    training_id: uuid.UUID | None,
    assessment_id: uuid.UUID | None,
) -> Owner:
    shop = common.shop_row(session, plant_id, shop_id)
    if training_id is not None:
        t = common.training_info(session, plant_id, training_id)
        if t.shop_id != shop_id:
            raise common.invalid("the training belongs to another shop")
        return Owner(shop_id, shop["code"], t.code, t.name, t, None)
    a = session.get(Assessment, assessment_id)
    if a is None or a.plant_id != plant_id or a.deleted_at is not None:
        raise common.not_found("assessment")
    if a.shop_id != shop_id:
        raise common.invalid("the assessment belongs to another shop")
    return Owner(shop_id, shop["code"], a.code, a.code, None, a)


def blank_content(owner: Owner, station: dict[str, Any] | None) -> dict[str, Any]:
    """A new paper (prototype `blankFor`): checklist for an OJT station, else an empty test."""
    if station is not None:
        return normalize(
            {
                "questions": [],
                "overall_pass": 80,
                "settings": {"attempt": "Trainer", "shuffle": True, "out_lang": DEFAULT_LANG},
                "checklist": {"station_code": station["code"], "wis_rev": station["wis_rev"], "steps": []},
            }
        )
    mark = owner.training.pass_mark if owner.training else 70
    return normalize(
        {
            "questions": [],
            "overall_pass": mark,
            "settings": {"attempt": "Written", "shuffle": True, "out_lang": DEFAULT_LANG},
        }
    )


def copy_content(src: dict[str, Any], copied_from: str) -> dict[str, Any]:
    """Deep copy with fresh question keys and group ids (prototype `copyPaper`)."""
    gmap = {g["id"]: new_key("g") for g in src.get("groups", []) if isinstance(g, dict) and "id" in g}
    groups = [{**g, "id": gmap[g["id"]]} if isinstance(g, dict) and "id" in g else g for g in src.get("groups", [])]
    questions = []
    for q in src.get("questions", []):
        gk = q.get("group_key")
        questions.append({**q, "question_key": new_key("q"), "group_key": gmap.get(gk, gk) if gk else gk})
    return normalize({**src, "groups": groups, "questions": questions, "copied_from": copied_from})


def start_paper(
    session: Session,
    actor: Actor,
    *,
    shop_id: uuid.UUID,
    variant: str,
    training_id: uuid.UUID | None = None,
    assessment_id: uuid.UUID | None = None,
    station_code: str | None = None,
    copy_from_paper_id: uuid.UUID | None = None,
) -> Paper:
    """Start a paper's draft, blank or as a copy of another paper (prototype `start`)."""
    owner = _owner(session, actor.plant_id, shop_id, training_id, assessment_id)
    station = common.station_by_code(session, shop_id, station_code) if station_code else None
    if station is not None and owner.assessment is not None:
        raise common.invalid("assessment papers have no station")
    key = make_key(owner.shop_code, owner.code, station_code, variant)
    paper = session.scalars(
        select(Paper).where(Paper.plant_id == actor.plant_id, Paper.paper_key == key, Paper.deleted_at.is_(None))
    ).first()
    if paper is not None and paper.request_id:
        raise common.conflict("the paper is in review", "document-locked")
    if copy_from_paper_id is not None:
        src = get_paper(session, actor.plant_id, copy_from_paper_id)
        src_content = live_content(session, src) or src.draft
        if src_content is None:
            raise common.invalid("the source paper has no content")
        content = copy_content(src_content, src.paper_key)
        if station is not None and not content.get("checklist"):
            content = normalize({**content, "checklist": blank_content(owner, station)["checklist"]})
    else:
        content = blank_content(owner, station)
    if paper is None:
        paper = Paper(
            id=uuid.uuid4(),
            plant_id=actor.plant_id,
            created_by=actor.user_id,
            shop_id=shop_id,
            paper_key=key,
            training_id=training_id,
            assessment_id=assessment_id,
            station_id=station["id"] if station else None,
            variant=variant,
            version=0,
            minor=0,
        )
        session.add(paper)
    paper.draft = content
    session.flush()
    return paper


def _check_etag(paper: Paper, if_match: str) -> None:
    if not versioning.etag_matches(paper, if_match):
        raise common.ServiceError(412, "etag-mismatch", "the paper changed since it was read")


def _unlocked(paper: Paper) -> None:
    if paper.request_id:
        raise common.conflict("the paper is in review", "document-locked")


def save_draft(session: Session, actor: Actor, paper_id: uuid.UUID, content: PaperContent, if_match: str) -> Paper:
    """Save the whole draft (question editor, checklist, imports, points import, generate dialog)."""
    paper = get_paper(session, actor.plant_id, paper_id)
    _check_etag(paper, if_match)
    _unlocked(paper)
    versioning.edit_draft(paper, normalize(content), live_content(session, paper))
    session.flush()
    return paper


def discard_draft(session: Session, actor: Actor, paper_id: uuid.UUID, if_match: str) -> None:
    """Drop the draft; a paper that never went live is removed (soft delete)."""
    paper = get_paper(session, actor.plant_id, paper_id)
    _check_etag(paper, if_match)
    _unlocked(paper)
    paper.draft = None
    versioning.clear_sent_back(paper)
    if paper.live_version_id is None:
        paper.deleted_at = now()
        paper.deleted_by = actor.user_id
    session.flush()


def restore_version(
    session: Session, actor: Actor, paper_id: uuid.UUID, version: int, minor: int | None = None
) -> Paper:
    """Put an earlier version back into the draft (by version number, not a client snapshot)."""
    paper = get_paper(session, actor.plant_id, paper_id)
    _unlocked(paper)
    stmt = select(PaperVersion).where(PaperVersion.paper_id == paper.id, PaperVersion.version == version)
    if minor is not None:
        stmt = stmt.where(PaperVersion.minor == minor)
    v = session.scalars(stmt.order_by(PaperVersion.minor.desc())).first()
    if v is None:
        raise common.not_found(f"version {version}")
    paper.draft = version_content(session, v)
    session.flush()
    return paper


# ---------------------------------------------------------------- submit and approval handlers
def issues_for(session: Session, paper: Paper, content: dict[str, Any]) -> list[str]:
    """Blocking issues of a paper's content, checked again on the server at submit."""
    if paper.station_id or content.get("checklist"):
        return [i.msg for i in checklist_issues(content.get("checklist")) if i.block]
    subtopics: Sequence[str] = ()
    kind = "test"
    if paper.training_id:
        t = common.training_info(session, paper.plant_id, paper.training_id)
        subtopics, kind = t.subtopics, ("okng" if t.okng else "test")
    elif paper.assessment_id:
        a = session.get(Assessment, paper.assessment_id)
        v = session.get(AssessmentVersion, a.live_version_id) if a and a.live_version_id else None
        src = v.subtopics if v else ((a.draft or {}).get("subtopics", []) if a else [])
        subtopics = [s.get("title", "") for s in src]
        mode = v.mode if v else ((a.draft or {}).get("mode") if a else "marks")
        kind = "okng" if mode == "okng" else "test"
    return [i.msg for i in paper_issues(content, subtopics, kind) if i.block]  # type: ignore[arg-type]


def paper_label(session: Session, paper: Paper) -> str:
    """Prototype `paperLabel`: training name (+ station, + refresher), or the assessment's name."""
    _shop, code, station, variant = parse_key(paper.paper_key)
    if paper.assessment_id:
        a = session.get(Assessment, paper.assessment_id)
        v = session.get(AssessmentVersion, a.live_version_id) if a and a.live_version_id else None
        name = (a.draft or {}).get("name") if a else None
        return str(name or (v.name if v else code))
    t = common.training_info(session, paper.plant_id, paper.training_id) if paper.training_id else None
    name = t.name if t else code
    return f"{name}{f' · {station}' if station else ''}{' · refresher' if variant == 'refresher' else ''}"


def paper_chain(session: Session, plant_id: uuid.UUID, papers: Sequence[Paper]) -> list[StepDef] | None:
    """Approval steps: each paper's training paper template, each role once (prototype `paperChain`).

    Assessment papers have no template: they go live at once.
    """
    chains: list[list[StepDef] | None] = []
    for p in papers:
        t = common.training_info(session, plant_id, p.training_id) if p.training_id else None
        tpl = t.paper_workflow_id if t else None
        chains.append(workflows.flow_steps(session, plant_id, "paper", p.shop_id, tpl) if tpl else None)
    return approvals.merge_chains(*chains) if chains else None


def blocking(session: Session, papers: Sequence[Paper]) -> list[str]:
    """Why these drafts cannot be sent (locked, no draft, blocking paper issues); empty = ready."""
    problems: list[str] = []
    if len({p.shop_id for p in papers}) > 1:
        problems.append("papers of one request must be in one shop")
    for p in papers:
        if p.request_id:
            problems.append(f"{p.paper_key}: the paper is in review")
        elif p.draft is None:
            problems.append(f"{p.paper_key}: no draft to send")
        else:
            problems += [f"{p.paper_key}: {m}" for m in issues_for(session, p, p.draft)]
    return problems


def bundle(
    session: Session, plant_id: uuid.UUID, paper_ids: Sequence[uuid.UUID], *, check: bool = True
) -> tuple[list[PartIn], list[dict[str, Any]], list[StepDef] | None]:
    """Parts, diff rows and steps for sending papers (alone, or with a pathway: `PartProvider.bundle`)."""
    papers = [get_paper(session, plant_id, pid) for pid in dict.fromkeys(paper_ids)]
    for p in papers:
        _unlocked(p)
    problems = blocking(session, papers)
    if check and problems:
        raise common.invalid("; ".join(problems))
    parts: list[PartIn] = []
    diff: list[dict[str, Any]] = []
    for p in papers:
        label = paper_label(session, p)
        parts.append(
            PartIn("paper", p.id, f"Paper · {label}", f"v{p.version + 1}", "Edit" if p.live_version_id else "Add")
        )
        diff += paper_diff(live_content(session, p), p.draft or live_content(session, p), f"Paper · {label}")
    return parts, diff, paper_chain(session, plant_id, papers)


def mark_submitted(session: Session, plant_id: uuid.UUID, paper_ids: Sequence[uuid.UUID], req: Any) -> None:
    """In review while the request waits; approved at once (no workflow) means already live."""
    if req.status != "pending":
        return
    for p in _papers(session, plant_id, paper_ids):
        p.request_id = req.id
        versioning.clear_sent_back(p)
    session.flush()


def approver(session: Session, actor: Actor) -> approvals.Actor:
    if actor.user_id is None:
        return approvals.Actor(None, "", "central" in actor.roles)
    return approvals.actor_for(session, str(actor.user_id), actor.roles)


def submit_papers(session: Session, actor: Actor, paper_ids: Sequence[uuid.UUID], note: str) -> dict[str, Any]:
    """Send drafts for approval with their training's paper workflow; with none they go live at once."""
    parts, diff, chain = bundle(session, actor.plant_id, paper_ids)
    first = get_paper(session, actor.plant_id, parts[0].document_id)
    req = approvals.submit(
        session,
        actor.plant_id,
        approver(session, actor),
        first.shop_id,
        "paper",
        parts,
        parts[0].label.removeprefix("Paper · ") if len(parts) == 1 else f"{len(parts)} papers",
        parts[0].version if len(parts) == 1 else f"{len(parts)} versions",
        f"/papers/{first.id}",
        diff,
        note,
        chain,
    )
    mark_submitted(session, actor.plant_id, [x.document_id for x in parts], req)
    return {
        "status": "pending" if req.status == "pending" else "done",
        "approval_request_id": req.id,
        "resource_id": first.id if len(parts) == 1 else None,
    }


def paper_diff(a: dict[str, Any] | None, b: dict[str, Any] | None, section: str = "Paper") -> list[dict[str, Any]]:
    """What changed between the live paper and the draft (prototype `paperDiff`), as approval diff rows."""
    if not b:
        return []
    rows: list[dict[str, Any]] = []
    c, o = b.get("checklist"), (a or {}).get("checklist")
    if c or o:
        if c and not o:
            after = f"{len(c['steps'])} steps · WIS Rev {c.get('wis_rev', 0)}"
            rows.append(
                {"kind": "added", "section": section, "label": f"Checklist {c['station_code']}", "after": after}
            )
        elif c and o and (o.get("wis_rev") != c.get("wis_rev") or not versioning.same(o["steps"], c["steps"])):
            rows.append(
                {
                    "kind": "changed",
                    "section": section,
                    "label": f"Checklist {c['station_code']}",
                    "before": f"{len(o['steps'])} steps · Rev {o.get('wis_rev', 0)}",
                    "after": f"{len(c['steps'])} steps · Rev {c.get('wis_rev', 0)}",
                }
            )
        return rows
    qs = b.get("questions", [])
    if a is None:
        if qs:
            extra = f" · copied from {b['copied_from']}" if b.get("copied_from") else ""
            rows.append(
                {"kind": "added", "section": section, "label": "New paper", "after": f"{len(qs)} questions{extra}"}
            )
        return rows
    old = {q["question_key"]: q for q in a.get("questions", [])}
    for i, q in enumerate(qs):
        n = f"Q{i + 1}"
        prev = old.get(q["question_key"])
        if prev is None:
            label = f"{n} · {(q.get('op_text') or q.get('text') or '(empty)')[:44]}"
            rows.append(
                {"kind": "added", "section": section, "label": label, "after": f"{q['type']} · {q.get('marks')} marks"}
            )
            continue
        if (prev.get("text"), prev.get("op_text")) != (q.get("text"), q.get("op_text")):
            rows.append(
                {
                    "kind": "changed",
                    "section": section,
                    "label": f"{n} text",
                    "before": prev.get("op_text") or prev.get("text"),
                    "after": q.get("op_text") or q.get("text"),
                }
            )
        if [prev.get(k) for k in ("options", "correct", "okng")] != [q.get(k) for k in ("options", "correct", "okng")]:
            rows.append(
                {
                    "kind": "changed",
                    "section": section,
                    "label": f"{n} answers",
                    "before": ", ".join(x for x in prev.get("options", []) if x) or prev.get("okng"),
                    "after": ", ".join(x for x in q.get("options", []) if x) or q.get("okng"),
                }
            )
        if prev.get("marks") != q.get("marks"):
            rows.append(
                {
                    "kind": "changed",
                    "section": section,
                    "label": f"{n} marks",
                    "before": str(prev.get("marks")),
                    "after": str(q.get("marks")),
                }
            )
    keys = {q["question_key"] for q in qs}
    for i, q in enumerate(x for x in a.get("questions", []) if x["question_key"] not in keys):
        label = f"Q{i + 1} · {(q.get('op_text') or q.get('text') or '(empty)')[:44]}"
        rows.append({"kind": "removed", "section": section, "label": label, "before": q["type"]})
    if a.get("overall_pass") != b.get("overall_pass"):
        rows.append(
            {
                "kind": "changed",
                "section": section,
                "label": "Overall pass",
                "before": f"{a.get('overall_pass')}%",
                "after": f"{b.get('overall_pass')}%",
            }
        )
    sa, sb = a.get("settings", {}), b.get("settings", {})
    for key, label in (("attempt", "Answered by"), ("out_lang", "Paper language"), ("shuffle", "Shuffle")):
        if sa.get(key) != sb.get(key):
            rows.append(
                {
                    "kind": "changed",
                    "section": section,
                    "label": label,
                    "before": str(sa.get(key)),
                    "after": str(sb.get(key)),
                }
            )
    return rows


def _papers(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> list[Paper]:
    return [p for p in (session.get(Paper, i) for i in ids) if p is not None and p.plant_id == plant_id]


def write_version(
    session: Session,
    paper: Paper,
    content: dict[str, Any],
    *,
    kind: str,
    note: str,
    request_id: uuid.UUID | None,
    user_id: uuid.UUID | None,
) -> PaperVersion:
    """Make `content` the next live version (rows are immutable once written)."""
    c = PaperContent.model_validate(content)
    settings = c.settings.model_dump(mode="json")
    v = PaperVersion(
        id=uuid.uuid4(),
        plant_id=paper.plant_id,
        created_by=user_id,
        paper_id=paper.id,
        version=paper.version + 1,
        minor=0,
        kind=kind,
        note=note,
        request_id=request_id,
        overall_pass=Decimal(str(c.overall_pass)),
        attempt_mode=c.settings.attempt,
        shuffle=c.settings.shuffle,
        out_lang=c.settings.out_lang,
        groups=c.groups,
        checklist=c.checklist.model_dump(mode="json") if c.checklist else None,
        copied_from=c.copied_from,
        draw=c.draw.model_dump(mode="json") if c.draw else None,
        settings_extra={k: x for k, x in settings.items() if k not in SETTINGS_COLUMNS} or None,
    )
    session.add(v)
    session.flush()
    for seq, q in enumerate(c.questions):
        d = q.model_dump(mode="json")
        session.add(
            PaperQuestion(
                plant_id=paper.plant_id,
                created_by=user_id,
                paper_version_id=v.id,
                question_key=q.question_key,
                seq=seq,
                q_type=q.type,
                input_kind=q.input,
                question_text=q.text,
                lang=q.lang,
                op_text=q.op_text,
                image_path=q.image,
                audio_path=q.audio,
                options=q.options,
                correct=q.correct,
                okng=q.okng,
                answer_key=q.answer_key,
                written=q.written,
                voice=q.voice,
                voice_eval=q.voice_eval,
                evidence=q.evidence,
                marks=Decimal(str(q.marks)),
                mandatory=q.mandatory,
                skill=q.skill,
                subtopic=q.subtopic,
                group_key=q.group_key,
                ai_source=q.ai,
                translations=q.translations,
                extra={k: x for k, x in d.items() if k not in QUESTION_FIELDS} or None,
            )
        )
    paper.version += 1
    paper.minor = 0
    paper.live_version_id = v.id
    paper.draft = None
    paper.request_id = None
    versioning.clear_sent_back(paper)
    session.flush()
    return v


def approve_papers(
    session: Session,
    plant_id: uuid.UUID,
    paper_ids: Iterable[uuid.UUID],
    user_id: uuid.UUID | None,
    note: str,
    request_id: uuid.UUID | None,
) -> None:
    """Approval handler `paper.onApproved` (W2-3 calls it on the last step): drafts become live versions."""
    for p in _papers(session, plant_id, paper_ids):
        if p.draft is None:
            p.request_id = None
            continue
        write_version(
            session, p, p.draft, kind="approved", note=note or "Paper updated", request_id=request_id, user_id=user_id
        )
        close_requests(session, p)


def close_requests(session: Session, p: Paper) -> int:
    """The paper is live: open "write this paper" asks for it close (RF-16e). Paper requests are keyed by the
    shop's uuid in the inbox (inbox.paper_key), papers by the shop code, so the key is rebuilt from its parts."""
    from app.modules.inbox import service as inbox  # late import: inbox imports trainings, which imports papers

    if p.training_id is None:
        return 0
    _shop, code, station, variant = parse_key(p.paper_key)
    return inbox.close_paper_requests(session, p.plant_id, inbox.paper_key(p.shop_id, code, station, variant))


def send_back_papers(
    session: Session, plant_id: uuid.UUID, paper_ids: Iterable[uuid.UUID], user_id: uuid.UUID | None, note: str
) -> None:
    """Approval handler `paper.onSentBack`: the draft stays, editing opens again with the note."""
    for p in _papers(session, plant_id, paper_ids):
        p.request_id = None
        p.sent_back_by, p.sent_back_at, p.sent_back_note = user_id, now(), note
    session.flush()


def withdraw_papers(session: Session, plant_id: uuid.UUID, paper_ids: Iterable[uuid.UUID]) -> None:
    """Approval handler `paper.onWithdrawn`."""
    for p in _papers(session, plant_id, paper_ids):
        p.request_id = None
    session.flush()


# ---------------------------------------------------------------- live papers for runs and exams
def assessment_paper(session: Session, assessment_id: uuid.UUID) -> Paper | None:
    return session.scalars(
        select(Paper).where(
            Paper.assessment_id == assessment_id,
            Paper.variant == "first",
            Paper.station_id.is_(None),
            Paper.deleted_at.is_(None),
        )
    ).first()


def live_questions(session: Session, version_id: uuid.UUID) -> list[PaperQuestion]:
    """The questions of a pinned paper version, with the answer key (server side only)."""
    return list(
        session.scalars(
            select(PaperQuestion).where(PaperQuestion.paper_version_id == version_id).order_by(PaperQuestion.seq)
        ).all()
    )


# ---------------------------------------------------------------- overview (work list)
def _status(paper: Paper | None, has_copy: bool, wis_outdated: bool) -> str:
    if paper is None or (paper.draft is None and paper.live_version_id is None):
        return "copy" if has_copy else "missing"
    state = versioning.doc_state(paper)
    if wis_outdated and state == "live":
        return "wis"
    return {"review": "review", "changes": "changes", "draft": "draft", "new": "draft"}.get(state, "live")


def overview(
    session: Session,
    actor: Actor,
    *,
    shop_id: uuid.UUID | None,
    mine: bool,
    assessments: bool,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Every paper the shop's trainings need (prototype `usePaperRows`), or the assessment papers."""
    shops = (
        [shop_id]
        if shop_id
        else [
            r.id
            for r in session.execute(
                text("SELECT id FROM shop WHERE plant_id = :p ORDER BY code"), {"p": actor.plant_id}
            )
        ]
    )
    caps = common.caps_of(session, actor.plant_id, actor.roles) if mine else set()
    rows: list[dict[str, Any]] = []
    for sid in shops:
        rows += _assessment_rows(session, actor, sid) if assessments else _training_rows(session, actor, sid)
    if mine:
        rows = [r for r in rows if r["owner_cap"] in caps]
    return common.slice_page(rows, cursor, limit)


def _papers_by_key(session: Session, plant_id: uuid.UUID) -> dict[str, Paper]:
    return {
        p.paper_key: p
        for p in session.scalars(select(Paper).where(Paper.plant_id == plant_id, Paper.deleted_at.is_(None))).all()
    }


def _training_rows(session: Session, actor: Actor, shop_id: uuid.UUID) -> list[dict[str, Any]]:
    shop = common.shop_row(session, actor.plant_id, shop_id)
    used = [
        r.training_id
        for r in session.execute(
            text(
                "SELECT DISTINCT i.training_id FROM pathway p "
                "JOIN pathway_item i ON i.pathway_version_id = p.live_version_id "
                "WHERE p.shop_id = :s AND p.plant_id = :p AND p.deleted_at IS NULL"
            ),
            {"s": shop_id, "p": actor.plant_id},
        )
    ]
    refreshers = (
        [
            r.id
            for r in session.execute(
                text(
                    "SELECT t.id FROM training t JOIN training_version v ON v.id = t.live_version_id "
                    "WHERE t.shop_id = :s AND t.deleted_at IS NULL AND v.refresher_for_id = ANY(:u)"
                ),
                {"s": shop_id, "u": used},
            )
        ]
        if used
        else []
    )
    infos = common.trainings_info(session, actor.plant_id, [*used, *refreshers])
    by_key = _papers_by_key(session, actor.plant_id)
    stations = {
        r.id: (r.code, r.wis_rev)
        for r in session.execute(
            text("SELECT id, code, wis_rev FROM station WHERE shop_id = :s AND deleted_at IS NULL"), {"s": shop_id}
        )
    }
    out: list[dict[str, Any]] = []
    for t in sorted(infos.values(), key=lambda x: x.code):
        if not t.needs_paper:
            continue
        refs = [stations[s] for s in t.station_ids if s in stations] if t.is_ojt else [None]
        for st in refs:
            code = st[0] if st else None
            key = make_key(shop["code"], t.code, code, "first")
            p = by_key.get(key)
            w = working_content(session, p) if p else None
            outdated = bool(
                st
                and p
                and p.live_version_id
                and (live_content(session, p) or {}).get("checklist")
                and st[1] > (live_content(session, p) or {})["checklist"].get("wis_rev", 0)
            )
            copy = None if w else find_copy_source(session, actor.plant_id, key, by_key, t)
            blocking = len(issues_for(session, p, w)) if p and w else 0
            out.append(
                {
                    "training_id": t.id,
                    "assessment_id": None,
                    "paper_id": p.id if p else None,
                    "paper_key": key,
                    "label": f"{t.name}{f' · {code}' if code else ''}",
                    "owner_cap": owner_cap(t, "first"),
                    "status": _status(p, copy is not None, outdated),
                    "station_code": code,
                    "variant": "first",
                    "questions": len((w or {}).get("checklist", {}).get("steps", []))
                    if w and w.get("checklist")
                    else len((w or {}).get("questions", [])),
                    "version": p.version if p else 0,
                    "blocking": blocking,
                    "copy_from_paper_id": copy,
                }
            )
    return out


def find_copy_source(
    session: Session, plant_id: uuid.UUID, key: str, by_key: dict[str, Paper], t: common.TrainingInfo | None
) -> uuid.UUID | None:
    """A refresher's main training paper, else the same paper in another shop of the same shop group."""
    shop_code, code, station, variant = parse_key(key)
    if t is not None and t.refresher_for_id and not station:
        main = common.trainings_info(session, plant_id, [t.refresher_for_id]).get(t.refresher_for_id)
        mp = by_key.get(make_key(shop_code, main.code, None, "first")) if main else None
        if mp is not None and mp.live_version_id:
            return mp.id
    groups = {
        r.code: r.group_name
        for r in session.execute(text("SELECT code, group_name FROM shop WHERE plant_id = :p"), {"p": plant_id})
    }
    for k, p in sorted(by_key.items()):
        o_shop, o_code, o_station, o_variant = parse_key(k)
        if (
            k != key
            and p.live_version_id
            and o_shop != shop_code
            and groups.get(o_shop) == groups.get(shop_code)
            and o_code == code
            and o_station == station
            and o_variant == variant
        ):
            return p.id
    return None


def _assessment_rows(session: Session, actor: Actor, shop_id: uuid.UUID) -> list[dict[str, Any]]:
    shop = common.shop_row(session, actor.plant_id, shop_id)
    by_key = _papers_by_key(session, actor.plant_id)
    out: list[dict[str, Any]] = []
    docs = session.scalars(
        select(Assessment)
        .where(
            Assessment.shop_id == shop_id,
            Assessment.deleted_at.is_(None),
            (Assessment.live_version_id.is_not(None)) | (Assessment.request_id.is_not(None)),
        )
        .order_by(Assessment.code)
    ).all()
    for a in docs:
        key = make_key(shop["code"], a.code, None, "first")
        p = by_key.get(key)
        w = working_content(session, p) if p else None
        v = session.get(AssessmentVersion, a.live_version_id) if a.live_version_id else None
        name = (a.draft or {}).get("name") or (v.name if v else a.code)
        out.append(
            {
                "training_id": None,
                "assessment_id": a.id,
                "paper_id": p.id if p else None,
                "paper_key": key,
                "label": name,
                "owner_cap": "paper.classroom",
                "status": _status(p, False, False),
                "station_code": None,
                "variant": "first",
                "questions": len((w or {}).get("questions", [])),
                "version": p.version if p else 0,
                "blocking": len(issues_for(session, p, w)) if p and w else 0,
                "copy_from_paper_id": None,
            }
        )
    return out


# ---------------------------------------------------------------- approval engine wiring (W2-3 registry)
def _on_approved(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    approve_papers(session, req.plant_id, ids, actor.user_id, req.note or "Paper updated", req.id)


def _on_sent_back(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor, note: str) -> None:
    send_back_papers(session, req.plant_id, ids, actor.user_id, note)


def _on_withdrawn(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    withdraw_papers(session, req.plant_id, ids)


def _preview(
    session: Session, plant_id: uuid.UUID, actor: approvals.Actor, ids: list[uuid.UUID], paper_ids: list[uuid.UUID]
) -> dict[str, Any]:
    """GET /submission-previews?kind=paper: parts, diff and steps before sending (prototype `paperBundle`)."""
    all_ids = list(dict.fromkeys([*ids, *paper_ids]))
    parts, diff, chain = bundle(session, plant_id, all_ids, check=False)
    names = approvals_org.role_names(session, plant_id)
    return {
        "parts": [
            {"kind": p.kind, "document_id": p.document_id, "label": p.label, "version": p.version, "change": p.change}
            for p in parts
        ],
        "diff": diff,
        "steps": [x.to_api() for x in chain] if chain else None,
        "approval_line": approvals.approval_line(chain, names),
        "blocking_issues": blocking(session, [get_paper(session, plant_id, i) for i in all_ids]),
    }


approvals.register_handler("paper", approvals.Handler(_on_approved, _on_sent_back, _on_withdrawn))
approvals.register_part_provider("paper", approvals.PartProvider(bundle, mark_submitted))
approvals.register_preview("paper", _preview)
