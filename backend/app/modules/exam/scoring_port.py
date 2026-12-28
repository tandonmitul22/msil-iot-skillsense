"""Scoring port: how one submitted attempt is scored against the server-side answer key.

TODO(W2-4): when `app.modules.papers` (or `assessments`) exposes its pure `score_attempt`, call it here and
delete the local fallback. Neither package had it when W2-5 was written (28 Dec 2026), so this adapter uses the
rule ported from the prototype (evaluation.ts scoreOf / answerMarks), which tests drive through `set_scorer`.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence

from app.modules.batches import rules as rl

Scorer = Callable[[Sequence[rl.Question], Mapping[str, rl.Answer]], rl.RawScore]

_scorer: Scorer = rl.score_answers


def score_attempt(questions: Sequence[rl.Question], answers: Mapping[str, rl.Answer]) -> rl.RawScore:
    """Marks got / possible over the questions this person was asked; written answers count as pending."""
    return _scorer(questions, answers)


def set_scorer(fn: Scorer | None) -> None:
    """Swap the scorer (tests use a fake; W2-4 wiring may use its own). None restores the default."""
    global _scorer  # one process-wide port
    _scorer = fn or rl.score_answers
