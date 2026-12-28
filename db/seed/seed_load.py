"""Load-test seed (W2-2): 200 trainees LOAD-0001 .. LOAD-0200 in ONE batch, for the k6 exam test (W3-4).

The batch trains the classroom training EMS-7.2-1.0-F4 (ISO 14001, 17 questions, from the classroom
template) and is left in status Training, so the trainer can open the test and the k6 script can sign
the 200 trainees in and answer. Trainees: shop PA-AS1, category RA, shift A, source Manual.

Usage (from the repo root):  DATABASE_URL=... python -m db.seed.seed_load [--plant PA] [--shop PA-AS1] [--count 200]
Needs seed_masters and load_templates first. Idempotent (matched by emp_no and batch name).
"""

from __future__ import annotations

import argparse
from datetime import UTC, datetime

from db.seed._common import Report, engine_from_env, get_or_create, plant_id, session_scope, shop_id, t
from sqlalchemy import select
from sqlalchemy.orm import Session

TRAINING_CODE = "EMS-7.2-1.0-F4"
BATCH_NAME = "LOAD-200 · k6 exam load test"

employee_t = t(
    "employee",
    *("id", "plant_id", "shop_id", "emp_no", "name", "category_id", "shift", "source", "joined_at", "deleted_at"),
)
category_t = t("category", "id", "plant_id", "code", "deleted_at")
training_t = t("training", "id", "shop_id", "code", "deleted_at")
user_t = t("app_user", "id", "plant_id", "login", "deleted_at")
batch_t = t(
    "batch",
    *("id", "plant_id", "shop_id", "name", "training_id", "kind", "start_on", "days", "shift", "venue"),
    *("evaluator_id", "status"),
)
member_t = t("batch_member", "id", "plant_id", "batch_id", "employee_id", "deleted_at")
batch_category_t = t("batch_category", "id", "plant_id", "batch_id", "category_id")


def emp_no(n: int) -> str:
    return f"LOAD-{n:04d}"


def seed_load(
    s: Session, plant_code: str = "PA", shop_code: str = "PA-AS1", count: int = 200, report: Report | None = None
) -> Report:
    report = report or Report()
    plant = plant_id(s, plant_code)
    shop = shop_id(s, plant, shop_code)
    training = s.execute(
        select(training_t.c.id).where(
            training_t.c.shop_id == shop, training_t.c.code == TRAINING_CODE, training_t.c.deleted_at.is_(None)
        )
    ).scalar()
    if training is None:
        raise SystemExit(f"training {TRAINING_CODE} is missing: run load_templates first")
    ra = get_or_create(s, category_t, {"plant_id": plant, "code": "RA"}, {}, None)
    trainer = s.execute(
        select(user_t.c.id).where(user_t.c.plant_id == plant, user_t.c.login == "ravi", user_t.c.deleted_at.is_(None))
    ).scalar()
    now = datetime.now(UTC)
    values = {
        "plant_id": plant,
        "training_id": training,
        "kind": "new",
        "start_on": now.date(),
        "days": 1,
        "shift": "A",
        "venue": "Load test",
        "evaluator_id": trainer,
        "status": "Training",
    }
    batch = get_or_create(s, batch_t, {"shop_id": shop, "name": BATCH_NAME}, values, report)
    get_or_create(s, batch_category_t, {"batch_id": batch, "category_id": ra}, {"plant_id": plant}, report)
    for n in range(1, count + 1):
        person = {
            "shop_id": shop,
            "name": f"Load Trainee {n:04d}",
            "category_id": ra,
            "shift": "A",
            "source": "Manual",
            "joined_at": now,
        }
        eid = get_or_create(s, employee_t, {"plant_id": plant, "emp_no": emp_no(n)}, person, report)
        get_or_create(s, member_t, {"batch_id": batch, "employee_id": eid}, {"plant_id": plant}, report)
    report.found[f"batch {batch}"] = count
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Seed 200 load-test trainees in one batch.")
    ap.add_argument("--plant", default="PA")
    ap.add_argument("--shop", default="PA-AS1")
    ap.add_argument("--count", type=int, default=200)
    a = ap.parse_args()
    with session_scope(engine_from_env()) as s:
        print(seed_load(s, a.plant, a.shop, a.count).text())


if __name__ == "__main__":
    main()
