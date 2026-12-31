"""Exam sessions (docs/api/exam-flow.md): open / close, server-held timer, drawn questions without the key,
idempotent answer saves ordered by client_seq, submit (user, time up, session closed), marks and results.

No FastAPI here. The server clock is the only clock: every response carries server_time and remaining_seconds.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.core import idempotency as idem
from app.core.errors import ProblemError
from app.modules.assessments import service as asvc
from app.modules.assessments.models import AssessmentRun, AssessmentSitting
from app.modules.batches import reads
from app.modules.batches import rules as rl
from app.modules.batches import service as bsvc
from app.modules.batches.models import Batch, BatchMember
from app.modules.exam import attempts as adb
from app.modules.exam.models import Attempt, AttemptAnswer, ExamCheckin, ExamSession
from app.modules.org.access import forbidden, is_trainee, plant_of
from app.modules.org.paging import paginate
from app.modules.papers.common import Actor

TIME_UP_TOLERANCE_S = 5


def utcnow() -> datetime:
    return datetime.now(UTC)


def _iso(v: datetime | None) -> str | None:
    return v.isoformat() if v is not None else None


# ---------------------------------------------------------------- views
def join_url(es: ExamSession) -> str | None:
    if es.share_mode != "devices":
        return None
    return f"/exam/join?plant_id={es.plant_id}&session_id={es.id}"


def session_view(session: Session, es: ExamSession, now: datetime) -> dict[str, Any]:
    paper = None
    if es.paper_version_id is not None:
        pv = session.execute(
            sa.select(reads.pv_t.c.paper_id, reads.pv_t.c.version).where(reads.pv_t.c.id == es.paper_version_id)
        ).first()
        if pv is not None:
            paper = {"paper_id": str(pv.paper_id), "version": pv.version}
    return {
        "id": str(es.id),
        "plant_id": str(es.plant_id),
        "context": {
            "kind": "batch" if es.batch_id else "assessment_run",
            "batch_id": str(es.batch_id) if es.batch_id else None,
            "run_id": str(es.run_id) if es.run_id else None,
            "test_key": es.test_key,
            "test_index": es.test_index,
            "phase": es.phase,
        },
        "share_mode": es.share_mode,
        "status": es.status,
        "limit_min": es.limit_min,
        "opened_at": _iso(es.opened_at),
        "closed_at": _iso(es.closed_at),
        "paper": paper,
        "join_url": join_url(es),
        "server_time": now.isoformat(),
        "started_at": _iso(es.started_at),
        "code": session_code(es.id),
        "evaluator_name": evaluator_name(session, es),
    }


def session_code(session_id: uuid.UUID) -> str:
    """The 4-digit test code under the QR (same rule as auth.service.test_code and the app's testCode())."""
    return f"{int(session_id.hex[-8:], 16) % 10000:04d}"


def evaluator_name(session: Session, es: ExamSession) -> str | None:
    """Who the trainee waits for: the batch's (or run's) named evaluator, else whoever opened the test."""
    who: uuid.UUID | None = None
    if es.batch_id is not None:
        b = session.get(Batch, es.batch_id)
        who = b.evaluator_id if b is not None else None
    elif es.run_id is not None:
        r = session.get(AssessmentRun, es.run_id)
        who = r.evaluator_id if r is not None else None
    who = who or es.created_by
    return reads.user_names(session, [who]).get(who) if who else None


def _question_view(q: rl.Question, image: str | None, paper: reads.PaperInfo | None = None) -> dict[str, Any]:
    """A drawn question WITHOUT its answer key (no `correct`, no OK/NG key, no model answer)."""
    return {
        "question_key": q.key,
        "type": q.type,
        "text": q.text,
        "options": list(q.options),
        "marks": q.marks,
        "subtopic": q.subtopic,
        "image_url": image,
        "audio_url": paper.audio.get(q.key) if paper else None,
        "option_images": list(paper.option_images.get(q.key, [])) if paper else [],
        "option_audio": list(paper.option_audio.get(q.key, [])) if paper else [],
    }


def _answer_view(a: AttemptAnswer) -> dict[str, Any]:
    return {
        "question_key": a.question_key,
        "choice": list(a.choice or []),
        "okng": a.okng,
        "text": a.answer_text,
        "client_seq": a.client_seq,
        "marks": float(a.marks) if a.marks is not None else None,
        "override": a.override,
    }


def attempt_view(
    paper: reads.PaperInfo | None, at: Attempt, answers: Mapping[str, AttemptAnswer], now: datetime
) -> dict[str, Any]:
    images = paper.images if paper else {}
    return {
        "id": str(at.id),
        "plant_id": str(at.plant_id),
        "session_id": str(at.session_id),
        "employee_id": str(at.employee_id),
        "status": "answering" if at.status == "Answering" else "submitted",
        "started_at": _iso(at.started_at),
        "deadline_at": _iso(at.deadline_at),
        "submitted_at": _iso(at.submitted_at),
        "submit_reason": at.submit_reason,
        "server_time": now.isoformat(),
        "remaining_seconds": rl.remaining_seconds(at.deadline_at, now) if at.status == "Answering" else 0,
        "questions": [_question_view(q, images.get(q.key), paper) for q in adb.questions_of(paper, at)],
        "answers": [_answer_view(a) for a in answers.values()],
    }


def _answered(a: AttemptAnswer) -> bool:
    return bool(a.choice) or bool(a.okng) or bool((a.answer_text or "").strip())


def receipt(at: Attempt, answers: Mapping[str, AttemptAnswer]) -> dict[str, Any]:
    return {
        "attempt_id": str(at.id),
        "status": "submitted",
        "submitted_at": _iso(at.submitted_at),
        "submit_reason": at.submit_reason,
        "answered": sum(1 for a in answers.values() if _answered(a)),
        "total": len(at.question_keys or []),
    }


# ---------------------------------------------------------------- loading and access
def get_session_row(session: Session, plant_id: uuid.UUID, session_id: uuid.UUID, *, lock: bool = False) -> ExamSession:
    stmt = sa.select(ExamSession).where(ExamSession.id == session_id, ExamSession.plant_id == plant_id)
    if lock:
        stmt = stmt.with_for_update()
    es = session.scalars(stmt).first()
    if es is None:
        raise ProblemError(404, "not-found", "exam session not found in this plant")
    return es


def _batch_of(session: Session, es: ExamSession) -> Batch:
    if es.batch_id is None:
        raise ProblemError(409, "conflict", "This session belongs to an assessment run, not a batch")
    return bsvc.get_batch_row(session, es.plant_id, es.batch_id)


# ---------------------------------------------------------------- assessment run sessions (W2-8)
def _assess_actor(user: CurrentUser, plant_id: uuid.UUID) -> Actor:
    try:
        uid: uuid.UUID | None = uuid.UUID(user.user_id)
    except ValueError:
        uid = None
    return Actor(plant_id=plant_id, user_id=uid, roles=frozenset(user.roles))


def _run_of(session: Session, es: ExamSession) -> AssessmentRun:
    if es.run_id is None:
        raise ProblemError(409, "conflict", "This session belongs to a batch")
    return asvc.get_run(session, es.plant_id, es.run_id)


def _sitting_of(session: Session, es: ExamSession, run: AssessmentRun) -> AssessmentSitting:
    sit = asvc.sitting(session, run, es.test_index if es.test_index is not None else -1)
    if sit is None:
        raise ProblemError(409, "conflict", "This test is not held in the app")
    return sit


def _staff_es(session: Session, user: CurrentUser, es: ExamSession) -> None:
    """Who runs the session: the batch's conductors, or the assessment run's evaluators."""
    if es.batch_id is not None:
        _staff(session, user, _batch_of(session, es))
        return
    plant_of(user, es.plant_id)
    asvc.may_evaluate(_assess_actor(user, es.plant_id), _run_of(session, es))


def _member_es(session: Session, es: ExamSession, employee_id: uuid.UUID) -> bool:
    if es.batch_id is not None:
        return _is_member(session, _batch_of(session, es), employee_id)
    return employee_id in asvc.members(session, _run_of(session, es))


def _actor_es(session: Session, user: CurrentUser, es: ExamSession, employee_id: uuid.UUID) -> None:
    """A trainee token acts only on its own attempt; staff act for anyone in the batch or run (desk mode)."""
    plant_of(user, es.plant_id)
    if is_trainee(user):
        if user.user_id != str(employee_id):
            raise forbidden("not your attempt")
        return
    _staff_es(session, user, es)


def open_run_session(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    run_id: uuid.UUID,
    share_mode: str,
    limit_min: int | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """openAssessmentSession: the assessments module opens its sitting (current test, live paper pinned, limit),
    and the exam engine holds it like a batch test (server timer, drawn questions, idempotent saves)."""
    now = now or utcnow()
    plant_of(user, plant_id)
    if session.scalar(sa.select(ExamSession.id).where(ExamSession.run_id == run_id, ExamSession.status == "open")):
        raise ProblemError(409, "conflict", "A test of this run is already open")
    sit = asvc.open_sitting(session, _assess_actor(user, plant_id), run_id, share_mode, limit_min)
    manual = share_mode in rl.MANUAL_MODES
    es = ExamSession(
        id=uuid.uuid4(),
        plant_id=plant_id,
        run_id=run_id,
        test_index=sit.test_index,
        phase="test",
        share_mode=share_mode,
        status="closed" if manual else "open",
        limit_min=sit.limit_min,
        opened_at=now,
        closed_at=now if manual else None,
        paper_version_id=sit.paper_version_id,
        created_by=bsvc._by(user),
    )
    session.add(es)
    if manual:
        sit.status = "closed"
    session.flush()
    return session_view(session, es, now)


def _question_marks(
    paper: reads.PaperInfo | None, at: Attempt, answers: Mapping[str, AttemptAnswer]
) -> list[tuple[str | None, float, float]]:
    out: list[tuple[str | None, float, float]] = []
    for q in adb.questions_of(paper, at):
        a = answers.get(q.key)
        m = rl.answer_marks(q, adb.to_answer(a) if a is not None else None)
        out.append((q.subtopic, m or 0.0, q.marks))
    return out


def _store_run_score(session: Session, es: ExamSession, at: Attempt, user_id: uuid.UUID | None) -> None:
    """A submitted run attempt with no written answer left to mark becomes the person's score for that test.
    A later change of marks updates that score until the results are sent."""
    if es.run_id is None or at.status != "Submitted" or at.superseded_at is not None:
        return
    run = _run_of(session, es)
    paper = _paper(session, es)
    answers = adb.answers_of(session, [at.id])[at.id]
    if adb.raw_score(paper, at, answers).pending:
        return
    subs = asvc.sitting_subs(session, run, _question_marks(paper, at, answers))
    test_index = es.test_index if es.test_index is not None else 0
    if not asvc.submit_sitting(session, run.id, at.employee_id, test_index, subs, user_id):
        asvc.update_sitting_score(session, run, at.employee_id, test_index, subs)


def _is_member(session: Session, b: Batch, employee_id: uuid.UUID) -> bool:
    return (
        session.scalar(
            sa.select(BatchMember.id).where(
                BatchMember.batch_id == b.id,
                BatchMember.employee_id == employee_id,
                BatchMember.deleted_at.is_(None),
                BatchMember.moved_to_batch_id.is_(None),
            )
        )
        is not None
    )


def _staff(session: Session, user: CurrentUser, b: Batch) -> None:
    bsvc.may_run(session, user, b, bsvc.CONDUCT_ROLES)


def _actor(session: Session, user: CurrentUser, b: Batch, employee_id: uuid.UUID) -> None:
    """A trainee token acts only on its own attempt; staff act for anyone in the batch (desk mode)."""
    plant_of(user, b.plant_id)
    if is_trainee(user):
        if user.user_id != str(employee_id):
            raise forbidden("not your attempt")
        return
    _staff(session, user, b)


def get_attempt_row(session: Session, es: ExamSession, attempt_id: uuid.UUID, *, lock: bool = False) -> Attempt:
    stmt = sa.select(Attempt).where(Attempt.id == attempt_id, Attempt.session_id == es.id)
    if lock:
        stmt = stmt.with_for_update()
    at = session.scalars(stmt).first()
    if at is None:
        raise ProblemError(404, "not-found", "attempt not found in this session")
    return at


def _paper(session: Session, es: ExamSession) -> reads.PaperInfo | None:
    return reads.paper_version(session, es.paper_version_id) if es.paper_version_id else None


# ---------------------------------------------------------------- open, read, close
def open_batch_session(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    share_mode: str,
    limit_min: int | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Step 1: open the pre-test or the current test. Pins the paper version on the batch the first time."""
    now = now or utcnow()
    b = bsvc.get_batch_row(session, plant_id, batch_id, lock=True)
    _staff(session, user, b)
    bsvc._not_held(b)
    if bsvc.open_session(session, b) is not None:
        raise ProblemError(409, "conflict", "A test of this batch is already open")
    if b.status not in ("Planned", "Training", "Test open"):
        raise ProblemError(409, "conflict", f"No test can open while the batch is {rl.STATUS_TO_API[b.status]}")
    ld = bsvc.load(session, b)
    if ld.t.no_eval:  # issue 24: no evaluation, no test (only Teach and attendance)
        raise ProblemError(409, "no-evaluation", "This training has no evaluation, so it has no test")
    pre = rl.pre_pending(ld.state, ld.t)
    if ld.t.needs_paper and ld.paper is None:
        raise ProblemError(409, "paper-missing", f"No live paper for {ld.t.name} yet: the test waits for it")
    cur = ld.current()
    if not pre:
        if cur is None:
            raise ProblemError(409, "conflict", "Every test of this batch is saved")
        missing = rl.untaught_for(ld.state, ld.t)
        if missing:
            raise ProblemError(409, "topics-not-taught", f"Teach {', '.join(missing)} first")
    if b.paper_version_id is None and ld.paper is not None:
        b.paper_version_id = ld.paper.version_id
    limit = min(rl.MAX_LIMIT_MIN, int(limit_min)) if limit_min and limit_min > 0 else None
    manual = share_mode in rl.MANUAL_MODES
    es = ExamSession(
        id=uuid.uuid4(),
        plant_id=plant_id,
        batch_id=b.id,
        batch_test_id=None if pre else cur.id if cur else None,
        test_key=None if pre else cur.test_key if cur else None,
        test_index=None if pre else cur.seq if cur else None,
        phase="pre" if pre else ("retest" if b.retrain_round else "test"),
        share_mode=share_mode,
        status="closed" if manual else "open",
        limit_min=limit,
        opened_at=now,
        closed_at=now if manual else None,
        paper_version_id=b.paper_version_id,
        created_by=bsvc._by(user),
    )
    session.add(es)
    b.share_mode, b.limit_min = share_mode, limit
    # Paper / screen: no answers in the app, the evaluator types the marks (the pre-test stays open for them).
    b.status = "Pre-test open" if pre else ("Scoring" if manual else "Test open")
    name = "Pre-test" if pre else (cur.name if cur else "Test")
    where = {"paper": " on paper", "screen": " on the screen"}.get(share_mode, "")
    bsvc._event(session, b, user, f"{name} opened{where}" + (f" (paper v{ld.paper.version})" if ld.paper else ""))
    session.flush()
    return session_view(session, es, now)


def get_exam_session(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, *, now: datetime | None = None
) -> dict[str, Any]:
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    if is_trainee(user):
        if not _member_es(session, es, uuid.UUID(user.user_id)):
            raise forbidden("not in this batch" if es.batch_id else "not in this run")
    else:
        _staff_es(session, user, es)
    return session_view(session, es, now or utcnow())


def _submit(at: Attempt, reason: str, now: datetime) -> None:
    at.status, at.submitted_at, at.submit_reason = "Submitted", now, reason


def close_session(
    session: Session,
    user: CurrentUser | None,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Step 9: everyone still answering is submitted (session_closed). Batch: scoring, or teaching after a pre-test."""
    now = now or utcnow()
    es = get_session_row(session, plant_id, session_id, lock=True)
    if user is not None:
        _staff_es(session, user, es)
    if es.status != "open":
        raise ProblemError(409, "session-closed", "The session is already closed")
    for at in adb.open_attempts(session, es.id).values():
        if at.status == "Answering":
            _submit(at, "session_closed", now)
    es.status, es.closed_at = "closed", now
    session.flush()
    if es.run_id is not None:
        run = _run_of(session, es)
        for at in adb.open_attempts(session, es.id).values():
            _store_run_score(session, es, at, bsvc._by(user))
        _sitting_of(session, es, run).status = "closed"
        session.flush()
        return session_view(session, es, now)
    b = bsvc.get_batch_row(session, plant_id, _batch_of(session, es).id, lock=True)
    if es.phase == "pre":
        b.status = "Training"
        bsvc._event(session, b, user, "Pre-test closed")
    else:
        b.status = "Scoring"
        bsvc._event(session, b, user, "Test closed")
    session.flush()
    return session_view(session, es, now)


def join_code(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, *, now: datetime | None = None
) -> dict[str, Any]:
    """Step 2: a short-lived QR token for the tablets (issued by the auth module, W2-1)."""
    from app.core.config import get_settings
    from app.modules.auth.service import issue_join_token

    now = now or utcnow()
    es = get_session_row(session, plant_id, session_id)
    _staff_es(session, user, es)
    if es.status != "open" or es.share_mode != "devices":
        raise ProblemError(409, "session-closed", "Only an open session on trainee devices has a join code")
    token = issue_join_token(plant_id, es.id, now=now)
    exp = now + timedelta(minutes=get_settings().jwt_join_ttl_min)
    return {"join_url": join_url(es), "qr_token": token, "expires_at": exp.isoformat()}


def sign_in_codes(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    employee_ids: Sequence[uuid.UUID] | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Trainer's Test monitor: fresh one-time sign-in codes for the people of an open session on trainee devices
    (W2-8 default: the plant has no SMS, so the code is shown to the trainer). Every code replaces the person's
    earlier open code. `employee_ids` narrows it to some people (a tablet that lost its sign-in)."""
    from app.modules.auth.service import issue_codes
    from app.modules.people.models import Employee

    now = now or utcnow()
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    _staff_es(session, user, es)
    if es.status != "open" or es.share_mode != "devices":
        raise ProblemError(409, "session-closed", "Only an open session on trainee devices gives sign-in codes")
    if es.batch_id is not None:
        members = list(
            session.scalars(
                sa.select(BatchMember.employee_id).where(
                    BatchMember.batch_id == es.batch_id,
                    BatchMember.deleted_at.is_(None),
                    BatchMember.moved_to_batch_id.is_(None),
                )
            )
        )
    else:
        members = asvc.members(session, _run_of(session, es))
    wanted = [e for e in members if employee_ids is None or e in set(employee_ids)]
    if employee_ids is not None and len(wanted) != len(set(employee_ids)):
        raise ProblemError(422, "validation-failed", "Some people are not in this session")
    emps = session.scalars(
        sa.select(Employee).where(Employee.id.in_(wanted), Employee.deleted_at.is_(None)).order_by(Employee.emp_no)
    ).all()
    rows = issue_codes(session, plant_id, list(emps), now=now)
    return {"data": rows, "server_time": now.isoformat()}


def list_attempts(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, cursor: str | None, limit: int
) -> dict[str, Any]:
    """Step 7: one row per trainee, polled by the evaluator."""
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    _staff_es(session, user, es)
    stmt = sa.select(Attempt).where(Attempt.session_id == es.id, Attempt.superseded_at.is_(None))
    rows, page = paginate(session, stmt, sort_col=Attempt.created_at, id_col=Attempt.id, cursor=cursor, limit=limit)
    answers = adb.answers_of(session, [a.id for a in rows])
    data = [
        {
            "id": str(a.id),
            "employee_id": str(a.employee_id),
            "status": "answering" if a.status == "Answering" else "submitted",
            "started_at": _iso(a.started_at),
            "deadline_at": _iso(a.deadline_at),
            "submitted_at": _iso(a.submitted_at),
            "answered": sum(1 for x in answers[a.id].values() if _answered(x)),
            "total": len(a.question_keys or []),
        }
        for a in rows
    ]
    return {"data": data, "page": page}


# ---------------------------------------------------------------- attempts
@dataclass(frozen=True)
class Started:
    body: dict[str, Any]
    created: bool


def _draw(ld: bsvc.Loaded, emp: str, pre: bool) -> list[str]:
    paper = ld.paper
    if paper is None:
        return []
    seed = rl.seed_of(ld.state, emp) + ("|pre" if pre else "")
    topics = None if pre else rl.test_topics_of(ld.state, ld.t, emp)
    qs = rl.draw_questions(paper.questions, topics, seed, paper.draw, objective_only=pre)
    return [q.key for q in rl.order_sections(qs, ld.t.titles, paper.shuffle, seed)]


def start_attempt(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    employee_id: uuid.UUID | None,
    *,
    now: datetime | None = None,
) -> Started:
    """Step 4: the server timer starts now. Starting again returns the same attempt (resume, 200)."""
    now = now or utcnow()
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    if is_trainee(user):
        if employee_id is not None and str(employee_id) != user.user_id:
            raise forbidden("a trainee starts only their own attempt")
        if es.share_mode != "devices":
            raise ProblemError(409, "conflict", "This test is given at the trainer's desk")
        emp = uuid.UUID(user.user_id)
    else:
        if employee_id is None:
            raise ProblemError(422, "validation-failed", "employee_id is required in desk mode")
        _staff_es(session, user, es)
        emp = employee_id
    if not _member_es(session, es, emp):
        raise forbidden("not in this batch" if es.batch_id else "not in this run")
    paper = _paper(session, es)
    mine = adb.open_attempts(session, es.id).get(str(emp))
    if mine is not None:
        return Started(attempt_view(paper, mine, adb.answers_of(session, [mine.id])[mine.id], now), False)
    if es.status != "open":
        raise ProblemError(409, "session-closed", "The session is closed")
    _gate(session, es, emp)
    if es.run_id is not None:
        return _start_run_attempt(session, user, es, emp, paper, now)
    b = _batch_of(session, es)
    phase = "pre" if es.phase == "pre" else "post"
    earlier = session.scalars(
        sa.select(Attempt).where(
            Attempt.batch_id == b.id,
            Attempt.phase == phase,
            Attempt.employee_id == emp,
            Attempt.superseded_at.is_(None),
            Attempt.batch_test_id.is_(None) if es.batch_test_id is None else Attempt.batch_test_id == es.batch_test_id,
        )
    ).first()
    if earlier is not None:
        raise ProblemError(409, "attempt-submitted", "This test was already taken")
    ld = bsvc.load(session, b)
    at = Attempt(
        id=uuid.uuid4(),
        plant_id=plant_id,
        batch_id=b.id,
        batch_test_id=es.batch_test_id,
        session_id=es.id,
        phase=phase,
        employee_id=emp,
        status="Answering",
        started_at=now,
        deadline_at=rl.deadline(now, es.limit_min),
        question_keys=_draw(ld, str(emp), phase == "pre"),
        created_by=bsvc._by(user),
    )
    try:
        with session.begin_nested():
            session.add(at)
            session.flush()
    except IntegrityError:
        # A second start raced this one: hand back the attempt that won (one open attempt per person).
        mine = adb.open_attempts(session, es.id).get(str(emp))
        if mine is None:
            raise
        return Started(attempt_view(paper, mine, adb.answers_of(session, [mine.id])[mine.id], now), False)
    return Started(attempt_view(paper, at, {}, now), True)


def _start_run_attempt(
    session: Session, user: CurrentUser, es: ExamSession, emp: uuid.UUID, paper: reads.PaperInfo | None, now: datetime
) -> Started:
    """An assessment run test: one attempt per person per test; every question of the pinned paper (or its draw)."""
    run = _run_of(session, es)
    sit = _sitting_of(session, es, run)
    test_index = es.test_index if es.test_index is not None else 0
    taken = session.scalar(
        sa.select(Attempt.id).where(
            Attempt.sitting_id == sit.id, Attempt.employee_id == emp, Attempt.superseded_at.is_(None)
        )
    )
    if taken is not None or (emp, test_index) in asvc.scores(session, run):
        raise ProblemError(409, "attempt-submitted", "This test was already taken")
    seed = f"{run.id}|{emp}|t{test_index}"
    keys = [q.key for q in rl.draw_questions(paper.questions, None, seed, paper.draw)] if paper else []
    at = Attempt(
        id=uuid.uuid4(),
        plant_id=es.plant_id,
        sitting_id=sit.id,
        session_id=es.id,
        phase="post",
        employee_id=emp,
        status="Answering",
        started_at=now,
        deadline_at=rl.deadline(now, es.limit_min),
        question_keys=keys,
        created_by=bsvc._by(user),
    )
    try:
        with session.begin_nested():
            session.add(at)
            session.flush()
    except IntegrityError:
        mine = adb.open_attempts(session, es.id).get(str(emp))
        if mine is None:
            raise
        return Started(attempt_view(paper, mine, adb.answers_of(session, [mine.id])[mine.id], now), False)
    return Started(attempt_view(paper, at, {}, now), True)


def get_attempt(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Step 6: saved answers and the remaining time (resume after a Wi-Fi drop or an app restart)."""
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    at = get_attempt_row(session, es, attempt_id)
    _actor_es(session, user, es, at.employee_id)
    return attempt_view(_paper(session, es), at, adb.answers_of(session, [at.id])[at.id], now or utcnow())


def _check_answer(q: rl.Question, body: Mapping[str, Any]) -> None:
    choice = body.get("choice")
    if q.type in ("single", "multi"):
        if body.get("okng") is not None or body.get("text") is not None:
            raise ProblemError(422, "validation-failed", "This question takes a choice")
        if choice is not None:
            if any(not 0 <= int(c) < max(1, len(q.options)) for c in choice) or len(set(choice)) != len(choice):
                raise ProblemError(422, "validation-failed", "Choice is not one of the options")
            if q.type == "single" and len(choice) > 1:
                raise ProblemError(422, "validation-failed", "Pick one option")
    elif q.type == "okng":
        if choice is not None or body.get("text") is not None:
            raise ProblemError(422, "validation-failed", "This question takes OK or NG")
    elif choice is not None or body.get("okng") is not None:
        raise ProblemError(422, "validation-failed", "This question takes a written answer")


def save_answer(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    question_key: str,
    body: Mapping[str, Any],
    key_header: str | None,
    path: str,
    *,
    now: datetime | None = None,
) -> tuple[int, dict[str, Any], bool]:
    """Step 5: (status, body, replayed). The newest client_seq wins; an older save returns applied=false.
    A save up to 30 s after the deadline is still taken (network grace); later ones get 409 attempt-time-up."""
    now = now or utcnow()
    plant_of(user, plant_id)
    key = idem.parse_key(key_header)
    h = idem.request_hash("PUT", path, dict(body))
    replay = idem.begin(session, plant_id=plant_id, user_id=user.user_id, key=key, request_hash=h, now=now)
    if replay is not None:
        return replay.status_code, replay.body, True
    es = get_session_row(session, plant_id, session_id)
    at = get_attempt_row(session, es, attempt_id, lock=True)
    _actor_es(session, user, es, at.employee_id)
    if at.status != "Answering":
        raise ProblemError(409, "attempt-submitted", "The attempt was already submitted")
    if es.status != "open":
        raise ProblemError(409, "session-closed", "The session is closed")
    if rl.time_up(at.deadline_at, now):
        raise ProblemError(409, "attempt-time-up", "Time is up for this attempt")
    paper = _paper(session, es)
    q = next((x for x in adb.questions_of(paper, at) if x.key == question_key), None)
    if q is None:
        raise ProblemError(404, "not-found", "this question is not in the attempt")
    _check_answer(q, body)
    seq = int(body["client_seq"])
    choice = [int(c) for c in body["choice"]] if body.get("choice") is not None else None
    stmt = (
        insert(AttemptAnswer)
        .values(
            id=uuid.uuid4(),
            plant_id=plant_id,
            attempt_id=at.id,
            question_key=question_key,
            choice=choice,
            okng=body.get("okng"),
            answer_text=body.get("text"),
            client_seq=seq,
            client_time=body.get("client_time"),
            override=False,
        )
        .on_conflict_do_update(
            index_elements=["attempt_id", "question_key"],
            set_={
                "choice": sa.text("excluded.choice"),
                "okng": sa.text("excluded.okng"),
                "answer_text": sa.text("excluded.answer_text"),
                "client_seq": sa.text("excluded.client_seq"),
                "client_time": sa.text("excluded.client_time"),
            },
            where=AttemptAnswer.client_seq < seq,
        )
        .returning(AttemptAnswer.id)
    )
    applied = session.execute(stmt).first() is not None
    out = {
        "question_key": question_key,
        "client_seq": seq,
        "saved_at": now.isoformat(),
        "server_time": now.isoformat(),
        "deadline_at": _iso(at.deadline_at),
        "remaining_seconds": rl.remaining_seconds(at.deadline_at, now),
        "applied": applied,
    }
    idem.finish(session, plant_id=plant_id, user_id=user.user_id, key=key, status_code=200, body=out)
    return 200, out, False


def submit_attempt(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    reason: str | None,
    key_header: str | None,
    path: str,
    *,
    now: datetime | None = None,
) -> tuple[int, dict[str, Any], bool]:
    """Step 8. `time_up` is taken only when the server clock agrees; an attempt already submitted (sweeper or
    close) answers with its receipt."""
    now = now or utcnow()
    plant_of(user, plant_id)
    key = idem.parse_key(key_header)
    h = idem.request_hash("POST", path, {"reason": reason})
    replay = idem.begin(session, plant_id=plant_id, user_id=user.user_id, key=key, request_hash=h, now=now)
    if replay is not None:
        return replay.status_code, replay.body, True
    es = get_session_row(session, plant_id, session_id)
    at = get_attempt_row(session, es, attempt_id, lock=True)
    _actor_es(session, user, es, at.employee_id)
    if at.status == "Answering":
        server_up = at.deadline_at is not None and now >= at.deadline_at - timedelta(seconds=TIME_UP_TOLERANCE_S)
        _submit(at, "time_up" if reason == "time_up" and server_up else "user", now)
        session.flush()
        _store_run_score(session, es, at, bsvc._by(user))
    out = receipt(at, adb.answers_of(session, [at.id])[at.id])
    out["session_closed"] = _auto_close(session, es, now) or es.status == "closed"
    idem.finish(session, plant_id=plant_id, user_id=user.user_id, key=key, status_code=200, body=out)
    return 200, out, False


def sweep_deadlines(session: Session, *, now: datetime | None = None, plant_id: uuid.UUID | None = None) -> int:
    """Deadline sweeper (every 15 s): submits attempts past deadline_at + 30 s with submit_reason time_up."""
    now = now or utcnow()
    stmt = (
        sa.select(Attempt)
        .where(
            Attempt.status == "Answering",
            Attempt.deadline_at.is_not(None),
            Attempt.deadline_at < now - timedelta(seconds=rl.NETWORK_GRACE_S),
        )
        .with_for_update(skip_locked=True)
    )
    if plant_id is not None:
        stmt = stmt.where(Attempt.plant_id == plant_id)
    n = 0
    swept = list(session.scalars(stmt))
    for at in swept:
        _submit(at, "time_up", now)
        n += 1
    session.flush()
    for at in swept:
        if at.sitting_id is not None and at.session_id is not None:  # assessment run test: store the score
            es = session.get(ExamSession, at.session_id)
            if es is not None:
                _store_run_score(session, es, at, None)
    session.flush()
    return n


# ---------------------------------------------------------------- marks and results
def _marks_sum(session: Session, es: ExamSession, at: Attempt) -> dict[str, Any]:
    """B2.6: marks got and the paper's total (the total set on the paper, else the sum of the questions asked)."""
    paper = _paper(session, es)
    rows = _question_marks(paper, at, adb.answers_of(session, [at.id])[at.id])
    asked = sum(t for _, _, t in rows)
    total = paper.draw.total_marks if paper is not None and paper.draw is not None else None
    return {"marks_got": round(sum(g for _, g, _ in rows), 2), "marks_total": float(total) if total else asked}


def _result(session: Session, es: ExamSession, at: Attempt) -> dict[str, Any]:
    if es.run_id is not None:
        # Assessment run: pass / not yet is decided over all tests of the run (assessments.math final_of).
        raw = adb.raw_score(_paper(session, es), at, adb.answers_of(session, [at.id])[at.id])
        done = at.status == "Submitted"
        return {
            **_marks_sum(session, es, at),
            "attempt_id": str(at.id),
            "pct": raw.pct if done else None,
            "pass": None,
            "pending_marks": raw.pending,
            "subs": {k: float(v) for k, v in raw.subs.items()},
            "groups": [],
            "sub_fails": [],
        }
    b = _batch_of(session, es)
    tr = reads.load_training(session, b.plant_id, b.training_id)
    raw = adb.raw_score(_paper(session, es), at, adb.answers_of(session, [at.id])[at.id])
    s = rl.judge(tr.rules, raw, pre=at.phase == "pre")
    return {
        **_marks_sum(session, es, at),
        "attempt_id": str(at.id),
        "pct": s.pct if at.status == "Submitted" else None,
        "pass": s.passed if at.status == "Submitted" else None,
        "pending_marks": raw.pending,
        "subs": s.subs,
        "groups": [],
        "sub_fails": s.sub_fails,
    }


def attempt_result(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, attempt_id: uuid.UUID
) -> dict[str, Any]:
    """Step 11. A trainee sees their objective score only once the batch results are final."""
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    at = get_attempt_row(session, es, attempt_id)
    _actor_es(session, user, es, at.employee_id)
    final = _run_of(session, es).is_final if es.run_id else _batch_of(session, es).status == "Done"
    if is_trainee(user) and not final:
        raise forbidden("results are not final yet")
    return _result(session, es, at)


def set_marks(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    question_key: str,
    marks: float | None,
) -> dict[str, Any]:
    """Step 10. Written answer: the evaluator's marks. Objective answer: an override of the app's marks (kept);
    None goes back to the app's marks."""
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    at = get_attempt_row(session, es, attempt_id, lock=True)
    _staff_es(session, user, es)
    if at.status != "Submitted":
        raise ProblemError(409, "conflict", "The trainee is still answering")
    fixed = (
        asvc.results_sent(session, _run_of(session, es))
        if es.run_id
        else _batch_of(session, es).status in ("Approval", "Done")
    )
    if fixed or at.superseded_at is not None:
        raise ProblemError(409, "batch-not-editable", "The marks are fixed")
    q = next((x for x in adb.questions_of(_paper(session, es), at) if x.key == question_key), None)
    if q is None:
        raise ProblemError(404, "not-found", "this question is not in the attempt")
    if marks is not None and marks > q.marks:
        raise ProblemError(422, "validation-failed", f"At most {q.marks:g} marks")
    row = session.scalars(
        sa.select(AttemptAnswer).where(AttemptAnswer.attempt_id == at.id, AttemptAnswer.question_key == question_key)
    ).first()
    if row is None:
        row = AttemptAnswer(
            id=uuid.uuid4(),
            plant_id=plant_id,
            attempt_id=at.id,
            question_key=question_key,
            client_seq=0,
            override=False,
        )
        session.add(row)
    objective = q.type in ("single", "multi", "okng")  # "subjective" (prototype) and "text" (spec) are written
    row.marks = Decimal(str(marks)) if marks is not None else None
    row.override = objective and marks is not None
    session.flush()
    if es.run_id is not None:
        _store_run_score(session, es, at, bsvc._by(user))
        session.flush()
        return _result(session, es, at)
    b = _batch_of(session, es)
    # "Changed" on the trainee while any of their answers carries the evaluator's override.
    changed = session.scalar(
        sa.select(sa.func.count())
        .select_from(AttemptAnswer)
        .where(AttemptAnswer.attempt_id == at.id, AttemptAnswer.override.is_(True))
    )
    m = session.scalars(
        sa.select(BatchMember).where(
            BatchMember.batch_id == b.id, BatchMember.employee_id == at.employee_id, BatchMember.deleted_at.is_(None)
        )
    ).first()
    if m is not None and at.phase == "post":
        m.score_edited = bool(changed) or m.manual_pct is not None
    session.flush()
    return _result(session, es, at)


# ---------------------------------------------------------------- check-in, roll call, start (issue 42)
EMP_NO_RE = re.compile(r"^\d{5,8}$")


def _members_es(session: Session, es: ExamSession) -> list[uuid.UUID]:
    """The people of the session's batch (moved-out people excluded) or assessment run."""
    if es.batch_id is not None:
        return list(
            session.scalars(
                sa.select(BatchMember.employee_id).where(
                    BatchMember.batch_id == es.batch_id,
                    BatchMember.deleted_at.is_(None),
                    BatchMember.moved_to_batch_id.is_(None),
                )
            )
        )
    return asvc.members(session, _run_of(session, es))


def _checkins(session: Session, es: ExamSession) -> dict[str, ExamCheckin]:
    rows = session.scalars(sa.select(ExamCheckin).where(ExamCheckin.session_id == es.id))
    return {str(c.employee_id): c for c in rows}


def _checkin_of(session: Session, es: ExamSession, emp: uuid.UUID, *, lock: bool = False) -> ExamCheckin | None:
    stmt = sa.select(ExamCheckin).where(ExamCheckin.session_id == es.id, ExamCheckin.employee_id == emp)
    if lock:
        stmt = stmt.with_for_update()
    return session.scalars(stmt).first()


def _ensure_checkin(session: Session, es: ExamSession, emp: uuid.UUID, user: CurrentUser | None) -> ExamCheckin:
    ci = _checkin_of(session, es, emp, lock=True)
    if ci is not None:
        return ci
    ci = ExamCheckin(
        id=uuid.uuid4(),
        plant_id=es.plant_id,
        session_id=es.id,
        employee_id=emp,
        present=False,
        created_by=bsvc._by(user),
    )
    try:
        with session.begin_nested():
            session.add(ci)
            session.flush()
    except IntegrityError:  # a second check-in raced this one
        won = _checkin_of(session, es, emp, lock=True)
        if won is None:
            raise
        return won
    return ci


def _gate(session: Session, es: ExamSession, emp: uuid.UUID) -> None:
    """A NEW attempt of a test in the app needs the evaluator's roll call (present) and Start test."""
    if es.share_mode in rl.MANUAL_MODES:
        return
    ci = _checkin_of(session, es, emp)
    who = evaluator_name(session, es) or "the evaluator"
    if ci is None or not ci.present:
        raise ProblemError(409, "not-present", f"{who} has not marked you present yet")
    if es.started_at is None:
        raise ProblemError(409, "not-started", f"Waiting for {who} to start")


def _auto_close(session: Session, es: ExamSession, now: datetime) -> bool:
    """Issue 42 step 11: when everyone marked present has submitted, the test closes by itself."""
    if es.status != "open" or es.started_at is None:
        return False
    present = {k for k, c in _checkins(session, es).items() if c.present}
    if not present:
        return False
    atts = adb.open_attempts(session, es.id)
    if any(e not in atts or atts[e].status != "Submitted" for e in present):
        return False
    close_session(session, None, es.plant_id, es.id, now=now)
    return True


def _title(session: Session, es: ExamSession) -> str:
    if es.batch_id is not None:
        b = session.get(Batch, es.batch_id)
        name = b.name if b is not None else "Test"
        return f"{name} · Pre-test" if es.phase == "pre" else name
    run = session.get(AssessmentRun, es.run_id) if es.run_id else None
    return f"{run.name} · Test {(es.test_index or 0) + 1}" if run is not None else "Test"


def checkin_view(
    session: Session, es: ExamSession, emp: uuid.UUID, ci: ExamCheckin | None, now: datetime
) -> dict[str, Any]:
    from app.modules.people.models import Employee

    e = session.get(Employee, emp)
    att = adb.open_attempts(session, es.id).get(str(emp))
    if att is not None:
        state = "answering" if att.status == "Answering" and es.status == "open" else "submitted"
    elif es.status != "open":
        state = "closed"
    elif ci is not None and ci.present and es.started_at is not None:
        state = "ready"
    else:
        state = "waiting"
    return {
        "session_id": str(es.id),
        "employee_id": str(emp),
        "emp_no": e.emp_no if e is not None else "",
        "name": e.name if e is not None else "",
        "title": _title(session, es),
        "evaluator_name": evaluator_name(session, es),
        "joined_at": _iso(ci.joined_at) if ci is not None else None,
        "present": bool(ci and ci.present),
        "state": state,
        "attempt_id": str(att.id) if att is not None else None,
        "limit_min": es.limit_min,
        "share_mode": es.share_mode,
        "server_time": now.isoformat(),
    }


def _not_member(emp_no: str, es: ExamSession) -> ProblemError:
    return forbidden(f"Employee {emp_no} is not in this {'batch' if es.batch_id else 'test'}. Ask the evaluator.")


def _by_code(session: Session, plant_id: uuid.UUID, code: str, emp: uuid.UUID) -> ExamSession:
    rows = session.scalars(
        sa.select(ExamSession).where(
            ExamSession.plant_id == plant_id, ExamSession.status == "open", ExamSession.share_mode == "devices"
        )
    ).all()
    hits = [es for es in rows if session_code(es.id) == code]
    for es in hits:
        if _member_es(session, es, emp):
            return es
    if hits:
        return hits[0]
    raise ProblemError(404, "not-found", f"No test is open with code {code}")


def check_in(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    code: str | None,
    session_id: uuid.UUID | None,
    emp_no: str | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """POST /exam-check-ins. A trainee (phone): the test code (or session id). The evaluator's desktop: the session
    and the employee ID typed by the trainee. Sets joined_at once; never marks present (the evaluator does)."""
    from app.modules.people.models import Employee

    now = now or utcnow()
    plant_of(user, plant_id)
    if is_trainee(user):
        emp = uuid.UUID(user.user_id)
        if session_id is not None:
            es = get_session_row(session, plant_id, session_id)
        elif code:
            es = _by_code(session, plant_id, code.strip(), emp)
        else:
            raise ProblemError(422, "validation-failed", "The test code is required")
        if not _member_es(session, es, emp):
            e = session.get(Employee, emp)
            raise _not_member(e.emp_no if e is not None else "", es)
    else:
        if session_id is None or not emp_no:
            raise ProblemError(422, "validation-failed", "session_id and emp_no are required")
        no = emp_no.strip()
        if not EMP_NO_RE.match(no):
            raise ProblemError(422, "validation-failed", "The employee ID is 5 to 8 digits")
        es = get_session_row(session, plant_id, session_id)
        _staff_es(session, user, es)
        e = session.scalars(
            sa.select(Employee).where(
                Employee.plant_id == plant_id, Employee.emp_no == no, Employee.deleted_at.is_(None)
            )
        ).first()
        if e is None or not _member_es(session, es, e.id):
            raise _not_member(no, es)
        emp = e.id
    if es.status != "open":
        raise ProblemError(409, "session-closed", "This test is closed.")
    if es.share_mode in rl.MANUAL_MODES:
        raise ProblemError(409, "conflict", "This test is on paper or on the screen")
    ci = _ensure_checkin(session, es, emp, user)
    if ci.joined_at is None:
        ci.joined_at = now
    session.flush()
    return checkin_view(session, es, emp, ci, now)


def check_in_status(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, employee_id: uuid.UUID
) -> dict[str, Any]:
    """GET .../check-ins/{employee_id}: the phone polls it while waiting for Start."""
    now = utcnow()
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    if is_trainee(user):
        if user.user_id != str(employee_id):
            raise forbidden("not your check-in")
        if not _member_es(session, es, employee_id):
            raise forbidden("not in this batch" if es.batch_id else "not in this test")
    else:
        _staff_es(session, user, es)
    return checkin_view(session, es, employee_id, _checkin_of(session, es, employee_id), now)


def roster_view(session: Session, es: ExamSession, now: datetime) -> dict[str, Any]:
    from app.modules.people.models import Employee

    ids = _members_es(session, es)
    emps = {e.id: e for e in session.scalars(sa.select(Employee).where(Employee.id.in_(ids)))} if ids else {}
    cis = _checkins(session, es)
    atts = adb.open_attempts(session, es.id)
    answers = adb.answers_of(session, [a.id for a in atts.values()])
    rows = []
    for eid in sorted(ids, key=lambda x: emps[x].emp_no if x in emps else ""):
        k = str(eid)
        ci, at = cis.get(k), atts.get(k)
        if at is not None:
            state = "answering" if at.status == "Answering" else "submitted"
        elif ci is not None and ci.present:
            state = "present"
        elif ci is not None and ci.joined_at is not None:
            state = "waiting"
        else:
            state = "not_joined"
        e = emps.get(eid)
        rows.append(
            {
                "employee_id": k,
                "emp_no": e.emp_no if e is not None else "",
                "name": e.name if e is not None else "",
                "state": state,
                "joined_at": _iso(ci.joined_at) if ci is not None else None,
                "present": bool(ci and ci.present),
                "attempt_id": str(at.id) if at is not None else None,
                "answered": sum(1 for x in answers[at.id].values() if _answered(x)) if at is not None else 0,
                "total": len(at.question_keys or []) if at is not None else 0,
                "started_at": _iso(at.started_at) if at is not None else None,
                "deadline_at": _iso(at.deadline_at) if at is not None else None,
                "submitted_at": _iso(at.submitted_at) if at is not None else None,
            }
        )
    states = [r["state"] for r in rows]
    counts = {
        "members": len(rows),
        "joined": sum(1 for r in rows if r["joined_at"] is not None or r["attempt_id"] is not None),
        "present": sum(1 for r in rows if r["present"]),
        "answering": states.count("answering"),
        "submitted": states.count("submitted"),
    }
    return {"session": session_view(session, es, now), "counts": counts, "rows": rows}


def roster(session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID) -> dict[str, Any]:
    """GET .../roster: the evaluator's live list (joined, waiting, present, answering, submitted)."""
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id)
    if is_trainee(user):
        raise forbidden("staff only")
    _staff_es(session, user, es)
    return roster_view(session, es, utcnow())


def set_attendance(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    present: Sequence[uuid.UUID],
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """PUT .../attendance: the evaluator's roll call, the whole present set. No auto attendance (issue 22)."""
    now = now or utcnow()
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id, lock=True)
    if is_trainee(user):
        raise forbidden("staff only")
    _staff_es(session, user, es)
    if es.status != "open":
        raise ProblemError(409, "session-closed", "This test is closed.")
    members = set(_members_es(session, es))
    want = set(present)
    if want - members:
        raise ProblemError(422, "validation-failed", "Some people are not in this test")
    cis = _checkins(session, es)
    atts = adb.open_attempts(session, es.id)
    for eid in members - want:
        ci = cis.get(str(eid))
        if ci is not None and ci.present and str(eid) in atts:
            from app.modules.people.models import Employee

            e = session.get(Employee, eid)
            raise ProblemError(409, "has-started", f"{e.name if e else 'This person'} has started the test")
    by = bsvc._by(user)
    for eid in members:
        ci = cis.get(str(eid))
        if eid in want:
            ci = ci or _ensure_checkin(session, es, eid, user)
            if not ci.present:
                ci.present, ci.marked_at, ci.marked_by = True, now, by
        elif ci is not None and ci.present:
            ci.present, ci.marked_at, ci.marked_by = False, now, by
    session.flush()
    return roster_view(session, es, now)


def start_session(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, session_id: uuid.UUID, *, now: datetime | None = None
) -> dict[str, Any]:
    """POST .../start: the test opens for the people marked present. Again: same started_at (200)."""
    now = now or utcnow()
    plant_of(user, plant_id)
    es = get_session_row(session, plant_id, session_id, lock=True)
    if is_trainee(user):
        raise forbidden("staff only")
    _staff_es(session, user, es)
    if es.status != "open":
        raise ProblemError(409, "session-closed", "This test is closed.")
    if es.started_at is None:
        n = sum(1 for c in _checkins(session, es).values() if c.present)
        if not n:
            raise ProblemError(409, "nobody-present", "Mark who is present first")
        es.started_at = now
        if es.batch_id is not None:
            bsvc._event(session, _batch_of(session, es), user, f"Test started for {n} present")
        session.flush()
    return session_view(session, es, now)
