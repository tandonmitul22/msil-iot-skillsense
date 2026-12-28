"""Attempt rows as rule shapes: the questions a person was asked and their scored answers.

Used by the batch service (scores of the current test and the pre-test) and the exam service (results).
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.batches import rules as rl
from app.modules.batches.reads import PaperInfo
from app.modules.exam import scoring_port
from app.modules.exam.models import Attempt, AttemptAnswer


def to_answer(a: AttemptAnswer) -> rl.Answer:
    return rl.Answer(
        choice=tuple(a.choice) if a.choice is not None else None,
        okng=a.okng,
        text=a.answer_text,
        marks=float(a.marks) if a.marks is not None else None,
        override=a.override,
    )


def questions_of(paper: PaperInfo | None, attempt: Attempt) -> list[rl.Question]:
    """The drawn questions of an attempt, in the order they were shown."""
    if paper is None:
        return []
    by_key = {q.key: q for q in paper.questions}
    return [by_key[k] for k in attempt.question_keys or [] if k in by_key]


def answers_of(session: Session, attempt_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, dict[str, AttemptAnswer]]:
    out: dict[uuid.UUID, dict[str, AttemptAnswer]] = {a: {} for a in attempt_ids}
    if not attempt_ids:
        return out
    for row in session.scalars(select(AttemptAnswer).where(AttemptAnswer.attempt_id.in_(list(attempt_ids)))):
        out[row.attempt_id][row.question_key] = row
    return out


def raw_score(paper: PaperInfo | None, attempt: Attempt, answers: dict[str, AttemptAnswer]) -> rl.RawScore:
    return scoring_port.score_attempt(questions_of(paper, attempt), {k: to_answer(v) for k, v in answers.items()})


def batch_scores(
    session: Session, batch_id: uuid.UUID, test_id: uuid.UUID | None, phase: str, paper: PaperInfo | None
) -> dict[str, rl.RawScore]:
    """Scores of the submitted, current attempts of one batch test (phase post) or of the pre-test."""
    stmt = select(Attempt).where(
        Attempt.batch_id == batch_id,
        Attempt.phase == phase,
        Attempt.superseded_at.is_(None),
        Attempt.status == "Submitted",
    )
    if phase == "post":
        stmt = stmt.where(Attempt.batch_test_id == test_id)
    attempts = list(session.scalars(stmt))
    answers = answers_of(session, [a.id for a in attempts])
    return {str(a.employee_id): raw_score(paper, a, answers[a.id]) for a in attempts}


def earlier_counts(session: Session, batch_id: uuid.UUID) -> dict[str, int]:
    """Attempts each person used before the current one (superseded by a retest)."""
    rows = session.execute(
        select(Attempt.employee_id, func.count())
        .where(Attempt.batch_id == batch_id, Attempt.phase == "post", Attempt.superseded_at.is_not(None))
        .group_by(Attempt.employee_id)
    ).all()
    return {str(e): int(n) for e, n in rows}


def open_attempts(session: Session, session_id: uuid.UUID) -> dict[str, Attempt]:
    rows = session.scalars(
        select(Attempt).where(Attempt.session_id == session_id, Attempt.superseded_at.is_(None))
    ).all()
    return {str(a.employee_id): a for a in rows}
