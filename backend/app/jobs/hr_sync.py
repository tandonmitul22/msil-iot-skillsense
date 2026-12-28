"""HR sync job (W2-1): pull joiners and HR fields from the HR database view, upsert employees, record a job_run.

Run: python -m app.jobs.hr_sync [--plant CODE]   (Helm CronJob hrSync.command; also POST .../jobs/hr-sync/runs)

Source: HR_SOURCE_URL (SQLAlchemy URL, from the Kubernetes Secret) and SKILLSENSE_HR_SOURCE_VIEW (a view or
table name). The view has one row per person with these columns:
  required  plant_code, emp_no, name, dept_code, category_code, shift, joined_on
  optional  any employee_profile field (dob, gender, blood_group, mobile, emergency_contact, home_address,
            languages, supervisor_name, line, station_text, contract, skill_level_text, attendance_pct,
            kaizens, safety_days, education)
dept_code maps to a shop by SKILLSENSE_HR_SHOP_MAP (default {"AS3": "PA-AS1"}) or is a shop code itself.

Idempotent: a second run with the same rows changes nothing. New people come in with source HR and a 'join'
history line (HR sync never asks for approval). Existing people get their HR name and profile fields; the shop,
category and shift the app may have changed are kept. People removed in the app are not brought back.
Rows that cannot be mapped (unknown shop or category, bad shift) are counted as pending in the job status.
"""

from __future__ import annotations

import argparse
import logging
import re
import sys
import uuid
from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.db import get_engine
from app.core.errors import ProblemError
from app.modules.org.jobs import JobOutcome, run_job
from app.modules.org.models import Plant, Shop
from app.modules.people.models import PROFILE_FIELDS, Employee, EmployeeHistory, EmployeeProfile
from app.modules.people.service import categories_by_key, normalise_emp_no

log = logging.getLogger("app.jobs.hr_sync")

REQUIRED = ("plant_code", "emp_no", "name", "dept_code", "category_code", "shift", "joined_on")
VIEW_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$")
EMP_NO_RE = re.compile(r"^[A-Za-z0-9-]{3,20}$")


def _view_sql(view: str, dialect_quote: Any) -> str:
    if not VIEW_RE.match(view):
        raise ValueError("SKILLSENSE_HR_SOURCE_VIEW must be a plain name or schema.name")
    return ".".join(dialect_quote(p) for p in view.split("."))


def fetch_rows(source_url: str, view: str, plant_code: str) -> list[dict[str, Any]]:
    """Rows of the HR view for one plant (read only, parameterised)."""
    engine = create_engine(source_url, pool_pre_ping=True)
    try:
        name = _view_sql(view, engine.dialect.identifier_preparer.quote)
        sql = text(f"SELECT * FROM {name} WHERE plant_code = :plant_code")  # noqa: S608 - name checked and quoted
        with engine.connect() as conn:
            return [dict(r._mapping) for r in conn.execute(sql, {"plant_code": plant_code})]
    finally:
        engine.dispose()


def _as_date(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return date.fromisoformat(v.strip()[:10])
        except ValueError:
            return None
    return None


def _profile_value(field: str, v: Any) -> Any:
    if v is None:
        return None
    if field == "dob":
        return _as_date(v)
    if field == "languages" and isinstance(v, str):
        return [p.strip() for p in v.split(",") if p.strip()]
    if field == "attendance_pct":
        return Decimal(str(v)).quantize(Decimal("0.01"))
    return v


def apply_rows(
    session: Session, plant_id: uuid.UUID, rows: Iterable[Mapping[str, Any]], shop_map: Mapping[str, str]
) -> JobOutcome:
    """Upsert the HR rows of one plant. Returns counts; never commits."""
    shops = {s.code.upper(): s.id for s in session.scalars(select(Shop).where(Shop.plant_id == plant_id))}
    cats = categories_by_key(session, plant_id)
    rows = list(rows)
    nos = {normalise_emp_no(str(r.get("emp_no") or "")) for r in rows}
    known = {
        e.emp_no: e
        for e in session.scalars(select(Employee).where(Employee.plant_id == plant_id, Employee.emp_no.in_(nos)))
    }
    live = {k: e for k, e in known.items() if e.deleted_at is None}
    profiles = {
        p.employee_id: p
        for p in session.scalars(
            select(EmployeeProfile).where(EmployeeProfile.employee_id.in_([e.id for e in live.values()]))
        )
    }
    added = updated = rejected = 0
    seen: set[str] = set()
    for r in rows:
        if any(r.get(c) in (None, "") for c in REQUIRED):
            rejected += 1
            continue
        emp_no = normalise_emp_no(str(r["emp_no"]))
        dept = str(r["dept_code"]).strip().upper()
        shop_id = shops.get(shop_map.get(dept, dept).upper())
        cat_id = cats.get(str(r["category_code"]).strip().lower())
        shift = str(r["shift"]).strip().upper()
        joined = _as_date(r["joined_on"])
        if (
            emp_no in seen
            or not EMP_NO_RE.match(emp_no)
            or shop_id is None
            or cat_id is None
            or shift not in ("A", "B", "C")
            or joined is None
        ):
            rejected += 1
            continue
        seen.add(emp_no)
        name = str(r["name"]).strip()
        e = live.get(emp_no)
        changed = is_new = False
        if e is None:
            if emp_no in known:  # removed in the app on purpose: not brought back
                continue
            e = Employee(
                id=uuid.uuid4(),
                plant_id=plant_id,
                shop_id=shop_id,
                emp_no=emp_no,
                name=name,
                category_id=cat_id,
                shift=shift,
                source="HR",
                joined_at=datetime.combine(joined, time.min, tzinfo=UTC),
            )
            session.add(e)
            session.add(
                EmployeeHistory(
                    id=uuid.uuid4(),
                    plant_id=plant_id,
                    employee_id=e.id,
                    happened_on=joined,
                    kind="join",
                    title="Joined",
                )
            )
            live[emp_no] = e
            added += 1
            is_new = True
        elif e.name != name:
            e.name = name
            changed = True
        fields = {f: _profile_value(f, r[f]) for f in PROFILE_FIELDS if f in r}
        if fields:
            p = profiles.get(e.id)
            if p is None:
                p = EmployeeProfile(id=uuid.uuid4(), plant_id=plant_id, employee_id=e.id)
                session.add(p)
                profiles[e.id] = p
                changed = True
            for f, v in fields.items():
                if getattr(p, f) != v:
                    setattr(p, f, v)
                    changed = True
        if changed and not is_new:
            updated += 1
    session.flush()
    summary = f"{added} new, {updated} updated, {rejected} not mapped"
    log.info("hr-sync plant=%s %s", plant_id, summary)
    return JobOutcome(summary=summary, pending=rejected)


def sync_plant(session: Session, plant_id: uuid.UUID) -> JobOutcome:
    """Job runner for 'hr-sync' (registered in app.modules.org.jobs)."""
    s = get_settings()
    if s.hr_source_url is None:
        raise ProblemError(503, "not-ready", "HR source is not configured (HR_SOURCE_URL)")
    plant = session.get(Plant, plant_id)
    if plant is None:
        raise ProblemError(404, "not-found", "plant not found")
    rows = fetch_rows(s.hr_source_url.get_secret_value(), s.hr_source_view, plant.code)
    return apply_rows(session, plant_id, rows, s.hr_shop_map)


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=get_settings().log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="python -m app.jobs.hr_sync", description="Pull HR joiners into Skillsense.")
    parser.add_argument("--plant", help="plant code (default: every plant)")
    args = parser.parse_args(argv)
    factory = sessionmaker(bind=get_engine(), expire_on_commit=False)
    failed = 0
    with factory() as session:
        stmt = select(Plant).order_by(Plant.code)
        if args.plant:
            stmt = stmt.where(Plant.code == args.plant)
        plants = list(session.scalars(stmt))
        if not plants:
            log.error("no plant found")
            return 2
        for plant in plants:
            try:
                run = run_job(session, "hr-sync", plant.id)
                session.commit()
            except ProblemError as exc:
                session.rollback()
                log.error("hr-sync plant=%s: %s", plant.code, exc.detail)
                failed += 1
                continue
            log.info("hr-sync plant=%s status=%s %s", plant.code, run.status, run.summary)
            failed += run.status != "done"
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
