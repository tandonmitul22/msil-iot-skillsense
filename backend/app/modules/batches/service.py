"""Batch business flow: forming, people, schedule, tests, scores, attendance, result approvals, results.

No FastAPI here. Each public function takes the request session and the caller, checks who may act, applies the
rules from rules.py and returns the batch as the API dict (schemas.Batch). Errors are ProblemError (problem+json).
"""

from __future__ import annotations

import base64
import binascii
import json
import uuid
from collections.abc import Iterable, Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, cast

import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.core.errors import ProblemError
from app.modules.batches import reads
from app.modules.batches import rules as rl
from app.modules.batches.models import (
    Batch,
    BatchCategory,
    BatchEvent,
    BatchMember,
    BatchTest,
    BatchTestScore,
    Result,
    ResultApprovalStep,
    ResultReward,
)
from app.modules.exam import attempts as adb
from app.modules.exam.models import Attempt, ExamCheckin, ExamSession
from app.modules.org.access import CENTRAL, authorize, forbidden, is_trainee, plant_of, staff_plant
from app.modules.org.paging import paginate

FORM_ROLES = ("central", "sadmin", "cc", "ct", "sup", "lic", "sic")
CONDUCT_ROLES = ("central", "ct", "cc", "sup", "lic")
DECIDE_ROLES = ("central", "mgr", "sup")


def utcnow() -> datetime:
    return datetime.now(UTC)


def _uid(v: str | uuid.UUID | None) -> uuid.UUID | None:
    if v is None:
        return None
    try:
        return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
    except ValueError:
        return None


def _f(v: Decimal | float | None) -> float | None:
    return float(v) if v is not None else None


def conflict(code: str, detail: str) -> ProblemError:
    return ProblemError(409, code, detail)


def invalid(detail: str, errors: Sequence[Mapping[str, str]] | None = None) -> ProblemError:
    return ProblemError(422, "validation-failed", detail, errors=errors)


# ---------------------------------------------------------------- access
def get_batch_row(session: Session, plant_id: uuid.UUID, batch_id: uuid.UUID, *, lock: bool = False) -> Batch:
    stmt = sa.select(Batch).where(Batch.id == batch_id, Batch.plant_id == plant_id)
    if lock:
        stmt = stmt.with_for_update()
    b = session.scalars(stmt).first()
    if b is None:
        raise ProblemError(404, "not-found", "batch not found in this plant")
    return b


def may_run(session: Session, user: CurrentUser, b: Batch, roles: Sequence[str]) -> set[str]:
    """x-roles with '@evaluator': the batch's evaluator, or one of `roles` held in the batch's shop."""
    plant_of(user, b.plant_id)
    if is_trainee(user):
        raise forbidden("staff only")
    if b.evaluator_id is not None and str(b.evaluator_id) == user.user_id:
        return {"@evaluator"}
    return authorize(session, user, b.plant_id, roles=roles, shop_id=b.shop_id)


def _event(session: Session, b: Batch, user: CurrentUser | None, what: str) -> None:
    session.add(BatchEvent(id=uuid.uuid4(), plant_id=b.plant_id, batch_id=b.id, what=what, created_by=_by(user)))


def _by(user: CurrentUser | None) -> uuid.UUID | None:
    return _uid(user.user_id) if user is not None and not is_trainee(user) else None


# ---------------------------------------------------------------- loading
def members_of(session: Session, b: Batch) -> list[BatchMember]:
    c = _LIST_CACHE.get()
    if c is not None and ("m", b.id) in c:
        return list(c[("m", b.id)])
    return list(
        session.scalars(
            sa.select(BatchMember)
            .where(
                BatchMember.batch_id == b.id, BatchMember.deleted_at.is_(None), BatchMember.moved_to_batch_id.is_(None)
            )
            .order_by(BatchMember.created_at, BatchMember.id)
        )
    )


def tests_rows(session: Session, b: Batch) -> list[BatchTest]:
    c = _LIST_CACHE.get()
    if c is not None and ("t", b.id) in c:
        return list(c[("t", b.id)])
    return list(session.scalars(sa.select(BatchTest).where(BatchTest.batch_id == b.id).order_by(BatchTest.seq)))


# A read-only cache for one list request (GET /batches): the same training, paper version and exam sessions are
# read once instead of once per batch. None outside list_batches, so writes always read fresh rows.
_LIST_CACHE: ContextVar[dict[Any, Any] | None] = ContextVar("batch_list_cache", default=None)


def _cached(key: Any, make: Any) -> Any:
    c = _LIST_CACHE.get()
    if c is None:
        return make()
    if key not in c:
        c[key] = make()
    return c[key]


def _prefetch(session: Session, ids: list[uuid.UUID]) -> dict[Any, Any]:
    """List requests: members, tests, exam sessions and approval steps of every listed batch in 4 queries."""
    c: dict[Any, Any] = {}
    for k in ("m", "t", "es", "st"):
        for i in ids:
            c[(k, i)] = []
    if not ids:
        return c
    for m in session.scalars(
        sa.select(BatchMember)
        .where(BatchMember.batch_id.in_(ids), BatchMember.deleted_at.is_(None), BatchMember.moved_to_batch_id.is_(None))
        .order_by(BatchMember.created_at, BatchMember.id)
    ):
        c[("m", m.batch_id)].append(m)
    for t in session.scalars(sa.select(BatchTest).where(BatchTest.batch_id.in_(ids)).order_by(BatchTest.seq)):
        c[("t", t.batch_id)].append(t)
    for es in session.scalars(
        sa.select(ExamSession).where(ExamSession.batch_id.in_(ids)).order_by(ExamSession.opened_at.desc())
    ):
        c[("es", es.batch_id)].append(es)
    for s in session.scalars(
        sa.select(ResultApprovalStep).where(ResultApprovalStep.batch_id.in_(ids)).order_by(ResultApprovalStep.seq)
    ):
        c[("st", s.batch_id)].append(s)
    for i in ids:
        c[("mv", i)], c[("cat", i)], c[("ea", i)] = [], [], {}
    for m in session.scalars(
        sa.select(BatchMember).where(BatchMember.batch_id.in_(ids), BatchMember.moved_to_batch_id.is_not(None))
    ):
        c[("mv", m.batch_id)].append(m)
    for bid, cat in session.execute(
        sa.select(BatchCategory.batch_id, BatchCategory.category_id).where(BatchCategory.batch_id.in_(ids))
    ):
        c[("cat", bid)].append(cat)
    for abid, e, n in session.execute(
        sa.select(Attempt.batch_id, Attempt.employee_id, sa.func.count())
        .where(Attempt.batch_id.in_(ids), Attempt.phase == "post", Attempt.superseded_at.is_not(None))
        .group_by(Attempt.batch_id, Attempt.employee_id)
    ):
        c[("ea", abid)][str(e)] = int(n)
    return c


def batch_paper(session: Session, b: Batch, tr: reads.TrainingRow) -> reads.PaperInfo | None:
    """The pinned paper version, else the live paper the next test would pin."""
    if b.paper_version_id is not None:
        pv = b.paper_version_id
        return cast("reads.PaperInfo | None", _cached(("pv", pv), lambda: reads.paper_version(session, pv)))
    return reads.live_paper(session, b.plant_id, b.shop_id, tr, b.kind)


def open_session(session: Session, b: Batch) -> ExamSession | None:
    if _LIST_CACHE.get() is not None:
        return next((x for x in _sessions_of(session, b.id) if x.status == "open"), None)
    return session.scalars(
        sa.select(ExamSession).where(ExamSession.batch_id == b.id, ExamSession.status == "open")
    ).first()


def _sessions_of(session: Session, batch_id: uuid.UUID) -> list[ExamSession]:
    """List requests: every exam session of the batch, newest first, read once."""
    return cast(
        "list[ExamSession]",
        _cached(
            ("es", batch_id),
            lambda: list(
                session.scalars(
                    sa.select(ExamSession)
                    .where(ExamSession.batch_id == batch_id)
                    .order_by(ExamSession.opened_at.desc())
                )
            ),
        ),
    )


def latest_session(session: Session, batch_id: uuid.UUID, test_id: uuid.UUID | None, pre: bool) -> ExamSession | None:
    """Issue 38: the newest session of one test (open or closed). pre: the pre-test; else the test `test_id`."""
    if _LIST_CACHE.get() is not None:
        return next(
            (
                x
                for x in _sessions_of(session, batch_id)
                if (x.phase == "pre" if pre else x.phase != "pre" and x.batch_test_id == test_id)
            ),
            None,
        )
    stmt = sa.select(ExamSession).where(ExamSession.batch_id == batch_id)
    stmt = (
        stmt.where(ExamSession.phase == "pre")
        if pre
        else stmt.where(ExamSession.batch_test_id == test_id, ExamSession.phase != "pre")
    )
    return session.scalars(stmt.order_by(ExamSession.opened_at.desc()).limit(1)).first()


def roll_call(session: Session, es: ExamSession | None) -> frozenset[str] | None:
    """Issue 22/42: who the evaluator marked present in a session; None when the session had no roll call (not
    started from Take attendance: paper, screen, or a test opened before 0015)."""
    if es is None or es.started_at is None:
        return None
    rows = session.scalars(
        sa.select(ExamCheckin.employee_id).where(ExamCheckin.session_id == es.id, ExamCheckin.present.is_(True))
    )
    return frozenset(str(e) for e in rows)


@dataclass
class Loaded:
    batch: Batch
    training: reads.TrainingRow
    paper: reads.PaperInfo | None
    members: list[BatchMember]
    tests: list[BatchTest]
    state: rl.BatchState

    @property
    def t(self) -> rl.Training:
        return self.training.rules

    def current(self) -> BatchTest | None:
        cur = rl.current_test(self.state)
        return next((x for x in self.tests if cur and x.test_key == cur.key), None)


def load(session: Session, b: Batch) -> Loaded:
    tr = _cached(("tr", b.training_id), lambda: reads.load_training(session, b.plant_id, b.training_id))
    paper = batch_paper(session, b, tr)
    members = members_of(session, b)
    tests = tests_rows(session, b)
    held = [x for x in tests if x.held_at is not None]
    scores: dict[uuid.UUID, dict[str, rl.TakenRow]] = {x.id: {} for x in held}
    if held:
        for s in session.scalars(
            sa.select(BatchTestScore).where(BatchTestScore.batch_test_id.in_([x.id for x in held]))
        ):
            scores[s.batch_test_id][str(s.employee_id)] = rl.TakenRow(
                float(s.pct), {k: float(v) for k, v in (s.subs or {}).items()}, s.absent, s.edited
            )
    earlier = _cached(("ea", b.id), lambda: adb.earlier_counts(session, b.id))
    st = rl.BatchState(
        id=str(b.id),
        status=b.status,
        kind=b.kind,
        delivered=list(b.delivered or []),
        focus=list(b.focus or []),
        retest_scope=b.retest_scope,
        retrain_round=b.retrain_round,
        tests=[rl.TestDef(x.test_key, x.name, tuple(x.topics or []), x.day_no) for x in tests],
        taken=[
            rl.Taken(
                x.test_key,
                x.name,
                tuple(x.topics or []),
                x.held_at,
                scores[x.id],
                roll_call(session, latest_session(session, b.id, x.id, False)),
            )
            for x in held
        ],
        final_by=b.final_by,
        days=b.days,
        members={
            str(m.employee_id): rl.Member(
                employee_id=str(m.employee_id),
                manual_pct=_f(m.manual_pct),
                manual_absent=m.manual_absent,
                manual_subs={k: float(v) for k, v in (m.manual_subs or {}).items()},
                manual_pre_pct=_f(m.manual_pre_pct),
                manual_pre_absent=m.manual_pre_absent,
                checks=dict(m.checks or {}),
                pre_checks=dict(m.pre_checks or {}),
                retest_only=tuple(m.retest_topics or []),
                edited=m.score_edited,
                decision=m.decision_choice,
                earlier=earlier.get(str(m.employee_id), 0),
            )
            for m in members
        },
        points=reads.okng_points(tr.rules, paper),
    )
    cur = rl.current_test(st)
    cur_row = next((x for x in tests if cur and x.test_key == cur.key), None)
    st.attempts = adb.batch_scores(session, b.id, cur_row.id if cur_row else None, "post", paper) if cur_row else {}
    st.pre_attempts = adb.batch_scores(session, b.id, None, "pre", paper)
    if _LIST_CACHE.get() is not None:
        st.pre_at = max(
            (x.closed_at for x in _sessions_of(session, b.id) if x.phase == "pre" and x.closed_at), default=None
        )
    else:
        st.pre_at = session.scalar(
            sa.select(sa.func.max(ExamSession.closed_at)).where(
                ExamSession.batch_id == b.id, ExamSession.phase == "pre"
            )
        )
    st.present = roll_call(session, latest_session(session, b.id, cur_row.id, False)) if cur_row else None
    st.pre_present = roll_call(session, latest_session(session, b.id, None, True))
    return Loaded(b, tr, paper, members, tests, st)


# ---------------------------------------------------------------- API view
def _iso(v: datetime | date | None) -> str | None:
    return v.isoformat() if v is not None else None


def _auto_score(
    ld: Loaded, es: ExamSession | None, e: str, att: Attempt | None = None, answers: Mapping[str, Any] | None = None
) -> dict[str, Any] | None:
    """The server's score of a submitted attempt of the shown test (pre-test while it is open),
    with marks got / total."""
    pre = es is not None and es.phase == "pre"
    raw = (ld.state.pre_attempts if pre else ld.state.attempts).get(e)
    if raw is None:
        return None
    s = rl.judge(ld.t, raw, pre)
    out: dict[str, Any] = {"pct": s.pct, "pass": s.passed, "pending": s.pending, "subs": s.subs}
    if att is not None and answers is not None:
        qs = adb.questions_of(ld.paper, att)
        got = sum(rl.answer_marks(q, adb.to_answer(answers[q.key]) if q.key in answers else None) or 0.0 for q in qs)
        draw = ld.paper.draw if ld.paper is not None else None
        out["marks_got"] = round(got, 2)
        out["marks_total"] = draw.total_marks if draw is not None and draw.total_marks else sum(q.marks for q in qs)
    return out


def test_state(ld: Loaded, es: ExamSession | None, att: Attempt | None, ci: ExamCheckin | None, e: str) -> str | None:
    """Issue 42 status chain of one trainee on the shown test:
    not_joined -> waiting -> present -> answering -> submitted -> scored | to_mark; after close without a
    submission: not_submitted (marked present) or absent. None = no test held yet."""
    if es is None:
        return None
    present = bool(ci and ci.present)
    if es.status == "open":
        if att is not None:
            return "answering" if att.status == "Answering" else "submitted"
        if present:
            return "present"
        return "waiting" if ci is not None and ci.joined_at is not None else "not_joined"
    pre = es.phase == "pre"
    raw = (ld.state.pre_attempts if pre else ld.state.attempts).get(e)
    if att is not None and att.status == "Submitted" and raw is not None:
        return "to_mark" if raw.pending else "scored"
    m = ld.state.members.get(e)
    absent = m is not None and (m.manual_pre_absent if pre else m.manual_absent)
    if not absent and rl.score_of(ld.state, ld.t, e, pre=pre) is not None:
        return "scored"
    if es.share_mode in rl.MANUAL_MODES and not absent:
        return "to_mark"
    return "not_submitted" if present else "absent"


def view(session: Session, b: Batch, ld: Loaded | None = None) -> dict[str, Any]:
    """The batch as openapi.yaml Batch."""
    ld = ld or load(session, b)
    sess = open_session(session, b)
    # Issue 38: after Close test the attempts of the current test still show (a submitter never looks absent).
    cur_row = ld.current()
    shown = sess or (latest_session(session, b.id, cur_row.id, False) if cur_row else None)
    open_att = adb.open_attempts(session, shown.id) if shown else {}
    checkins = {
        str(c.employee_id): c
        for c in (session.scalars(sa.select(ExamCheckin).where(ExamCheckin.session_id == shown.id)) if shown else [])
    }
    given = adb.answers_of(session, [a.id for a in open_att.values() if a.status == "Submitted"])
    stations = reads.station_codes(session, [m.station_id for m in ld.members if m.station_id])
    role_code = reads.role_codes(session, [m.decision_role_id for m in ld.members if m.decision_role_id])
    members = []
    for m in ld.members:
        e = str(m.employee_id)
        att = open_att.get(e)
        decision = None
        if m.decision_choice:
            decision = {
                "choice": m.decision_choice,
                "role_code": role_code.get(m.decision_role_id) if m.decision_role_id else None,
                "by": str(m.decision_by) if m.decision_by else None,
                "at": _iso(m.decision_at),
            }
        members.append(
            {
                "employee_id": e,
                "station_code": stations.get(m.station_id) if m.station_id else None,
                "check_note": m.check_note,
                "manual_pct": -1 if m.manual_absent else _f(m.manual_pct),
                "manual_pre_pct": -1 if m.manual_pre_absent else _f(m.manual_pre_pct),
                "manual_subs": dict(m.manual_subs or {}),
                "checks": dict(m.checks or {}),
                "pre_checks": dict(m.pre_checks or {}),
                "retest_only": list(m.retest_topics or []),
                "decision": decision,
                "edited": m.score_edited,
                "attempt_id": str(att.id) if att else None,
                "attempt_status": ("answering" if att.status == "Answering" else "submitted") if att else None,
                "present": (checkins[e].present if e in checkins else False) if shown and shown.started_at else None,
                "test_state": test_state(ld, shown, att, checkins.get(e), e),
                "auto_score": _auto_score(ld, shown, e, att, given.get(att.id) if att is not None else None),
            }
        )
    held = [x for x in ld.tests if x.held_at is not None]
    taken = []
    for x in held:
        tk = next(t for t in ld.state.taken if t.key == x.test_key)
        taken.append(
            {
                "test_key": x.test_key,
                "name": x.name,
                "topics": list(x.topics or []),
                "at": _iso(x.held_at),
                "share_mode": x.share_mode,
                "limit_min": x.limit_min,
                "present_ids": sorted(tk.present) if tk.present is not None else None,
                "scores": [
                    {"employee_id": e, "pct": r.pct, "subs": r.subs, "absent": r.absent, "edited": r.edited}
                    for e, r in tk.scores.items()
                ],
            }
        )
    steps = steps_of(session, b)
    codes = reads.role_codes(session, [s.role_id for s in steps])
    approvals = [
        {
            "seq": s.seq,
            "role_code": codes.get(s.role_id, ""),
            "status": s.status,
            "by_id": str(s.acted_by) if s.acted_by else None,
            "for_ids": list(s.for_people or []),
            "at": _iso(s.acted_at),
            "note": s.note,
            "need": s.need,
            "signed": list(s.signed or []),
            "with_roles": list(s.with_roles or []),
            "signed_roles": list(s.signed_roles or []),
            "due": s.due,
            "due_at": _iso(s.due_at),
            "late": s.late,
        }
        for s in steps
    ]
    moved_rows = _cached(
        ("mv", b.id),
        lambda: session.scalars(
            sa.select(BatchMember).where(BatchMember.batch_id == b.id, BatchMember.moved_to_batch_id.is_not(None))
        ).all(),
    )
    moved: dict[uuid.UUID, dict[str, Any]] = {}
    for m in moved_rows:
        if m.moved_to_batch_id is None:
            continue
        g = moved.setdefault(
            m.moved_to_batch_id, {"employee_ids": [], "to_batch_id": str(m.moved_to_batch_id), "at": _iso(m.moved_at)}
        )
        g["employee_ids"].append(str(m.employee_id))
    events = session.scalars(
        sa.select(BatchEvent).where(BatchEvent.batch_id == b.id).order_by(BatchEvent.created_at.desc(), BatchEvent.id)
    ).all()
    names = reads.user_names(session, [e.created_by for e in events if e.created_by])
    paper = None
    if b.paper_version_id is not None and ld.paper is not None:
        paper = {
            "paper_id": str(ld.paper.paper_id),
            "version": ld.paper.version,
            "version_id": str(ld.paper.version_id),
        }
    cats = _cached(
        ("cat", b.id),
        lambda: session.scalars(sa.select(BatchCategory.category_id).where(BatchCategory.batch_id == b.id)).all(),
    )
    hold = None
    if b.hold_status:
        hold = {
            "request_id": str(b.hold_request_id) if b.hold_request_id else None,
            "status": b.hold_status,
            "note": b.hold_note,
        }
    return {
        "id": str(b.id),
        "plant_id": str(b.plant_id),
        "shop_id": str(b.shop_id),
        "training_id": str(b.training_id),
        "name": b.name,
        "kind": b.kind,
        "category_ids": [str(c) for c in cats],
        "members": members,
        "start_on": b.start_on.isoformat(),
        "days": b.days,
        "offsets": list(b.day_offsets) if b.day_offsets is not None else None,
        "plan": {k: (v if isinstance(v, list) else [v]) for k, v in (b.plan or {}).items()},
        "shift": b.shift,
        "venue": b.venue,
        "evaluator_id": str(b.evaluator_id) if b.evaluator_id else None,
        "status": rl.STATUS_TO_API[b.status],
        "delivered_topics": list(b.delivered or []),
        "share_mode": b.share_mode,
        "open_session_id": str(sess.id) if sess else None,
        "tests": [
            {"test_key": x.test_key, "name": x.name, "topics": list(x.topics or []), "day": x.day_no} for x in ld.tests
        ],
        "taken": taken,
        "final_by": b.final_by,
        "focus": list(b.focus or []),
        "retest_scope": b.retest_scope,
        "retrain_round": b.retrain_round,
        "hold": hold,
        "approvals": approvals,
        "second_test": b.second_test,
        "paper": paper,
        "from_batch_id": str(b.from_batch_id) if b.from_batch_id else None,
        "moved": list(moved.values()),
        "history": [
            {
                "at": _iso(e.created_at),
                "by": names.get(e.created_by, "System") if e.created_by else "System",
                "what": e.what,
            }
            for e in events
        ],
        "created_at": _iso(b.created_at),
        "updated_at": _iso(b.updated_at),
        "created_by": str(b.created_by) if b.created_by else None,
    }


# ---------------------------------------------------------------- eligibility
def open_batch_of(
    session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID, training_ids: Iterable[uuid.UUID]
) -> Batch | None:
    ids = list(training_ids)
    return session.scalars(
        sa.select(Batch)
        .join(BatchMember, BatchMember.batch_id == Batch.id)
        .where(
            Batch.plant_id == plant_id,
            Batch.training_id.in_(ids),
            Batch.status.not_in(rl.CLOSED_STATUSES),
            BatchMember.employee_id == employee_id,
            BatchMember.deleted_at.is_(None),
            BatchMember.moved_to_batch_id.is_(None),
        )
    ).first()


def past_results(
    session: Session,
    plant_id: uuid.UUID,
    employee_ids: Iterable[uuid.UUID] | None = None,
    shop_id: uuid.UUID | None = None,
) -> list[rl.PastResult]:
    stmt = sa.select(Result).where(Result.plant_id == plant_id)
    if employee_ids is not None:
        ids = list(employee_ids)
        if not ids:
            return []
        stmt = stmt.where(Result.employee_id.in_(ids))
    if shop_id is not None:
        stmt = stmt.where(Result.shop_id == shop_id)
    return [
        rl.PastResult(
            str(r.employee_id),
            str(r.training_id),
            r.result_on,
            r.kind,
            float(r.pct),
            r.passed,
            {k: float(v) for k, v in (r.subs or {}).items()},
            int(r.retrain["round"]) if isinstance(r.retrain, Mapping) and r.retrain.get("round") else None,
            str(r.batch_id) if r.batch_id else None,
        )
        for r in session.scalars(stmt)
    ]


def not_eligible_reason(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    tr: reads.TrainingRow,
    emp: reads.EmployeeRow | None,
    kind: str,
    today: date,
    past: Sequence[rl.PastResult],
    override: str | None = None,
    skip_batch: uuid.UUID | None = None,
) -> str | None:
    """Why someone cannot go in a batch of this training, or None (evaluation.ts notEligibleReason, RF-15).

    The pathway and stage order checks (Not in their pathway, Finish stage N first, Waits for ... approval,
    Pass ... first) come from `pathways.service.batch_block` (W2-8); refresher batches skip them.
    """
    if emp is None:
        return "Unknown employee"
    if emp.shop_id != shop_id:
        return "Works in another shop"
    if override:
        return "Marked done elsewhere" if override == "done" else "Marked skipped"
    tid = uuid.UUID(tr.rules.id)
    ob = open_batch_of(session, plant_id, emp.id, [tid])
    if ob is not None and ob.id != skip_batch:
        return f"Already in {ob.name}"
    if kind != "refresher":
        from app.modules.pathways import service as pathways  # late import: pathways reads batches via approvals.org

        why = pathways.batch_block(session, plant_id, emp.id, tid)
        if why:
            return why
    if emp.pending:
        return "Waits for approval to be added"
    mine = [r for r in past if r.employee_id == str(emp.id) and r.training_id == tr.rules.id]
    if kind == "refresher":
        passes = [r for r in mine if r.passed]
        return rl.refresher_reason(tr.rules, passes, False, today)
    last = rl.latest_result(mine, str(emp.id), tr.rules.id)
    if last is not None and last.passed:
        return "Already passed"
    return None


# ---------------------------------------------------------------- forming
def _validate_plan(
    t: rl.Training,
    days: int,
    plan: Mapping[str, Sequence[int]] | None,
    offsets: Sequence[int] | None,
    focus: Sequence[str],
    retrain: bool,
) -> None:
    subs = list(focus) if focus else t.titles
    if plan is None and days == 1:
        return
    errs = rl.plan_errors(days, plan or {}, offsets, subs if plan is not None else [], 1 if retrain else t.min_days)
    if errs:
        raise invalid("The schedule cannot be saved", [{"field": "plan", "message": m} for m in errs])


def _validate_tests(t: rl.Training, b: Batch, tests: Sequence[rl.TestDef], held: set[str]) -> None:
    topics = list(b.focus or []) or t.titles
    errs = rl.test_errors(tests, held, b.plan, b.days, topics, b.start_on, b.day_offsets)
    if errs:
        raise invalid("The tests cannot be saved", [{"field": "tests", "message": m} for m in errs])


def create_batch(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    body: Mapping[str, Any],
    *,
    today: date | None = None,
    check_people: bool = True,
) -> dict[str, Any]:
    """POST /plants/{plant_id}/batches. Only eligible people go in; a planned test plan and schedule are checked."""
    plant_of(user, plant_id)
    shop_id = uuid.UUID(str(body["shop_id"]))
    evaluator = _uid(body.get("evaluator_id"))
    if not (evaluator is not None and str(evaluator) == user.user_id and not is_trainee(user)):
        authorize(session, user, plant_id, roles=FORM_ROLES, shop_id=shop_id)
    tr = reads.load_training(session, plant_id, uuid.UUID(str(body["training_id"])))
    if tr.shop_id != shop_id:
        raise invalid("The training belongs to another shop", [{"field": "training_id", "message": "other shop"}])
    if tr.rules.closed:
        raise conflict("conflict", "The training is closed")
    today = today or utcnow().date()
    kind = str(body.get("kind") or "new")
    emp_ids = list(dict.fromkeys(uuid.UUID(str(e)) for e in body["employee_ids"]))
    emps = reads.employees(session, plant_id, emp_ids)
    if check_people:
        past = past_results(session, plant_id, emp_ids)
        ovs = reads.overrides(session, emp_ids, uuid.UUID(tr.rules.id))
        errs = []
        for e in emp_ids:
            why = not_eligible_reason(session, plant_id, shop_id, tr, emps.get(e), kind, today, past, ovs.get(e))
            if why:
                errs.append({"field": f"employee_ids[{e}]", "message": why})
        if errs:
            raise invalid("Some people cannot join this batch", errs)
    focus = [str(s) for s in body.get("focus") or []]
    retrain_round = body.get("retrain_round")
    days = int(body.get("days") or (1 if focus or body.get("no_teaching") else tr.rules.min_days))
    plan = (
        {str(k): [int(d) for d in v] for k, v in (body.get("plan") or {}).items()}
        if body.get("plan") is not None
        else None
    )
    offsets = [int(o) for o in body["offsets"]] if body.get("offsets") is not None else None
    _validate_plan(tr.rules, days, plan, offsets, focus, bool(retrain_round) or bool(body.get("no_teaching")))
    name = str(body.get("name") or "").strip() or (
        tr.rules.name + (" refresher" if kind == "refresher" and not tr.rules.refresher_for else "")
    )
    b = Batch(
        id=uuid.uuid4(),
        plant_id=plant_id,
        shop_id=shop_id,
        name=name,
        training_id=uuid.UUID(tr.rules.id),
        kind=kind,
        start_on=date.fromisoformat(str(body["start_on"])),
        days=max(1, days),
        shift=str(body.get("shift") or ""),
        venue=str(body.get("venue") or ""),
        evaluator_id=evaluator or _uid(user.user_id),
        status="Planned",
        delivered=list(focus or tr.rules.titles) if body.get("no_teaching") else [],
        plan=plan,
        day_offsets=offsets,
        share_mode="devices",
        focus=focus or None,
        retest_scope=body.get("retest_scope"),
        retrain_round=int(retrain_round) if retrain_round else None,
        final_by=str(body.get("final_by") or ("average" if len(body.get("tests") or []) > 1 else "final")),
        from_batch_id=_uid(body.get("from_batch_id")),
        created_by=_by(user),
    )
    session.add(b)
    session.flush()
    cats = [uuid.UUID(str(c)) for c in body.get("category_ids") or []] or sorted({e.category_id for e in emps.values()})
    for c in dict.fromkeys(cats):
        session.add(
            BatchCategory(id=uuid.uuid4(), plant_id=plant_id, batch_id=b.id, category_id=c, created_by=_by(user))
        )
    only = {str(k): [str(s) for s in v] for k, v in (body.get("retest_only") or {}).items()}
    for e in emp_ids:
        session.add(
            BatchMember(
                id=uuid.uuid4(),
                plant_id=plant_id,
                batch_id=b.id,
                employee_id=e,
                retest_topics=only.get(str(e)) or None,
                created_by=_by(user),
            )
        )
    tests = [
        rl.TestDef(str(x.get("test_key") or f"t{i + 1}"), str(x["name"]), tuple(x.get("topics") or []), int(x["day"]))
        for i, x in enumerate(body.get("tests") or [])
    ]
    if not tests:
        tests = [rl.TestDef("t1", "Final test", (), b.days)]
    _validate_tests(tr.rules, b, tests, set())
    _write_tests(session, b, tests, user)
    what = (
        f"Formed from the absentees of batch {b.from_batch_id}"
        if b.from_batch_id
        else f"Re-training round {b.retrain_round}: {', '.join(focus) if focus else 'whole training'}"
        if b.retrain_round
        else "Batch formed"
    )
    _event(session, b, user, what)
    session.flush()
    return view(session, b)


def _write_tests(session: Session, b: Batch, tests: Sequence[rl.TestDef], user: CurrentUser | None) -> None:
    for i, x in enumerate(tests):
        session.add(
            BatchTest(
                id=uuid.uuid4(),
                plant_id=b.plant_id,
                batch_id=b.id,
                test_key=x.key,
                seq=i + 1,
                name=x.name,
                topics=list(x.topics),
                day_no=x.day,
                created_by=_by(user),
            )
        )
    session.flush()


def get_batch(session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID) -> dict[str, Any]:
    staff_plant(user, plant_id)
    return view(session, get_batch_row(session, plant_id, batch_id))


def list_batches(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, q: Mapping[str, Any], cursor: str | None, limit: int
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    stmt = sa.select(Batch).where(Batch.plant_id == plant_id)
    if q.get("shop_id"):
        stmt = stmt.where(Batch.shop_id == q["shop_id"])
    if q.get("training_id"):
        stmt = stmt.where(Batch.training_id == q["training_id"])
    if q.get("evaluator_id"):
        stmt = stmt.where(Batch.evaluator_id == q["evaluator_id"])
    if q.get("status"):
        stmt = stmt.where(Batch.status == rl.STATUS_FROM_API[q["status"]])
    if q.get("from"):
        stmt = stmt.where(Batch.start_on >= q["from"])
    if q.get("to"):
        stmt = stmt.where(Batch.start_on <= q["to"])
    if q.get("employee_id"):
        stmt = stmt.where(
            Batch.id.in_(
                sa.select(BatchMember.batch_id).where(
                    BatchMember.employee_id == q["employee_id"], BatchMember.deleted_at.is_(None)
                )
            )
        )
    rows, page = paginate(session, stmt, sort_col=Batch.created_at, id_col=Batch.id, cursor=cursor, limit=limit)
    token = _LIST_CACHE.set(_prefetch(session, [b.id for b in rows]))
    try:
        return {"data": [view(session, b) for b in rows], "page": page}
    finally:
        _LIST_CACHE.reset(token)


def _editable(b: Batch) -> None:
    if not rl.editable(b.status):
        raise conflict("batch-not-editable", "The batch is being scored, approved or is done")


def _not_held(b: Batch) -> None:
    if b.hold_status:
        raise conflict(
            "conflict",
            "The batch waits for approval to start"
            if b.hold_status == "pending"
            else f"Sent back: {b.hold_note or ''}",
        )


def update_batch(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, body: Mapping[str, Any]
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if b.status == "Done":
        raise conflict("batch-not-editable", "The batch is done")
    changed = []
    for k in ("name", "shift", "venue"):
        if k in body and body[k] is not None:
            setattr(b, k, str(body[k]))
            changed.append(k)
    if body.get("start_on") is not None:
        _editable(b)
        b.start_on = date.fromisoformat(str(body["start_on"]))
        changed.append("start date")
    if body.get("evaluator_id") is not None:
        b.evaluator_id = uuid.UUID(str(body["evaluator_id"]))
        changed.append("evaluator")
    _event(session, b, user, f"Changed: {', '.join(changed)}")
    session.flush()
    return view(session, b)


# ---------------------------------------------------------------- people
def add_members(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_ids: Sequence[str],
    *,
    today: date | None = None,
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    _editable(b)
    tr = reads.load_training(session, plant_id, b.training_id)
    have = {m.employee_id for m in members_of(session, b)}
    ids = [e for e in dict.fromkeys(uuid.UUID(str(x)) for x in employee_ids) if e not in have]
    emps = reads.employees(session, plant_id, ids)
    past = past_results(session, plant_id, ids)
    ovs = reads.overrides(session, ids, b.training_id)
    today = today or utcnow().date()
    errs = []
    for e in ids:
        why = not_eligible_reason(
            session, plant_id, b.shop_id, tr, emps.get(e), b.kind, today, past, ovs.get(e), skip_batch=b.id
        )
        if why:
            errs.append({"field": f"employee_ids[{e}]", "message": why})
    if errs:
        raise invalid("Some people cannot join this batch", errs)
    cats = set(session.scalars(sa.select(BatchCategory.category_id).where(BatchCategory.batch_id == b.id)))
    for e in ids:
        session.add(BatchMember(id=uuid.uuid4(), plant_id=plant_id, batch_id=b.id, employee_id=e, created_by=_by(user)))
        c = emps[e].category_id
        if c not in cats:
            cats.add(c)
            session.add(
                BatchCategory(id=uuid.uuid4(), plant_id=plant_id, batch_id=b.id, category_id=c, created_by=_by(user))
            )
    if ids:
        _event(session, b, user, f"Added {len(ids)} {'person' if len(ids) == 1 else 'people'}")
    session.flush()
    return view(session, b)


def _member(session: Session, b: Batch, employee_id: uuid.UUID) -> BatchMember:
    m = session.scalars(
        sa.select(BatchMember).where(
            BatchMember.batch_id == b.id,
            BatchMember.employee_id == employee_id,
            BatchMember.deleted_at.is_(None),
            BatchMember.moved_to_batch_id.is_(None),
        )
    ).first()
    if m is None:
        raise ProblemError(404, "not-found", "this person is not in the batch")
    return m


def update_member(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    body: Mapping[str, Any],
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    if b.status == "Done":
        raise conflict("batch-not-editable", "The batch is done")
    m = _member(session, b, employee_id)
    if "station_code" in body:
        code = body["station_code"]
        m.station_id = reads.station_id(session, plant_id, b.shop_id, str(code)) if code else None
    if "check_note" in body:
        m.check_note = body["check_note"]
    session.flush()
    return view(session, b)


def remove_member(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> None:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if b.status != "Cancelled":
        _editable(b)
    m = _member(session, b, employee_id)
    if len(members_of(session, b)) <= 1 and b.status != "Cancelled" and not not_started(session, b):
        raise conflict("conflict", "A batch needs at least one person. Cancel the batch instead.")
    m.deleted_at, m.deleted_by = now or utcnow(), _by(user)
    from app.modules.people.models import Employee

    emp = session.get(Employee, employee_id)
    # Issue 23: who left stays in the history; their attempts and scores stay too.
    _event(session, b, user, f"Removed {emp.emp_no} {emp.name}" if emp is not None else "Removed a person")
    session.flush()


def not_started(session: Session, b: Batch) -> bool:
    """Gap 7/8: Planned, no exam session, no marks, no checks, no scores and no results yet."""
    if b.status != "Planned":
        return False
    if session.scalar(sa.select(ExamSession.id).where(ExamSession.batch_id == b.id).limit(1)) is not None:
        return False
    if (
        session.scalar(
            sa.select(BatchTestScore.id)
            .join(BatchTest, BatchTest.id == BatchTestScore.batch_test_id)
            .where(BatchTest.batch_id == b.id)
            .limit(1)
        )
        is not None
    ):
        return False
    if session.scalar(sa.select(Result.id).where(Result.batch_id == b.id).limit(1)) is not None:
        return False
    marked = sa.or_(
        BatchMember.manual_pct.is_not(None),
        BatchMember.manual_pre_pct.is_not(None),
        BatchMember.manual_absent.is_(True),
        BatchMember.manual_pre_absent.is_(True),
        BatchMember.checks.is_not(None),
        BatchMember.pre_checks.is_not(None),
    )
    return session.scalar(sa.select(BatchMember.id).where(BatchMember.batch_id == b.id, marked).limit(1)) is None


def cancel_batch(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, reason: str
) -> dict[str, Any]:
    """Gap 7: any status before Done goes to Cancelled; open exam sessions close; the start hold is cleared."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if b.status in rl.CLOSED_STATUSES:
        raise conflict("conflict", f"The batch is already {rl.STATUS_TO_API[b.status]}")
    session.execute(
        sa.update(ExamSession).where(ExamSession.batch_id == b.id, ExamSession.status == "open").values(status="closed")
    )
    b.status = "Cancelled"
    b.hold_request_id, b.hold_status, b.hold_note = None, None, None
    _event(session, b, user, f"Cancelled: {reason.strip()}")
    session.flush()
    return view(session, b)


def delete_batch(session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID) -> None:
    """Gap 7: only a batch that has not started (no attendance, no scores). Child rows go by cascade."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if not not_started(session, b):
        raise conflict("conflict", "This batch has started (marks, a test or results). Cancel it instead.")
    session.delete(b)
    session.flush()


def move_absentees(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    start_on: date,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Everyone with no result after the test goes to a new batch of the same training."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if open_session(session, b) is not None:
        raise conflict("conflict", "Close the open test first")
    ld = load(session, b)
    absent = rl.absentees_of(ld.state, ld.t)
    if not absent:
        raise conflict("conflict", "Nobody is absent")
    now = now or utcnow()
    new = create_batch(
        session,
        user,
        plant_id,
        {
            "shop_id": str(b.shop_id),
            "training_id": str(b.training_id),
            "kind": b.kind,
            "employee_ids": absent,
            "start_on": start_on.isoformat(),
            "shift": b.shift,
            "venue": b.venue,
            "evaluator_id": str(b.evaluator_id) if b.evaluator_id else None,
            "from_batch_id": str(b.id),
            "focus": list(b.focus or []),
            "retest_scope": b.retest_scope,
            "retrain_round": b.retrain_round,
        },
        check_people=False,
    )
    for m in ld.members:
        if str(m.employee_id) in absent:
            m.moved_to_batch_id, m.moved_at = uuid.UUID(new["id"]), now
    _event(session, b, user, f"{len(absent)} {'absentee' if len(absent) == 1 else 'absentees'} moved to a new batch")
    session.flush()
    nb = get_batch_row(session, plant_id, uuid.UUID(new["id"]))
    return view(session, nb)


# ---------------------------------------------------------------- schedule and tests
def set_plan(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, body: Mapping[str, Any]
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    _editable(b)
    tr = reads.load_training(session, plant_id, b.training_id)
    days = int(body["days"])
    plan = {str(k): [int(d) for d in v] for k, v in (body.get("plan") or {}).items()}
    offsets = [int(o) for o in body["offsets"]] if body.get("offsets") is not None else None
    _validate_plan(tr.rules, days, plan, offsets, list(b.focus or []), bool(b.retrain_round))
    # A held test keeps its date: its day number follows the new schedule (RT-07h).
    tests = tests_rows(session, b)
    old_dates = {x.id: rl.batch_day(b.start_on, x.day_no, b.day_offsets) for x in tests if x.held_at is not None}
    b.days, b.plan, b.day_offsets = days, plan, offsets
    for x in tests:
        if x.id in old_dates:
            d = old_dates[x.id]
            x.day_no = next((n for n in range(1, days + 1) if rl.batch_day(b.start_on, n, offsets) == d), x.day_no)
        elif x.day_no > days:
            x.day_no = days
    _event(session, b, user, f"Schedule set: {days} day{'s' if days != 1 else ''}")
    session.flush()
    return view(session, b)


def set_tests(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, body: Mapping[str, Any]
) -> dict[str, Any]:
    """Tests already held stay as they were; the rest can change until the batch is sent for approval."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if b.status in ("Approval", "Done"):
        raise conflict("batch-not-editable", "The batch was sent for approval")
    tr = reads.load_training(session, plant_id, b.training_id)
    if tr.rules.no_eval and body["tests"]:
        raise conflict(
            "no-evaluation", "This training has no evaluation, so it has no tests. Only Teach and attendance."
        )
    rows = tests_rows(session, b)
    held = {x.test_key: x for x in rows if x.held_at is not None}
    want = [
        rl.TestDef(str(x["test_key"]), str(x["name"]), tuple(x.get("topics") or []), int(x["day"]))
        for x in body["tests"]
    ]
    kept = [
        rl.TestDef(k, h.name, tuple(h.topics or []), next((w.day for w in want if w.key == k), h.day_no))
        for k, h in held.items()
    ]
    rest = [w for w in want if w.key not in held]
    _validate_tests(tr.rules, b, [*kept, *rest], set(held))
    for x in rows:
        if x.held_at is None:
            session.delete(x)
        else:
            x.seq = -x.seq  # free the (batch, seq) slots before renumbering
    session.flush()
    for i, k in enumerate(kept):
        h = held[k.key]
        h.seq, h.day_no = i + 1, k.day
    session.flush()
    for i, nt in enumerate(rest, start=len(kept) + 1):
        session.add(
            BatchTest(
                id=uuid.uuid4(),
                plant_id=plant_id,
                batch_id=b.id,
                test_key=nt.key,
                seq=i,
                name=nt.name,
                topics=list(nt.topics),
                day_no=nt.day,
                created_by=_by(user),
            )
        )
    b.final_by = str(body["final_by"])
    by = "the average" if b.final_by == "average" else "the final test"
    _event(session, b, user, f"Tests set: {len(kept) + len(rest)} test(s), passed by {by}")
    session.flush()
    return view(session, b)


def set_delivered(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, topics: Sequence[str]
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _not_held(b)
    if b.status in ("Approval", "Done"):
        raise conflict("batch-not-editable", "The batch was sent for approval")
    tr = reads.load_training(session, plant_id, b.training_id)
    allowed = list(b.focus or []) or tr.rules.titles
    bad = [t for t in topics if t not in allowed]
    if bad:
        raise invalid(
            "Unknown sub-topics", [{"field": "topics", "message": f"{t} is not taught in this batch"} for t in bad]
        )
    b.delivered = [t for t in allowed if t in topics]
    _event(session, b, user, f"Taught: {', '.join(b.delivered) if b.delivered else 'nothing yet'}")
    session.flush()
    return view(session, b)


def change_status(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, to: str, note: str | None
) -> dict[str, Any]:
    """training = pre-test entered by hand; test_open = station / OK-NG checks started; scoring = marks entered."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _not_held(b)
    if open_session(session, b) is not None:
        raise conflict("conflict", "Close the open test first")
    ld = load(session, b)
    if to == "training":
        if not (rl.pre_pending(ld.state, ld.t) or b.status == "Pre-test open"):
            raise conflict("conflict", "There is no pre-test to end")
        b.status, what = "Training", "Pre-test entered"
    elif to == "test_open":
        if b.status not in ("Planned", "Training"):
            raise conflict("conflict", f"Cannot start the checks from {rl.STATUS_TO_API[b.status]}")
        missing = rl.untaught_for(ld.state, ld.t)
        if missing:
            raise conflict("topics-not-taught", f"Teach {', '.join(missing)} first")
        b.status, what = "Test open", "Checks started"
    elif to == "scoring":
        if b.status not in ("Planned", "Training", "Test open"):
            raise conflict("conflict", f"Cannot score from {rl.STATUS_TO_API[b.status]}")
        if rl.current_test(ld.state) is None:
            raise conflict("conflict", "Every test is saved")
        if rl.pre_pending(ld.state, ld.t):
            raise conflict("conflict", "The pre-test comes first")
        b.status, what = "Scoring", "Marks entered"
    else:
        raise invalid(f"Unknown status {to}")
    _event(session, b, user, what + (f": {note}" if note else ""))
    session.flush()
    return view(session, b)


# ---------------------------------------------------------------- forming needs approval (WF-16)
def request_start(session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID) -> dict[str, Any]:
    from app.modules.batches import approvals_port

    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, FORM_ROLES)
    if b.hold_status == "pending":
        raise conflict("request-waiting", "The batch already waits for approval")
    b.hold_status = "pending"  # the engine's batch handler clears it when the request is approved at once
    rid = approvals_port.submit_batch_start(session, b, user)
    if rid is None or b.hold_status is None:
        b.hold_request_id, b.hold_status, b.hold_note = None, None, None
        session.flush()
        return {"status": "done", "approval_request_id": str(rid) if rid else None, "resource_id": str(b.id)}
    b.hold_request_id, b.hold_status, b.hold_note = rid, "pending", None
    _event(session, b, user, "Sent for approval to start")
    session.flush()
    return {"status": "pending", "approval_request_id": str(rid), "resource_id": str(b.id)}


def on_start_decided(
    session: Session, plant_id: uuid.UUID, batch_ids: Iterable[uuid.UUID], approved: bool, note: str | None = None
) -> None:
    """Callback for the approvals engine (W2-3): approved = the batch can start; else it stays on hold with the note."""
    for bid in batch_ids:
        b = get_batch_row(session, plant_id, bid, lock=True)
        if approved:
            b.hold_request_id, b.hold_status, b.hold_note = None, None, None
            _event(session, b, None, "Approved: the batch can start")
        else:
            b.hold_status, b.hold_note = "returned", note
            _event(session, b, None, f"Sent back: {note or ''}")
    session.flush()


def on_start_withdrawn(session: Session, plant_id: uuid.UUID, batch_ids: Iterable[uuid.UUID]) -> None:
    """The sender pulled the start request back: the batch is not held any more and may be sent again."""
    for bid in batch_ids:
        b = get_batch_row(session, plant_id, bid, lock=True)
        b.hold_request_id, b.hold_status, b.hold_note = None, None, None
        _event(session, b, None, "Start request withdrawn")
    session.flush()


# ---------------------------------------------------------------- scores
def _scoring_open(b: Batch, phase: str) -> None:
    if b.status in ("Approval", "Done"):
        raise conflict("batch-not-editable", "The batch was sent for approval")
    if phase == "pre" and b.status not in ("Planned", "Pre-test open", "Training"):
        raise conflict("conflict", "The pre-test is over")


def _has_auto(session: Session, ld: Loaded, m: BatchMember) -> bool:
    return str(m.employee_id) in ld.state.attempts or bool(m.checks)


def set_manual_score(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    phase: str,
    pct: float | None,
) -> dict[str, Any]:
    """A typed score replaces the automatic one; -1 = absent; None clears. Marked changed over app scores."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _scoring_open(b, phase)
    ld = load(session, b)
    m = _member(session, b, employee_id)
    sat = ld.state.pre_attempts if phase == "pre" else ld.state.attempts
    if pct == -1 and str(employee_id) in sat:  # issue 38: a submitted test is never absent
        raise conflict("attempt-submitted", "Submitted the test, so cannot be absent")
    if phase == "pre":
        m.manual_pre_absent = pct == -1
        m.manual_pre_pct = None if pct is None or pct == -1 else Decimal(str(pct))
    else:
        if pct is not None and -1 < pct < 0:
            raise invalid("Score must be -1 (absent) or 0..100")
        m.manual_absent = pct == -1
        m.manual_pct = None if pct is None or pct == -1 else Decimal(str(pct))
        if pct is None:
            m.manual_subs = None
        m.score_edited = pct is not None and _has_auto(session, ld, m)
    session.flush()
    return view(session, b)


def set_manual_subtopic(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    title: str,
    pct: float,
) -> dict[str, Any]:
    """One sub-topic's marks; the trainee's result becomes the average of their judged sub-topics (missing = 0)."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _scoring_open(b, "test")
    ld = load(session, b)
    titles = rl.judged_topics_of(ld.state, ld.t, str(employee_id))
    if title not in titles:
        raise invalid(f"{title} is not judged for this person in this test")
    m = _member(session, b, employee_id)
    own = {**(m.manual_subs or {}), title: float(pct)}
    m.manual_subs = own
    m.manual_absent = False
    m.manual_pct = Decimal(rl.jround(sum(own.get(x, 0.0) for x in titles) / max(1, len(titles))))
    if _has_auto(session, ld, m):
        m.score_edited = True
    session.flush()
    return view(session, b)


def set_check(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    point_key: str,
    phase: str,
    value: str,
) -> dict[str, Any]:
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _scoring_open(b, phase)
    ld = load(session, b)
    if point_key not in {p.id for p in ld.state.points}:
        raise ProblemError(404, "not-found", "no such check point")
    m = _member(session, b, employee_id)
    if phase == "pre":
        m.pre_checks = {**(m.pre_checks or {}), point_key: value}
    else:
        m.checks = {**(m.checks or {}), point_key: value}
    session.flush()
    return view(session, b)


def import_scores(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    table: Sequence[Sequence[Any]],
    phase: str,
) -> dict[str, Any]:
    """Score sheet upload: checked first; applied only when it has no errors."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    _scoring_open(b, phase)
    ld = load(session, b)
    ids = [m.employee_id for m in ld.members]
    by_no = reads.emp_ids_by_no(session, plant_id, ids)
    # Also resolve IDs of people outside the batch, so "not in this batch" is told apart from "unknown".
    import_nos = [str(r[0]).strip().upper() for r in table[1:] if r and r[0] is not None]
    if import_nos:
        rows = session.execute(
            sa.select(reads.employee_t.c.emp_no, reads.employee_t.c.id).where(
                reads.employee_t.c.plant_id == plant_id,
                reads.employee_t.c.emp_no.in_(import_nos),
                reads.employee_t.c.deleted_at.is_(None),
            )
        ).all()
        by_no = {**{str(n).upper(): str(i) for n, i in rows}, **by_no}
    pre = phase == "pre"
    judged = [] if pre else rl.judged_topics_of(ld.state, ld.t)
    chk = rl.check_score_file(table, by_no, set(ld.state.members), judged, pre)
    applied = 0
    if not chk.errors:
        for row in chk.rows:
            m = next(x for x in ld.members if str(x.employee_id) == row.employee_id)
            if pre:
                m.manual_pre_absent = row.absent
                m.manual_pre_pct = None if row.absent else Decimal(str(row.values[0]))
            elif row.absent:
                m.manual_absent, m.manual_pct, m.manual_subs = True, None, None
            elif chk.topics:
                subs = dict(zip(chk.topics, row.values, strict=False))
                m.manual_subs = subs
                m.manual_absent = False
                m.manual_pct = Decimal(rl.jround(sum(subs.values()) / max(1, len(subs))))
            else:
                m.manual_absent, m.manual_pct = False, Decimal(str(row.values[0]))
            applied += 1
        _event(session, b, user, f"{'Pre-test' if pre else 'Test'} scores imported ({applied} rows)")
        session.flush()
    return {"phase": phase, "rows": len(chk.rows), "applied": applied, "errors": chk.errors, "batch": view(session, b)}


def save_test(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, *, now: datetime | None = None
) -> dict[str, Any]:
    """Saves the current test: every member's score, no result = absent = 0. Next planned test, or scoring."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    if not _save_current(session, b, user, now or utcnow()):
        raise conflict("conflict", "Every test is saved")
    session.flush()
    return view(session, b)


def _save_current(session: Session, b: Batch, user: CurrentUser | None, now: datetime) -> bool:
    """Returns False when there was no test to save."""
    if open_session(session, b) is not None:
        raise conflict("conflict", "Close the open test first")
    if b.status != "Scoring":
        raise conflict("conflict", "The test is not closed yet")
    ld = load(session, b)
    cur_def = rl.current_test(ld.state)
    cur = ld.current()
    if cur_def is None or cur is None:
        return False
    rows = {e: rl.test_row_of(ld.state, ld.t, e) for e in ld.state.members}
    for e, r in rows.items():
        session.add(
            BatchTestScore(
                id=uuid.uuid4(),
                plant_id=b.plant_id,
                batch_test_id=cur.id,
                employee_id=uuid.UUID(e),
                pct=Decimal(str(r.pct)),
                subs=r.subs,
                absent=r.absent,
                edited=r.edited,
                created_by=_by(user),
            )
        )
    cur.held_at, cur.share_mode, cur.limit_min = now, b.share_mode, b.limit_min
    for m in ld.members:
        m.manual_pct, m.manual_absent, m.manual_subs, m.checks, m.score_edited = None, False, None, None, False
    after = replace(ld.state, taken=[*ld.state.taken, rl.Taken(cur_def.key, cur_def.name, cur_def.topics, now, rows)])
    nxt = rl.current_test(after)
    b.status = "Training" if nxt is not None else "Scoring"
    b.limit_min = None
    absent = sum(1 for r in rows.values() if r.absent)
    _event(session, b, user, f"{cur.name} saved" + (f" ({absent} absent, counted 0)" if absent else ""))
    session.flush()
    return True


def retest(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_ids: Sequence[str],
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Some people sit the current test again: their attempt and typed marks go to history; the test reopens."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    if b.status not in ("Scoring", "Approval"):
        raise conflict("conflict", "A retest follows a closed test")
    ld = load(session, b)
    cur = ld.current()
    if cur is None:
        raise conflict("conflict", "Every test is saved: form a re-training batch instead")
    now = now or utcnow()
    ids = {uuid.UUID(str(e)) for e in employee_ids}
    for e in ids:
        m = _member(session, b, e)
        m.manual_pct, m.manual_absent, m.manual_subs, m.checks, m.score_edited = None, False, None, None, False
    session.execute(
        sa.update(Attempt)
        .where(
            Attempt.batch_id == b.id,
            Attempt.batch_test_id == cur.id,
            Attempt.employee_id.in_(list(ids)),
            Attempt.superseded_at.is_(None),
        )
        .values(superseded_at=now)
    )
    session.execute(sa.delete(ResultApprovalStep).where(ResultApprovalStep.batch_id == b.id))
    # Paper / screen: the evaluator types the new marks. Devices / desk: a new exam session is opened for them.
    b.status = "Scoring" if b.share_mode in rl.MANUAL_MODES else "Training"
    _event(session, b, user, f"Retest for {len(ids)} {'person' if len(ids) == 1 else 'people'}")
    session.flush()
    return view(session, b)


# ---------------------------------------------------------------- result approvals
def steps_of(session: Session, b: Batch) -> list[ResultApprovalStep]:
    c = _LIST_CACHE.get()
    if c is not None and ("st", b.id) in c:
        return list(c[("st", b.id)])
    return list(
        session.scalars(
            sa.select(ResultApprovalStep).where(ResultApprovalStep.batch_id == b.id).order_by(ResultApprovalStep.seq)
        )
    )


def _chain(session: Session, rows: Sequence[ResultApprovalStep]) -> list[rl.Step]:
    codes = reads.role_codes(session, [r.role_id for r in rows])
    return [
        rl.Step(
            role=codes.get(r.role_id, ""),
            status=r.status,
            for_ids=tuple(r.for_people or []),
            need=r.need,
            signed=list(r.signed or []),
            with_roles=tuple(r.with_roles or []),
            signed_roles=list(r.signed_roles or []),
            due=r.due,
            due_at=r.due_at,
            by=str(r.acted_by) if r.acted_by else None,
            at=r.acted_at,
            note=r.note,
            late=r.late,
        )
        for r in rows
    ]


def _store_chain(session: Session, b: Batch, rows: Sequence[ResultApprovalStep], chain: Sequence[rl.Step]) -> None:
    ids = reads.role_ids(session, b.plant_id, [s.role for s in chain])
    for r, s in zip(rows, chain, strict=True):
        r.role_id = ids.get(s.role, r.role_id)
        r.status, r.for_people, r.need, r.signed = s.status, list(s.for_ids) or None, s.need, list(s.signed) or None
        r.signed_roles, r.due_at, r.late, r.note = list(s.signed_roles) or None, s.due_at, s.late, s.note
        r.acted_by = _uid(s.by) if s.by and s.by != "System" else None
        r.acted_at = s.at


def send_results(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID, *, now: datetime | None = None
) -> dict[str, Any]:
    """The last test is saved first; with tests still to give nothing is sent. No workflow = final at once."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    may_run(session, user, b, CONDUCT_ROLES)
    now = now or utcnow()
    if b.status in ("Approval", "Done"):
        raise conflict("conflict", "The results were already sent")
    if b.status != "Scoring":
        raise conflict("conflict", "Close the test and enter the marks first")
    ld = load(session, b)
    if rl.current_test(ld.state) is not None:
        pending = [e for e in ld.state.members if (sc := rl.score_of(ld.state, ld.t, e)) is not None and sc.pending]
        if pending:
            raise conflict("conflict", f"{len(pending)} written answer sheet(s) still to mark")
        _save_current(session, b, user, now)
        ld = load(session, b)
    left = rl.current_test(ld.state)
    if left is not None:
        raise conflict("tests-remaining", f"{left.name} is still to give")
    scores = [sc for e in ld.state.members if (sc := rl.final_score_of(ld.state, ld.t, e)) is not None]
    flow_roles = [fs.role for fs in ld.t.flow.steps] if ld.t.flow else []
    chain = rl.build_chain(ld.t, scores, reads.holders(session, plant_id, b.shop_id, flow_roles), now)
    if not chain:
        msg = (
            "Auto-approved: the training has no result workflow"
            if not ld.t.has_result_flow
            else "Results final (no approval step applies)"
        )
        _finalise(session, b, ld, user, now, msg)
        return view(session, b)
    ids = reads.role_ids(session, plant_id, [s.role for s in chain])
    missing = sorted({s.role for s in chain if s.role not in ids})
    if missing:
        raise conflict("conflict", f"Role not set up in this plant: {', '.join(missing)}")
    for i, st in enumerate(chain, start=1):
        session.add(
            ResultApprovalStep(
                id=uuid.uuid4(),
                plant_id=plant_id,
                batch_id=b.id,
                seq=i,
                role_id=ids[st.role],
                status=st.status,
                for_people=list(st.for_ids) or None,
                need=st.need,
                with_roles=list(st.with_roles) or None,
                due=dict(st.due) if st.due else None,
                due_at=st.due_at,
                created_by=_by(user),
            )
        )
    b.status = "Approval"
    _event(session, b, user, "Sent for approval")
    session.flush()
    return view(session, b)


def _finalise(session: Session, b: Batch, ld: Loaded, user: CurrentUser | None, now: datetime, what: str) -> None:
    """Results go to the profiles; the roles the workflow names are told."""
    b.status = "Done"
    past = past_results(session, b.plant_id, [m.employee_id for m in ld.members])
    ld.state.status = "Done"
    for r in rl.results_from(ld.state, ld.t, past):
        res = Result(
            id=uuid.uuid4(),
            plant_id=b.plant_id,
            employee_id=uuid.UUID(r.employee_id),
            shop_id=b.shop_id,
            training_id=b.training_id,
            batch_id=b.id,
            result_on=b.start_on,
            kind=b.kind,
            pct=Decimal(str(r.pct)),
            passed=r.passed,
            pre_pct=Decimal(str(r.pre_pct)) if r.pre_pct is not None else None,
            subs=r.subs,
            attempts=r.attempts,
            decision=r.decision,
            retrain=r.retrain,
            created_by=_by(user),
        )
        session.add(res)
        session.flush()
        for o in r.reward_ids:
            session.add(
                ResultReward(
                    id=uuid.uuid4(),
                    plant_id=b.plant_id,
                    result_id=res.id,
                    outcome_id=uuid.UUID(o),
                    created_by=_by(user),
                )
            )
    _event(session, b, user, what)
    told = rl.informed_roles(ld.t.flow)
    if told:
        from app.modules.inbox import service as inbox  # late import: inbox reads batches through approvals.org

        inbox.notify_roles(
            session, b.plant_id, b.shop_id, list(told), f"{b.name}: results are final", f"/batches/{b.id}", what
        )
        _event(session, b, None, f"Told {', '.join(told)}: results are final")
    session.flush()


def approve_results(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    note: str | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """x-roles central, @step_holder: sign the pending step; the last step makes the results final."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    plant_of(user, plant_id)
    if b.status != "Approval":
        raise conflict("conflict", "Nothing waits for approval")
    rows = steps_of(session, b)
    chain = _chain(session, rows)
    i = rl.current_step(chain)
    if i is None:
        raise conflict("conflict", "Nothing waits for approval")
    step_roles = (chain[i].role, *chain[i].with_roles, CENTRAL)
    held = authorize(session, user, plant_id, roles=step_roles, shop_id=b.shop_id)
    if not rl.can_approve(chain, held, user.user_id):
        raise forbidden("not the holder of this step (or already signed)")
    now = now or utcnow()
    out = rl.approve_step(chain, held, user.user_id, now, note)
    _store_chain(session, b, rows, chain)
    if out == "done":
        _finalise(session, b, load(session, b), user, now, "Approved: results are final")
    else:
        _event(session, b, user, "Signed" if out == "signed" else "Approved")
    session.flush()
    return view(session, b)


def order_second_test(session: Session, user: CurrentUser, plant_id: uuid.UUID, batch_id: uuid.UUID) -> dict[str, Any]:
    """Second tests in the same batch are no longer held (24 Dec): a retest follows re-training."""
    b = get_batch_row(session, plant_id, batch_id)
    plant_of(user, plant_id)
    authorize(session, user, plant_id, roles=(CENTRAL, *_pending_roles(session, b)), shop_id=b.shop_id)
    raise conflict("conflict", "A second test is not held in the same batch: form a re-training batch")


def _pending_roles(session: Session, b: Batch) -> list[str]:
    chain = _chain(session, steps_of(session, b))
    i = rl.current_step(chain)
    return [chain[i].role, *chain[i].with_roles] if i is not None else []


def decide(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    choice: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Out of attempts: the deciding role records its choice for one trainee."""
    b = get_batch_row(session, plant_id, batch_id, lock=True)
    plant_of(user, plant_id)
    authorize(session, user, plant_id, roles=(*DECIDE_ROLES, *_pending_roles(session, b)), shop_id=b.shop_id)
    tr = reads.load_training(session, plant_id, b.training_id)
    role = tr.rules.flow.on_fail.decide_role if tr.rules.flow else None
    m = _member(session, b, employee_id)
    m.decision_choice, m.decision_role_id = (
        choice,
        (reads.role_ids(session, plant_id, [role]).get(role) if role else None),
    )
    m.decision_by, m.decision_at = _by(user), now or utcnow()
    if b.status == "Done":
        session.execute(
            sa.update(Result).where(Result.batch_id == b.id, Result.employee_id == employee_id).values(decision=choice)
        )
    _event(session, b, user, f"{role} decided: {choice}")
    session.flush()
    return view(session, b)


def run_result_deadlines(session: Session, plant_id: uuid.UUID, *, now: datetime | None = None) -> int:
    """Job batch-deadlines: a pending step past its time is approved by System, passed on, or reminded once."""
    now = now or utcnow()
    n = 0
    late = session.scalars(
        sa.select(Batch)
        .join(ResultApprovalStep, ResultApprovalStep.batch_id == Batch.id)
        .where(
            Batch.plant_id == plant_id,
            Batch.status == "Approval",
            ResultApprovalStep.status == "pending",
            ResultApprovalStep.late.is_(False),
            ResultApprovalStep.due_at < now,
        )
        .with_for_update(of=Batch)
    ).all()
    for b in late:
        rows = steps_of(session, b)
        chain = _chain(session, rows)
        res = rl.late_step_action(chain, now)
        if res is None:
            continue
        what, to = res
        if to is not None and to not in reads.role_ids(session, plant_id, [to]):
            continue
        _store_chain(session, b, rows, chain)
        n += 1
        if what == "done":
            _finalise(
                session,
                b,
                load(session, b),
                None,
                now,
                "Step approved automatically (past its time limit): results are final",
            )
        else:
            _event(
                session,
                b,
                None,
                {
                    "auto": "Step approved automatically (past its time limit)",
                    "escalate": f"Past its time limit: passed to {to}",
                    "remind": "Past its time limit: reminded",
                }[what],
            )
    session.flush()
    return n


# ---------------------------------------------------------------- results and due lists
def list_results(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, q: Mapping[str, Any], cursor: str | None, limit: int
) -> dict[str, Any]:
    plant_of(user, plant_id)
    stmt = sa.select(Result).where(Result.plant_id == plant_id)
    if is_trainee(user):
        stmt = stmt.where(Result.employee_id == uuid.UUID(user.user_id))
    elif q.get("employee_id"):
        stmt = stmt.where(Result.employee_id == q["employee_id"])
    for k, col in (("shop_id", Result.shop_id), ("training_id", Result.training_id), ("batch_id", Result.batch_id)):
        if q.get(k):
            stmt = stmt.where(col == q[k])
    rows, page = paginate(session, stmt, sort_col=Result.created_at, id_col=Result.id, cursor=cursor, limit=limit)
    rewards: dict[uuid.UUID, list[str]] = {}
    if rows:
        for rr in session.scalars(sa.select(ResultReward).where(ResultReward.result_id.in_([r.id for r in rows]))):
            rewards.setdefault(rr.result_id, []).append(str(rr.outcome_id))
    data = [
        {
            "id": str(r.id),
            "plant_id": str(r.plant_id),
            "employee_id": str(r.employee_id),
            "shop_id": str(r.shop_id),
            "training_id": str(r.training_id),
            "batch_id": str(r.batch_id) if r.batch_id else None,
            "run_id": None,
            "date": r.result_on.isoformat(),
            "kind": r.kind,
            "pct": float(r.pct),
            "pass": r.passed,
            "pre_pct": _f(r.pre_pct),
            "subs": r.subs or {},
            "attempts": r.attempts,
            "reward_ids": rewards.get(r.id, []),
            "decision": r.decision,
            "retrain": r.retrain,
        }
        for r in rows
    ]
    return {"data": data, "page": page}


def page_list(items: Sequence[dict[str, Any]], cursor: str | None, limit: int) -> dict[str, Any]:
    """Paging for computed lists: the cursor is an opaque offset."""
    start = 0
    if cursor:
        try:
            start = int(json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))["o"])
        except (ValueError, KeyError, TypeError, binascii.Error) as exc:
            raise ProblemError(400, "bad-request", "cursor is not valid") from exc
    limit = max(1, min(limit, 200))
    chunk = list(items[start : start + limit])
    more = start + limit < len(items)
    nxt = base64.urlsafe_b64encode(json.dumps({"o": start + limit}).encode()).decode().rstrip("=") if more else None
    return {"data": chunk, "page": {"next_cursor": nxt, "has_more": more}}


def _open_pairs(session: Session, plant_id: uuid.UUID) -> set[tuple[str, str]]:
    rows = session.execute(
        sa.select(BatchMember.employee_id, Batch.training_id)
        .join(Batch, Batch.id == BatchMember.batch_id)
        .where(
            Batch.plant_id == plant_id,
            Batch.status.not_in(rl.CLOSED_STATUSES),
            BatchMember.deleted_at.is_(None),
            BatchMember.moved_to_batch_id.is_(None),
        )
    ).all()
    return {(str(e), str(t)) for e, t in rows}


def _trainings(session: Session, plant_id: uuid.UUID, ids: Iterable[str]) -> dict[str, rl.Training]:
    out: dict[str, rl.Training] = {}
    for tid in set(ids):
        try:
            out[tid] = reads.load_training(session, plant_id, uuid.UUID(tid)).rules
        except ProblemError:
            continue
    return out


def retrain_due(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, shop_id: uuid.UUID | None
) -> list[rl.RetrainDue]:
    staff_plant(user, plant_id)
    past = past_results(session, plant_id, shop_id=shop_id)
    trs = _trainings(session, plant_id, {r.training_id for r in past if not r.passed})
    return rl.retrain_due_of(past, trs, _open_pairs(session, plant_id))


def retrain_due_view(d: rl.RetrainDue) -> dict[str, Any]:
    return {
        "training_id": d.training_id,
        "employee_id": d.employee_id,
        "focus": d.focus,
        "retest": d.retest,
        "round": d.round,
        "last": d.last,
        "decide_role_code": d.decide_role,
        "date": d.on.isoformat(),
    }


def form_retrain(session: Session, user: CurrentUser, plant_id: uuid.UUID, body: Mapping[str, Any]) -> dict[str, Any]:
    """POST /retrain-batches: a re-training batch for some people who are due, with their focus and retests."""
    shop_id = uuid.UUID(str(body["shop_id"]))
    authorize(session, user, plant_id, roles=FORM_ROLES, shop_id=shop_id)
    tid = str(body["training_id"])
    want = {str(e) for e in body["employee_ids"]}
    due = [d for d in retrain_due(session, user, plant_id, shop_id) if d.training_id == tid and d.employee_id in want]
    missing = sorted(want - {d.employee_id for d in due})
    if missing:
        raise invalid(
            "Some people are not due for re-training",
            [{"field": f"employee_ids[{e}]", "message": "not due"} for e in missing],
        )
    tr = reads.load_training(session, plant_id, uuid.UUID(tid))
    plan = rl.retrain_plan(tr.rules, due)
    last = session.scalars(
        sa.select(Batch).where(Batch.training_id == tr.rules.id).order_by(Batch.created_at.desc())
    ).first()
    name = f"{tr.rules.name} Â· re-training" + (f": {', '.join(plan.focus)}" if plan.focus else "")
    return create_batch(
        session,
        user,
        plant_id,
        {
            "shop_id": str(shop_id),
            "training_id": tid,
            "kind": "new",
            "name": name,
            "employee_ids": sorted(want),
            "start_on": str(body["start_on"]),
            "shift": last.shift if last else "A",
            "venue": last.venue if last else "",
            "focus": plan.focus,
            "retest_scope": plan.retest_scope,
            "retest_only": plan.retest_only,
            "retrain_round": plan.round,
            "days": plan.days,
            "tests": [{"test_key": "retest", "name": "Retest", "topics": [], "day": 1}],
            "final_by": "final",
        },
        check_people=False,
    )


def waiting_lists(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    training_id: uuid.UUID | None,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    """Per training of the shop: who is waiting (eligible, not in a batch) and who is not, with a reason."""
    staff_plant(user, plant_id)
    today = today or utcnow().date()
    tids = [training_id] if training_id else reads.live_trainings(session, plant_id, shop_id)
    out = []
    for tid in tids:
        try:
            tr = reads.load_training(session, plant_id, tid)
        except ProblemError:
            continue
        if tr.rules.closed or tr.rules.refresher_for:
            continue
        people = reads.shop_employees(session, plant_id, shop_id or tr.shop_id)
        past = past_results(session, plant_id, [p.id for p in people])
        ovs = reads.overrides(session, [p.id for p in people], tid)
        ok, no = [], []
        for p in people:
            why = not_eligible_reason(session, plant_id, tr.shop_id, tr, p, "new", today, past, ovs.get(p.id))
            if why is None:
                ok.append(str(p.id))
            else:
                no.append({"employee_id": str(p.id), "reason": why})
        out.append({"training_id": str(tid), "employee_ids": ok, "not_eligible": no})
    return out


# ---------------------------------------------------------------- standing (getEmployeeStanding, W2-8)
def standing(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, employee_id: uuid.UUID, *, today: date | None = None
) -> dict[str, Any]:
    """Where a person stands on each training of their pathway (evaluation.ts stateOf / rewardsHeld).

    Trainings: the live pathway's items of their shop and category, plus any training they have a result of.
    States: done_elsewhere / skipped (override), in_batch (open batch of the training or its refresher training),
    retrain (marked, not passed since), failed, refresher_due (due within 45 days or overdue), passed, pending.
    shortcut: repeat-test series (in_series), expiry plans and de-skilling (de_skilled) are not computed yet;
    a series counts by its latest result. Add them with the series rules of evaluation.ts seriesOf.
    """
    plant_of(user, plant_id)
    if is_trainee(user) and user.user_id != str(employee_id):
        raise forbidden("a trainee reads only their own standing")
    if not is_trainee(user):
        staff_plant(user, plant_id)
    emp = reads.employees(session, plant_id, [employee_id]).get(employee_id)
    if emp is None:
        raise ProblemError(404, "not-found", "employee not found in this plant")
    today = today or utcnow().date()
    from app.modules.pathways import service as pathways  # late import: pathways reads batches via approvals.org

    j = pathways.journey_of(session, plant_id, employee_id)
    past = [r for r in past_results(session, plant_id, [employee_id])]
    every = _trainings(session, plant_id, {r.training_id for r in past} | set(j.items if j else ()))
    main_of = {tid: t.refresher_for or tid for tid, t in every.items()}
    refresher_of = {t.refresher_for: tid for tid, t in every.items() if t.refresher_for}
    order = list(dict.fromkeys([*(j.items if j else ()), *(main_of.get(r.training_id, r.training_id) for r in past)]))
    open_pairs = {t for e, t in _open_pairs(session, plant_id) if e == str(employee_id)}
    ovs = {
        str(r.training_id): r.status
        for r in session.execute(
            sa.select(reads.override_t.c.training_id, reads.override_t.c.status).where(
                reads.override_t.c.employee_id == employee_id, reads.override_t.c.deleted_at.is_(None)
            )
        )
    }
    retrains = {
        str(t): at.date()
        for t, at in session.execute(
            sa.text("SELECT training_id, created_at FROM employee_retrain WHERE employee_id = :e"), {"e": employee_id}
        )
    }
    soon = today + timedelta(days=rl.DUE_SOON_DAYS)
    rows: list[dict[str, Any]] = []
    for tid in order:
        t = every.get(tid)
        if t is None or t.refresher_for:
            continue
        rs = sorted((r for r in past if main_of.get(r.training_id, r.training_id) == tid), key=lambda r: r.on)
        last = rs[-1] if rs else None
        last_id = None
        if last is not None:
            last_id = session.scalar(
                sa.select(Result.id)
                .where(Result.employee_id == employee_id, Result.training_id == uuid.UUID(last.training_id))
                .order_by(Result.result_on.desc(), Result.created_at.desc())
                .limit(1)
            )
        row: dict[str, Any] = {"training_id": tid, "last_result_id": last_id, "due_on": None, "reason": None}
        passes = [r for r in rs if r.passed]
        ref = refresher_of.get(tid)
        if tid in ovs:
            row["state"] = "done_elsewhere" if ovs[tid] == "done" else "skipped"
        elif tid in open_pairs or (ref is not None and ref in open_pairs):
            row["state"] = "in_batch"
        elif tid in retrains and not any(r.on >= retrains[tid] for r in passes):
            row["state"], row["reason"] = "retrain", "Marked for re-training"
        elif last is None:
            row["state"] = "pending"
        elif not last.passed:
            row["state"] = "failed"
            row["reason"] = "Failed the refresher" if last.training_id != tid or last.kind == "refresher" else None
        else:
            due = rl.refresher_due_on(t, passes[-1].on)
            row["due_on"] = due
            row["state"] = "refresher_due" if due is not None and due <= soon else "passed"
        rows.append(row)
    # Rewards of passed results of the trainings still held (the training itself or its refresher training).
    held = {r["training_id"] for r in rows if r["state"] in ("passed", "refresher_due", "in_batch")}
    held_ids = [uuid.UUID(t) for t, m in main_of.items() if m in held]
    rewards = (
        session.scalars(
            sa.select(ResultReward.outcome_id)
            .join(Result, Result.id == ResultReward.result_id)
            .where(Result.employee_id == employee_id, Result.passed.is_(True), Result.training_id.in_(held_ids))
        ).all()
        if held_ids
        else []
    )
    return {"employee_id": employee_id, "trainings": rows, "rewards_held": list(dict.fromkeys(rewards))}


def refreshers_due(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    until: date | None,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    """Refreshers due by `until` (default: the next 45 days) or overdue, grouped by the batch people passed in.

    shortcut: qualification expiry plans and de-skilling (RF-19) are not computed here yet; W2-2 levels own the
    reward side. Only the refresher period of the main training is used.
    """
    staff_plant(user, plant_id)
    today = today or utcnow().date()
    limit = until or today + timedelta(days=rl.DUE_SOON_DAYS)
    past = past_results(session, plant_id, shop_id=shop_id)
    trs = _trainings(session, plant_id, {r.training_id for r in past})
    open_pairs = _open_pairs(session, plant_id)
    refresher_of = {t.refresher_for: t for t in trs.values() if t.refresher_for}
    retrain = {(d.employee_id, d.training_id) for d in rl.retrain_due_of(past, trs, open_pairs)}
    groups: dict[str, dict[str, Any]] = {}
    people = {r.employee_id for r in past}
    for e in sorted(people):
        mains = {
            trs[r.training_id].refresher_for or r.training_id
            for r in past
            if r.employee_id == e and r.training_id in trs
        }
        for tid in sorted(mains):
            t = trs.get(tid)
            if t is None or t.closed or t.refresher_for:
                continue
            ref = refresher_of.get(tid)
            if (e, tid) in open_pairs or (ref and (e, ref.id) in open_pairs) or (e, tid) in retrain:
                continue
            passes = sorted(
                (
                    r
                    for r in past
                    if r.employee_id == e and r.passed and (r.training_id == tid or (ref and r.training_id == ref.id))
                ),
                key=lambda r: r.on,
            )
            if not passes:
                continue
            last = passes[-1]
            due = rl.refresher_due_on(t, last.on)
            if due is None or due > limit:
                continue
            key = last.batch_id or f"t:{tid}"
            g = groups.setdefault(
                key,
                {
                    "group_key": key,
                    "training_id": tid,
                    "from_batch_id": last.batch_id,
                    "name": t.name,
                    "due_on": due,
                    "employee_ids": [],
                    "start_on": last.on,
                    "refresher_id": ref.id if ref else None,
                    "ready": ref is not None,
                },
            )
            g["employee_ids"].append(e)
            g["due_on"] = min(g["due_on"], due)
    out = sorted(groups.values(), key=lambda g: g["due_on"])
    for g in out:
        g["due_on"], g["start_on"] = g["due_on"].isoformat(), g["start_on"].isoformat()
    return out
