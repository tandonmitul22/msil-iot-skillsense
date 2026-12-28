"""Unit tests of app.modules.batches.rules (ported from frontend/src/store/evaluation.ts and the sims).

Ids in the test names point at docs/test-plan.md (MP-*, WF-*, RT-*, RF-*).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from app.modules.batches import rules as rl

SUBS = ("Torque", "Clamp", "Safety")


def training(**kw: object) -> rl.Training:
    base: dict[str, object] = {
        "id": "t1",
        "name": "SIM",
        "crit_score": 60.0,
        "subtopics": tuple(rl.Subtopic(s, "Score", 60.0) for s in SUBS),
        "min_days": 1,
    }
    base.update(kw)
    return rl.Training(**base)  # type: ignore[arg-type]


def batch(members: list[str], **kw: object) -> rl.BatchState:
    b = rl.BatchState(id="b1", status="Scoring", members={e: rl.Member(e) for e in members})
    for k, v in kw.items():
        setattr(b, k, v)
    return b


def raw(pct: int, subs: dict[str, int], pending: int = 0) -> rl.RawScore:
    return rl.RawScore(pct, subs, pending)


# ---------------------------------------------------------------- marks and pass
def test_rt01b_total_above_mark_but_one_subtopic_fails() -> None:
    t = training()
    s = rl.judge(t, raw(67, {"Torque": 100, "Clamp": 0, "Safety": 100}))
    assert s.pct == 67 and s.passed is False and s.sub_fails == ["Clamp"]


def test_rt01a_full_marks_pass() -> None:
    assert rl.judge(training(), raw(100, dict.fromkeys(SUBS, 100))).passed is True


def test_rt05_no_criteria_subtopic_never_fails_by_itself() -> None:
    t = training(subtopics=(rl.Subtopic("Torque"), rl.Subtopic("Clamp"), rl.Subtopic("Safety", "None", 0)))
    t = training(subtopics=tuple(rl.Subtopic(s.title, s.crit_type, 60.0) for s in t.subtopics))
    asha = rl.judge(t, raw(67, {"Torque": 100, "Clamp": 100, "Safety": 0}))
    bhanu = rl.judge(t, raw(33, {"Torque": 0, "Clamp": 100, "Safety": 0}))
    assert rl.sub_mark_of(t, "Safety") == 0
    assert asha.passed is True
    assert bhanu.passed is False and bhanu.sub_fails == ["Torque"]


def test_pass_marks_by_rule() -> None:
    assert rl.pass_mark(training(crit_type="None")) == 0
    assert rl.pass_mark(training(method="OkNg")) == rl.OKNG_PASS
    assert rl.pass_mark(training()) == 60
    assert rl.sub_mark_of(training(), "Unlisted") == 60
    assert rl.meets_mark(0, 0) and not rl.meets_mark(0, 0, sat=False)


def test_pending_written_answer_keeps_pass_open() -> None:
    s = rl.judge(training(), raw(50, {}, pending=1))
    assert s.passed is None and s.pending == 1


def test_rounding_is_half_up_like_the_prototype() -> None:
    assert rl.jround(82.5) == 83 and rl.jround(2.5) == 3 and rl.jround(0.49) == 0


# ---------------------------------------------------------------- answers
Q1 = rl.Question("q1", "single", 2, (1,), subtopic="Torque")
Q2 = rl.Question("q2", "multi", 2, (0, 2), subtopic="Clamp")
Q3 = rl.Question("q3", "okng", 1, okng="NG", subtopic="Clamp")
Q4 = rl.Question("q4", "subjective", 5, subtopic="Safety")


def test_answer_marks_objective_and_written() -> None:
    assert rl.answer_marks(Q1, rl.Answer(choice=(1,))) == 2
    assert rl.answer_marks(Q1, rl.Answer(choice=(0,))) == 0
    assert rl.answer_marks(Q2, rl.Answer(choice=(2, 0))) == 2
    assert rl.answer_marks(Q3, rl.Answer(okng="NG")) == 1
    assert rl.answer_marks(Q4, rl.Answer(text="as taught")) is None  # waits for the evaluator
    assert rl.answer_marks(Q4, rl.Answer(text="  ")) == 0
    assert rl.answer_marks(Q4, rl.Answer(text="ok", marks=4)) == 4
    assert rl.answer_marks(Q1, None) == 0


def test_rt09b_override_counts_and_app_marks_are_kept() -> None:
    a = rl.Answer(choice=(1,), marks=0, override=True)
    assert rl.answer_marks(Q1, a) == 0
    assert rl.auto_marks(Q1, a) == 2
    assert rl.answer_marks(Q1, rl.Answer(choice=(1,), marks=9, override=True)) == 2  # capped at the question's marks


def test_score_answers_per_subtopic() -> None:
    s = rl.score_answers(
        [Q1, Q2, Q3, Q4],
        {
            "q1": rl.Answer(choice=(1,)),
            "q2": rl.Answer(choice=(0,)),
            "q3": rl.Answer(okng="NG"),
            "q4": rl.Answer(text="x"),
        },
    )
    assert s.pending == 1
    assert s.subs == {"Torque": 100, "Clamp": 33, "Safety": 0}
    assert s.pct == 30  # 2 + 0 + 1 + 0 (pending) of 10


def test_rt09_six_questions_one_changed_to_zero() -> None:
    qs = [rl.Question(f"q{i}", "single", 1, (0,), subtopic=SUBS[i % 3]) for i in range(6)]
    ans = {q.key: rl.Answer(choice=(0,)) for q in qs}
    assert rl.score_answers(qs, ans).pct == 100
    ans["q0"] = rl.Answer(choice=(0,), marks=0, override=True)
    assert rl.score_answers(qs, ans).pct == 83
    ans["q0"] = rl.Answer(choice=(0,))
    assert rl.score_answers(qs, ans).pct == 100


# ---------------------------------------------------------------- question draw
def test_draw_is_stable_and_respects_taught_topics() -> None:
    bank = [rl.Question(f"{s}{i}", "single", 1, (0,), subtopic=s) for s in SUBS for i in range(5)]
    d = rl.Draw(True, {"Torque": 2, "Clamp": 2, "Safety": 2})
    a = rl.draw_questions(bank, ["Torque", "Clamp"], "seed-1", d)
    assert [q.key for q in a] == [q.key for q in rl.draw_questions(bank, ["Torque", "Clamp"], "seed-1", d)]
    assert {q.subtopic for q in a} == {"Torque", "Clamp"} and len(a) == 4
    assert rl.draw_questions(bank, None, "s", None) == bank


def test_rt10a_pre_test_is_objective_only_from_the_whole_paper() -> None:
    qs = rl.draw_questions([Q1, Q2, Q3, Q4], None, "x", None, objective_only=True)
    assert [q.key for q in qs] == ["q1", "q2", "q3"]


def test_sections_follow_training_order_and_general_last() -> None:
    g = rl.Question("g", "single", 1, (0,))
    out = rl.order_sections([g, Q4, Q1, Q2], list(SUBS), False, "s")
    assert [q.key for q in out] == ["q1", "q2", "q4", "g"]


# ---------------------------------------------------------------- tests, teaching, pre-test
def test_default_single_test_on_the_last_day() -> None:
    b = batch(["a"], days=3)
    assert rl.tests_of(b) == [rl.TestDef("t1", "Test", (), 3)]
    assert rl.current_test(b) == rl.tests_of(b)[0]


def test_mp07_pre_test_comes_first_only_for_prepost_and_not_on_retraining() -> None:
    t = training(test_plan="prepost")
    assert rl.pre_pending(batch(["a"], status="Planned"), t)
    assert not rl.pre_pending(batch(["a"], status="Training"), t)
    assert not rl.pre_pending(batch(["a"], status="Planned", retrain_round=1), t)  # MP-10: no pre-test
    assert not rl.pre_pending(batch(["a"], status="Planned"), training(test_plan="prepost", crit_type="None"))


def test_rt11_test_waits_for_its_subtopics_to_be_taught() -> None:
    t = training()
    tests = [rl.TestDef("t1", "Test 1", ("Torque",), 2), rl.TestDef("t2", "Final", (), 3)]
    b = batch(["a"], tests=tests, delivered=[], status="Training")
    assert rl.untaught_for(b, t) == ["Torque"]
    b.delivered = ["Torque"]
    assert rl.untaught_for(b, t) == []
    b.taken = [rl.Taken("t1", "Test 1", ("Torque",), None, {})]
    assert rl.untaught_for(b, t) == ["Clamp", "Safety"]
    b.delivered = list(SUBS)
    assert rl.untaught_for(b, t) == []


def test_mp10_retraining_teaches_focus_and_retest_asks_own_failed_topics() -> None:
    t = training()
    b = batch(["bhanu", "chetan"], focus=["Clamp", "Safety"], retest_scope="failed", delivered=["Clamp", "Safety"])
    b.members["bhanu"].retest_only = ("Clamp",)
    b.members["chetan"].retest_only = ("Clamp", "Safety")
    assert rl.untaught_for(b, t) == []
    assert rl.test_topics_of(b, t, "bhanu") == ["Clamp"]
    assert rl.test_topics_of(b, t, "chetan") == ["Clamp", "Safety"]
    assert rl.judged_topics_of(b, t, "bhanu") == ["Clamp"]
    assert rl.partial_retest(b, "bhanu")
    b.retest_scope = "all"
    assert rl.test_topics_of(b, t, "bhanu") == list(SUBS) and not rl.partial_retest(b, "bhanu")


def test_seed_changes_per_retake_and_per_test() -> None:
    b = batch(["a"])
    s0 = rl.seed_of(b, "a")
    b.members["a"].earlier = 1
    s1 = rl.seed_of(b, "a")
    b.taken = [rl.Taken("t1", "T1", (), None, {})]
    assert len({s0, s1, rl.seed_of(b, "a")}) == 3


# ---------------------------------------------------------------- scores, absent, attendance
def test_rt09d_typed_absent_beats_answers_and_clearing_restores_them() -> None:
    t = training()
    b = batch(["bhanu"], delivered=list(SUBS), attempts={"bhanu": raw(100, dict.fromkeys(SUBS, 100))})
    b.members["bhanu"].manual_absent = True
    assert rl.score_of(b, t, "bhanu") is None
    b.members["bhanu"].manual_absent = False
    s = rl.score_of(b, t, "bhanu")
    assert s is not None and s.pct == 100


def test_typed_score_fills_subtopics_and_judges() -> None:
    t = training()
    b = batch(["a"], delivered=list(SUBS))
    b.members["a"].manual_pct = 70
    b.members["a"].manual_subs = {"Clamp": 40}
    s = rl.score_of(b, t, "a")
    assert s is not None and s.subs == {"Torque": 70, "Clamp": 40, "Safety": 70} and s.passed is False


def test_okng_check_passes_only_when_every_point_is_ok() -> None:
    t = training(method="OkNg")
    pts = [rl.Point("p1", "Torque"), rl.Point("p2", "Clamp")]
    b = batch(["a"], points=pts)
    assert rl.score_of(b, t, "a") is None
    b.members["a"].checks = {"p1": "OK"}
    s = rl.score_of(b, t, "a")
    assert s is not None and s.pending == 1 and s.passed is None
    b.members["a"].checks = {"p1": "OK", "p2": "NG"}
    s = rl.score_of(b, t, "a")
    assert s is not None and s.pct == 50 and s.passed is False and s.sub_fails == ["Clamp"]
    b.members["a"].checks = {"p1": "OK", "p2": "OK"}
    assert rl.score_of(b, t, "a").passed is True  # type: ignore[union-attr]


def test_ojt_checklist_groups_steps_by_kind() -> None:
    t = training(method="OkNg", is_ojt=True)
    b = batch(["a"], points=[rl.Point("s1", None, "safety"), rl.Point("s2", None, "torque")])
    b.members["a"].checks = {"s1": "OK", "s2": "NG"}
    s = rl.score_of(b, t, "a")
    assert s is not None and s.subs == {"safety": 100, "torque": 0} and s.passed is False


def test_rt10f_pre_test_is_shown_but_never_decides() -> None:
    t = training(test_plan="prepost")
    b = batch(
        ["bhanu"],
        pre_attempts={"bhanu": raw(30, {"Torque": 30})},
        attempts={"bhanu": raw(100, dict.fromkeys(SUBS, 100))},
    )
    pre = rl.score_of(b, t, "bhanu", pre=True)
    assert pre is not None and pre.pct == 30 and pre.passed is None and pre.sub_fails == []
    assert rl.score_of(b, t, "bhanu").passed is True  # type: ignore[union-attr]


def test_rt10e_mp08_attendance_pre_test_first_then_tests_no_conflict() -> None:
    """Pre-test counts as attendance (its own column). Absent from the pre-test does not make someone absent
    from the test they sat, and the other way round."""
    t = training(test_plan="prepost")
    b = batch(["asha", "bhanu", "chetan"], delivered=list(SUBS))
    b.members["asha"].manual_pre_pct = 60
    b.members["bhanu"].manual_pre_pct = 30
    b.members["chetan"].manual_pre_absent = True
    b.attempts = {"chetan": raw(100, dict.fromkeys(SUBS, 100)), "asha": raw(90, dict.fromkeys(SUBS, 90))}
    cols = rl.attendance_of(b, t)
    assert [c.name for c in cols] == ["Pre-test", "Test"]
    assert cols[0].present == {"asha", "bhanu"}
    assert cols[1].present == {"asha", "chetan"}
    assert rl.absentees_of(b, t) == ["bhanu"]


def test_attendance_has_no_pre_column_when_nobody_sat_it() -> None:
    b = batch(["a"], status="Training")
    assert rl.attendance_of(b, training()) == []


def test_rt06_average_of_three_tests_missed_counts_zero() -> None:
    t = training()
    tests = [
        rl.TestDef("t1", "Test 1", ("Torque",), 1),
        rl.TestDef("t2", "Test 2", ("Clamp", "Safety"), 2),
        rl.TestDef("t3", "Final", (), 3),
    ]
    taken = [
        rl.Taken(
            "t1",
            "Test 1",
            ("Torque",),
            None,
            {
                "asha": rl.TakenRow(100, {"Torque": 100}),
                "bhanu": rl.TakenRow(0, {"Torque": 0}),
                "chetan": rl.TakenRow(0, {"Torque": 0}, absent=True),
            },
        ),
        rl.Taken(
            "t2",
            "Test 2",
            ("Clamp", "Safety"),
            None,
            {
                "asha": rl.TakenRow(100, {"Clamp": 100, "Safety": 100}),
                "bhanu": rl.TakenRow(50, {"Clamp": 50, "Safety": 50}, edited=True),
                "chetan": rl.TakenRow(80, {"Clamp": 80, "Safety": 80}),
            },
        ),
        rl.Taken(
            "t3",
            "Final",
            (),
            None,
            {
                "asha": rl.TakenRow(90, {"Torque": 90, "Clamp": 90, "Safety": 90}),
                "bhanu": rl.TakenRow(70, {"Torque": 70, "Clamp": 70, "Safety": 70}),
                "chetan": rl.TakenRow(80, {"Torque": 80, "Clamp": 80, "Safety": 80}),
            },
        ),
    ]
    b = batch(["asha", "bhanu", "chetan"], tests=tests, taken=taken, final_by="average")
    asha, bhanu, chetan = (rl.final_score_of(b, t, e) for e in ("asha", "bhanu", "chetan"))
    assert asha is not None and asha.pct == 97 and asha.passed is True
    assert bhanu is not None and bhanu.pct == 40 and bhanu.passed is False
    assert (
        chetan is not None and chetan.subs["Torque"] == 40 and "Torque" in chetan.sub_fails and chetan.passed is False
    )
    cols = rl.attendance_of(b, t)
    assert "chetan" not in cols[0].present and all("chetan" in c.present for c in cols[1:])


def test_pass_stays_open_until_every_test_is_saved() -> None:
    t = training()
    tests = [rl.TestDef("t1", "T1", ("Torque",), 1), rl.TestDef("t2", "T2", (), 2)]
    b = batch(
        ["a"], tests=tests, taken=[rl.Taken("t1", "T1", ("Torque",), None, {"a": rl.TakenRow(100, {"Torque": 100})})]
    )
    s = rl.final_score_of(b, t, "a")
    assert s is not None and s.passed is None


def test_rt06c_saved_row_absent_is_zero_on_the_judged_topics() -> None:
    t = training()
    b = batch(["chetan"], tests=[rl.TestDef("t1", "T1", ("Torque",), 1)])
    row = rl.test_row_of(b, t, "chetan")
    assert row.absent and row.pct == 0 and row.subs == {"Torque": 0}


def test_absent_in_every_test_has_no_result() -> None:
    t = training()
    b = batch(["a"], taken=[rl.Taken("t1", "T", (), None, {"a": rl.TakenRow(0, {}, absent=True)})])
    assert rl.final_score_of(b, t, "a") is None


# ---------------------------------------------------------------- schedule
def test_rt07c_day_dates_from_offsets() -> None:
    start = date(2027, 1, 4)
    assert [rl.batch_day(start, d, [0, 14, 30]) for d in (1, 2, 3)] == [
        date(2027, 1, 4),
        date(2027, 1, 18),
        date(2027, 2, 3),
    ]
    assert rl.batch_day(start, 2, None) == date(2027, 1, 5)


def test_rt07g_plan_needs_every_subtopic_and_the_minimum_days() -> None:
    errs = rl.plan_errors(2, {"Torque": [1], "Clamp": [2]}, None, list(SUBS), 3)
    assert any("at least 3" in e for e in errs) and any("Safety has no day" in e for e in errs)
    assert rl.plan_errors(3, {"Torque": [1, 2], "Clamp": [2], "Safety": [3]}, [0, 14, 30], list(SUBS), 1) == []
    assert rl.plan_errors(2, {s: [1] for s in SUBS}, [0, 0], list(SUBS), 1) == ["Days must be in date order"]


def test_topic_days_reads_old_single_numbers() -> None:
    assert rl.topic_days({"Torque": 2}, 3, "Torque") == [2]
    assert rl.topic_days({"Torque": [2, 1, 9]}, 3, "Torque") == [1, 2, 3]
    assert rl.topic_days({}, 1, "Torque") == [1]


def test_rt12_test_before_its_topics_are_taught_cannot_be_saved() -> None:
    plan = {"Torque": [1, 2], "Clamp": [2], "Safety": [3]}
    start, offs = date(2027, 1, 4), [0, 14, 30]
    early = [rl.TestDef("t1", "Test 1", ("Torque",), 1)]
    errs = rl.test_errors(early, set(), plan, 3, list(SUBS), start, offs)
    assert errs and "2027-01-18 or later" in errs[0]
    ok = [rl.TestDef("t1", "Test 1", ("Torque",), 2), rl.TestDef("t2", "Final", (), 3)]
    assert rl.test_errors(ok, set(), plan, 3, list(SUBS), start, offs) == []
    final_early = [rl.TestDef("t2", "Final", (), 2)]
    assert rl.test_errors(final_early, set(), plan, 3, list(SUBS), start, offs)
    assert rl.test_errors(early, {"t1"}, plan, 3, list(SUBS), start, offs) == []  # RT-12d: held test kept


# ---------------------------------------------------------------- result approvals
def flow(*steps: rl.FlowStep, due: dict[str, object] | None = None) -> rl.ResultFlow:
    return rl.ResultFlow("ct", steps, due)


def sc(pct: float, passed: bool | None) -> rl.Score:
    return rl.Score(pct, passed)


NOW = datetime(2027, 1, 10, 9, 0, tzinfo=UTC)


def test_mp11_no_workflow_means_final_at_once() -> None:
    assert rl.build_chain(training(), [sc(100, True)], {}, NOW) == []


def test_wf14_step_conditions() -> None:
    fail, low, allpass = (
        rl.FlowStep("sup", when="anyFail"),
        rl.FlowStep("mgr", when="low", low=60),
        rl.FlowStep("hr", when="allPass"),
    )
    batch_a = [sc(100, True), sc(40, False)]
    retrain = [sc(90, True), sc(80, True)]
    assert rl.step_applies(batch_a, fail) and rl.step_applies(batch_a, low) and not rl.step_applies(batch_a, allpass)
    assert (
        not rl.step_applies(retrain, fail) and not rl.step_applies(retrain, low) and rl.step_applies(retrain, allpass)
    )
    t = training(flow=flow(fail, allpass))
    assert [s.role for s in rl.build_chain(t, retrain, {}, NOW)] == ["hr"]
    assert rl.build_chain(training(flow=flow(fail)), retrain, {}, NOW) == []  # MP-12: skipped, auto-approved


def test_chain_first_step_pending_with_due_and_inform_left_out() -> None:
    t = training(
        flow=flow(
            rl.FlowStep("sup"), rl.FlowStep("hr", inform=True), rl.FlowStep("mgr"), due={"days": 2, "then": "auto"}
        )
    )
    chain = rl.build_chain(t, [sc(100, True)], {}, NOW)
    assert [(s.role, s.status) for s in chain] == [("sup", "pending"), ("mgr", "waiting")]
    assert chain[0].due_at == NOW + timedelta(days=2)
    assert rl.informed_roles(t.flow) == ["hr"]


def test_wf15_two_roles_sign_together() -> None:
    t = training(flow=flow(rl.FlowStep("sup", with_roles=("mgr",))))
    chain = rl.build_chain(t, [sc(100, True)], {}, NOW)
    assert rl.can_approve(chain, {"sup"}, "u1")
    assert rl.approve_step(chain, {"sup"}, "u1", NOW) == "signed"
    assert not rl.can_approve(chain, {"sup"}, "u2")  # sup already signed for its role
    assert rl.can_approve(chain, {"mgr"}, "u2")
    assert rl.approve_step(chain, {"mgr"}, "u2", NOW) == "done"


def test_all_must_sign_and_named_people() -> None:
    t = training(flow=flow(rl.FlowStep("sup", sign="all"), rl.FlowStep("mgr", people=("m9",))))
    chain = rl.build_chain(t, [sc(100, True)], {"sup": 2}, NOW)
    assert chain[0].need == 2
    assert rl.approve_step(chain, {"sup"}, "s1", NOW) == "signed"
    assert not rl.can_approve(chain, {"sup"}, "s1")
    assert rl.approve_step(chain, {"sup"}, "s2", NOW) == "next"
    assert not rl.can_approve(chain, {"mgr"}, "m1") and rl.can_approve(chain, {"mgr"}, "m9")
    assert rl.can_approve(chain, {"central"}, "c1")
    assert rl.approve_step(chain, {"mgr"}, "m9", NOW, "ok") == "done"
    assert chain[1].note == "ok" and chain[1].status == "approved"


def test_wf15_past_time_limit_approved_by_system() -> None:
    t = training(flow=flow(rl.FlowStep("sup", due={"days": 1, "then": "auto"})))
    chain = rl.build_chain(t, [sc(100, True)], {}, NOW)
    assert rl.late_step_action(chain, NOW) is None
    assert rl.late_step_action(chain, NOW + timedelta(days=2)) == ("done", None)
    assert chain[0].by == "System"


def test_late_step_escalates_once() -> None:
    t = training(
        flow=flow(rl.FlowStep("sup", people=("s1",), due={"days": 1, "then": "escalate", "to_role_code": "mgr"}))
    )
    chain = rl.build_chain(t, [sc(100, True)], {}, NOW)
    assert rl.late_step_action(chain, NOW + timedelta(days=2)) == ("escalate", "mgr")
    assert chain[0].role == "mgr" and chain[0].for_ids == () and chain[0].late
    assert rl.late_step_action(chain, NOW + timedelta(days=3)) is None


# ---------------------------------------------------------------- results and re-training
D1 = date(2027, 1, 4)


def past(
    emp: str, pct: float, passed: bool, subs: dict[str, float], rnd: int | None = None, on: date = D1
) -> rl.PastResult:
    return rl.PastResult(emp, "t1", on, "new", pct, passed, subs, rnd)


FIRST = [
    past("asha", 100, True, dict.fromkeys(SUBS, 100)),
    past("bhanu", 67, False, {"Torque": 100, "Clamp": 0, "Safety": 100}),
    past("chetan", 33, False, {"Torque": 100, "Clamp": 0, "Safety": 0}),
    past("divya", 67, False, {"Torque": 100, "Clamp": 0, "Safety": 100}),
]


def test_rt01f_retraining_due_round_one_failed_topics_only() -> None:
    t = training()
    due = {d.employee_id: d for d in rl.retrain_due_of(FIRST, {"t1": t}, set())}
    assert set(due) == {"bhanu", "chetan", "divya"}
    assert due["chetan"].focus == ["Clamp", "Safety"] and due["chetan"].retest == ["Clamp", "Safety"]
    assert due["bhanu"].round == 1 and not due["bhanu"].last


def test_retrain_not_due_while_in_an_open_batch_or_no_eval() -> None:
    assert rl.retrain_due_of(FIRST, {"t1": training()}, {("bhanu", "t1"), ("chetan", "t1"), ("divya", "t1")}) == []
    assert rl.retrain_due_of(FIRST, {"t1": training(crit_type="None")}, set()) == []


def test_rt02ab_retraining_batch_plan() -> None:
    t = training()
    due = rl.retrain_due_of(FIRST, {"t1": t}, set())
    plan = rl.retrain_plan(t, due)
    assert plan.focus == ["Clamp", "Safety"] and plan.days == 1 and plan.round == 1
    assert plan.retest_only["bhanu"] == ["Clamp"] and plan.retest_only["chetan"] == ["Clamp", "Safety"]


def test_rt03d_after_the_last_round_the_manager_decides() -> None:
    t = training()
    rs = [
        *FIRST,
        past("divya", 0, False, {"Clamp": 0}, rnd=1, on=D1 + timedelta(days=5)),
        past("divya", 0, False, {"Clamp": 0}, rnd=2, on=D1 + timedelta(days=9)),
    ]
    due = {d.employee_id: d for d in rl.retrain_due_of(rs, {"t1": t}, set())}
    assert due["divya"].last and due["divya"].decide_role == "mgr" and due["divya"].round == 3
    stop = training(flow=rl.ResultFlow(on_fail=rl.FailRule(after="stop")))
    assert "divya" not in {d.employee_id for d in rl.retrain_due_of(rs, {"t1": stop}, set())}
    whole = training(flow=rl.ResultFlow(on_fail=rl.FailRule(after="whole")))
    d = next(x for x in rl.retrain_due_of(rs, {"t1": whole}, set()) if x.employee_id == "divya")
    assert d.focus == [] and d.retest == [] and d.last


def test_rt02g_partial_retest_keeps_earlier_subtopic_marks() -> None:
    t = training()
    b = batch(
        ["bhanu", "chetan"],
        focus=["Clamp", "Safety"],
        retest_scope="failed",
        delivered=["Clamp", "Safety"],
        retrain_round=1,
    )
    b.members["bhanu"].retest_only = ("Clamp",)
    b.members["chetan"].retest_only = ("Clamp", "Safety")
    b.attempts = {"bhanu": raw(100, {"Clamp": 100}), "chetan": raw(50, {"Clamp": 100, "Safety": 0})}
    out = {r.employee_id: r for r in rl.results_from(b, t, FIRST)}
    assert out["bhanu"].passed and out["bhanu"].subs == {"Torque": 100, "Clamp": 100, "Safety": 100}
    assert not out["chetan"].passed and out["chetan"].subs["Safety"] == 0
    assert out["bhanu"].retrain == {"round": 1, "focus": ["Clamp", "Safety"]}
    assert out["bhanu"].reward_ids == () or out["bhanu"].reward_ids == t.reward_ids


def test_results_carry_rewards_only_when_passed_and_skip_absent() -> None:
    t = training(reward_ids=("l1",))
    b = batch(
        ["a", "b", "c"],
        delivered=list(SUBS),
        attempts={"a": raw(100, dict.fromkeys(SUBS, 100)), "b": raw(10, dict.fromkeys(SUBS, 10))},
    )
    out = {r.employee_id: r for r in rl.results_from(b, t, [])}
    assert out["a"].reward_ids == ("l1",) and out["b"].reward_ids == () and "c" not in out


# ---------------------------------------------------------------- exam clock
def test_remaining_seconds_and_network_grace() -> None:
    start = NOW
    dl = rl.deadline(start, 30)
    assert dl == start + timedelta(minutes=30)
    assert rl.remaining_seconds(dl, start + timedelta(minutes=29, seconds=59, microseconds=1)) == 1
    assert rl.remaining_seconds(dl, dl + timedelta(seconds=5)) == 0
    assert not rl.time_up(dl, dl + timedelta(seconds=30))
    assert rl.time_up(dl, dl + timedelta(seconds=31))
    assert rl.deadline(start, None) is None and not rl.time_up(None, start)


# ---------------------------------------------------------------- score sheet
def test_rt06gh_score_file_errors() -> None:
    by_no = {"E1": "a", "E2": "b", "E9": "x"}
    table = [
        ["Employee ID", "Employee name", "Torque", "Bogus"],
        ["# example", "", "50", "50"],
        ["E1", "A", "abc", "10"],
        ["E1", "A", "10", "10"],
        ["E5", "?", "10", "10"],
        ["E9", "X", "10", "10"],
        ["E2", "B", "120", "10"],
    ]
    chk = rl.check_score_file(table, by_no, {"a", "b"}, ["Torque", "Clamp"], pre=False)
    msgs = " | ".join(e["message"] for e in chk.errors)
    for needle in (
        "Unknown sub-topic column: Bogus",
        "Missing sub-topic column: Clamp",
        "'abc' is not a number",
        "twice",
        "Unknown employee ID E5",
        "not in this batch",
        "120 is not between 0 and 100",
    ):
        assert needle in msgs


def test_rt06i_rt10c_good_files_pass() -> None:
    by_no = {"E1": "a", "E2": "b", "E3": "c"}
    pre = [["Employee ID", "Employee name", "Score (%)"], ["E1", "A", "60"], ["E2", "B", "30"], ["E3", "C", ""]]
    chk = rl.check_score_file(pre, by_no, {"a", "b", "c"}, [], pre=True)
    assert not chk.errors and len(chk.rows) == 3 and not chk.topics and chk.rows[2].absent
    subs = [["Employee ID", "Employee name", "Torque", "Clamp"], ["#", "", "", ""], ["e1", "A", "90", "80%"]]
    chk = rl.check_score_file(subs, by_no, {"a"}, ["Torque", "Clamp"], pre=False)
    assert not chk.errors and chk.topics == ["Torque", "Clamp"] and chk.rows[0].values == [90, 80]


# ---------------------------------------------------------------- refreshers
def test_rf15_refresher_needs_a_pass_and_its_date() -> None:
    t = training(refresher_months=12)
    today = date(2027, 1, 10)
    assert rl.refresher_reason(t, [], False, today) == "Has not passed SIM"
    soon = [past("asha", 90, True, {}, on=date(2026, 1, 20))]
    assert rl.refresher_reason(t, soon, False, today) is None
    late = [past("bhanu", 90, True, {}, on=date(2026, 12, 25))]
    reason = rl.refresher_reason(t, late, False, today)
    assert reason is not None and "not due yet" in reason
    assert rl.refresher_reason(t, soon, True, today) == "Already in a batch of it"
    assert rl.refresher_reason(training(), soon, False, today) == "SIM has no refresher"


@pytest.mark.parametrize(
    ("start", "months", "want"),
    [
        (date(2026, 12, 25), 12, date(2027, 12, 25)),
        (date(2027, 1, 31), 1, date(2027, 2, 28)),
        (date(2027, 1, 7), 12, date(2028, 1, 7)),
    ],
)
def test_add_months(start: date, months: int, want: date) -> None:
    assert rl.add_months(start, months) == want


def test_status_maps_round_trip() -> None:
    assert all(rl.STATUS_FROM_API[rl.STATUS_TO_API[k]] == k for k in rl.STATUS_TO_API)
    assert rl.editable("Training") and not rl.editable("Scoring")
