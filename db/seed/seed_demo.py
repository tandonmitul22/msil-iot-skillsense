"""Seed step 3, UAT only (W2-2): the prototype's demo state for masters and stations.

- demo employees and intake batches of frontend/src/store/people.ts,
- the station OJT training TR-031 (store/trainings.ts ojt()),
- demo levels for the people on seats who have no skill matrix rows (stations.ts demoSkills), plus four
  bench people (not on a seat) so auto allocate has someone to place,
- a Maru test pass for everyone on a seat and the bench (not EMP-4301, who shows "Maru test first"),
- two demo trainees, each guided by an L4 of the station.
After this the Stations screens are healthy by default: no gaps in either group (test plan ST-19).
Trainings, pathways, papers and batches of the other modules are seeded by their owners.

Usage (from the repo root):  DATABASE_URL=... python -m db.seed.seed_demo [--plant PA] [--shop PA-AS1]
Needs seed_masters and load_templates first. Idempotent.
"""

from __future__ import annotations

import argparse
import uuid
from datetime import UTC, date, datetime, timedelta

from db.seed._common import Report, engine_from_env, get_or_create, plant_id, session_scope, shop_id, t
from db.seed.load_templates import ensure_training
from sqlalchemy import select
from sqlalchemy.orm import Session

# isort: split
from app.core.config import get_settings
from app.modules.stations import rules
from app.modules.stations import service as stations
from app.modules.stations.models import EmployeeSkill, Placement, Seat

INTAKE = [
    ("B-1207", "B-1207 · FTE December", "FTE", "2026-12-07", "A"),
    ("B-1214", "B-1214 · RA December", "RA", "2026-12-14", "B"),
    ("B-0105", "B-0105 · FTE January", "FTE", "2027-01-05", "A"),
]
# emp_no, name, category, shift, intake batch, source, days since joining (store/people.ts PEOPLE)
PEOPLE = [
    ("EMP-4101", "Ajay Verma", "FTE", "A", "B-1207", "HR", 10),
    ("EMP-4102", "Lalita Kumari", "FTE", "A", "B-1207", "HR", 10),
    ("EMP-4103", "Rohit Saini", "FTE", "A", "B-1207", "HR", 10),
    ("EMP-4104", "Pooja Yadav", "FTE", "A", "B-1207", "HR", 10),
    ("EMP-4105", "Deepak Chauhan", "FTE", "A", "B-1207", "Upload", 10),
    ("EMP-4106", "Manish Rawat", "FTE", "A", "B-1207", "HR", 10),
    ("EMP-4210", "Sonu Prajapati", "RA", "B", "B-1214", "HR", 10),
    ("EMP-4211", "Kiran Bisht", "RA", "B", "B-1214", "HR", 10),
    ("EMP-4212", "Arjun Mehra", "RA", "B", "B-1214", "Manual", 2),
    ("EMP-4213", "Neeraj Tomar", "RA", "B", "B-1214", "HR", 10),
    ("EMP-4301", "Vivek Negi", "FTE", "A", None, "HR", 1),
    ("EMP-4302", "Asha Rani", "FTE", "B", None, "HR", 1),
    ("TMP-0007", "Imran Ali", "RA", "C", None, "Manual", 0),
    ("EMP-2011", "Neha Gupta", "FTE", "A", None, "HR", 420),
    ("EMP-2019", "Arjun Mehta", "FTE", "A", None, "HR", 400),
    ("EMP-2034", "Kavita Joshi", "FTE", "B", None, "HR", 395),
    ("EMP-1057", "Sunita Devi", "RA", "A", None, "HR", 410),
    ("EMP-1063", "Mohit Yadav", "RA", "A", None, "HR", 405),
    ("EMP-1088", "Imran Khan", "RA", "B", None, "HR", 390),
    ("EMP-1094", "Deepak Kumar", "RA", "B", None, "HR", 385),
    ("EMP-3005", "Suresh Pal", "SUP", "A", None, "HR", 700),
    ("EMP-3012", "Rekha Nair", "SUP", "B", None, "HR", 650),
]
BENCH = {"EMP-2011": ["24R", "24L"], "EMP-1057": ["24C", "25R"], "EMP-1063": ["24RA"], "EMP-2019": ["24RB", "25RB"]}
MARU_EXTRA = ["EMP-2011", "EMP-1057", "EMP-1063", "EMP-2019", "EMP-2034"]
TRAINEES = [("EMP-4301", "24RA", "B"), ("EMP-2019", "25R", "A")]

employee_t = t(
    "employee",
    *("id", "plant_id", "shop_id", "emp_no", "name", "category_id", "shift", "intake_batch_id", "source"),
    *("joined_at", "deleted_at"),
)
intake_t = t("intake_batch", "id", "plant_id", "shop_id", "code", "name", "category_id", "start_on", "shift")
category_t = t("category", "id", "plant_id", "code", "deleted_at")
outcome_t = t("outcome", "id", "plant_id", "code", "deleted_at")
role_t = t("role", "id", "plant_id", "code", "deleted_at")
result_t = t("result", "id", "plant_id", "employee_id", "shop_id", "training_id", "result_on", "kind", "pct", "passed")
tv_station_t = t("training_version_station", "id", "plant_id", "training_version_id", "station_id")
tv_reward_t = t("training_version_reward", "id", "plant_id", "training_version_id", "outcome_id")


def cat(s: Session, plant: uuid.UUID, code: str) -> uuid.UUID:
    return get_or_create(s, category_t, {"plant_id": plant, "code": code}, {}, None)


def _people(s: Session, plant: uuid.UUID, shop: uuid.UUID, now: datetime, report: Report) -> None:
    intake = {}
    for code, name, c, start, shift in INTAKE:
        values = {
            "plant_id": plant,
            "name": name,
            "category_id": cat(s, plant, c),
            "start_on": date.fromisoformat(start),
            "shift": shift,
        }
        intake[code] = get_or_create(s, intake_t, {"shop_id": shop, "code": code}, values, report)
    for no, name, c, shift, batch, source, days in PEOPLE:
        values = {
            "shop_id": shop,
            "name": name,
            "category_id": cat(s, plant, c),
            "shift": shift,
            "intake_batch_id": intake.get(batch) if batch else None,
            "source": source,
            "joined_at": now - timedelta(days=days),
        }
        get_or_create(s, employee_t, {"plant_id": plant, "emp_no": no}, values, report)
    s.flush()


def _ojt_training(
    s: Session, plant: uuid.UUID, shop: uuid.UUID, stations_by_code: dict[str, uuid.UUID], report: Report
) -> None:
    """TR-031: the station OJT training (evaluator and first approver: line incharge; reward L3)."""
    lic = get_or_create(s, role_t, {"plant_id": plant, "code": "lic"}, {}, None)
    _, vid, created = ensure_training(
        s,
        plant,
        shop,
        get_settings().stations_ojt_code,
        "On-the-Job Training",
        "station",
        report=report,
        fmt="On the floor",
        hours=24,
        paper_type="ojt",
        criterion_type="Score",
        criterion_score=80,
        eval_method="OkNg",
        categories=["RA", "FTE"],
        extra={"station_specific": True, "evaluator_role_id": lic, "approver_role_codes": ["lic", "mgr"]},
    )
    if not created:
        return
    for sid in stations_by_code.values():
        get_or_create(s, tv_station_t, {"plant_id": plant, "training_version_id": vid, "station_id": sid}, {}, report)
    l3 = get_or_create(s, outcome_t, {"plant_id": plant, "code": "l3"}, {}, None)
    get_or_create(s, tv_reward_t, {"plant_id": plant, "training_version_id": vid, "outcome_id": l3}, {}, report)


def seed_demo(s: Session, plant_code: str = "PA", shop_code: str = "PA-AS1", report: Report | None = None) -> Report:
    report = report or Report()
    plant = plant_id(s, plant_code)
    shop = shop_id(s, plant, shop_code)
    now = datetime.now(UTC)
    _people(s, plant, shop, now, report)
    loaded = stations.load_ctx(s, plant, shop)
    codes = list(loaded.station_ids)
    if not codes:
        raise SystemExit("no stations in the shop: run load_templates first")
    _ojt_training(s, plant, shop, loaded.station_ids, report)

    emp_ids = {
        r.emp_no: r.id
        for r in s.execute(
            select(employee_t.c.emp_no, employee_t.c.id).where(
                employee_t.c.plant_id == plant, employee_t.c.deleted_at.is_(None)
            )
        )
    }
    # Demo levels: people on seats without file rows, and the bench.
    demo = rules.demo_skills(loaded.ctx.seats, codes, set(loaded.ctx.skills))
    for no, lst in BENCH.items():
        demo[str(emp_ids[no])] = dict.fromkeys(lst, 3)
    existing = {(str(r.employee_id), r.station_id) for r in s.execute(select(EmployeeSkill)).scalars()}
    for e, levels in demo.items():
        for code, level in levels.items():
            sid = loaded.station_ids[code]
            if (e, sid) in existing:
                report.wrote("employee_skill", False)
                continue
            s.add(EmployeeSkill(plant_id=plant, employee_id=uuid.UUID(e), station_id=sid, level=level, source="demo"))
            report.wrote("employee_skill", True)
    s.flush()

    # Maru test passed: everyone on a seat and the bench people.
    maru = stations.training_by_code(s, shop, get_settings().stations_maru_code)
    if maru is None:
        report.skip("Maru", f"training {get_settings().stations_maru_code} missing: run load_templates first")
    else:
        seated = {uuid.UUID(x.employee_id) for x in loaded.ctx.seats if x.employee_id}
        for person in sorted(seated | {emp_ids[no] for no in MARU_EXTRA}, key=str):
            found = s.execute(
                select(result_t.c.id).where(
                    result_t.c.employee_id == person, result_t.c.training_id == maru, result_t.c.passed.is_(True)
                )
            ).first()
            if found:
                report.wrote("result", False)
                continue
            s.execute(
                result_t.insert().values(
                    id=uuid.uuid4(),
                    plant_id=plant,
                    employee_id=person,
                    shop_id=shop,
                    training_id=maru,
                    result_on=(now - timedelta(days=200)).date(),
                    kind="new",
                    pct=90,
                    passed=True,
                )
            )
            report.wrote("result", True)

    # Demo trainees, each with an L4 of the station.
    loaded = stations.load_ctx(s, plant, shop)
    for no, code, group in TRAINEES:
        e = str(emp_ids[no])
        if any(p.employee_id == e and p.status == "ojt" for p in loaded.ctx.placements):
            report.wrote("placement", False)
            continue
        m = rules.mentor_for(loaded.ctx, group, code, e)
        if m.id is None or rules.level_of(loaded.ctx, e, code) >= rules.SKILLED:
            report.skip("placement", f"{no} at {code}: {m.reason or 'already skilled'}")
            continue
        s.add(
            Placement(
                plant_id=plant,
                employee_id=uuid.UUID(e),
                station_id=loaded.station_ids[code],
                group_code=group,
                mentor_id=uuid.UUID(m.id),
                started_at=now - timedelta(days=2),
                status="ojt",
            )
        )
        report.wrote("placement", True)
    s.flush()
    seats = s.execute(select(Seat).where(Seat.shop_id == shop)).scalars()
    report.found["seat (filled)"] = sum(1 for x in seats if x.employee_id)
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Seed the prototype demo state for masters and stations.")
    ap.add_argument("--plant", default="PA")
    ap.add_argument("--shop", default="PA-AS1")
    a = ap.parse_args()
    with session_scope(engine_from_env()) as s:
        print(seed_demo(s, a.plant, a.shop).text())


if __name__ == "__main__":
    main()
