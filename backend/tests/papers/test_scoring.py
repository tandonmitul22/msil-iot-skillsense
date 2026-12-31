"""Paper rules: answer marks, attempt scoring, drawing, sections, paper checks (content.ts, evaluation.ts)."""

from __future__ import annotations

from typing import Any

import pytest

from app.modules.papers import scoring as s
from app.modules.papers.scoring import Answer, Draw, Q


def q(
    key: str,
    qtype: str = "single",
    marks: float = 1,
    correct: tuple[int, ...] = (1,),
    sub: str | None = None,
    okng: str = "OK",
) -> Q:
    return Q(key=key, type=qtype, marks=marks, correct=correct, okng=okng, subtopic=sub)


# ---------------------------------------------------------------- rounding and pass
def test_js_round_is_half_up() -> None:
    assert (s.js_round(0.5), s.js_round(2.5), s.js_round(-0.5), s.js_round(66.666)) == (1, 3, 0, 67)


def test_r2_matches_math_round() -> None:
    assert (s.r2(76.666666), s.r2(1.005), s.r2(92.857142)) == (76.67, 1.0, 92.86)


def test_meets_mark_zero_pass_needs_sitting() -> None:
    assert s.meets_mark(0, 0) is True
    assert s.meets_mark(100, 0, sat=False) is False
    assert s.meets_mark(69.9, 70) is False


# ---------------------------------------------------------------- answer marks
def test_single_and_multi_need_the_exact_set() -> None:
    assert s.answer_marks(q("a", marks=5), Answer(choice=(1,))) == 5
    assert s.answer_marks(q("a", marks=5), Answer(choice=(0,))) == 0
    multi = q("m", "multi", 3, (0, 2))
    assert s.answer_marks(multi, Answer(choice=(2, 0))) == 3
    assert s.answer_marks(multi, Answer(choice=(0,))) == 0


def test_okng_answer() -> None:
    assert s.answer_marks(q("o", "okng", 2, okng="NG"), Answer(okng="NG")) == 2
    assert s.answer_marks(q("o", "okng", 2, okng="NG"), Answer(okng="OK")) == 0


def test_no_answer_scores_zero() -> None:
    assert s.answer_marks(q("a"), None) == 0


def test_written_answer_waits_for_marks() -> None:
    w = q("w", "subjective", 5, ())
    assert s.answer_marks(w, Answer(text="because")) is None
    assert s.answer_marks(w, Answer(text="because", marks=4)) == 4
    assert s.answer_marks(w, Answer(text="  ")) == 0
    assert s.answer_marks(w, Answer(text="x", marks=9)) == 5  # clamped to the question's marks


def test_override_wins_and_auto_marks_ignore_it() -> None:
    a = Answer(choice=(1,), marks=0, override=True)
    assert s.answer_marks(q("a", marks=5), a) == 0
    assert s.auto_marks(q("a", marks=5), a) == 5


# ---------------------------------------------------------------- score_attempt
SIX = (
    [q(f"t{i}", sub="Torque") for i in range(2)]
    + [q(f"c{i}", sub="Clamp") for i in range(2)]
    + [q(f"s{i}", sub="Safety") for i in range(2)]
)


def right(*keys: str) -> dict[str, Answer]:
    return {k: Answer(choice=(1,)) for k in keys}


def test_rt09a_full_sheet_scores_100() -> None:
    r = s.score_attempt(SIX, right(*[x.key for x in SIX]), pass_mark=60)
    assert (r.pct, r.passed, r.subs) == (100, True, {"Torque": 100, "Clamp": 100, "Safety": 100})


def test_rt09b_evaluator_sets_a_right_answer_to_zero() -> None:
    ans = right(*[x.key for x in SIX])
    ans["t0"] = Answer(choice=(1,), marks=0, override=True)
    r = s.score_attempt(SIX, ans, pass_mark=60)
    assert (r.pct, r.subs["Torque"], s.auto_marks(SIX[0], ans["t0"])) == (83, 50, 1)


def test_rt01b_total_passes_but_subtopic_zero_is_not_yet() -> None:
    r = s.score_attempt(
        SIX, right("t0", "t1", "s0", "s1"), pass_mark=60, sub_marks={"Torque": 60, "Clamp": 60, "Safety": 60}
    )
    assert (r.pct, r.subs["Clamp"], r.sub_fails, r.passed) == (67, 0, ["Clamp"], False)


def test_rt05b_no_criteria_subtopic_never_fails_alone() -> None:
    r = s.score_attempt(
        SIX, right("t0", "t1", "c0", "c1"), pass_mark=60, sub_marks={"Torque": 60, "Clamp": 60, "Safety": 0}
    )
    assert (r.pct, r.sub_fails, r.passed) == (67, [], True)


def test_mp08_subtopic_mark_decides() -> None:
    r = s.score_attempt(SIX, right("t0", "t1", "c0", "s0", "s1"), pass_mark=60, sub_marks={"Clamp": 70})
    assert (r.pct, r.sub_fails, r.passed) == (83, ["Clamp"], False)


def test_mp12_okng_one_ng_of_two_is_50_and_not_passed() -> None:
    pts = [q("p1", "okng", 1, okng="OK"), q("p2", "okng", 1, okng="OK")]
    r = s.score_attempt(pts, {"p1": Answer(okng="OK"), "p2": Answer(okng="NG")}, pass_mark=100)
    assert (r.pct, r.passed) == (50, False)


def test_pending_written_answer_leaves_pass_open() -> None:
    qs = [q("a", marks=2), Q(key="w", type="text", marks=3)]
    r = s.score_attempt(qs, {"a": Answer(choice=(1,)), "w": Answer(text="ok")}, pass_mark=40)
    assert (r.pending, r.passed, r.marks["w"], r.pct) == (1, None, None, 40)


def test_zero_pass_needs_sitting() -> None:
    r = s.score_attempt(SIX, {}, pass_mark=0)
    assert (r.pct, r.passed) == (0, True)
    assert s.score_attempt(SIX, {}, pass_mark=0, sat=False).passed is False


def test_empty_paper_scores_zero() -> None:
    assert s.score_attempt([], {}, pass_mark=50).pct == 0


def test_subs_from_marks_by_title() -> None:
    rows = [("Torque", 2, 2), ("Torque", 0, 2), ("Fitment", 5, 5)]
    assert s.subs_from_marks(rows, ["Torque", "Fitment", "Safety"]) == {"Torque": 50, "Fitment": 100, "Safety": 0}


def test_from_dict_shapes() -> None:
    qq = Q.from_dict({"question_key": "k", "type": "multi", "marks": 3, "correct": [2, 0], "subtopic": ""})
    assert (qq.correct, qq.subtopic, qq.marks) == ((2, 0), None, 3.0)
    a = Answer.from_dict({"choice": [1], "marks": 2, "override": True})
    assert (a.choice, a.marks, a.override) == ((1,), 2.0, True)


# ---------------------------------------------------------------- drawing and sections
def test_seeded_matches_the_prototype() -> None:
    # Values printed by the prototype's own `seeded` in Node 22.
    assert s.seeded("abc") == pytest.approx(0.10265976449070958, abs=1e-15)
    assert s.seeded("seed1q-1") == pytest.approx(0.7586072694413847, abs=1e-15)
    assert s.seeded("ह€x") == pytest.approx(0.7489965001002412, abs=1e-15)
    assert s.seeded("") == pytest.approx(0.504342900008043, abs=1e-15)


BANK = [q(f"t{i}", sub="Torque") for i in range(5)] + [q(f"c{i}", sub="Clamp") for i in range(4)] + [q("g0"), q("g1")]


def test_no_draw_asks_taught_topics_and_general() -> None:
    got = s.draw_questions(BANK, None, ["Torque"], "x")
    assert [x.key for x in got] == ["t0", "t1", "t2", "t3", "t4", "g0", "g1"]
    assert len(s.draw_questions(BANK, None, None, "x")) == 11
    assert [x.key for x in s.draw_questions(BANK, None, [], "x")] == ["g0", "g1"]


def test_draw_picks_per_topic_and_is_stable() -> None:
    draw = Draw(on=True, per_topic={"Torque": 2, "Clamp": 1, "": 1})
    a = s.draw_questions(BANK, draw, None, "100001")
    assert [x.subtopic for x in a] == ["Torque", "Torque", "Clamp", None]
    assert a == s.draw_questions(BANK, draw, None, "100001")
    assert s.draw_total(BANK, draw) == 4
    assert s.draw_total(BANK, None) == 11


def test_draw_skips_untaught_topics_and_keeps_filter() -> None:
    draw = Draw(on=True, per_topic={"Torque": 2, "Clamp": 2})
    got = s.draw_questions(BANK, draw, ["Clamp"], "e", keep=lambda x: x.key != "c0")
    assert sorted(x.key for x in got) == sorted(x.key for x in got if x.key in {"c1", "c2", "c3"}) and len(got) == 2


def test_draw_order_follows_seed() -> None:
    draw = Draw(on=True, per_topic={"Torque": 5})
    got = [x.key for x in s.draw_questions(BANK, draw, None, "seed")]
    assert got == sorted(got, key=lambda k: s.seeded("seed" + k))


def test_draw_from_dict() -> None:
    assert Draw.from_dict(None) is None
    assert Draw.from_dict({"on": True, "perTopic": {"A": "2"}}) == Draw(True, {"A": 2})


def test_sections_follow_training_order_general_last() -> None:
    qs = [q("g"), q("c", sub="Clamp"), q("x", sub="Extra"), q("t", sub="Torque")]
    secs = s.sections_of(qs, ["Torque", "Clamp", "Unused"])
    assert [(x.title, [y.key for y in x.questions]) for x in secs] == [
        ("Torque", ["t"]),
        ("Clamp", ["c"]),
        ("Extra", ["x"]),
        ("General", ["g"]),
    ]


def test_sections_shuffle_inside_a_section() -> None:
    qs = [q(f"t{i}", sub="T") for i in range(6)]
    mixed = s.sections_of(qs, ["T"], shuffle=True, seed="p1")[0].questions
    assert sorted(x.key for x in mixed) == [x.key for x in qs]
    assert [x.key for x in mixed] == sorted((x.key for x in qs), key=lambda k: s.seeded(f"p1|mix|{k}"))


# ---------------------------------------------------------------- paper checks
def mk(**kw: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "question_key": "q1",
        "type": "single",
        "text": "Torque?",
        "options": ["90", "110"],
        "correct": [1],
        "marks": 2,
        "subtopic": "Torque",
        "input": "Text",
    }
    base.update(kw)
    return base


def blocks(content: dict[str, Any], subs: list[str], kind: s.PaperKind = "test") -> list[str]:
    return [i.msg for i in s.paper_issues(content, subs, kind) if i.block]


def test_mp05_marks_subtopics_draw_and_shuffle_has_no_block() -> None:
    content = {
        "questions": [mk(), mk(question_key="q2", text="Clamp?", subtopic="Clamp")],
        "draw": {"on": True, "per_topic": {"Torque": 1, "Clamp": 1}},
        "settings": {"shuffle": True},
    }
    assert blocks(content, ["Torque", "Clamp"]) == []


def test_mp05_question_without_subtopic_blocks() -> None:
    assert blocks({"questions": [mk(subtopic=None)]}, ["Torque"]) == ["Q1: pick its sub-topic"]


def test_mp05_okng_paper_needs_no_marks() -> None:
    content = {"questions": [mk(type="okng", marks=0, options=[], correct=[], subtopic=None)]}
    assert blocks(content, ["Torque"], "okng") == []


@pytest.mark.parametrize(
    ("question", "msg"),
    [
        (mk(text=" "), "Q1: write the question"),
        (mk(options=["a"]), "Q1: add 2 options"),
        (mk(options=["A", "a "]), "Q1: two options are the same"),
        (mk(correct=[]), "Q1: tick the right answer"),
        (mk(type="subjective", options=[], correct=[], answer_key=""), "Q1: add the answer key"),
        (mk(marks=0), "Q1: give at least 1 mark"),
        (mk(input="Image", text=""), "Q1: add the picture"),
        (mk(input="Audio"), "Q1: add the sound"),
        (mk(subtopic="Old"), 'Q1: sub-topic "Old" is no longer in the training, pick its new sub-topic'),
    ],
)
def test_blocking_issues(question: dict[str, Any], msg: str) -> None:
    assert msg in blocks({"questions": [question]}, ["Torque"])


def test_empty_paper_blocks() -> None:
    assert blocks({"questions": []}, []) == ["Add at least one question"]
    assert blocks({"questions": []}, [], "okng") == ["Add at least one check point"]


def test_warnings_do_not_block() -> None:
    content = {"questions": [mk(), mk(question_key="q2")]}
    issues = s.paper_issues(content, ["Torque", "Clamp"])
    warn = [i.msg for i in issues if not i.block]
    assert warn == ['No question on "Clamp"', "Q2 repeats Q1"]
    assert not [i for i in issues if i.block]


def test_draw_counts_must_fit_the_bank() -> None:
    content = {"questions": [mk()], "draw": {"on": True, "per_topic": {"Torque": 3}}}
    assert blocks(content, ["Torque"]) == ["Torque: 3 per test, but the bank has only 1"]
    empty = {"questions": [mk()], "draw": {"on": True, "per_topic": {}}}
    assert blocks(empty, ["Torque"]) == ["Set how many questions each test asks"]


def test_no_subtopics_in_training_means_none_needed() -> None:
    assert blocks({"questions": [mk(subtopic=None)]}, []) == []


def test_checklist_issues() -> None:
    assert [i.msg for i in s.checklist_issues(None)] == ["Build the checklist from WIS"]
    assert [i.msg for i in s.checklist_issues({"steps": []})] == ["Add at least one step"]
    assert [i.msg for i in s.checklist_issues({"steps": [{"text": "ok"}, {"text": " "}]})] == ["A step has no text"]
    assert s.checklist_issues({"steps": [{"text": "Fit bolt"}]}) == []


def test_answer_key_is_stripped() -> None:
    out = s.strip_answer_key(mk(okng="NG", answer_key="because"))
    assert "correct" not in out and "okng" not in out and "answer_key" not in out and out["text"] == "Torque?"


# ---------------------------------------------------------------- issue 41: total marks (B2), picture options (B3)
def test_total_marks_fixed_paper() -> None:
    qs = [mk(question_key=f"q{i}", text=f"T{i}", marks=2) for i in range(3)]
    assert blocks({"questions": qs, "draw": {"on": False, "per_topic": {}, "total_marks": 10}}, ["Torque"]) == [
        "Questions add up to 6 marks, not the total of 10"
    ]
    assert blocks({"questions": qs, "draw": {"on": False, "per_topic": {}, "total_marks": 6}}, ["Torque"]) == []
    assert blocks({"questions": qs, "draw": {"on": False, "per_topic": {}, "total_marks": 0}}, ["Torque"]) == []


def test_total_marks_bank_range() -> None:
    qs = [mk(question_key="a", text="A", marks=2), mk(question_key="b", text="B", marks=3)]
    content = {"questions": qs, "draw": {"on": True, "per_topic": {"Torque": 1}, "total_marks": 2}}
    assert s.marks_range(content) == (2, 3)
    assert any("2 to 3 marks" in m for m in blocks(content, ["Torque"]))


def test_picture_only_option_counts() -> None:
    q1 = mk(options=["", "b"], option_images=["/x/a.png", None], correct=[0])
    assert blocks({"questions": [q1]}, ["Torque"]) == []
    q2 = mk(options=["", ""], option_images=["/x/a.png", "/x/a.png"], correct=[0])
    assert "Q1: two options are the same" in blocks({"questions": [q2]}, ["Torque"])
