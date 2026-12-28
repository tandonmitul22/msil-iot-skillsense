"""The scoring port: default rule, and a fake swapped in (as W2-4's scorer will be)."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence

import pytest

from app.modules.batches import rules as rl
from app.modules.exam import scoring_port


@pytest.fixture(autouse=True)
def _restore() -> Iterator[None]:
    yield
    scoring_port.set_scorer(None)


def test_default_scorer_is_the_prototype_rule() -> None:
    q = rl.Question("q", "single", 2, (1,), subtopic="Torque")
    assert scoring_port.score_attempt([q], {"q": rl.Answer(choice=(1,))}) == rl.RawScore(100, {"Torque": 100}, 0)


def test_default_scorer_is_papers_score_attempt_and_agrees_with_the_batch_rule() -> None:
    """W2-8: the port calls papers.scoring.score_attempt through the adapter; same numbers as rl.score_answers."""
    qs = [
        rl.Question("a", "single", 2, (1,), subtopic="Torque"),
        rl.Question("b", "multi", 1, (0, 2), subtopic="Torque"),
        rl.Question("c", "okng", 1, okng="NG", subtopic="Safety"),
        rl.Question("d", "subjective", 4, subtopic="Safety"),
    ]
    answers = {
        "a": rl.Answer(choice=(1,)),
        "b": rl.Answer(choice=(0,)),
        "c": rl.Answer(okng="OK", marks=1, override=True),
        "d": rl.Answer(text="tight in order"),
    }
    assert scoring_port.score_attempt(qs, answers) == rl.score_answers(qs, answers)
    assert scoring_port.score_attempt(qs, answers).pending == 1
    marked = {**answers, "d": rl.Answer(text="tight in order", marks=3)}
    assert scoring_port.score_attempt(qs, marked) == rl.score_answers(qs, marked)


def test_a_fake_scorer_is_used_when_set() -> None:
    seen: list[int] = []

    def fake(qs: Sequence[rl.Question], answers: Mapping[str, rl.Answer]) -> rl.RawScore:
        seen.append(len(qs))
        return rl.RawScore(42, {}, 0)

    scoring_port.set_scorer(fake)
    assert scoring_port.score_attempt([], {}).pct == 42 and seen == [0]
    scoring_port.set_scorer(None)
    assert scoring_port.score_attempt([], {}).pct == 0
