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


def test_a_fake_scorer_is_used_when_set() -> None:
    seen: list[int] = []

    def fake(qs: Sequence[rl.Question], answers: Mapping[str, rl.Answer]) -> rl.RawScore:
        seen.append(len(qs))
        return rl.RawScore(42, {}, 0)

    scoring_port.set_scorer(fake)
    assert scoring_port.score_attempt([], {}).pct == 42 and seen == [0]
    scoring_port.set_scorer(None)
    assert scoring_port.score_attempt([], {}).pct == 0
