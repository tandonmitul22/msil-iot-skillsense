"""Fixtures for the station rule tests: the real template files and the prototype demo state.

The demo state mirrors frontend/src/store/stations.ts seedState(STATION_FILES, demo=true): seats and
file levels from the templates, demo levels for everyone else, four bench people, two demo trainees.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.modules.stations import parse, rules
from app.modules.stations.xlsx import read_workbook
from tests.stations.dbkit import client, db, engine, world  # noqa: F401 - shared fixtures

TEMPLATES = Path(__file__).resolve().parents[3] / "db" / "seed" / "templates"

# Bench people (not on a seat) and their demo levels, as the prototype seed.
BENCH = {"EMP-2011": ["24R", "24L"], "EMP-1057": ["24C", "25R"], "EMP-1063": ["24RA"], "EMP-2019": ["24RB", "25RB"]}
OTHERS = {"EMP-4301": ("Vivek Negi", "FTE"), "EMP-2034": ("Kavita Joshi", "FTE")}
BENCH_NAMES = {
    "EMP-2011": "Neha Gupta",
    "EMP-1057": "Sunita Devi",
    "EMP-1063": "Mohit Yadav",
    "EMP-2019": "Arjun Mehta",
}


def book(name: str) -> dict[str, list[list[object]]]:
    return read_workbook((TEMPLATES / name).read_bytes())  # type: ignore[return-value]


@pytest.fixture(scope="session")
def parsed() -> parse.Parsed:
    books = {
        "area": book("area_master_template.xlsx"),
        "deployment": book("deployment_master_template.xlsx"),
        "skill": book("skill_matrix_template.xlsx"),
        "supervisor": book("role_master_template.xlsx"),
    }
    return parse.parse_files(parse.files_from_books(books))  # type: ignore[arg-type]


def emp(staff: str) -> str:
    return f"emp-{staff}"


def demo_ctx(p: parse.Parsed) -> rules.Ctx:
    seats = [rules.Seat(s.seat_key, s.group, s.kind, s.code, emp(s.staff_id) if s.staff_id else None) for s in p.seats]
    skills: dict[str, dict[str, int]] = {}
    for r in p.skills:
        skills.setdefault(emp(r.staff_id), {})[r.code] = r.level
    codes = [s.code for s in p.stations]
    have = {emp(r.staff_id) for r in p.skills}
    for e, m in rules.demo_skills(seats, codes, have).items():
        skills[e] = {**skills.get(e, {}), **m}
    people = [
        rules.Person(emp(s.staff_id), s.staff_id, parse.name_for(s.staff_id), "RA") for s in p.seats if s.staff_id
    ]
    for no, codes_ in BENCH.items():
        people.append(rules.Person(no, no, BENCH_NAMES[no], "RA" if no.startswith("EMP-10") else "FTE"))
        skills[no] = dict.fromkeys(codes_, 3)
    for no, (name, cat) in OTHERS.items():
        people.append(rules.Person(no, no, name, cat))
    c = rules.Ctx(
        people=people,
        seats=seats,
        stations={s.code: s.maru for s in p.stations},
        skills=skills,
        maru_passed={pp.id for pp in people if pp.id != "EMP-4301"},
    )
    # Demo trainees: one person learning a station, guided by an L4 of that station.
    for no, code, g in (("EMP-4301", "24RA", "B"), ("EMP-2019", "25R", "A")):
        mentor = next(
            s.employee_id
            for s in seats
            if s.group == g
            and s.kind == "station"
            and s.employee_id
            and skills.get(s.employee_id, {}).get(code, 0) >= 4
        )
        if skills.get(no, {}).get(code, 0) < 3:
            c.placements.append(rules.Placement(f"pl-{no}", no, code, g, mentor))
    return c


@pytest.fixture()
def ctx(parsed: parse.Parsed) -> rules.Ctx:
    return demo_ctx(parsed)
