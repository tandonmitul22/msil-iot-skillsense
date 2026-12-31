"""Pure paper rules: answer marks, attempt scoring, question drawing, sections and paper checks.

No database, no FastAPI. Ported from the prototype (`src/store/content.ts`, `src/store/evaluation.ts`
`answerMarks` / `scoreOf`, `src/store/trainings.ts` `meetsMark`). W2-5 calls `score_attempt` and
`draw_questions` for exam attempts; the answer key never leaves the server.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

PASS_MIN = 0
"""Lowest pass mark a rule may have. 0% is allowed: everyone who sat passes; an absent person never passes."""

CHOICE_TYPES = frozenset({"single", "multi", "truefalse"})
MANUAL_TYPES = frozenset({"subjective", "text", "photo"})
ANSWER_KEY_FIELDS = ("correct", "okng", "answer_key")
GENERAL = ""  # draw topic for questions with no sub-topic
GENERAL_SECTION = "General"


def js_round(x: float) -> int:
    """JavaScript Math.round (half up toward +infinity), not Python's banker's rounding."""
    return math.floor(x + 0.5)


def r2(x: float) -> float:
    """Two decimals the way the prototype rounds (Math.round(n * 100) / 100)."""
    return math.floor(x * 100 + 0.5) / 100


def meets_mark(pct: float, mark: float, sat: bool = True) -> bool:
    """A score meets a pass mark. `sat` = the person took the test (absent never passes, even at 0%)."""
    return sat and pct >= max(PASS_MIN, mark)


@dataclass(frozen=True)
class Q:
    """The scoring view of one paper question (with its answer key)."""

    key: str
    type: str
    marks: float = 1.0
    correct: tuple[int, ...] = ()
    okng: str = "OK"
    subtopic: str | None = None

    @classmethod
    def from_dict(cls, d: Mapping[str, Any]) -> Q:
        """From the API / draft shape (`question_key`, `type`, `marks`, `correct`, `okng`, `subtopic`)."""
        return cls(
            key=str(d["question_key"]),
            type=str(d["type"]),
            marks=float(d.get("marks", 1) or 0),
            correct=tuple(int(c) for c in d.get("correct") or ()),
            okng=str(d.get("okng") or "OK"),
            subtopic=d.get("subtopic") or None,
        )


@dataclass(frozen=True)
class Answer:
    """One answer: `choice` for single/multi, `okng` for OK/NG, `text` for written; `marks` from the evaluator."""

    choice: tuple[int, ...] | None = None
    okng: str | None = None
    text: str | None = None
    marks: float | None = None
    override: bool = False

    @classmethod
    def from_dict(cls, d: Mapping[str, Any]) -> Answer:
        choice = d.get("choice")
        marks = d.get("marks")
        return cls(
            choice=None if choice is None else tuple(int(c) for c in choice),
            okng=d.get("okng"),
            text=d.get("text"),
            marks=None if marks is None else float(marks),
            override=bool(d.get("override", False)),
        )


def answer_marks(q: Q, a: Answer | None) -> float | None:
    """Marks for one answer, or None while a written answer waits for the evaluator."""
    if a is None:
        return 0.0
    if a.override and a.marks is not None:
        return max(0.0, min(q.marks, a.marks))
    if q.type in CHOICE_TYPES:
        return q.marks if sorted(a.choice or ()) == sorted(q.correct) else 0.0
    if q.type == "okng":
        return q.marks if a.okng == q.okng else 0.0
    if not (a.text or "").strip():
        return 0.0
    return None if a.marks is None else max(0.0, min(q.marks, a.marks))


def auto_marks(q: Q, a: Answer | None) -> float | None:
    """The marks the app gives by itself, before any change by the evaluator."""
    if a is None:
        return answer_marks(q, None)
    return answer_marks(q, Answer(choice=a.choice, okng=a.okng, text=a.text, marks=a.marks, override=False))


@dataclass(frozen=True)
class AttemptScore:
    """Result of one attempt. `passed` is None while written answers wait for marks (`pending` > 0)."""

    pct: int
    got: float
    total: float
    pending: int
    passed: bool | None
    subs: dict[str, int]
    sub_fails: list[str]
    marks: dict[str, float | None]
    sub_marks_raw: dict[str, tuple[float, float]] = field(default_factory=dict)


def score_attempt(
    questions: Sequence[Q],
    answers: Mapping[str, Answer],
    *,
    pass_mark: float,
    sub_marks: Mapping[str, float] | None = None,
    sat: bool = True,
) -> AttemptScore:
    """Score the questions one person was asked (prototype `scoreOf`).

    Args:
        questions: the questions asked, in order, with their answer key (`Q`).
        answers: question_key -> `Answer`. A missing answer scores 0.
        pass_mark: the overall pass mark in % (0 allowed).
        sub_marks: sub-topic title -> its own pass mark (0 = "No criteria", never fails alone). Only listed
            sub-topics are checked, in this order; a sub-topic not listed never fails by itself.
        sat: False when the person did not take the test (never passes).

    Returns:
        pct = round(marks got / marks possible * 100); per sub-topic % the same way (only questions that have
        a sub-topic); `sub_fails` = sub-topics below their own mark; `passed` None while answers are pending.
    """
    pending = 0
    got = 0.0
    total = 0.0
    per: dict[str, tuple[float, float]] = {}
    marks: dict[str, float | None] = {}
    for q in questions:
        m = answer_marks(q, answers.get(q.key))
        marks[q.key] = m
        if m is None:
            pending += 1
        got += m or 0.0
        total += q.marks
        if q.subtopic:
            g, t = per.get(q.subtopic, (0.0, 0.0))
            per[q.subtopic] = (g + (m or 0.0), t + q.marks)
    pct = js_round((got / total) * 100 if total else 0)
    subs = {s: js_round((g / t) * 100 if t else 0) for s, (g, t) in per.items()}
    fails = [s for s, mark in (sub_marks or {}).items() if s in subs and subs[s] < mark]
    passed: bool | None = None if pending else (meets_mark(pct, pass_mark, sat) and not fails)
    return AttemptScore(pct, got, total, pending, passed, subs, fails, marks, per)


def subs_from_marks(rows: Sequence[tuple[str | None, float, float]], titles: Sequence[str]) -> dict[str, float]:
    """Sub-topic % from scored questions (subtopic, got, total), for the given titles; none asked = 0."""
    out: dict[str, float] = {}
    for title in titles:
        mine = [r for r in rows if (r[0] or "").strip() == title.strip()]
        tot = sum(r[2] for r in mine)
        out[title] = r2((sum(r[1] for r in mine) / tot) * 100) if tot else 0
    return out


# ---------------------------------------------------------------- drawing and sections
def seeded(s: str) -> float:
    """FNV-1a over UTF-16 code units, as the prototype: the same seed always gives the same number in [0, 1]."""
    h = 2166136261
    raw = s.encode("utf-16-le")
    for i in range(0, len(raw), 2):
        h = ((h ^ (raw[i] | (raw[i + 1] << 8))) * 16777619) & 0xFFFFFFFF
    return h / 4294967295


@dataclass(frozen=True)
class Draw:
    """Question bank draw: per topic ("" = no sub-topic) how many questions each test asks."""

    on: bool
    per_topic: Mapping[str, int]

    @classmethod
    def from_dict(cls, d: Mapping[str, Any] | None) -> Draw | None:
        if not d:
            return None
        per = d.get("per_topic", d.get("perTopic")) or {}
        return cls(on=bool(d.get("on")), per_topic={str(k): int(v) for k, v in per.items()})


def topic_of(q: Q) -> str:
    return q.subtopic or GENERAL


def draw_total(questions: Sequence[Q], draw: Draw | None) -> int:
    return sum(draw.per_topic.values()) if draw and draw.on else len(questions)


def total_marks_of(content: Mapping[str, Any]) -> float:
    """Issue 41: the marks each trainee's paper adds up to, set on the paper (0 = no fixed total)."""
    d = content.get("draw") or {}
    try:
        return float(d.get("total_marks", d.get("totalMarks")) or 0)
    except (TypeError, ValueError):
        return 0.0


def marks_range(content: Mapping[str, Any]) -> tuple[float, float]:
    """Lowest and highest marks one trainee's paper can come to (content.ts `marksRange`).
    Fixed paper: every question. Question bank: per topic, the n lowest / n highest marks."""
    qs = list(content.get("questions") or [])

    def mark(q: Mapping[str, Any]) -> float:
        return float(q.get("marks", 1) or 0)

    draw = Draw.from_dict(content.get("draw"))
    if not (draw and draw.on):
        m = r2(sum(mark(q) for q in qs))
        return m, m
    lo = hi = 0.0
    for topic, n in draw.per_topic.items():
        ms = sorted(mark(q) for q in qs if (q.get("subtopic") or GENERAL) == topic)
        n = max(0, min(n, len(ms)))
        lo += sum(ms[:n])
        hi += sum(ms[len(ms) - n :]) if n else 0.0
    return r2(lo), r2(hi)


def draw_questions(
    questions: Sequence[Q],
    draw: Draw | None,
    topics: Sequence[str] | None,
    seed: str,
    keep: Callable[[Q], bool] | None = None,
) -> list[Q]:
    """The questions one person gets. `topics` = sub-topics that may be asked (taught ones), None = all.

    Without a draw: every question on those topics (plus questions with no sub-topic). With a draw: per topic,
    random questions up to the topic's count; the same seed always gives the same set.
    """

    def kept(q: Q) -> bool:
        return keep(q) if keep else True

    if not (draw and draw.on):
        return [q for q in questions if kept(q) and (not q.subtopic or topics is None or q.subtopic in topics)]
    out: list[Q] = []
    for topic, n in draw.per_topic.items():
        if topic != GENERAL and topics is not None and topic not in topics:
            continue
        pool = [q for q in questions if topic_of(q) == topic and kept(q)]
        out.extend(sorted(pool, key=lambda q: seeded(seed + q.key))[: max(0, n)])
    return out


@dataclass(frozen=True)
class Section:
    title: str
    questions: list[Q]


def sections_of(qs: Sequence[Q], order: Sequence[str], shuffle: bool = False, seed: str = "sample") -> list[Section]:
    """One section per sub-topic in the training's order, unknown ones after, "General" last; shuffle inside."""

    def mix(items: list[Q]) -> list[Q]:
        return sorted(items, key=lambda q: seeded(f"{seed}|mix|{q.key}")) if shuffle else items

    extra: list[str] = []
    for q in qs:
        if q.subtopic and q.subtopic not in order and q.subtopic not in extra:
            extra.append(q.subtopic)
    out = [Section(t, mix([q for q in qs if q.subtopic == t])) for t in [*order, *extra]]
    out = [s for s in out if s.questions]
    general = [q for q in qs if not q.subtopic]
    return [*out, Section(GENERAL_SECTION, mix(general))] if general else out


# ---------------------------------------------------------------- paper checks
PaperKind = Literal["test", "okng"]


@dataclass(frozen=True)
class Issue:
    check: str  # content | answers | weightage | media
    msg: str
    block: bool
    question_key: str | None = None


def paper_issues(content: Mapping[str, Any], subtopics: Sequence[str], kind: PaperKind = "test") -> list[Issue]:
    """What is wrong with a paper draft (prototype `paperIssues`). Blocking issues stop sending it."""
    out: list[Issue] = []
    okng = kind == "okng"
    what = "check point" if okng else "question"
    letter = "P" if okng else "Q"
    qs: list[Mapping[str, Any]] = list(content.get("questions") or [])
    if not qs:
        out.append(Issue("content", f"Add at least one {what}", True))
    total = total_marks_of(content)
    if not okng and total > 0 and qs:
        lo, hi = marks_range(content)
        if lo != total or hi != total:
            msg = (
                f"Questions add up to {lo:g} marks, not the total of {total:g}"
                if lo == hi
                else f"Each trainee's paper can be {lo:g} to {hi:g} marks, not always {total:g}. "
                "Give a topic's questions the same marks, or change the counts"
            )
            out.append(Issue("content", msg, True))
    for i, q in enumerate(qs):
        n = f"{letter}{i + 1}"
        k = q.get("question_key")
        qtype = q.get("type")
        inp = q.get("input") or "Text"
        if not str(q.get("text") or "").strip() and inp == "Text":
            out.append(Issue("content", f"{n}: write the {what}", True, k))
        if not okng and qtype in ("single", "multi"):
            # An option is its text, its picture or both (issue 26): a picture-only option counts.
            pics = list(q.get("option_images") or [])
            opts = list(q.get("options") or [])
            filled = [
                f"{str(o).strip().lower()}|{pics[j] if j < len(pics) and pics[j] else ''}"
                for j, o in enumerate(opts)
                if str(o).strip() or (j < len(pics) and pics[j])
            ]
            if len(filled) < 2:
                out.append(Issue("answers", f"{n}: add 2 options", True, k))
            elif len(set(filled)) < len(filled):
                out.append(Issue("answers", f"{n}: two options are the same", True, k))
        if not okng and qtype in CHOICE_TYPES and not q.get("correct"):
            out.append(Issue("answers", f"{n}: tick the right answer", True, k))
        if not okng and qtype in ("subjective", "text") and not str(q.get("answer_key") or "").strip():
            out.append(Issue("answers", f"{n}: add the answer key", True, k))
        if not okng and float(q.get("marks", 1) or 0) <= 0:
            out.append(Issue("weightage", f"{n}: give at least 1 mark", True, k))
        if inp == "Image" and not q.get("image"):
            out.append(Issue("media", f"{n}: add the picture", True, k))
        if inp == "Audio" and not q.get("audio"):
            out.append(Issue("media", f"{n}: add the sound", True, k))
        sub = q.get("subtopic")
        if not okng and subtopics and not sub:
            out.append(Issue("content", f"{n}: pick its sub-topic", True, k))
        if sub and subtopics and sub not in subtopics:
            msg = f'{n}: sub-topic "{sub}" is no longer in the training, pick its new sub-topic'
            out.append(Issue("content", msg, True, k))
    if not okng and qs:
        for st in subtopics:
            if not any(q.get("subtopic") == st for q in qs):
                out.append(Issue("content", f'No question on "{st}"', False))
    draw = Draw.from_dict(content.get("draw"))
    if not okng and draw and draw.on:
        if not sum(draw.per_topic.values()):
            out.append(Issue("content", "Set how many questions each test asks", True))
        for topic, cnt in draw.per_topic.items():
            pool = [q for q in qs if (q.get("subtopic") or GENERAL) == topic]
            if cnt > len(pool):
                name = topic or "No sub-topic"
                out.append(Issue("content", f"{name}: {cnt} per test, but the bank has only {len(pool)}", True))
    seen: dict[str, int] = {}
    for i, q in enumerate(qs):
        key = str(q.get("text") or "").strip().lower()
        if not key:
            continue
        if key in seen:
            msg = f"{letter}{i + 1} repeats {letter}{seen[key] + 1}"
            out.append(Issue("content", msg, False, q.get("question_key")))
        else:
            seen[key] = i
    return out


def checklist_issues(checklist: Mapping[str, Any] | None) -> list[Issue]:
    """OJT station checklist checks (prototype `checklistIssues`)."""
    if not checklist:
        return [Issue("content", "Build the checklist from WIS", True)]
    steps = list(checklist.get("steps") or [])
    if not steps:
        return [Issue("content", "Add at least one step", True)]
    return [Issue("content", "A step has no text", True) for s in steps if not str(s.get("text") or "").strip()]


def strip_answer_key(question: Mapping[str, Any]) -> dict[str, Any]:
    """The question without its answer key (for trainee roles and attempts)."""
    return {k: v for k, v in question.items() if k not in ANSWER_KEY_FIELDS}
