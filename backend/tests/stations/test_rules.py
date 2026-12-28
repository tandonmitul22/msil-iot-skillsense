"""Unit tests of the station rules (rules.py, parse.py). Ids in the names are the test-plan rows (ST-nn)."""

from __future__ import annotations

from dataclasses import replace

from app.modules.masters.service import four_m_step, wis_for
from app.modules.stations import parse, rules
from tests.stations.conftest import emp


def seat(c: rules.Ctx, key: str) -> rules.Seat:
    return next(s for s in c.seats if s.id == key)


def move(c: rules.Ctx, seat_key: str, employee_id: str | None) -> None:
    """Put a person on a seat (one person, one seat), like allocate/free."""
    c.seats = [
        replace(s, employee_id=employee_id)
        if s.id == seat_key
        else replace(s, employee_id=None)
        if employee_id and s.employee_id == employee_id
        else s
        for s in c.seats
    ]


def lower_l4(c: rules.Ctx, group: str, code: str) -> None:
    for p in rules.l4_of(c, group, code):
        c.skills[p.id] = {**c.skills.get(p.id, {}), code: 3}


# ---------------------------------------------------------------- parser (ST-01..13, 58, 59)
def test_st01_02_03_stations_and_maru(parsed: parse.Parsed) -> None:
    assert [s.code for s in parsed.stations] == ["24R", "24RA", "24RB", "24L", "24C", "25R", "25RB"]
    assert not any(s.code.startswith("ST-") for s in parsed.stations)
    assert [s.maru for s in parsed.stations] == ["A/AR", "A", "A", "A/AR", "A", "A", "A"]


def test_st04_05_seats_and_cover(parsed: parse.Parsed) -> None:
    assert len(parsed.seats) == 20 and all(s.staff_id for s in parsed.seats)
    covers = sorted(s.code for s in parsed.seats if s.kind == "cover")
    assert covers == ["absentee", "absentee", "reliever", "reliever", "surplus", "surplus"]


def test_st06_leads_and_offline_apart(parsed: parse.Parsed) -> None:
    assert len(parsed.leads) == 6
    assert any(o.label == "DPM" for o in parsed.offline)
    codes = {s.code for s in parsed.stations}
    assert not codes & {"Shift Incharge", "Line Incharge", "Supervisor", "DPM", "No2", "ATTRITION"}


def test_st07_seats_match_by_code(parsed: parse.Parsed) -> None:
    by_key = {s.seat_key: s.staff_id for s in parsed.seats}
    assert by_key["A-24R"] == "6072189" and by_key["B-24R"] == "639544"


def test_st08_11_data_checks(parsed: parse.Parsed) -> None:
    text = " | ".join(c.text for c in parsed.checks)
    assert "6072189: group A in deployment, group B" in text
    assert "Chassis Line, Chassis line, Chassis sLine" in text
    assert "Station 25R has 2 names" in text
    assert "Line incharge group A: deployment 639459, role master 147214" in text


def test_st12_nobody_dropped(parsed: parse.Parsed) -> None:
    assert len({s.staff_id for s in parsed.seats}) == 20


def test_st13_file_levels_kept(ctx: rules.Ctx) -> None:
    assert ctx.skills[emp("6072189")]["24RA"] == 4 and ctx.skills[emp("6072189")]["24R"] == 3


def test_st58_59_parser_counts(parsed: parse.Parsed) -> None:
    assert len(parsed.stations) == 7 and len(parsed.seats) == 20 and len(parsed.checks) >= 9
    assert len(parsed.role_leads) >= 4


def test_parser_note_rows_and_blank_rows_are_skipped() -> None:
    files = parse.Files(
        area=[
            ["Production volume", 375],
            [],
            ["Group", "Station", "Station Description", "Maru A/AR"],
            ["A", "X1", "Thing", "A"],
            [None, None, None, None],
        ],
        deployment=[["Group", "Station", "Employee ID"], ["A", "X1", 11]],
    )
    p = parse.parse_files(files)
    assert [s.code for s in p.stations] == ["X1"] and p.seats[0].staff_id == "11"
    assert any(c.id == "skill-none" for c in p.checks)


def test_parsed_round_trips_json(parsed: parse.Parsed) -> None:
    assert parse.Parsed.from_json(parsed.to_json()) == parsed


def test_name_for_is_stable() -> None:
    assert parse.name_for("6072189") == parse.name_for("6072189") and " " in parse.name_for("6072189")
    assert parse.name_for("abc") == "Rajesh Tyagi"


# ---------------------------------------------------------------- verdicts (ST-14..17, 30)
def test_st14_skilled_and_maru_can_sit(ctx: rules.Ctx) -> None:
    v = rules.verdict_for(ctx, emp("6072189"), seat(ctx, "A-24R"))
    assert v.kind == "ok" and v.level == 3


def test_st15_no_maru_pass_maru_first(ctx: rules.Ctx) -> None:
    assert rules.verdict_for(ctx, "EMP-4301", seat(ctx, "A-24R")).kind == "maru"


def test_st16_maru_pass_no_level_needs_ojt(ctx: rules.Ctx) -> None:
    ctx.maru_passed.add("EMP-4301")
    assert rules.verdict_for(ctx, "EMP-4301", seat(ctx, "A-24R")).kind == "ojt"


def test_st17_staff_with_maru_result_no_level(ctx: rules.Ctx) -> None:
    assert rules.maru_passed(ctx, "EMP-2034")
    assert rules.verdict_for(ctx, "EMP-2034", seat(ctx, "A-24R")).kind == "ojt"


def test_st30_bench_person_level3_can_sit(ctx: rules.Ctx) -> None:
    assert rules.verdict_for(ctx, "EMP-1057", seat(ctx, "A-25R")).kind == "ok"


def test_cover_seat_needs_cover_min_stations(ctx: rules.Ctx) -> None:
    sur = seat(ctx, "A-surplus")
    ctx.skills["EMP-4301"] = {"24R": 3, "24RA": 3}
    ctx.maru_passed.add("EMP-4301")
    assert rules.verdict_for(ctx, "EMP-4301", sur).kind in ("ojt", "nomentor")
    ctx.skills["EMP-4301"]["24RB"] = 3
    assert rules.verdict_for(ctx, "EMP-4301", sur).kind == "ok"


def test_cover_seat_without_maru_is_maru(ctx: rules.Ctx) -> None:
    ctx.skills["EMP-4301"] = dict.fromkeys(rules.assembly_codes(ctx), 4)
    assert rules.verdict_for(ctx, "EMP-4301", seat(ctx, "A-surplus")).kind == "maru"


# ---------------------------------------------------------------- L4 and gaps (ST-19..27)
def test_st19_healthy_by_default(ctx: rules.Ctx) -> None:
    assert rules.gaps_of(ctx, "A") == [] and rules.gaps_of(ctx, "B") == []


def test_st20_21_22_l4_per_station(ctx: rules.Ctx) -> None:
    codes = rules.assembly_codes(ctx)
    counts = [len(rules.l4_of(ctx, g, c)) for g in ("A", "B") for c in codes]
    assert len(counts) == 14 and all(n >= 1 for n in counts)
    assert sum(1 for n in counts if n >= 2) >= 6
    assert all(rules.level_of(ctx, p.id, c) >= 4 for g in ("A", "B") for c in codes for p in rules.l4_of(ctx, g, c))


def test_st23_demo_trainees_have_an_l4(ctx: rules.Ctx) -> None:
    assert len(ctx.placements) >= 2
    assert all(any(p.id == pl.mentor_id for p in rules.l4_of(ctx, pl.group, pl.code)) for pl in ctx.placements)


def test_st24_25_no_l4_gap_and_back(ctx: rules.Ctx) -> None:
    keep = {k: dict(v) for k, v in ctx.skills.items()}
    lower_l4(ctx, "A", "24C")
    assert any(g.kind == "no-l4" and g.seat.code == "24C" for g in rules.gaps_of(ctx, "A"))
    ctx.skills = keep
    assert rules.gaps_of(ctx, "A") == []


def test_st26_label_is_l4() -> None:
    assert rules.SENIOR_LABEL == "L4"


def test_st27_reliever_ready(ctx: rules.Ctx) -> None:
    rel = next(r for r in rules.seat_rows(ctx, "A") if r.seat.code == "reliever")
    assert rel.state == "ok"


def test_reliever_not_ready_gap_lists_missing(ctx: rules.Ctx) -> None:
    rel = seat(ctx, "A-reliever")
    assert rel.employee_id
    ctx.skills[rel.employee_id] = {**ctx.skills[rel.employee_id], "25RB": 0}
    gap = next(g for g in rules.gaps_of(ctx, "A") if g.seat.id == "A-reliever")
    assert gap.kind == "reliever" and "25RB" in gap.text


def test_unskilled_and_maru_gap_texts(ctx: rules.Ctx) -> None:
    move(ctx, "A-24C", "EMP-4301")
    g = next(x for x in rules.gaps_of(ctx, "A") if x.seat.id == "A-24C")
    assert g.text == "Has not passed the Maru test" and g.step == "maru"
    ctx.maru_passed.add("EMP-4301")
    g = next(x for x in rules.gaps_of(ctx, "A") if x.seat.id == "A-24C")
    assert g.text == "Not skilled here yet" and g.step == "ojt"


def test_floor_people_rules(ctx: rules.Ctx) -> None:
    ctx.people.append(rules.Person("x1", "X1", "Sup", "SUP"))
    ctx.people.append(rules.Person("x2", "X2", "Held", "RA", hold=True))
    ctx.people.append(rules.Person("x3", "X3", "New", "RA", pending=True))
    ids = {p.id for p in rules.floor_people(ctx)}
    assert not ids & {"x1", "x2", "x3"}


def test_rank_for_orders_ok_then_ojt_then_maru(ctx: rules.Ctx) -> None:
    ranked = rules.rank_for(ctx, seat(ctx, "A-25R"))
    kinds = [r.verdict.kind for r in ranked]
    assert kinds == sorted(kinds, key=lambda k: {"ok": 0, "ojt": 1, "nomentor": 2, "maru": 3}[k])
    oks = [r.verdict.level for r in ranked if r.verdict.kind == "ok"]
    assert oks == sorted(oks, reverse=True)


# ---------------------------------------------------------------- allocate and auto allocate (ST-31..43, 66)
def test_st31_allocate_moves_person(ctx: rules.Ctx) -> None:
    move(ctx, "A-25R", "EMP-1057")
    assert seat(ctx, "A-25R").employee_id == "EMP-1057"
    assert not any(s.employee_id == emp("6072214") for s in ctx.seats)


def _free_three(ctx: rules.Ctx) -> None:
    move(ctx, "A-25R", "EMP-1057")
    for k in ("A-24C", "A-24L", "A-24RB"):
        move(ctx, k, None)


def test_st33_to_38_propose(ctx: rules.Ctx) -> None:
    _free_three(ctx)
    before = list(ctx.seats)
    pl = rules.propose(ctx, "A")
    assert ctx.seats == before  # ST-33
    filled = {f.seat.code: f for f in pl.fills}
    assert "24RB" in filled and "24C" in filled  # ST-34
    assert all(rules.verdict_for(ctx, f.employee_id, f.seat).kind == "ok" for f in pl.fills)  # ST-35
    assert "24L" in filled or any(lf.seat.code == "24L" for lf in pl.left)  # ST-36
    assert not any(f.seat.id == "A-25R" for f in pl.fills)  # ST-37
    used = [f.employee_id for f in pl.fills]
    assert len(set(used)) == len(used)  # ST-38
    assert all(lf.step in ("ojt", "maru") for lf in pl.left[:1])  # ST-39


def test_st40_accept_saves(ctx: rules.Ctx) -> None:
    _free_three(ctx)
    pl = rules.propose(ctx, "A")
    for f in pl.fills:
        move(ctx, f.seat.id, f.employee_id)
    assert all(seat(ctx, f.seat.id).employee_id == f.employee_id for f in pl.fills)


def test_st41_level4_before_level3(ctx: rules.Ctx) -> None:
    move(ctx, "B-24RA", None)
    ctx.skills["EMP-2011"] = {**ctx.skills["EMP-2011"], "24RA": 4}
    ctx.skills["EMP-1063"] = {**ctx.skills["EMP-1063"], "24RA": 3}
    fill = next(f for f in rules.propose(ctx, "B").fills if f.seat.code == "24RA")
    assert fill.level == 4 and fill.employee_id != "EMP-1063"


def test_st42_43_nobody_qualified_ojt_next_step(ctx: rules.Ctx) -> None:
    seated = {s.employee_id for s in ctx.seats if s.employee_id}
    for k, m in ctx.skills.items():
        if "25RB" in m and not (m["25RB"] >= 4 and k in seated):
            del m["25RB"]
    move(ctx, "A-25RB", None)
    pl = rules.propose(ctx, "A")
    lf = next(lf for lf in pl.left if lf.seat.code == "25RB")
    assert not any(f.seat.code == "25RB" for f in pl.fills)
    assert lf.step == "ojt" and lf.employee_id
    assert any(g.seat.code == "25RB" and g.kind == "open" for g in rules.gaps_of(ctx, "A"))


def test_st66_ojt_offered_only_where_station_can_take_trainee(ctx: rules.Ctx) -> None:
    _free_three(ctx)
    lower_l4(ctx, "A", "24RB")
    pl = rules.propose(ctx, "A")
    assert all(lf.step != "ojt" or rules.mentor_for(ctx, "A", lf.code).id for lf in pl.left)


def test_propose_no_free_people_leaves_maru_step() -> None:
    c = rules.Ctx(seats=[rules.Seat("A-X", "A", "station", "X")], stations={"X": ""})
    pl = rules.propose(c, "A")
    assert pl.fills == [] and pl.left[0].step == "maru" and pl.left[0].employee_id is None


# ---------------------------------------------------------------- OJT and trainees (ST-60..65, 85, 86)
def _start(ctx: rules.Ctx, who: str, group: str, code: str) -> rules.Mentor:
    m = rules.mentor_for(ctx, group, code, who)
    if m.id:
        ctx.placements.insert(0, rules.Placement(f"pl-{who}-{code}", who, code, group, m.id, batch_id=f"b-{who}"))
    return m


def test_st60_62_one_trainee_per_station(ctx: rules.Ctx) -> None:
    m = _start(ctx, "EMP-2034", "A", "24L")
    assert m.id and any(p.id == m.id for p in rules.l4_of(ctx, "A", "24L"))  # ST-60
    assert rules.mentor_for(ctx, "A", "24L").reason == "24L already has a trainee: Kavita Joshi"  # ST-61
    assert rules.mentor_for(ctx, "A", "24L", "EMP-1063").id is None  # ST-62
    assert rules.mentor_for(ctx, "A", "24L", "EMP-2034").reason == "Already training at 24L"


def test_st63_other_group_is_separate(ctx: rules.Ctx) -> None:
    _start(ctx, "EMP-2034", "A", "24L")
    assert rules.mentor_for(ctx, "B", "24L").id is not None


def test_st64_65_no_l4_blocks_ojt(ctx: rules.Ctx) -> None:
    lower_l4(ctx, "A", "24RB")
    assert rules.verdict_for(ctx, "EMP-1063", seat(ctx, "A-24RB")).kind == "nomentor"
    assert rules.mentor_for(ctx, "A", "24RB", "EMP-1063").reason == "No L4 at 24RB"
    assert sum(1 for g in rules.gaps_of(ctx, "A") if g.seat.code == "24RB" and g.kind == "no-l4") == 1


def test_st85_86_trainee_frees_station_at_l3(ctx: rules.Ctx) -> None:
    _start(ctx, "EMP-2034", "A", "24L")
    ctx.levels.insert(0, rules.LevelEv("EMP-2034", "24L", 0, 3, "manual"))
    assert rules.mentor_for(ctx, "A", "24L").id is not None  # ST-85
    plan = rules.sync_levels(ctx)
    assert "pl-EMP-2034-24L" in plan.close  # ST-86


# ---------------------------------------------------------------- levels (ST-71..76)
def test_level_of_highest_of_matrix_events_batches() -> None:
    c = rules.Ctx(skills={"e": {"X": 2}})
    assert rules.level_of(c, "e", "X") == 2
    c.levels = [rules.LevelEv("e", "X", 2, 3, "import")]
    assert rules.level_of(c, "e", "X") == 3
    c.batch_passes = [rules.BatchPass("e", "X", "b1", 4)]
    assert rules.level_of(c, "e", "X") == 4


def test_st73_74_manual_change_counts_as_set() -> None:
    c = rules.Ctx(skills={"e": {"X": 4}}, batch_passes=[rules.BatchPass("e", "X", "b1", 4)])
    c.levels = [rules.LevelEv("e", "X", 4, 0, "manual")]
    assert rules.level_of(c, "e", "X") == 0  # ST-74 drop to none
    c.levels = [rules.LevelEv("e", "X", 0, 3, "ojt"), rules.LevelEv("e", "X", 4, 0, "manual")]
    assert rules.level_of(c, "e", "X") == 3  # a later pass raises it
    c.levels = [rules.LevelEv("e", "X", 0, 3, "manual")]
    assert rules.level_of(c, "e", "X") == 3  # ST-73


def test_st71_72_level_change_problem() -> None:
    assert rules.level_change_problem(False, 0, 3) is None
    assert rules.level_change_problem(True, 0, 3) == "A change is already waiting"
    assert rules.level_change_problem(False, 3, 3) == "Already level 3"


def test_st75_76_sync_levels_idempotent() -> None:
    c = rules.Ctx(
        batch_passes=[
            rules.BatchPass("e", "X", "b1", 3),
            rules.BatchPass("f", "X", "b1", 4),
            rules.BatchPass("g", "X", "b1", 1),
        ],
        placements=[
            rules.Placement("p1", "e", "X", "A", "m", batch_id="b1"),
            rules.Placement("p2", "z", "X", "B", "m"),
        ],
    )
    plan = rules.sync_levels(c)
    assert [(lv.employee_id, lv.to_level, lv.source) for lv in plan.add] == [("e", 3, "ojt"), ("f", 4, "l4-test")]
    assert plan.close == ["p1"]
    c.levels = plan.add
    again = rules.sync_levels(c)
    assert again.add == []


# ---------------------------------------------------------------- area master (ST-77..82)
def _app_rows(p: parse.Parsed) -> list[rules.StationData]:
    return [rules.StationData(s.code, s.name, s.line, s.area, s.maru, s.four_m) for s in p.stations]


def test_st77_79_diff_stations(parsed: parse.Parsed) -> None:
    rows = _app_rows(parsed)
    d = rules.diff_stations(rows, rows)
    assert d.added == [] and d.changed == [] and d.removed == []
    app = [replace(r, name="Renamed 24C") if r.code == "24C" else r for r in rows]
    d2 = rules.diff_stations(rows, app)
    assert [s.code for s in d2.changed] == ["24C"]
    d3 = rules.diff_stations(rows[1:], app)
    assert d3.removed == ["24R"]
    d4 = rules.diff_stations(rows, app[1:])
    assert [s.code for s in d4.added] == ["24R"]


def test_st80_82_retire_rules(ctx: rules.Ctx) -> None:
    assert rules.retire_blocked(["24R"], ctx.seats, ctx.placements) == "24R"
    assert rules.retire_blocked(["99X"], ctx.seats, ctx.placements) is None
    open_ojt = [rules.Placement("p", "e", "99X", "A", "m")]
    assert rules.retire_blocked(["99X"], [], open_ojt) == "99X"


def test_st78_81_area_plan_adds_seats_both_groups() -> None:
    plan = rules.area_plan(
        ["24C"], ["24C"], [rules.StationData("24C", "Renamed"), rules.StationData("99X", "Test")], []
    )
    assert [u.code for u in plan.update] == ["24C"] and [a.code for a in plan.add] == ["99X"]
    assert plan.new_seat_keys == [("A", "99X"), ("B", "99X")]
    retire = rules.area_plan(["24C", "99X"], ["24C", "99X"], [], ["99X"])
    assert retire.retire == ["99X"] and retire.drop_seat_codes == ["99X"]


# ---------------------------------------------------------------- gate (ST-70)
def test_st70_gate_only_when_current_stage() -> None:
    gate = rules.Stage("pw", "s1", rules.AREA_GATE, "Allocation", True)
    assert rules.passes_area_gate(gate)
    assert not rules.passes_area_gate(None)
    assert not rules.passes_area_gate(replace(gate, name="Other gate"))
    assert not rules.passes_area_gate(replace(gate, is_gate=False))
    assert not rules.passes_area_gate(replace(gate, type="Training"))


# ---------------------------------------------------------------- WIS (ST-55, 56)
def test_st55_four_m_step() -> None:
    assert four_m_step("Break pipe S/A", "Break pipe S/A ") == ""
    assert four_m_step("Break pipe S/A", "Check clip colour") == "Check clip colour"


def test_st56_standard_wis_has_four_steps(parsed: parse.Parsed) -> None:
    s24r = next(s for s in parsed.stations if s.code == "24R")
    assert len(wis_for(s24r.name, s24r.four_m)) == 4
    assert len(wis_for("Thing", "Check clip colour")) == 5
