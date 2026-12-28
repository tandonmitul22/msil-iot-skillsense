"""Assessment scoring: pure functions (port of the prototype `src/lib/assessmentMath.ts`).

Sub-topics sit in groups; each group has a weight and its own pass mark, the weighted total has an overall
pass mark. A person sits several tests; `final_of` judges them by basis each / overall / both. The pass test
itself is `meets_mark` (0% pass allowed, absent never passes), shared with trainings.
"""

from __future__ import annotations

import calendar
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

from app.modules.papers.scoring import js_round, meets_mark, r2

PassBasis = Literal["each", "overall", "both"]
AMode = Literal["marks", "okng"]
Verdict = Literal["pass", "fail", "running"]
Meets = Callable[[float, float, bool], bool]
Subs = Mapping[str, float] | None
"""Sub-topic key -> % for one sitting. None = the person did not sit (absent or missed)."""

MONTHS: dict[str, int] = {"One time": 0, "Monthly": 1, "Quarterly": 3, "Half-yearly": 6, "Yearly": 12}


@dataclass(frozen=True)
class ASub:
    id: str
    title: str
    marks: float | None = None  # weight inside its group (OK/NG sheets)


@dataclass(frozen=True)
class AGroup:
    id: str
    name: str
    weight: float
    pass_mark: float
    sub_ids: tuple[str, ...]


@dataclass(frozen=True)
class ADef:
    subtopics: tuple[ASub, ...]
    groups: tuple[AGroup, ...]
    overall_pass: float
    basis: PassBasis = "overall"
    mode: AMode = "marks"
    count: int = 1


@dataclass(frozen=True)
class GroupScore:
    id: str
    name: str
    pct: float | None
    pass_mark: float
    ok: bool


@dataclass(frozen=True)
class SittingScore:
    pct: float | None
    groups: list[GroupScore]
    overall_ok: bool
    ok: bool
    failed: list[str]


@dataclass(frozen=True)
class Final:
    tests: list[SittingScore]
    held: int
    overall: SittingScore | None
    avg: float | None
    each: bool
    overall_pass: bool
    verdict: Verdict
    why: str = ""


@dataclass(frozen=True)
class Point:
    """One OK/NG point of a sheet. OK earns `marks`, NG earns 0."""

    id: str
    sub_id: str
    marks: float
    title: str = ""


def _bad(n: float) -> bool:
    return not (0 <= n <= 100)


def issues_of(name: str, d: ADef) -> list[str]:
    """What is wrong with the set-up (empty = ready to send). Each sub-topic must be in exactly one group."""
    out: list[str] = []
    if not name.strip():
        out.append("Name is empty")
    if not d.subtopics:
        out.append("Add a sub-topic")
    if any(not s.title.strip() for s in d.subtopics):
        out.append("A sub-topic has no name")
    if not d.groups:
        out.append("Add a group")
    if any(not g.name.strip() for g in d.groups):
        out.append("A group has no name")
    if any(g.weight <= 0 for g in d.groups):
        out.append("Every group needs a weight above 0")
    if r2(sum(g.weight for g in d.groups)) != 100:
        out.append("Weights must add up to 100")
    seen: dict[str, int] = {}
    for g in d.groups:
        for sid in g.sub_ids:
            seen[sid] = seen.get(sid, 0) + 1
    if any(not g.sub_ids for g in d.groups):
        out.append("A group has no sub-topic")
    if any(n > 1 for n in seen.values()):
        out.append("A sub-topic is in two groups")
    if any(s.id not in seen for s in d.subtopics):
        out.append("A sub-topic is in no group")
    if any(_bad(g.pass_mark) for g in d.groups) or _bad(d.overall_pass):
        out.append("Pass marks go from 0 to 100")
    if not d.count >= 1:
        out.append("At least one test")
    return out


def _group_pct(d: ADef, g: AGroup, subs: Mapping[str, float]) -> float | None:
    """Average of the group's sub-topics (OK/NG: weighted by the sub-topic's marks). None when nothing scored."""
    total = 0.0
    w = 0.0
    by_id = {s.id: s for s in d.subtopics}
    for sid in g.sub_ids:
        if sid not in subs:
            continue
        sub = by_id.get(sid)
        k = max(0.0, sub.marks if sub and sub.marks is not None else 1.0) if d.mode == "okng" else 1.0
        total += subs[sid] * k
        w += k
    return total / w if w else None


def score_subs(d: ADef, subs: Subs, meets: Meets = meets_mark) -> SittingScore:
    """One sitting (or an average): every group must reach its own mark AND the weighted total the overall."""
    sat = subs is not None
    groups: list[GroupScore] = []
    for g in d.groups:
        p = _group_pct(d, g, subs) if subs is not None else None
        groups.append(
            GroupScore(
                g.id,
                g.name,
                None if p is None else r2(p),
                g.pass_mark,
                p is not None and meets(r2(p), g.pass_mark, sat),
            )
        )
    scored = all(g.pct is not None for g in groups)
    pct = r2(sum(g.weight * (gs.pct or 0) / 100 for g, gs in zip(d.groups, groups, strict=True))) if scored else None
    overall_ok = pct is not None and meets(pct, d.overall_pass, sat)
    failed = [g.name for g in groups if not g.ok]
    return SittingScore(pct, groups, overall_ok, overall_ok and not failed, failed)


def average_subs(d: ADef, tests: Sequence[Subs]) -> dict[str, float] | None:
    """Average sub-topic % over every test held so far; a missed test counts 0. None when never sat."""
    if not any(t is not None for t in tests):
        return None
    return {s.id: r2(sum((t or {}).get(s.id, 0) for t in tests) / len(tests)) for s in d.subtopics}


def _reason(s: SittingScore) -> str:
    if s.failed:
        return f"{', '.join(s.failed)} below its mark"
    return f"{_num(s.pct)}% is below the overall mark" if s.pct is not None else "not scored"


def _num(n: float | None) -> str:
    return "" if n is None else (str(int(n)) if float(n).is_integer() else str(n))


def final_of(d: ADef, tests: Sequence[Subs], meets: Meets = meets_mark, total: int | None = None) -> Final:
    """A person's result so far. `tests` = one entry per test held, in order (None = missed).

    Until the last test is held the verdict is "running", except an early fail under "each"/"both".
    """
    total = d.count if total is None else total
    scores = [score_subs(d, t, meets) for t in tests]
    held = sum(1 for t in tests if t is not None)
    avg = average_subs(d, tests)
    overall = score_subs(d, avg, meets) if avg is not None else None
    each = held > 0 and all(s.ok for s in scores)
    overall_pass = overall is not None and overall.ok
    use_each = d.basis != "overall"
    use_overall = d.basis != "each"
    complete = len(tests) >= total
    why = ""
    verdict: Verdict
    if held == 0 and complete:
        verdict, why = "fail", "Did not sit any test"
    elif use_each and any(not s.ok for s in scores):
        verdict = "fail"
        i = next(k for k, s in enumerate(scores) if not s.ok)
        why = f"Missed test {i + 1}" if tests[i] is None else f"Test {i + 1}: {_reason(scores[i])}"
    elif not complete:
        verdict = "running"
    elif use_overall and not overall_pass:
        verdict = "fail"
        why = f"Average: {_reason(overall)}" if overall else "No score"
    else:
        verdict = "pass"
    return Final(scores, held, overall, overall.pct if overall else None, each, overall_pass, verdict, why)


def test_dates(start: date, freq: str, count: int) -> list[date]:
    """One test per period, counted in calendar months from the first (31 Jan + 1 month = 28 Feb)."""
    step = MONTHS.get(freq, 1)
    out: list[date] = []
    for i in range(max(1, count)):
        m0 = start.month - 1 + step * i
        y, m = start.year + m0 // 12, m0 % 12 + 1
        out.append(date(y, m, min(start.day, calendar.monthrange(y, m)[1])))
    return out


def subs_from_marks(subs: Sequence[ASub], rows: Sequence[tuple[str | None, float, float]]) -> dict[str, float]:
    """Sub-topic % (by key) from answered questions (subtopic title, got, total); none asked = 0."""
    out: dict[str, float] = {}
    for s in subs:
        mine = [r for r in rows if (r[0] or "").strip() == s.title.strip()]
        tot = sum(r[2] for r in mine)
        out[s.id] = r2(sum(r[1] for r in mine) / tot * 100) if tot else 0
    return out


@dataclass(frozen=True)
class SheetQ:
    id: str
    text: str
    marks: float
    subtopic: str | None = None


def sheet_points(qs: Sequence[SheetQ], subs: Sequence[ASub]) -> list[Point]:
    """The fixed OK/NG sheet of an assessment paper: each question is a point under its sub-topic (by title).

    A question with no text, no marks or an unknown sub-topic is left out.
    """
    out: list[Point] = []
    for q in qs:
        s = next((x for x in subs if x.title.strip() == (q.subtopic or "").strip()), None)
        if s and q.text.strip() and q.marks > 0:
            out.append(Point(q.id, s.id, q.marks, q.text))
    return out


def okng_subs(points: Sequence[Point], answers: Mapping[str, str | None]) -> dict[str, float]:
    """Sub-topic % from an OK/NG sheet: OK = full marks, NG or unanswered = 0; sub-topic with no point left out."""
    got: dict[str, float] = {}
    mx: dict[str, float] = {}
    for p in points:
        mx[p.sub_id] = mx.get(p.sub_id, 0) + p.marks
        got[p.sub_id] = got.get(p.sub_id, 0) + (p.marks if answers.get(p.id) == "OK" else 0)
    return {k: (r2(got[k] / mx[k] * 100) if mx[k] else 0) for k in mx}


def def_with_point_marks(d: ADef, points: Sequence[Point]) -> ADef:
    """OK/NG: a sub-topic weighs as many marks as its points add up to (prototype `defOf`)."""
    if d.mode != "okng":
        return d
    subs = tuple(ASub(s.id, s.title, sum(p.marks for p in points if p.sub_id == s.id)) for s in d.subtopics)
    return ADef(subs, d.groups, d.overall_pass, d.basis, d.mode, d.count)


def seconds_left(started_at_ms: float | None, limit_min: float | None, now_ms: float) -> int | None:
    """Time left of a sitting with a limit; 0 when up (never negative); None with no limit or no start."""
    if not limit_min or started_at_ms is None:
        return None
    return max(0, js_round(limit_min * 60 - (now_ms - started_at_ms) / 1000))
