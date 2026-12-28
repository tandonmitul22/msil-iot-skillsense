"""Scoring port: how one submitted attempt is scored against the server-side answer key.

The default scorer is the papers module's pure `score_attempt` (W2-4), reached through a small adapter from the
batch rule shapes (`rl.Question` / `rl.Answer`) to the paper scoring shapes (`Q` / `Answer`). The pass decision
stays with the caller (batch rules or the assessment run), so the adapter scores with pass mark 0.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence

from app.modules.batches import rules as rl
from app.modules.papers import scoring as ps

Scorer = Callable[[Sequence[rl.Question], Mapping[str, rl.Answer]], rl.RawScore]


def _q(q: rl.Question) -> ps.Q:
    return ps.Q(key=q.key, type=q.type, marks=q.marks, correct=tuple(q.correct), okng=q.okng, subtopic=q.subtopic)


def _a(a: rl.Answer) -> ps.Answer:
    return ps.Answer(choice=a.choice, okng=a.okng, text=a.text, marks=a.marks, override=a.override)


def paper_scorer(questions: Sequence[rl.Question], answers: Mapping[str, rl.Answer]) -> rl.RawScore:
    """papers.scoring.score_attempt over the questions asked; written answers without marks count as pending."""
    s = ps.score_attempt([_q(q) for q in questions], {k: _a(v) for k, v in answers.items()}, pass_mark=0)
    return rl.RawScore(s.pct, dict(s.subs), s.pending)


_scorer: Scorer = paper_scorer


def score_attempt(questions: Sequence[rl.Question], answers: Mapping[str, rl.Answer]) -> rl.RawScore:
    """Marks got / possible over the questions this person was asked; written answers count as pending."""
    return _scorer(questions, answers)


def set_scorer(fn: Scorer | None) -> None:
    """Swap the scorer (tests use a fake). None restores the default (papers.scoring)."""
    global _scorer  # one process-wide port
    _scorer = fn or paper_scorer
