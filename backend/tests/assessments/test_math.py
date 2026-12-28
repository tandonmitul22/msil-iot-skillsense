"""Assessment maths: the checks of tools/sim-assessments.mjs with the same numbers (test-plan AS-01..AS-54)."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest

from app.modules.assessments import math as m
from app.modules.papers.scoring import PASS_MIN

SUBS = tuple(m.ASub(f"s{i}", f"S{i}") for i in range(10))
GROUPS = (
    m.AGroup("A", "A", 55, 50, tuple(s.id for s in SUBS[:7])),
    m.AGroup("B", "B", 45, 70, tuple(s.id for s in SUBS[7:])),
)


def d(**over: object) -> m.ADef:
    base = m.ADef(subtopics=SUBS, groups=GROUPS, overall_pass=65, basis="each", mode="marks", count=12)
    return replace(base, **over)  # type: ignore[arg-type]


def sit(a: float, b: float) -> dict[str, float]:
    return {s.id: (a if i < 7 else b) for i, s in enumerate(SUBS)}


def twelve(f: object) -> list[m.Subs]:
    return [f(i) for i in range(12)]  # type: ignore[operator]


def zero_groups() -> tuple[m.AGroup, ...]:
    return tuple(replace(g, pass_mark=0) for g in GROUPS)


# ---------------------------------------------------------------- set-up checks
def test_as01_valid_setup_has_no_issues() -> None:
    assert m.issues_of("Monthly", d()) == []


def test_as02_weights_must_add_to_100() -> None:
    bad = d(groups=(replace(GROUPS[0], weight=50), GROUPS[1]))
    assert "Weights must add up to 100" in m.issues_of("x", bad)


def test_as03_subtopic_in_no_group_is_blocked() -> None:
    bad = d(groups=(replace(GROUPS[0], sub_ids=("s0",)), GROUPS[1]))
    assert "A sub-topic is in no group" in m.issues_of("x", bad)


def test_as04_subtopic_in_two_groups_is_blocked() -> None:
    bad = d(groups=(GROUPS[0], replace(GROUPS[1], sub_ids=(*GROUPS[1].sub_ids, "s0"))))
    assert "A sub-topic is in two groups" in m.issues_of("x", bad)


def test_as05_weight_zero_is_blocked() -> None:
    bad = d(groups=(replace(GROUPS[0], weight=0), replace(GROUPS[1], weight=100)))
    assert "Every group needs a weight above 0" in m.issues_of("x", bad)


def test_as06_pass_zero_is_allowed() -> None:
    assert m.issues_of("x", d(overall_pass=0, groups=zero_groups())) == []


@pytest.mark.parametrize(
    ("change", "issue"),
    [
        ({"subtopics": ()}, "Add a sub-topic"),
        ({"subtopics": (*SUBS[:9], m.ASub("s9", " "))}, "A sub-topic has no name"),
        ({"groups": ()}, "Add a group"),
        ({"groups": (replace(GROUPS[0], name=""), GROUPS[1])}, "A group has no name"),
        ({"groups": (GROUPS[0], replace(GROUPS[1], sub_ids=()))}, "A group has no sub-topic"),
        ({"overall_pass": 101}, "Pass marks go from 0 to 100"),
        ({"groups": (replace(GROUPS[0], pass_mark=-1), GROUPS[1])}, "Pass marks go from 0 to 100"),
        ({"count": 0}, "At least one test"),
    ],
)
def test_other_setup_issues(change: dict[str, object], issue: str) -> None:
    assert issue in m.issues_of("x", d(**change))


def test_name_is_needed() -> None:
    assert "Name is empty" in m.issues_of("  ", d())


# ---------------------------------------------------------------- one test
def test_as07_strong_passes() -> None:
    s = m.score_subs(d(), sit(82, 90))
    assert (s.pct, s.ok) == (85.6, True)


def test_as08_group_a_fails_the_test_though_overall_passes() -> None:
    s = m.score_subs(d(), sit(45, 100))
    assert (s.pct, s.overall_ok, s.ok, s.failed) == (69.75, True, False, ["A"])


def test_as09_group_b_below_70_fails() -> None:
    s = m.score_subs(d(), sit(90, 65))
    assert (s.pct, s.ok, s.failed) == (78.75, False, ["B"])


def test_as10_exact_mark_meets() -> None:
    assert m.score_subs(d(), sit(50, 90)).groups[0].ok is True


def test_as11_overall_low_fails() -> None:
    assert m.score_subs(d(overall_pass=90), sit(82, 90)).ok is False


def test_as12_max_with_a_under_50() -> None:
    pct = m.score_subs(d(), sit(49.99, 100)).pct
    assert pct is not None and pct < 72.5


# ---------------------------------------------------------------- many tests, basis
MOSTLY_GOOD = twelve(lambda i: sit(45, 100) if i == 5 else sit(80, 85))
ALL_GOOD = twelve(lambda _i: sit(80, 85))


def test_as13_each_one_failed_test_fails() -> None:
    assert m.final_of(d(basis="each"), MOSTLY_GOOD).verdict == "fail"


def test_as14_overall_passes_on_average() -> None:
    assert m.final_of(d(basis="overall"), MOSTLY_GOOD).verdict == "pass"


def test_as15_both_fails_on_one_failed_test() -> None:
    assert m.final_of(d(basis="both"), MOSTLY_GOOD).verdict == "fail"


def test_as16_each_test_below_overall_fails() -> None:
    assert m.final_of(d(basis="each"), twelve(lambda _i: sit(52, 72))).verdict == "fail"


@pytest.mark.parametrize("basis", ["each", "overall", "both"])
def test_all_good_passes(basis: str) -> None:
    assert m.final_of(d(basis=basis), ALL_GOOD).verdict == "pass"


def test_as18_running_until_last_test() -> None:
    assert m.final_of(d(basis="overall"), ALL_GOOD[:5]).verdict == "running"


def test_as19_each_early_fail_decides() -> None:
    f = m.final_of(d(basis="each"), [sit(45, 100)])
    assert (f.verdict, f.why) == ("fail", "Test 1: A below its mark")


def test_as20_overall_early_bad_test_does_not_decide() -> None:
    assert m.final_of(d(basis="overall"), [sit(45, 100)]).verdict == "running"


def test_as21_group_rule_on_the_average() -> None:
    f = m.final_of(d(basis="overall"), twelve(lambda _i: sit(45, 100)))
    assert (f.verdict, f.why) == ("fail", "Average: A below its mark")


def test_as22_average_of_12_is_the_mean() -> None:
    tests = [*twelve(lambda _i: sit(80, 80))[:11], sit(40, 40)]
    assert m.final_of(d(basis="overall"), tests).avg == 76.67


# ---------------------------------------------------------------- absent and never sat
MISSED = [*ALL_GOOD[:11], None]


def test_as23_each_missed_test_is_not_a_pass() -> None:
    f = m.final_of(d(basis="each"), MISSED)
    assert (f.verdict, f.why) == ("fail", "Missed test 12")


def test_as24_overall_missed_counts_zero_but_may_pass() -> None:
    assert m.final_of(d(basis="overall", overall_pass=60), MISSED).verdict == "pass"


def test_as25_never_sat_fails() -> None:
    f = m.final_of(d(basis="overall"), twelve(lambda _i: None))
    assert (f.verdict, f.why, f.held) == ("fail", "Did not sit any test", 0)


def test_as26_never_sat_fails_even_at_zero_pass() -> None:
    zero = d(basis="both", overall_pass=0, groups=zero_groups())
    assert m.final_of(zero, twelve(lambda _i: None)).verdict == "fail"


# ---------------------------------------------------------------- 0% pass
ZERO = d(overall_pass=0, groups=zero_groups(), basis="both")


def test_as27_zero_pass_sat_with_zero_marks_passes() -> None:
    assert m.final_of(ZERO, twelve(lambda _i: sit(0, 0))).verdict == "pass"


def test_as28_zero_pass_one_sat_rest_missed_fails() -> None:
    assert m.final_of(ZERO, [sit(0, 0), *twelve(lambda _i: None)[1:]]).verdict == "fail"


def test_as29_zero_pass_single_test_sat() -> None:
    assert m.final_of(replace(ZERO, count=1), [sit(0, 0)]).verdict == "pass"


def test_as30_zero_pass_single_test_absent() -> None:
    assert m.final_of(replace(ZERO, count=1), [None]).verdict == "fail"


def test_as31_pass_min_is_zero() -> None:
    assert PASS_MIN == 0


# ---------------------------------------------------------------- OK/NG sheet with marks
OK_DEF = d(
    mode="okng",
    count=1,
    overall_pass=60,
    subtopics=tuple(replace(s, marks=2 if i < 7 else 1) for i, s in enumerate(SUBS)),
)
QS = [m.Point("q1", "s0", 5), m.Point("q2", "s0", 5), *[m.Point(f"r{i}", s.id, 4) for i, s in enumerate(SUBS[1:])]]


def answers(*ng: str) -> dict[str, str | None]:
    return {q.id: ("NG" if q.id in ng else "OK") for q in QS}


def test_as32_one_ng_of_two_equal_points_is_50() -> None:
    assert m.okng_subs(QS, answers("q2"))["s0"] == 50


def test_as33_all_ok_subtopic_is_100() -> None:
    assert m.okng_subs(QS, answers("q2"))["s1"] == 100


def test_as34_okng_with_an_ng_still_passes_below_100() -> None:
    assert m.final_of(OK_DEF, [m.okng_subs(QS, answers("q2"))]).verdict == "pass"


def test_as35_group_a_weighted_by_subtopic_marks() -> None:
    assert m.score_subs(OK_DEF, m.okng_subs(QS, answers("q2"))).groups[0].pct == 92.86


def test_as36_a_exactly_50_passes_group_a() -> None:
    s = m.score_subs(OK_DEF, m.okng_subs(QS, answers("q2", "r0", "r1", "r2")))
    assert (s.groups[0].pct, s.groups[0].ok) == (50, True)


def test_as37_one_more_ng_fails_though_overall_above_60() -> None:
    s = m.score_subs(OK_DEF, m.okng_subs(QS, answers("q2", "r0", "r1", "r2", "r3")))
    assert (s.overall_ok, s.ok) == (True, False)


def test_as38_unanswered_counts_as_ng() -> None:
    assert m.okng_subs([m.Point("a", "s0", 2)], {})["s0"] == 0


def test_as39_weighting_by_marks_two_to_one() -> None:
    dd = m.ADef(
        subtopics=(m.ASub("x", "x", 2), m.ASub("y", "y", 1)),
        groups=(m.AGroup("G", "G", 100, 0, ("x", "y")),),
        overall_pass=0,
        basis="each",
        mode="okng",
        count=1,
    )
    assert m.score_subs(dd, {"x": 100, "y": 0}).pct == 66.67


def test_okng_def_takes_marks_from_points() -> None:
    dd = m.def_with_point_marks(replace(OK_DEF, subtopics=SUBS), QS)
    assert (dd.subtopics[0].marks, dd.subtopics[1].marks) == (10, 4)
    assert m.def_with_point_marks(d(), QS) == d()


# ---------------------------------------------------------------- test dates
def test_as40_monthly_dates() -> None:
    assert m.test_dates(date(2026, 1, 5), "Monthly", 3) == [date(2026, 1, 5), date(2026, 2, 5), date(2026, 3, 5)]


def test_as41_31_jan_plus_one_month_is_28_feb() -> None:
    assert m.test_dates(date(2026, 1, 31), "Monthly", 2) == [date(2026, 1, 31), date(2026, 2, 28)]


def test_as42_quarterly() -> None:
    assert m.test_dates(date(2026, 1, 15), "Quarterly", 3) == [date(2026, 1, 15), date(2026, 4, 15), date(2026, 7, 15)]


def test_as43_one_time_is_one_date() -> None:
    assert m.test_dates(date(2026, 1, 15), "One time", 1) == [date(2026, 1, 15)]


def test_yearly_crosses_years_and_leap_day() -> None:
    assert m.test_dates(date(2028, 2, 29), "Yearly", 2) == [date(2028, 2, 29), date(2029, 2, 28)]


def test_demo_seed_passes_every_test() -> None:
    for i in range(8):
        for k in range(3):
            a, b = 70 + ((i * 7 + k * 5) % 20), 76 + ((i * 3 + k * 4) % 20)
            s = {x.id: min(100, (a if j < 7 else b) + ((j * 3) % 7) - 3) for j, x in enumerate(SUBS)}
            assert m.score_subs(d(), s).ok


# ---------------------------------------------------------------- OK/NG fixed sheet from the paper
SD = (m.ASub("x", "Torque"), m.ASub("y", "Fitment"), m.ASub("z", "Safety"))
PAPER = [
    m.SheetQ("p1", "Bolt marked", 3, "Torque"),
    m.SheetQ("p2", "Torque value", 1, "Torque"),
    m.SheetQ("p3", "Gap even", 2, "Fitment"),
    m.SheetQ("p4", "", 2, "Fitment"),
    m.SheetQ("p5", "Old point", 2, "Removed"),
    m.SheetQ("p6", "Zero marks", 0, "Safety"),
]
SDEF = m.ADef(
    subtopics=(m.ASub("x", "Torque", 4), m.ASub("y", "Fitment", 2)),
    groups=(m.AGroup("G", "G", 100, 60, ("x", "y")),),
    overall_pass=70,
    basis="each",
    mode="okng",
    count=1,
)


def test_as44_sheet_leaves_out_bad_points() -> None:
    assert [p.id for p in m.sheet_points(PAPER, SD)] == ["p1", "p2", "p3"]


def test_as45_point_goes_under_its_subtopic() -> None:
    assert [p.sub_id for p in m.sheet_points(PAPER, SD)] == ["x", "x", "y"]


def test_as46_marks_per_point_give_subtopic_pct() -> None:
    assert m.okng_subs(m.sheet_points(PAPER, SD), {"p1": "OK", "p2": "NG", "p3": "OK"}) == {"x": 75, "y": 100}


def test_as47_weighted_4_to_2_passes() -> None:
    s = m.score_subs(SDEF, m.okng_subs(m.sheet_points(PAPER, SD), {"p1": "OK", "p2": "NG", "p3": "OK"}))
    assert (s.pct, s.ok) == (83.33, True)


def test_as48_fails_when_heavy_point_is_ng() -> None:
    s = m.score_subs(SDEF, m.okng_subs(m.sheet_points(PAPER, SD), {"p1": "NG", "p2": "OK", "p3": "OK"}))
    assert (s.pct, s.ok) == (50, False)


# ---------------------------------------------------------------- a test held in the app
def test_as49_sitting_marks_per_subtopic() -> None:
    rows = [("Torque", 2, 2), ("Torque", 0, 2), ("Fitment", 5, 5), ("Other", 9, 9)]
    assert m.subs_from_marks(SD, rows) == {"x": 50, "y": 100, "z": 0}


def test_as50_absent_counts_zero_in_average() -> None:
    assert m.final_of(d(basis="overall", count=2), [sit(80, 80), None], total=2).avg == 40


def test_as51_absent_never_passes_its_own_test() -> None:
    assert m.final_of(d(basis="each", count=1), [None], total=1).verdict == "fail"


T0 = 1_800_000_000_000.0


def test_as52_time_left() -> None:
    assert m.seconds_left(T0, 30, T0 + 10_000) == 1790


def test_as53_time_up_is_zero_never_negative() -> None:
    assert m.seconds_left(T0, 30, T0 + 4_000_000) == 0


def test_as54_no_limit_or_no_start_is_none() -> None:
    assert (m.seconds_left(T0, None, T0 + 5000), m.seconds_left(None, 30, T0 + 5000)) == (None, None)


def test_average_subs_none_when_never_sat() -> None:
    assert m.average_subs(d(), [None, None]) is None


def test_reason_for_low_overall() -> None:
    f = m.final_of(d(basis="overall", count=1, overall_pass=90), [sit(80, 80)])
    assert f.why == "Average: 80% is below the overall mark"
