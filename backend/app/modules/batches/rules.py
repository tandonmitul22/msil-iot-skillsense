"""Batch rules, ported from the prototype store (frontend/src/store/evaluation.ts, trainings.ts, content.ts).

Pure functions on plain dataclasses: no database, no FastAPI. service.py loads rows into these shapes, calls the
rules and writes the outcome back. Every rule here has a unit test in backend/tests/batches/test_rules.py.

Words used below (same as the prototype):
- test: one planned test of a batch (BatchTest); taken = a test that was held and saved, with every member's row.
- current test: the first planned test not saved yet. None = every test is saved.
- pre-test: before teaching, objective questions of the whole paper; it is shown, never decides pass.
- judged topics: the sub-topics one trainee is judged on in this batch (all, the re-training focus, their own
  failed ones), and only those of the current test.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Literal

OKNG_PASS = 100.0
PASS_MIN = 0.0
NETWORK_GRACE_S = 30
DUE_SOON_DAYS = 45
MAX_LIMIT_MIN = 240

# DB status text (0001_initial BATCH_STATUSES) <-> API enum (openapi.yaml Batch.status).
STATUS_TO_API = {
    "Planned": "planned",
    "Pre-test open": "pre_test_open",
    "Training": "training",
    "Test open": "test_open",
    "Scoring": "scoring",
    "Approval": "approval",
    "Done": "done",
    "Cancelled": "cancelled",
}
STATUS_FROM_API = {v: k for k, v in STATUS_TO_API.items()}
LOCKED_STATUSES = frozenset({"Scoring", "Approval", "Done", "Cancelled"})
CLOSED_STATUSES = ("Done", "Cancelled")  # a batch that holds nobody any more
MANUAL_MODES = frozenset({"paper", "screen"})

Phase = Literal["pre", "post"]


def jround(x: float) -> int:
    """Math.round of the prototype (halves go up), not Python's banker's rounding."""
    return math.floor(x + 0.5)


# ---------------------------------------------------------------- training facts
@dataclass(frozen=True)
class Subtopic:
    title: str
    crit_type: str = "Score"  # Score | None (No criteria)
    score: float = 70.0


@dataclass(frozen=True)
class FailRule:
    """What happens when a trainee does not pass (trainings.ts FailRule, default DEFAULT_FAIL)."""

    retrain: str = "failed"  # failed | all
    retest: str = "failed"  # failed | all
    tries: int = 2
    after: str = "decide"  # decide | whole | stop
    decide_role: str | None = None


@dataclass(frozen=True)
class FlowStep:
    """One approval step of a training's result workflow (StepDef in openapi.yaml)."""

    role: str
    people: tuple[str, ...] = ()
    sign: str = "any"  # any | all | n
    n: int | None = None
    when: str = "always"  # always | anyFail | allPass | low
    low: float = 60.0
    due: Mapping[str, Any] | None = None
    with_roles: tuple[str, ...] = ()
    inform: bool = False


@dataclass(frozen=True)
class ResultFlow:
    conduct_role: str = ""
    steps: tuple[FlowStep, ...] = ()
    due: Mapping[str, Any] | None = None
    on_fail: FailRule = field(default_factory=FailRule)


@dataclass(frozen=True)
class Training:
    id: str
    name: str = ""
    method: str = "Assessment"  # Assessment | OkNg | API
    crit_type: str = "Score"  # Score | None (no evaluation)
    crit_score: float = 70.0
    test_plan: str = "post"  # post | prepost
    subtopics: tuple[Subtopic, ...] = ()
    min_days: int = 1
    reward_ids: tuple[str, ...] = ()
    flow: ResultFlow | None = None
    source: str = "Shop"
    closed: bool = False
    is_ojt: bool = False
    refresher_for: str | None = None
    refresher_months: int | None = None  # refresher period in months (days / years converted by the loader)
    refresher_days: int | None = None

    @property
    def no_eval(self) -> bool:
        return self.crit_type == "None"

    @property
    def is_okng(self) -> bool:
        return self.method == "OkNg" and not self.no_eval

    @property
    def uses_paper(self) -> bool:
        return self.method == "Assessment" and not self.is_ojt and not self.no_eval

    @property
    def uses_okng(self) -> bool:
        return self.is_okng and not self.is_ojt

    @property
    def needs_paper(self) -> bool:
        return self.uses_paper or self.uses_okng

    @property
    def titles(self) -> list[str]:
        return [s.title for s in self.subtopics]

    @property
    def has_result_flow(self) -> bool:
        return self.flow is not None or self.source == "Enterprise"


def pass_mark(t: Training) -> float:
    """Overall pass mark: no evaluation = 0 (being there is the pass), OK/NG = 100, else the rule's %."""
    if t.no_eval:
        return 0.0
    if t.is_okng:
        return OKNG_PASS
    return t.crit_score


def sub_mark_of(t: Training, title: str) -> float:
    """A sub-topic's own pass mark. "No criteria" = 0: it never fails by itself."""
    if t.no_eval:
        return 0.0
    if t.is_okng:
        return OKNG_PASS
    for s in t.subtopics:
        if s.title == title:
            return 0.0 if s.crit_type == "None" else s.score
    return t.crit_score


def meets_mark(pct: float, mark: float, sat: bool = True) -> bool:
    """A score meets a pass mark; absent never passes, even at 0%."""
    return sat and pct >= max(PASS_MIN, mark)


def sub_fails(t: Training, subs: Mapping[str, float]) -> list[str]:
    """Sub-topics below their own minimum; any one means Not yet, even with a good total."""
    if t.no_eval:
        return []
    return [s.title for s in t.subtopics if s.title in subs and subs[s.title] < sub_mark_of(t, s.title)]


# ---------------------------------------------------------------- paper questions and answers
@dataclass(frozen=True)
class Question:
    key: str
    type: str  # single | multi | okng | subjective
    marks: float = 1.0
    correct: tuple[int, ...] = ()
    okng: str = "OK"
    subtopic: str | None = None
    text: str = ""
    options: tuple[str, ...] = ()


@dataclass(frozen=True)
class Answer:
    choice: tuple[int, ...] | None = None
    okng: str | None = None
    text: str | None = None
    marks: float | None = None
    override: bool = False


@dataclass(frozen=True)
class Draw:
    """Question bank draw: per topic ("" = no sub-topic) how many questions each person gets."""

    on: bool = False
    per_topic: Mapping[str, int] = field(default_factory=dict)
    total_marks: float | None = None  # issue 41: the total set on the paper (None: the sum of the questions)


def _seeded(s: str) -> float:
    """FNV-1a hash to [0, 1] (content.ts seeded): the same seed always gives the same draw."""
    h = 2166136261
    units = s.encode("utf-16-le")  # JS charCodeAt walks UTF-16 code units
    for i in range(0, len(units), 2):
        h ^= units[i] | (units[i + 1] << 8)
        h = (h * 16777619) & 0xFFFFFFFF
    return h / 4294967295


def draw_questions(
    questions: Sequence[Question],
    topics: Sequence[str] | None,
    seed: str,
    draw: Draw | None = None,
    objective_only: bool = False,
) -> list[Question]:
    """The questions one person gets. `topics` = the sub-topics that may be asked (taught ones), None = all."""

    def keep(q: Question) -> bool:
        return not (objective_only and q.type == "subjective")

    def ok(q: Question) -> bool:
        return keep(q) and (not q.subtopic or topics is None or q.subtopic in topics)

    if draw is None or not draw.on:
        return [q for q in questions if ok(q)]
    out: list[Question] = []
    for topic, n in draw.per_topic.items():
        if topic and topics is not None and topic not in topics:
            continue
        pool = [q for q in questions if (q.subtopic or "") == topic and keep(q)]
        pool.sort(key=lambda q: _seeded(seed + q.key))
        out.extend(pool[: max(0, n)])
    return out


def order_sections(qs: Sequence[Question], order: Sequence[str], shuffle: bool, seed: str) -> list[Question]:
    """Questions section by section (training sub-topic order, then extras, then General last)."""

    def mix(items: list[Question]) -> list[Question]:
        return sorted(items, key=lambda q: _seeded(f"{seed}|mix|{q.key}")) if shuffle else items

    extra: list[str] = []
    for q in qs:
        if q.subtopic and q.subtopic not in order and q.subtopic not in extra:
            extra.append(q.subtopic)
    out: list[Question] = []
    for title in [*order, *extra]:
        out.extend(mix([q for q in qs if q.subtopic == title]))
    out.extend(mix([q for q in qs if not q.subtopic]))
    return out


def answer_marks(q: Question, a: Answer | None) -> float | None:
    """Marks for one answer, or None while a written answer waits for the evaluator."""
    if a is None:
        return 0.0
    if a.override and a.marks is not None:
        return max(0.0, min(q.marks, a.marks))
    if q.type in ("single", "multi"):
        return q.marks if sorted(a.choice or ()) == sorted(q.correct) else 0.0
    if q.type == "okng":
        return q.marks if a.okng == q.okng else 0.0
    if not (a.text or "").strip():
        return 0.0
    return a.marks


def auto_marks(q: Question, a: Answer | None) -> float | None:
    """The marks the app gives by itself (before any change by the evaluator)."""
    if a is None:
        return 0.0
    return answer_marks(q, Answer(a.choice, a.okng, a.text, None if a.override else a.marks, False))


@dataclass(frozen=True)
class RawScore:
    """Marks got / marks possible over the questions asked. pending = written answers still to mark."""

    pct: int
    subs: dict[str, int]
    pending: int


def score_answers(qs: Sequence[Question], answers: Mapping[str, Answer]) -> RawScore:
    pending = 0
    got = 0.0
    total = 0.0
    sub: dict[str, list[float]] = {}
    for q in qs:
        m = answer_marks(q, answers.get(q.key))
        if m is None:
            pending += 1
        got += m or 0.0
        total += q.marks
        if q.subtopic:
            s = sub.setdefault(q.subtopic, [0.0, 0.0])
            s[0] += m or 0.0
            s[1] += q.marks
    pct = jround(got / total * 100) if total else 0
    subs = {k: (jround(g / tot * 100) if tot else 0) for k, (g, tot) in sub.items()}
    return RawScore(pct, subs, pending)


@dataclass(frozen=True)
class Score:
    pct: float
    passed: bool | None
    pending: int = 0
    subs: dict[str, float] = field(default_factory=dict)
    sub_fails: list[str] = field(default_factory=list)


def judge(t: Training, raw: RawScore, pre: bool = False) -> Score:
    """Pass/Not yet for a scored attempt. A pre-test never decides (pass None, no sub fails)."""
    subs = {k: float(v) for k, v in raw.subs.items()}
    if pre:
        return Score(raw.pct, None, raw.pending, subs, [])
    fails = sub_fails(t, subs)
    passed = None if raw.pending else meets_mark(raw.pct, pass_mark(t)) and not fails
    return Score(raw.pct, passed, raw.pending, subs, fails)


# ---------------------------------------------------------------- batch state
@dataclass(frozen=True)
class TestDef:
    key: str
    name: str
    topics: tuple[str, ...] = ()
    day: int = 1


@dataclass(frozen=True)
class TakenRow:
    pct: float
    subs: dict[str, float] = field(default_factory=dict)
    absent: bool = False
    edited: bool = False


@dataclass(frozen=True)
class Taken:
    key: str
    name: str
    topics: tuple[str, ...]
    at: datetime | None
    scores: dict[str, TakenRow]
    present: frozenset[str] | None = None  # the evaluator's roll call of that test (None: no roll call)


@dataclass
class Member:
    employee_id: str
    manual_pct: float | None = None
    manual_absent: bool = False
    manual_subs: dict[str, float] = field(default_factory=dict)
    manual_pre_pct: float | None = None
    manual_pre_absent: bool = False
    checks: dict[str, str] = field(default_factory=dict)
    pre_checks: dict[str, str] = field(default_factory=dict)
    retest_only: tuple[str, ...] = ()
    edited: bool = False
    decision: str | None = None
    earlier: int = 0  # attempts used before this one (superseded)


@dataclass(frozen=True)
class Point:
    """One OK/NG point (a question of the OK/NG paper, a sub-topic, or the training) or an OJT checklist step."""

    id: str
    subtopic: str | None = None
    kind: str | None = None


@dataclass
class BatchState:
    id: str
    status: str  # DB text
    kind: str = "new"
    delivered: list[str] = field(default_factory=list)
    focus: list[str] = field(default_factory=list)
    retest_scope: str | None = None
    retrain_round: int | None = None
    tests: list[TestDef] = field(default_factory=list)
    taken: list[Taken] = field(default_factory=list)
    final_by: str = "final"
    days: int = 1
    members: dict[str, Member] = field(default_factory=dict)
    # Submitted attempts of the current test / the pre-test, already scored (RawScore) by the exam module.
    attempts: dict[str, RawScore] = field(default_factory=dict)
    pre_attempts: dict[str, RawScore] = field(default_factory=dict)
    points: list[Point] = field(default_factory=list)  # OK/NG points or the OJT checklist steps
    pre_at: datetime | None = None
    # Issue 22/42: the evaluator's roll call (Take attendance) of the current test / the pre-test. None = no roll call.
    present: frozenset[str] | None = None
    pre_present: frozenset[str] | None = None


def tests_of(b: BatchState) -> list[TestDef]:
    """The batch's tests, or one test of the whole course on the last day (older batches)."""
    return b.tests if b.tests else [TestDef("t1", "Test", (), max(1, b.days))]


def current_test(b: BatchState) -> TestDef | None:
    """The test being given now: the first one not saved yet (None = every test is saved)."""
    held = {x.key for x in b.taken}
    return next((x for x in tests_of(b) if x.key not in held), None)


def _cur_topics(b: BatchState) -> list[str]:
    if not b.tests:
        return []
    cur = current_test(b)
    return list(cur.topics) if cur else []


def _only_cur(b: BatchState, items: Iterable[str]) -> list[str]:
    c = _cur_topics(b)
    items = list(items)
    return [s for s in items if s in c] if c else items


def editable(status: str) -> bool:
    """People, schedule and tests can change until the batch is in scoring."""
    return status not in LOCKED_STATUSES


def pre_pending(b: BatchState, t: Training) -> bool:
    """The pre-test is still ahead (pre + post plan, with evaluation, not started, not a re-training batch)."""
    return t.test_plan == "prepost" and not t.no_eval and b.status == "Planned" and not b.retrain_round


def untaught_for(b: BatchState, t: Training) -> list[str]:
    """Sub-topics the current test covers that are not taught yet: the test cannot open until they are."""
    want = b.focus if b.focus else t.titles
    return [s for s in _only_cur(b, want) if s not in b.delivered]


def test_topics_of(b: BatchState, t: Training, emp: str | None = None) -> list[str]:
    """Sub-topics one trainee is asked (questions drawn from these)."""
    if b.focus and b.retest_scope == "all":
        return _only_cur(b, t.titles or b.delivered)
    own = b.members[emp].retest_only if emp and emp in b.members else ()
    if own:
        return _only_cur(b, [s for s in own if s in b.delivered])
    return _only_cur(b, b.delivered)


def judged_topics_of(b: BatchState, t: Training, emp: str | None = None) -> list[str]:
    """Sub-topics a trainee is judged on in this batch, of the current test."""
    every = t.titles
    if b.retest_scope == "all":
        return _only_cur(b, every)
    own = b.members[emp].retest_only if emp and emp in b.members else ()
    keep = list(own) if own else (b.focus or None)
    return _only_cur(b, [s for s in keep if s in every] if keep else every)


def partial_retest(b: BatchState, emp: str | None = None) -> bool:
    """The retest covers only some sub-topics; the result keeps the earlier marks of the others."""
    own = b.members[emp].retest_only if emp and emp in b.members else ()
    return b.retest_scope != "all" and (bool(b.focus) or bool(own))


def seed_of(b: BatchState, emp: str) -> str:
    """Per trainee set: batch + trainee + attempts used, and the test number from the second test on."""
    m = b.members.get(emp)
    earlier = m.earlier if m else 0
    return f"{b.id}|{emp}|{earlier}" + (f"|t{len(b.taken)}" if b.taken else "")


def okng_points_for(b: BatchState, t: Training, emp: str | None) -> list[Point]:
    """OK/NG points one trainee is checked on (re-training: only the judged sub-topics)."""
    pts = b.points
    cur = _cur_topics(b)
    has_own = bool(emp and emp in b.members and b.members[emp].retest_only)
    if not cur and (b.retest_scope == "all" or (not b.focus and not has_own)):
        return list(pts)
    keep = judged_topics_of(b, t, emp)
    return [p for p in pts if not p.subtopic or p.subtopic in keep]


def _checks_score(points: Sequence[Point], marks: Mapping[str, str], group: str) -> tuple[int, dict[str, int], int]:
    marked = sum(1 for p in points if marks.get(p.id))
    ok = sum(1 for p in points if marks.get(p.id) == "OK")
    pct = jround(ok / len(points) * 100)
    subs: dict[str, int] = {}
    labels: list[str] = []
    for p in points:
        lab = p.kind if group == "kind" else p.subtopic
        if lab and lab not in labels:
            labels.append(lab)
    for lab in labels:
        ps = [p for p in points if (p.kind if group == "kind" else p.subtopic) == lab]
        subs[lab] = jround(sum(1 for p in ps if marks.get(p.id) == "OK") / len(ps) * 100)
    return pct, subs, len(points) - marked


def score_of(b: BatchState, t: Training, emp: str, pre: bool = False) -> Score | None:
    """Result of one trainee on the current test (or the pre-test). None = did not take it (absent)."""
    m = b.members.get(emp)
    if m is None:
        return None
    if t.is_ojt or t.uses_okng:
        if not pre and m.manual_absent:
            return None
        pts = list(b.points) if t.is_ojt else okng_points_for(b, t, emp)
        marks = m.pre_checks if pre else m.checks
        if not pts or not any(marks.get(p.id) for p in pts):
            return None
        pct, subs_i, pending = _checks_score(pts, marks, "kind" if t.is_ojt else "subtopic")
        subs = {k: float(v) for k, v in subs_i.items()}
        fails = [] if pre or t.is_ojt else sub_fails(t, subs)
        ok_all = all(marks.get(p.id) == "OK" for p in pts)
        return Score(pct, None if pre or pending else ok_all, pending, subs, fails)
    typed, absent = (m.manual_pre_pct, m.manual_pre_absent) if pre else (m.manual_pct, m.manual_absent)
    if absent:
        return None
    if typed is not None:
        if pre:
            return Score(typed, None)
        if partial_retest(b, emp) or _cur_topics(b):
            titles = judged_topics_of(b, t, emp)
        else:
            titles = list(b.delivered) if b.delivered else t.titles
        subs = {s: float(m.manual_subs.get(s, typed)) for s in titles}
        fails = sub_fails(t, subs)
        return Score(typed, meets_mark(typed, pass_mark(t)) and not fails, 0, subs, fails)
    raw = (b.pre_attempts if pre else b.attempts).get(emp)
    if raw is None:
        return None
    return judge(t, raw, pre)


def test_row_of(b: BatchState, t: Training, emp: str) -> TakenRow:
    """One trainee's row of the current test as it is saved: the score, or absent = 0 on the test's sub-topics."""
    s = score_of(b, t, emp)
    if s is not None:
        m = b.members.get(emp)
        return TakenRow(s.pct, dict(s.subs), False, bool(m and m.edited))
    # Present (marked by the evaluator) but nothing submitted: 0, "Not submitted", never absent.
    here = b.present is not None and emp in b.present
    return TakenRow(0.0, dict.fromkeys(judged_topics_of(b, t, emp), 0.0), not here, False)


def final_score_of(b: BatchState, t: Training, emp: str) -> Score | None:
    """The batch result of one trainee: saved tests combined (average, missed = 0, or the final test).

    None = absent in every test. Pass stays None until every planned test is saved.
    """
    if not b.taken:
        return score_of(b, t, emp)
    rows = [x.scores[emp] for x in b.taken if emp in x.scores]
    if not rows or all(r.absent for r in rows):
        return None
    final = (b.final_by or "final") == "final"
    last = rows[-1]
    pct = last.pct if final else float(jround(sum(r.pct for r in rows) / len(rows)))
    if final:
        subs = dict(last.subs)
    else:
        subs = {}
        titles: list[str] = []
        for r in rows:
            for k in r.subs:
                if k not in titles:
                    titles.append(k)
        for s in titles:
            vals = [r.subs[s] for r in rows if s in r.subs]
            subs[s] = float(jround(sum(vals) / len(vals)))
    fails = sub_fails(t, subs)
    complete = current_test(b) is None
    passed = (meets_mark(pct, pass_mark(t)) and not fails) if complete else None
    return Score(pct, passed, 0, subs, fails)


@dataclass(frozen=True)
class AttendanceColumn:
    name: str
    at: datetime | None
    present: frozenset[str]


def attendance_of(b: BatchState, t: Training) -> list[AttendanceColumn]:
    """Attendance (28 Dec): attended = sat a test, and the pre-test is a test.

    One column per test held: the pre-test first (once anyone sat it), then each saved test, then the current
    test once the batch is in scoring. The pre-test column never changes the post-test columns: someone absent
    from the pre-test is present in a test they sat, and the other way round.
    """
    cols: list[AttendanceColumn] = []
    pre = frozenset(e for e in b.members if score_of(b, t, e, pre=True) is not None) | (b.pre_present or frozenset())
    if pre:
        cols.append(AttendanceColumn("Pre-test", b.pre_at, pre))
    for x in b.taken:
        sat = frozenset(e for e, r in x.scores.items() if not r.absent)
        cols.append(AttendanceColumn(x.name, x.at, sat | (x.present or frozenset())))
    cur = current_test(b)
    if cur is not None and b.status in LOCKED_STATUSES:
        sat = frozenset(e for e in b.members if score_of(b, t, e))
        cols.append(AttendanceColumn(cur.name, None, sat | (b.present or frozenset())))
    return cols


def absentees_of(b: BatchState, t: Training) -> list[str]:
    """After the test: everyone without a result (with several tests: absent from every one of them)."""
    if b.status not in LOCKED_STATUSES:
        return []
    use_final = bool(b.taken) and current_test(b) is None
    here = b.present or frozenset()
    return [
        e
        for e in b.members
        if (final_score_of(b, t, e) if use_final else score_of(b, t, e)) is None and (use_final or e not in here)
    ]


# ---------------------------------------------------------------- schedule
def topic_days(plan: Mapping[str, Any] | None, days: int, sub: str) -> list[int]:
    """The days a sub-topic is taught on ([1] for single-day batches). Older batches hold one number."""
    if days <= 1:
        return [1]
    v = (plan or {}).get(sub)
    raw = v if isinstance(v, list) else [v if isinstance(v, int) else 1]
    out = sorted({max(1, min(days, int(d))) for d in raw if isinstance(d, int)})
    return out or [1]


def batch_day(start: date, day: int, offsets: Sequence[int] | None) -> date:
    """Date of a batch day: start + offsets[day-1], or day after day without offsets."""
    if offsets and 0 < day <= len(offsets):
        return start + timedelta(days=offsets[day - 1])
    return start + timedelta(days=day - 1)


def plan_errors(
    days: int,
    plan: Mapping[str, Sequence[int]],
    offsets: Sequence[int] | None,
    subtopics: Sequence[str],
    min_days: int,
) -> list[str]:
    """Why a schedule cannot be saved (RT-07g): a sub-topic with no day, fewer days than the minimum, bad dates."""
    errs: list[str] = []
    if days < max(1, min_days):
        errs.append(f"The training needs at least {min_days} days")
    for s in subtopics:
        ds = [d for d in plan.get(s, []) if 1 <= d <= days]
        if not ds:
            errs.append(f"{s} has no day")
    for s in plan:
        if s not in subtopics:
            errs.append(f"{s} is not a sub-topic of this batch")
    if offsets is not None:
        if len(offsets) != days:
            errs.append("One date is needed for every day")
        elif offsets and offsets[0] != 0:
            errs.append("Day 1 is the start date")
        elif any(b <= a for a, b in zip(offsets, offsets[1:], strict=False)):
            errs.append("Days must be in date order")
    return errs


def earliest_test_day(test: TestDef, plan: Mapping[str, Any] | None, days: int, all_topics: Sequence[str]) -> int:
    """A test can be held from the last day its sub-topics are taught (whole course = every sub-topic)."""
    topics = list(test.topics) or list(all_topics)
    return max([1, *[max(topic_days(plan, days, s)) for s in topics]])


def test_errors(
    tests: Sequence[TestDef],
    held: set[str],
    plan: Mapping[str, Any] | None,
    days: int,
    all_topics: Sequence[str],
    start: date,
    offsets: Sequence[int] | None,
) -> list[str]:
    """Why a test plan cannot be saved (RT-12): a test before its sub-topics are taught, outside the batch days,
    unknown sub-topics, or duplicate keys. A test already held keeps its date and is not checked again."""
    errs: list[str] = []
    keys = [x.key for x in tests]
    if len(set(keys)) != len(keys):
        errs.append("Test keys must be unique")
    for x in tests:
        if x.key in held:
            continue
        bad = [s for s in x.topics if s not in all_topics]
        if bad:
            errs.append(f"{x.name}: unknown sub-topic {', '.join(bad)}")
            continue
        if x.day < 1 or x.day > days:
            errs.append(f"{x.name}: day {x.day} is not a day of the batch")
            continue
        first = earliest_test_day(x, plan, days, all_topics)
        if x.day < first:
            when = batch_day(start, first, offsets)
            errs.append(f"{x.name} is before its sub-topics are taught: move it to {when.isoformat()} or later")
    return errs


# ---------------------------------------------------------------- result approvals
@dataclass
class Step:
    """A result approval step of one batch (result_approval_step row)."""

    role: str
    status: str = "waiting"  # waiting | pending | approved
    for_ids: tuple[str, ...] = ()
    need: int | None = None
    signed: list[str] = field(default_factory=list)
    with_roles: tuple[str, ...] = ()
    signed_roles: list[str] = field(default_factory=list)
    due: Mapping[str, Any] | None = None
    due_at: datetime | None = None
    by: str | None = None
    at: datetime | None = None
    note: str | None = None
    late: bool = False


def approver_steps(flow: ResultFlow) -> list[FlowStep]:
    """Signing steps in order (inform-only steps left out), each role once per condition."""
    out: list[FlowStep] = []
    for s in flow.steps:
        if not s.role or s.inform:
            continue
        if any(x.role == s.role and x.when == s.when for x in out):
            continue
        out.append(s)
    return out


def informed_roles(flow: ResultFlow | None) -> list[str]:
    return [s.role for s in flow.steps if s.inform and s.role] if flow else []


def step_applies(scores: Sequence[Score], s: FlowStep) -> bool:
    """An extra step runs only when its "if" holds for this batch's results."""
    if s.when == "anyFail":
        return any(x.passed is False for x in scores)
    if s.when == "allPass":
        return bool(scores) and all(x.passed for x in scores)
    if s.when == "low":
        return any(x.pct < s.low for x in scores)
    return True


def due_at(due: Mapping[str, Any] | None, now: datetime) -> datetime | None:
    if not due:
        return None
    try:
        return now + timedelta(days=int(due.get("days", 0)))
    except (TypeError, ValueError):
        return None


def build_chain(t: Training, scores: Sequence[Score], holders: Mapping[str, int], now: datetime) -> list[Step]:
    """The approval chain of a batch: the training's result workflow steps whose "if" holds.

    Empty = results are final at once (no workflow, or no step applies). `holders` = people per role (for "all").
    """
    if not t.has_result_flow or t.flow is None:
        return []
    chain: list[Step] = []
    for s in approver_steps(t.flow):
        if not step_applies(scores, s):
            continue
        n = len(s.people) if s.people else holders.get(s.role, 1)
        need = n if s.sign == "all" else max(1, min(n, s.n or 1)) if s.sign == "n" else 1
        due = s.due or t.flow.due
        chain.append(
            Step(
                role=s.role,
                for_ids=tuple(s.people),
                need=need if need > 1 else None,
                with_roles=tuple(r for r in s.with_roles if r),
                due=due,
            )
        )
    if chain:
        chain[0].status = "pending"
        chain[0].due_at = due_at(chain[0].due, now)
    return chain


def current_step(chain: Sequence[Step]) -> int | None:
    return next((i for i, s in enumerate(chain) if s.status == "pending"), None)


def can_approve(chain: Sequence[Step], held: set[str], me: str) -> bool:
    """The step's role holder may act; central may act on any step."""
    i = current_step(chain)
    if i is None:
        return False
    s = chain[i]
    if "central" in held:
        return True
    if me in s.signed:
        return False
    if s.with_roles:
        return any(r not in s.signed_roles and r in held for r in (s.role, *s.with_roles))
    return s.role in held and (not s.for_ids or me in s.for_ids)


def approve_step(chain: list[Step], held: set[str], me: str, now: datetime, note: str | None = None) -> str:
    """Sign the pending step. Returns "signed" (step still open), "next" (moved on) or "done" (results final)."""
    i = current_step(chain)
    if i is None:
        raise ValueError("no pending step")
    cur = chain[i]
    if cur.with_roles:
        every = [cur.role, *cur.with_roles]
        role = next((r for r in every if r not in cur.signed_roles and (r in held or "central" in held)), cur.role)
        cur.signed_roles = sorted({*cur.signed_roles, role}, key=every.index)
        if any(r not in cur.signed_roles for r in every):
            return "signed"
    if cur.need and cur.need > 1:
        if me not in cur.signed:
            cur.signed.append(me)
        if len(cur.signed) < cur.need:
            return "signed"
    cur.status, cur.by, cur.at, cur.note = "approved", me, now, note
    if i == len(chain) - 1:
        return "done"
    nxt = chain[i + 1]
    nxt.status = "pending"
    nxt.due_at = due_at(nxt.due, now)
    return "next"


def late_step_action(chain: list[Step], now: datetime) -> tuple[str, str | None] | None:
    """Time limit on the pending step: "auto" approves it as System, "escalate" passes it to another role,
    "remind" marks it late once. Returns (what happened, new role) or None when nothing is due."""
    i = current_step(chain)
    if i is None:
        return None
    s = chain[i]
    if not s.due or s.due_at is None or s.late or s.due_at >= now:
        return None
    then = str(s.due.get("then", "remind"))
    if then == "auto":
        s.status, s.by, s.at = "approved", "System", now
        s.note = "Approved automatically: past the time limit"
        if i == len(chain) - 1:
            return ("done", None)
        chain[i + 1].status = "pending"
        chain[i + 1].due_at = due_at(chain[i + 1].due, now)
        return ("auto", None)
    to = str(s.due.get("to_role_code") or s.due.get("to") or s.role) if then == "escalate" else s.role
    if to != s.role:
        s.for_ids = ()
    s.role, s.late = to, True
    return ("escalate" if then == "escalate" else "remind", to)


# ---------------------------------------------------------------- results
@dataclass(frozen=True)
class PastResult:
    employee_id: str
    training_id: str
    on: date
    kind: str
    pct: float
    passed: bool
    subs: Mapping[str, float]
    retrain_round: int | None = None
    batch_id: str | None = None


@dataclass(frozen=True)
class NewResult:
    employee_id: str
    pct: float
    passed: bool
    pre_pct: float | None
    subs: dict[str, float]
    attempts: int
    reward_ids: tuple[str, ...]
    decision: str | None
    retrain: dict[str, Any] | None


def latest_result(results: Iterable[PastResult], emp: str, training_id: str) -> PastResult | None:
    best: PastResult | None = None
    for r in results:
        if r.employee_id != emp or r.training_id != training_id:
            continue
        if best is None or (r.on, r.retrain_round or 0) > (best.on, best.retrain_round or 0):
            best = r
    return best


def results_from(b: BatchState, t: Training, past: Sequence[PastResult]) -> list[NewResult]:
    """Results for the profiles once a batch is final. A partial retest keeps the sub-topics passed before:
    the result is the latest mark of every sub-topic, and it passes when all of them pass."""
    out: list[NewResult] = []
    for e, m in b.members.items():
        s = final_score_of(b, t, e)
        if s is None:
            continue
        pre = score_of(b, t, e, pre=True)
        pct, subs, passed = s.pct, dict(s.subs), bool(s.passed)
        if partial_retest(b, e):
            prev = latest_result(past, e, t.id)
            if prev is not None:
                subs = {**prev.subs, **s.subs}
                vals = list(subs.values())
                pct = float(jround(sum(vals) / len(vals))) if vals else pct
                ok_total = all(v >= OKNG_PASS for v in vals) if t.is_okng else meets_mark(pct, pass_mark(t))
                passed = not sub_fails(t, subs) and ok_total
        out.append(
            NewResult(
                employee_id=e,
                pct=pct,
                passed=passed,
                pre_pct=pre.pct if pre else None,
                subs=subs,
                attempts=m.earlier + 1,
                reward_ids=t.reward_ids if passed else (),
                decision=m.decision,
                retrain={"round": b.retrain_round, "focus": list(b.focus)} if b.retrain_round else None,
            )
        )
    return out


@dataclass(frozen=True)
class RetrainDue:
    training_id: str
    employee_id: str
    focus: list[str]
    retest: list[str]
    round: int
    last: bool
    decide_role: str | None
    on: date


def retrain_due_of(
    results: Sequence[PastResult], trainings: Mapping[str, Training], in_open_batch: set[tuple[str, str]]
) -> list[RetrainDue]:
    """Each failed latest result (not in an open batch of the same training) is due for re-training, following
    the training's fail rule: only the failed sub-topics or the whole training, up to N rounds, then decide /
    whole training again / stop."""
    latest: dict[tuple[str, str], PastResult] = {}
    for r in results:
        if r.kind != "new":
            continue
        k = (r.employee_id, r.training_id)
        cur = latest.get(k)
        if cur is None or (r.on, r.retrain_round or 0) > (cur.on, cur.retrain_round or 0):
            latest[k] = r
    out: list[RetrainDue] = []
    for (emp, tid), r in latest.items():
        if r.passed:
            continue
        t = trainings.get(tid)
        if t is None or t.closed or t.no_eval or (emp, tid) in in_open_batch:
            continue
        rule = t.flow.on_fail if t.flow else FailRule()
        rnd = r.retrain_round or 0
        failed = sub_fails(t, r.subs)
        retest = failed if rule.retest == "failed" else []
        if rnd >= rule.tries:
            if rule.after == "stop":
                continue
            whole = rule.after == "whole"
            out.append(
                RetrainDue(
                    tid,
                    emp,
                    [] if whole else failed,
                    [] if whole else retest,
                    rnd + 1,
                    True,
                    rule.decide_role if rule.after == "decide" else None,
                    r.on,
                )
            )
            continue
        out.append(RetrainDue(tid, emp, failed if rule.retrain == "failed" else [], retest, rnd + 1, False, None, r.on))
    return out


@dataclass(frozen=True)
class RetrainPlan:
    focus: list[str]
    retest_scope: str
    retest_only: dict[str, list[str]]
    round: int
    days: int | None


def retrain_plan(t: Training, due: Sequence[RetrainDue]) -> RetrainPlan:
    """A re-training batch re-teaches the union of the failed sub-topics (or the whole training); each retest
    asks what the fail rule says. One day when only some sub-topics are re-taught."""
    rule = t.flow.on_fail if t.flow else FailRule()
    whole = any(not d.focus for d in due)
    focus: list[str] = []
    if not whole:
        for d in due:
            focus.extend(s for s in d.focus if s not in focus)
    only = {d.employee_id: list(d.retest) for d in due if d.retest}
    return RetrainPlan(focus, rule.retest, only, max(d.round for d in due), 1 if focus else None)


# ---------------------------------------------------------------- exam timing
def deadline(started_at: datetime, limit_min: int | None) -> datetime | None:
    return started_at + timedelta(minutes=limit_min) if limit_min else None


def remaining_seconds(deadline_at: datetime | None, now: datetime) -> int | None:
    if deadline_at is None:
        return None
    return max(0, math.ceil((deadline_at - now).total_seconds()))


def time_up(deadline_at: datetime | None, now: datetime, grace_s: int = NETWORK_GRACE_S) -> bool:
    """A save that reaches the server up to `grace_s` after the deadline is still accepted (slow Wi-Fi)."""
    return deadline_at is not None and now > deadline_at + timedelta(seconds=grace_s)


# ---------------------------------------------------------------- score file check
@dataclass(frozen=True)
class FileRow:
    employee_id: str
    absent: bool
    values: list[float]


@dataclass(frozen=True)
class FileCheck:
    rows: list[FileRow]
    topics: list[str]
    errors: list[dict[str, Any]]


def check_score_file(
    table: Sequence[Sequence[Any]],
    emp_by_no: Mapping[str, str],
    members: set[str],
    judged: Sequence[str],
    pre: bool,
) -> FileCheck:
    """Excel score sheet (RT-06g/h/i, RT-10c): header Employee ID, name, then "Score (%)" or one column per
    sub-topic. Rows starting with # are examples. Finds: same ID twice, unknown ID, not in batch, not a number,
    out of 0..100, unknown or missing sub-topic columns. An empty score = absent."""
    errors: list[dict[str, Any]] = []
    if not table:
        return FileCheck([], [], [{"row": 1, "message": "The file is empty"}])
    head = [str(c or "").strip() for c in table[0]]
    cols = head[2:]
    score_cols = [c for c in cols if c]
    one = len(score_cols) == 1 and score_cols[0].lower().startswith("score")
    topics: list[str] = []
    if pre or not judged:
        if not one:
            errors.append({"row": 1, "field": "header", "message": "Expected one Score (%) column"})
    elif not one:
        topics = score_cols
        for c in score_cols:
            if c not in judged:
                errors.append({"row": 1, "field": c, "message": f"Unknown sub-topic column: {c}"})
        for s in judged:
            if s not in score_cols:
                errors.append({"row": 1, "field": s, "message": f"Missing sub-topic column: {s}"})
    rows: list[FileRow] = []
    seen: set[str] = set()
    for i, raw in enumerate(table[1:], start=2):
        cells = list(raw)
        first = str(cells[0] if cells else "").strip()
        if not first or first.startswith("#"):
            continue
        no = first.upper()
        if no in seen:
            errors.append({"row": i, "field": "Employee ID", "message": f"{first} is in the file twice"})
            continue
        seen.add(no)
        emp = emp_by_no.get(no)
        if emp is None:
            errors.append({"row": i, "field": "Employee ID", "message": f"Unknown employee ID {first}"})
            continue
        if emp not in members:
            errors.append({"row": i, "field": "Employee ID", "message": f"{first} is not in this batch"})
            continue
        vals_raw = [cells[k] if k < len(cells) else None for k in range(2, 2 + len(score_cols))]
        if all(v is None or str(v).strip() == "" for v in vals_raw):
            rows.append(FileRow(emp, True, []))
            continue
        vals: list[float] = []
        bad = False
        for k, v in enumerate(vals_raw):
            name = score_cols[k] if k < len(score_cols) else "Score"
            try:
                x = float(str(v).strip().rstrip("%"))
            except ValueError:
                errors.append({"row": i, "field": name, "message": f"'{v}' is not a number"})
                bad = True
                continue
            if not 0 <= x <= 100:
                errors.append({"row": i, "field": name, "message": f"{x:g} is not between 0 and 100"})
                bad = True
                continue
            vals.append(x)
        if not bad:
            rows.append(FileRow(emp, False, vals))
    return FileCheck(rows, topics, errors)


# ---------------------------------------------------------------- refreshers
def add_months(d: date, n: int) -> date:
    y, m = divmod(d.month - 1 + n, 12)
    year, month = d.year + y, m + 1
    for day in (d.day, 30, 29, 28):
        try:
            return date(year, month, day)
        except ValueError:
            continue
    return date(year, month, 28)


def refresher_due_on(t: Training, last_pass: date) -> date | None:
    """When a pass needs its refresher: last pass + the refresher period (None = no refresher)."""
    if t.refresher_months:
        return add_months(last_pass, t.refresher_months)
    if t.refresher_days:
        return last_pass + timedelta(days=t.refresher_days)
    return None


def refresher_reason(
    t: Training, passes: Sequence[PastResult], in_open: bool, today: date, retrain_due: bool = False
) -> str | None:
    """Why a person cannot join a refresher batch of this (main) training, or None when they can (RF-15)."""
    if in_open:
        return "Already in a batch of it"
    if not passes:
        return f"Has not passed {t.name}"
    if retrain_due:
        return "Re-training is due first"
    last = max(p.on for p in passes)
    due = refresher_due_on(t, last)
    if due is None:
        return f"{t.name} has no refresher"
    if due > today + timedelta(days=DUE_SOON_DAYS):
        return f"Refresher not due yet (due {due.isoformat()})"
    return None
