"""Station rules, pure: levels, L4, trainee, verdicts, auto allocate, gaps, level sync, area changes.

Line-by-line port of frontend/src/store/stations.ts (levelOf, l4Of, traineeOf, mentorFor, verdictFor,
floorPeople, rankFor, propose, seatRows, gapsOf, syncLevels, askArea, diffStations, demoSkills).
The service builds a `Ctx` from the database and calls these; the unit tests build one by hand.
Ids are strings here (the service passes str(uuid)).

Rules (28 Dec): a station has several L4 and several L3 people but only ONE trainee per group. A person
below level 3 may start OJT at a station only when it has an L4 (same group) and no trainee yet. The
trainee stays the trainee until level 3 at that station.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Literal

from app.core.config import get_settings

SENIOR_LABEL = "L4"
SKILLED = 3
COVER_MIN = 3
# MSIL floor categories from the settings (SKILLSENSE_STATIONS_FLOOR_CATEGORIES), read once at import. The Maru and
# OJT training codes are per plant (org.service.station_codes: plant row, else the settings default).
FLOOR_CATEGORIES = tuple(get_settings().stations_floor_categories)
AREA_GATE = "Area / line allocation"

VerdictKind = Literal["ok", "ojt", "nomentor", "maru"]
GroupLiteral = Literal["A", "B"]
PlacementStatus = Literal["ojt", "passed", "stopped"]


@dataclass(frozen=True)
class Person:
    id: str
    emp_no: str
    name: str
    category: str
    pending: bool = False
    hold: bool = False


@dataclass(frozen=True)
class Seat:
    id: str
    group: str
    kind: str  # station | cover
    code: str
    employee_id: str | None = None


@dataclass(frozen=True)
class LevelEv:
    employee_id: str
    code: str
    from_level: int
    to_level: int
    source: str
    at: datetime | None = None
    ref: str | None = None


@dataclass(frozen=True)
class Placement:
    id: str
    employee_id: str
    code: str
    group: str
    mentor_id: str
    status: str = "ojt"
    batch_id: str | None = None


@dataclass(frozen=True)
class BatchPass:
    """A passed result of a Done batch whose member was trained at `code`; rank = highest Level reward."""

    employee_id: str
    code: str
    batch_id: str
    rank: int
    on: datetime | None = None


@dataclass
class Ctx:
    people: list[Person] = field(default_factory=list)
    seats: list[Seat] = field(default_factory=list)
    stations: dict[str, str] = field(default_factory=dict)  # code -> maru
    skills: dict[str, dict[str, int]] = field(default_factory=dict)  # employee -> code -> level
    levels: list[LevelEv] = field(default_factory=list)  # newest first
    placements: list[Placement] = field(default_factory=list)
    batch_passes: list[BatchPass] = field(default_factory=list)
    maru_passed: set[str] = field(default_factory=set)

    def person(self, employee_id: str | None) -> Person | None:
        return next((p for p in self.people if p.id == employee_id), None)

    def name_of(self, employee_id: str | None) -> str:
        p = self.person(employee_id)
        return p.name if p else (employee_id or "")


# ---------------------------------------------------------------- levels
def level_of(c: Ctx, employee_id: str, code: str) -> int:
    """A manual change counts as it was set, unless a later event raises it. Otherwise the highest of
    the skill matrix, the level events and the level reward of a passed OJT / L4 batch at that station."""
    evs = [lv for lv in c.levels if lv.employee_id == employee_id and lv.code == code]
    manual = next((i for i, lv in enumerate(evs) if lv.source == "manual"), -1)
    if manual >= 0:
        return max([evs[manual].to_level, *(lv.to_level for lv in evs[:manual])])
    lvl = max([c.skills.get(employee_id, {}).get(code, 0), *(lv.to_level for lv in evs)])
    # shortcut: a reward taken away by deskilling (rewardsHeld().lost) still counts; add it when W2-5 exposes it.
    for bp in c.batch_passes:
        if bp.employee_id == employee_id and bp.code == code:
            lvl = max(lvl, bp.rank)
    return lvl


def maru_passed(c: Ctx, employee_id: str) -> bool:
    return employee_id in c.maru_passed


def seat_of(c: Ctx, employee_id: str) -> Seat | None:
    return next((s for s in c.seats if s.employee_id == employee_id), None)


def l4_of(c: Ctx, group: str, code: str) -> list[Person]:
    """The L4 people of a station: level 4 there and on a seat of this group. Several are fine."""
    out = []
    for p in c.people:
        if level_of(c, p.id, code) >= 4:
            s = seat_of(c, p.id)
            if s is not None and s.group == group:
                out.append(p)
    return out


def trainee_of(c: Ctx, group: str, code: str) -> Placement | None:
    """The trainee of a station (one at a time), until level 3 there."""
    return next(
        (
            p
            for p in c.placements
            if p.status == "ojt" and p.group == group and p.code == code and level_of(c, p.employee_id, code) < SKILLED
        ),
        None,
    )


@dataclass(frozen=True)
class Mentor:
    id: str | None
    reason: str


def mentor_for(c: Ctx, group: str, code: str, employee_id: str | None = None) -> Mentor:
    """Who may guide a trainee at a station: an L4 of that station, and the station has no trainee yet."""
    t = trainee_of(c, group, code)
    if t is not None:
        if t.employee_id == employee_id:
            return Mentor(None, f"Already training at {code}")
        return Mentor(None, f"{code} already has a trainee: {c.name_of(t.employee_id)}")
    l4 = l4_of(c, group, code)
    if not l4:
        return Mentor(None, f"No L4 at {code}")
    return Mentor(l4[0].id, "")


@dataclass(frozen=True)
class Verdict:
    kind: VerdictKind
    level: int
    missing: tuple[str, ...] = ()
    mentor_id: str | None = None
    reason: str | None = None


def assembly_codes(c: Ctx) -> list[str]:
    seen: dict[str, None] = {}
    for s in c.seats:
        if s.kind == "station":
            seen[s.code] = None
    return list(seen)


def _need_ojt(c: Ctx, group: str, level: int, missing: Sequence[str], employee_id: str | None) -> Verdict:
    m = mentor_for(c, group, missing[0], employee_id)
    if m.id:
        return Verdict("ojt", level, tuple(missing), mentor_id=m.id)
    return Verdict("nomentor", level, tuple(missing), reason=m.reason)


def verdict_for(c: Ctx, employee_id: str, seat: Seat) -> Verdict:
    """Can this person sit on this seat: ok, needs OJT (with an L4), no L4 for OJT, or Maru test first."""
    if seat.kind == "station":
        level = level_of(c, employee_id, seat.code)
        if c.stations.get(seat.code) and not maru_passed(c, employee_id):
            return Verdict("maru", level, (seat.code,))
        if level >= SKILLED:
            return Verdict("ok", level)
        return _need_ojt(c, seat.group, level, [seat.code], employee_id)
    codes = assembly_codes(c)
    need = len(codes) if seat.code == "reliever" else COVER_MIN
    have = [x for x in codes if level_of(c, employee_id, x) >= SKILLED]
    level = min(level_of(c, employee_id, x) for x in have) if have else 0
    missing = [x for x in codes if x not in have]
    if not maru_passed(c, employee_id):
        return Verdict("maru", level, tuple(missing))
    if len(have) >= need:
        return Verdict("ok", level)
    return _need_ojt(c, seat.group, level, missing, employee_id)


def floor_people(c: Ctx) -> list[Person]:
    return [p for p in c.people if not p.pending and not p.hold and p.category in FLOOR_CATEGORIES]


_ORDER: dict[str, int] = {"ok": 0, "ojt": 1, "nomentor": 2, "maru": 3}


@dataclass(frozen=True)
class Ranked:
    person: Person
    verdict: Verdict
    at: Seat | None


def rank_for(c: Ctx, seat: Seat) -> list[Ranked]:
    """People ranked for one seat: can sit now (L4 first), then needs OJT, then no L4 for OJT, then Maru."""
    rows = [Ranked(p, verdict_for(c, p.id, seat), seat_of(c, p.id)) for p in floor_people(c)]
    return sorted(rows, key=lambda r: (_ORDER[r.verdict.kind], -r.verdict.level, r.person.name))


# ---------------------------------------------------------------- auto allocate
@dataclass(frozen=True)
class Fill:
    seat: Seat
    employee_id: str
    level: int


@dataclass(frozen=True)
class Left:
    seat: Seat
    step: str  # ojt | maru | nomentor
    employee_id: str | None
    code: str
    reason: str | None = None


@dataclass(frozen=True)
class Proposal:
    group: str
    fills: list[Fill]
    left: list[Left]


def propose(c: Ctx, group: str) -> Proposal:
    """Fill the open seats of a group. Filled seats stay. Only qualified people (level, and Maru where
    the station needs it). Best first: highest level, then fewest other skills (all-rounders stay free for
    cover seats), then staff ID. Scarcest seat first; stations before cover seats. Saves nothing."""
    open_seats = [s for s in c.seats if s.group == group and not s.employee_id]
    used: set[str] = set()
    free = [p for p in floor_people(c) if seat_of(c, p.id) is None]
    codes = assembly_codes(c)

    def skill_count(pid: str) -> int:
        return sum(1 for x in codes if level_of(c, pid, x) >= SKILLED)

    def qualified(seat: Seat) -> list[Person]:
        return [p for p in free if p.id not in used and verdict_for(c, p.id, seat).kind == "ok"]

    order = sorted(open_seats, key=lambda s: (s.kind != "station", len(qualified(s))))
    fills: list[Fill] = []
    left: list[Left] = []
    for seat in order:
        cands = qualified(seat)
        if cands:
            best = sorted(cands, key=lambda p: (-verdict_for(c, p.id, seat).level, skill_count(p.id), p.emp_no))[0]
            used.add(best.id)
            fills.append(Fill(seat, best.id, verdict_for(c, best.id, seat).level))
            continue
        pool = [p for p in free if p.id not in used]

        def by_kind(kind: str, seat: Seat = seat, pool: list[Person] = pool) -> Person | None:
            hits = [p for p in pool if verdict_for(c, p.id, seat).kind == kind]
            return sorted(hits, key=lambda p: (-skill_count(p.id), p.emp_no))[0] if hits else None

        with_ojt = by_kind("ojt")
        blocked = None if with_ojt else by_kind("nomentor")
        who = with_ojt or blocked or (sorted(pool, key=lambda p: -skill_count(p.id))[0] if pool else None)
        v = verdict_for(c, who.id, seat) if who else None
        left.append(
            Left(
                seat=seat,
                step="ojt" if with_ojt else "nomentor" if blocked else "maru",
                employee_id=who.id if who else None,
                code=v.missing[0] if v and v.missing else seat.code,
                reason=v.reason if v else None,
            )
        )
    pos = {s.id: i for i, s in enumerate(open_seats)}
    return Proposal(
        group,
        sorted(fills, key=lambda f: pos[f.seat.id]),
        sorted(left, key=lambda lf: pos[lf.seat.id]),
    )


# ---------------------------------------------------------------- gaps
@dataclass(frozen=True)
class SeatRowInfo:
    seat: Seat
    occupant: str | None
    verdict: Verdict | None
    others: int
    l4s: list[str]
    state: str  # ok | open | unskilled


def seat_rows(c: Ctx, group: str) -> list[SeatRowInfo]:
    out = []
    floor = floor_people(c)
    for seat in (s for s in c.seats if s.group == group):
        verdict = verdict_for(c, seat.employee_id, seat) if seat.employee_id else None
        others = sum(1 for p in floor if p.id != seat.employee_id and verdict_for(c, p.id, seat).kind == "ok")
        l4s = [p.id for p in l4_of(c, group, seat.code)] if seat.kind == "station" else []
        state = "open" if not seat.employee_id else "ok" if verdict and verdict.kind == "ok" else "unskilled"
        out.append(SeatRowInfo(seat, seat.employee_id, verdict, others, l4s, state))
    return out


@dataclass(frozen=True)
class Gap:
    id: str
    group: str
    seat: Seat
    kind: str  # open | unskilled | no-l4 | reliever
    text: str
    step: str  # ojt | maru | allocate | none


def gaps_of(c: Ctx, group: str) -> list[Gap]:
    """Empty seats, people not skilled at their seat, stations with no L4, a Reliever who is not ready.
    Each problem is listed once."""
    out: list[Gap] = []
    for r in seat_rows(c, group):
        if r.state == "open":
            out.append(Gap(f"{r.seat.id}-open", group, r.seat, "open", "Nobody on this seat", "allocate"))
        elif r.state == "unskilled" and r.verdict is not None:
            v = r.verdict
            if v.kind == "maru":
                text = "Has not passed the Maru test"
            elif r.seat.code == "reliever":
                text = f"Not ready: needs {', '.join(v.missing)}"
            else:
                text = "Not skilled here yet"
            kind = "reliever" if r.seat.code == "reliever" else "unskilled"
            step = "maru" if v.kind == "maru" else "none" if v.kind == "nomentor" else "ojt"
            out.append(Gap(f"{r.seat.id}-skill", group, r.seat, kind, text, step))
        if r.seat.kind == "station" and not r.l4s:
            out.append(Gap(f"{r.seat.id}-l4", group, r.seat, "no-l4", "No L4 here", "none"))
    return out


# ---------------------------------------------------------------- pathway gate
@dataclass(frozen=True)
class Stage:
    """The person's current pathway stage as the pathways module reports it."""

    pathway_id: str
    stage_key: str
    name: str
    type: str
    is_gate: bool


def passes_area_gate(stage: Stage | None) -> bool:
    """An allocation passes the gate "Area / line allocation" only when that gate is the current stage."""
    return stage is not None and stage.is_gate and stage.type == "Allocation" and stage.name == AREA_GATE


# ---------------------------------------------------------------- level sync
def level_for_rank(rank: int) -> int:
    return 4 if rank >= 4 else 3 if rank >= 3 else 0


@dataclass(frozen=True)
class SyncPlan:
    add: list[LevelEv]
    close: list[str]  # placement ids that pass


def sync_levels(c: Ctx) -> SyncPlan:
    """Level 3 / 4 event of every passed OJT / L4 batch that has none yet, and the placements that close
    (level 3 reached, or the placement's own batch passed). Safe to run again and again."""
    add: list[LevelEv] = []
    have = {(lv.ref, lv.employee_id) for lv in c.levels if lv.ref}
    for bp in c.batch_passes:
        to = level_for_rank(bp.rank)
        if not to or (bp.batch_id, bp.employee_id) in have:
            continue
        have.add((bp.batch_id, bp.employee_id))
        add.append(
            LevelEv(
                employee_id=bp.employee_id,
                code=bp.code,
                from_level=level_of(c, bp.employee_id, bp.code),
                to_level=to,
                source="l4-test" if to == 4 else "ojt",
                at=bp.on,
                ref=bp.batch_id,
            )
        )
    after = replace(c, levels=[*add, *c.levels])
    passed_in = {(bp.batch_id, bp.employee_id) for bp in c.batch_passes}
    close = [
        p.id
        for p in c.placements
        if p.status == "ojt"
        and (level_of(after, p.employee_id, p.code) >= SKILLED or (p.batch_id, p.employee_id) in passed_in)
    ]
    return SyncPlan(add, close)


# ---------------------------------------------------------------- manual level change
def level_change_problem(waiting: bool, current: int, to: int) -> str | None:
    """Why a manual level change cannot be asked, or None. One request per person and station at a time."""
    if waiting:
        return "A change is already waiting"
    if to == current:
        return f"Already level {current}"
    return None


# ---------------------------------------------------------------- area master changes
@dataclass(frozen=True)
class StationData:
    code: str
    name: str
    line: str = ""
    area: str = ""
    maru: str = ""
    four_m: str = ""


def same_station(a: StationData, b: StationData) -> bool:
    return (a.name, a.line, a.area, a.maru, a.four_m) == (b.name, b.line, b.area, b.maru, b.four_m)


@dataclass(frozen=True)
class StationDiff:
    added: list[StationData]
    changed: list[StationData]
    removed: list[str]


def diff_stations(file_rows: Sequence[StationData], app_rows: Sequence[StationData]) -> StationDiff:
    """Which station rows of a parsed file differ from the app: added, changed, or in the app only."""
    app = {s.code: s for s in app_rows}
    in_file = {s.code for s in file_rows}
    return StationDiff(
        added=[s for s in file_rows if s.code not in app],
        changed=[s for s in file_rows if s.code in app and not same_station(app[s.code], s)],
        removed=[s.code for s in app_rows if s.code not in in_file],
    )


def retire_blocked(retire: Iterable[str], seats: Sequence[Seat], placements: Sequence[Placement]) -> str | None:
    """The first station to retire that still has somebody on a seat or an open OJT."""
    for code in retire:
        if any(s.code == code and s.employee_id for s in seats) or any(
            p.code == code and p.status == "ojt" for p in placements
        ):
            return code
    return None


@dataclass(frozen=True)
class AreaPlan:
    update: list[StationData]
    add: list[StationData]
    retire: list[str]
    new_seat_keys: list[tuple[str, str]]  # (group, code) of the station seats to create
    drop_seat_codes: list[str]


def area_plan(
    existing: Iterable[str], seat_codes: Iterable[str], upsert: Sequence[StationData], retire: Sequence[str]
) -> AreaPlan:
    """What an approved station change does: edit known stations, add new ones with a seat in both
    groups, retire stations and remove their station seats."""
    known = set(existing)
    seated = set(seat_codes)
    add = [u for u in upsert if u.code not in known]
    new_seats = [(g, u.code) for u in add if u.code not in seated for g in ("A", "B")]
    return AreaPlan(
        update=[u for u in upsert if u.code in known],
        add=add,
        retire=[r for r in retire if r in known],
        new_seat_keys=new_seats,
        drop_seat_codes=list(retire),
    )


# ---------------------------------------------------------------- demo levels (seed only)
def demo_skills(seats: Sequence[Seat], codes: Sequence[str], have: set[str]) -> dict[str, dict[str, int]]:
    """Demo levels (the files give levels for one person only): level 3 at their own station, a second
    station for every other person, wider cover for Reliever, Surplus and Absenteeism. Every station gets
    an L4 (the holder of the next station); every second station a second L4 (the holder three further on).
    Keys of the result are the seat occupants (`employee_id` of the seats); `have` = people with file rows."""
    out: dict[str, dict[str, int]] = {}

    def put(pid: str, code: str, level: int, force: bool = False) -> None:
        if pid in have and not force:
            return
        m = out.setdefault(pid, {})
        m[code] = max(level, m.get(code, 0))

    def senior(g: str, i: int, k: int = 1) -> str | None:
        target = codes[(i + k) % len(codes)]
        s = next((x for x in seats if x.group == g and x.kind == "station" and x.code == target), None)
        return s.employee_id if s else None

    for g in ("A", "B"):
        mine = [s for s in seats if s.group == g and s.employee_id]
        for s in mine:
            if s.kind != "station" or s.employee_id is None:
                continue
            i = codes.index(s.code)
            put(s.employee_id, s.code, 3)
            if i % 2 == 0:
                put(s.employee_id, codes[(i + 1) % len(codes)], 3)
        for i, code in enumerate(codes):
            h = senior(g, i)
            if h:
                put(h, code, 4, True)
            if i % 2 == 0:
                h2 = senior(g, i, 3)
                if h2:
                    put(h2, code, 4, True)
        for s in mine:
            if s.kind != "cover" or s.employee_id is None:
                continue
            if s.code == "reliever":
                lst = list(codes)
            elif s.code == "surplus":
                lst = [x for i, x in enumerate(codes) if i % 2 == 0]
            else:
                lst = [x for i, x in enumerate(codes) if i % 2 == 1]
            for code in lst:
                put(s.employee_id, code, 3)
    return out
