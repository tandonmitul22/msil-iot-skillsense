"""HR sync job (W2-1, W2-8): pull joiners, leavers and HR fields from the HR feed, upsert employees, record a job_run.

Run: python -m app.jobs.hr_sync [--mode full|delta] [--plant CODE]   (default delta, every plant)
     Helm CronJob hrSync.command; also POST .../jobs/hr-sync/runs (always delta).
Contract: docs/hr-feed.md.

Source (SKILLSENSE_HR_SOURCE):
  db   HR_SOURCE_URL (SQLAlchemy URL, from the Kubernetes Secret) and SKILLSENSE_HR_SOURCE_VIEW (a view or table).
       Filtered in SQL, parameterised: plant_code = :plant_code [AND updated_at > :since].
  csv  dev only (SKILLSENSE_ENVIRONMENT=dev): the fake sample SKILLSENSE_HR_SAMPLE_PATH (db/seed/hr-sample.csv),
       read through the same column map and filtered the same way in Python.
SKILLSENSE_HR_COLUMN_MAP (JSON, logical name -> source column) renames the source columns; unset names keep
their logical name. Keys must be logical names (hr-feed.md section 1 or an employee_profile field), values plain
identifiers, and no two names may share a source column; a bad map fails the run with 503.

Modes. full reads every row of the plant. delta reads rows with updated_at > (watermark of the last done hr-sync
run of the plant that has one) minus SKILLSENSE_HR_OVERLAP_MIN (default 60); with no such run it reads every row
and records mode full. The run stores the max updated_at it read (never below the previous watermark; the previous
one when no rows came). Naive HR times are read as UTC.

Rows (upsert by plant + emp_no, so re-running is safe):
  - status must be active, inactive or left (any case); a bad emp_no, a bad status or a repeated emp_no is pending.
  - leaver = status left or left_on set: a live employee is soft removed (deleted_at, deleted_by NULL) with a 'leave'
    history line (0007). A leaver not in the app, or already removed, is skipped.
  - inactive without left_on: skipped (no create, no update), counted.
  - active, new person: needs name, dept_code -> shop (SKILLSENSE_HR_SHOP_MAP, or a shop code itself), a category
    (code or name), shift A/B/C (employee.shift CHECK; blank or G is pending) and joined_on. Comes in with source
    HR and a 'join' history line (no approval).
  - active, existing person: HR name and profile fields are updated; the shop, category and shift the app owns
    are kept, so dept/category/shift are not checked.
  - people removed in the app (soft deleted) are never brought back or changed; a person missing from the feed is
    never touched.
Profile fields (employee_profile, PROFILE_FIELDS; designation and supervisor_emp_no since 0009) are stored when
their column is in the feed; an empty or unreadable value (bad date, number or gender) is stored as NULL.
mobile_last4 is read but not stored (identity hint only; the full number is the mobile profile field).
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import re
import sys
import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Literal

from sqlalchemy import DateTime, bindparam, create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.db import get_engine
from app.core.errors import ProblemError
from app.jobs import hr_iot
from app.modules.org.jobs import JobOutcome, run_job
from app.modules.org.models import JobRun, Plant, Shop
from app.modules.people.models import PROFILE_FIELDS, Employee, EmployeeHistory, EmployeeProfile
from app.modules.people.service import categories_by_key, normalise_emp_no

log = logging.getLogger("app.jobs.hr_sync")

Mode = Literal["full", "delta"]
FEED_COLUMNS = (
    "plant_code",
    "emp_no",
    "name",
    "dept_code",
    "category_code",
    "designation",
    "shift",
    "joined_on",
    "left_on",
    "status",
    "supervisor_emp_no",
    "mobile_last4",
    "updated_at",
)
LOGICAL_COLUMNS = FEED_COLUMNS + tuple(f for f in PROFILE_FIELDS if f not in FEED_COLUMNS) + hr_iot.IOT_COLUMNS
STATUSES = ("active", "inactive", "left")
SHIFTS = ("A", "B", "C")  # employee.shift CHECK (0001_initial)
# Hyphens are allowed inside a name (the HR table iot-smm-staff-details-temp); names are always quoted.
VIEW_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z_][A-Za-z0-9_-]*)?$")
IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
EMP_NO_RE = re.compile(r"^\d{5,8}$")  # MSIL employee IDs: 5 to 8 digits


# ---------------------------------------------------------------- column map, dates, delta window
def column_map(raw: Mapping[str, str] | None = None, preset: str = "") -> dict[str, str]:
    """Full logical -> source column map from SKILLSENSE_HR_COLUMN_MAP (identity for unset names). With preset
    iot_smm the preset's names come first (raw still wins) and plant_code / updated_at are not in the feed."""
    raw = {**(hr_iot.PRESET_IOT if preset == "iot_smm" else {}), **(raw or {})}
    unknown = sorted(set(raw) - set(LOGICAL_COLUMNS))
    if unknown:
        raise ValueError(f"SKILLSENSE_HR_COLUMN_MAP has unknown names: {', '.join(unknown)}")
    bad = sorted(k for k, v in raw.items() if not isinstance(v, str) or not IDENT_RE.match(v))
    if bad:
        raise ValueError(f"SKILLSENSE_HR_COLUMN_MAP values must be plain column names: {', '.join(bad)}")
    cmap = {name: raw.get(name, name) for name in LOGICAL_COLUMNS}
    if preset == "iot_smm":
        for name in ("plant_code", "updated_at", "dept_code", "mobile_last4"):
            if name not in raw:
                cmap.pop(name, None)
    sources = [v.lower() for v in cmap.values()]
    shared = sorted({v for v in sources if sources.count(v) > 1})
    if shared:
        raise ValueError(f"SKILLSENSE_HR_COLUMN_MAP maps two names to one column: {', '.join(shared)}")
    return cmap


def to_logical(row: Mapping[Any, Any], cmap: Mapping[str, str]) -> dict[str, Any]:
    """Rename a source row to logical names (case-insensitive); columns not in the map are dropped."""
    inverse = {src.lower(): name for name, src in cmap.items()}
    out: dict[str, Any] = {}
    for k, v in row.items():
        name = inverse.get(str(k).lower())
        if name is not None:
            out[name] = v
    return out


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


def as_datetime(v: Any) -> datetime | None:
    """An updated_at value as an aware datetime. shortcut: naive values are taken as UTC; add a setting for the
    HR server's zone if the real feed sends naive local times."""
    if isinstance(v, datetime):
        dt = v
    elif isinstance(v, date):
        dt = datetime.combine(v, time.min)
    elif isinstance(v, str) and v.strip():
        try:
            dt = datetime.fromisoformat(v.strip())
        except ValueError:
            return None
    else:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def previous_watermark(session: Session, plant_id: uuid.UUID) -> datetime | None:
    """Watermark of the last done hr-sync run of the plant that has one."""
    return session.scalars(
        select(JobRun.watermark)
        .where(
            JobRun.plant_id == plant_id,
            JobRun.job_name == "hr-sync",
            JobRun.status == "done",
            JobRun.watermark.is_not(None),
        )
        .order_by(JobRun.started_at.desc().nulls_last(), JobRun.created_at.desc())
        .limit(1)
    ).first()


def delta_since(mode: Mode, previous: datetime | None, overlap_min: int) -> datetime | None:
    """Lower bound (exclusive) of updated_at for this run; None = read every row (full)."""
    if mode == "full" or previous is None:
        return None
    return previous - timedelta(minutes=overlap_min)


def next_watermark(rows: Iterable[Mapping[str, Any]], previous: datetime | None) -> datetime | None:
    """Max updated_at read, never below the previous watermark (overlap rows are older)."""
    seen = [dt for r in rows if (dt := as_datetime(r.get("updated_at"))) is not None]
    if previous is not None:
        seen.append(previous)
    return max(seen, default=None)


# ---------------------------------------------------------------- sources
def _view_sql(view: str, dialect_quote: Any) -> str:
    if not VIEW_RE.match(view):
        raise ValueError("SKILLSENSE_HR_SOURCE_VIEW must be a plain name or schema.name")
    return ".".join(dialect_quote(p) for p in view.split("."))


def fetch_rows(
    source_url: str,
    view: str,
    plant_code: str | int,
    cmap: Mapping[str, str] | None = None,
    since: datetime | None = None,
) -> list[dict[str, Any]]:
    """Rows of the HR view for one plant, renamed to logical names (read only, parameterised). The plant is its
    code, or its HR number when the map has no plant_code (iot_smm)."""
    cmap = cmap or column_map()
    engine = create_engine(source_url, pool_pre_ping=True)
    try:
        quote = engine.dialect.identifier_preparer.quote
        name = _view_sql(view, quote)
        where = f"{quote(cmap.get('plant_code') or cmap['plant_hr_id'])} = :plant_code"
        params: dict[str, Any] = {"plant_code": plant_code}
        if since is not None:
            where += f" AND {quote(cmap['updated_at'])} > :since"
            params["since"] = since
        sql = text(f"SELECT * FROM {name} WHERE {where}")  # noqa: S608 - names checked and quoted
        if since is not None:
            sql = sql.bindparams(bindparam("since", type_=DateTime(timezone=True)))
        with engine.connect() as conn:
            return [to_logical(r._mapping, cmap) for r in conn.execute(sql, params)]
    finally:
        engine.dispose()


def read_csv(
    path: Path, plant_code: str | int, cmap: Mapping[str, str] | None = None, since: datetime | None = None
) -> list[dict[str, Any]]:
    """Dev source: the CSV sample, same column map and filters as the DB source. Blank cells are None."""
    cmap = cmap or column_map()
    out: list[dict[str, Any]] = []
    with path.open(encoding="utf-8-sig", newline="") as f:
        for raw in csv.DictReader(f):
            r = to_logical({k: (v.strip() or None) if isinstance(v, str) else v for k, v in raw.items()}, cmap)
            key = "plant_code" if "plant_code" in cmap else "plant_hr_id"
            if str(r.get(key) or "") != str(plant_code):
                continue
            if since is not None:
                updated = as_datetime(r.get("updated_at"))
                if updated is not None and updated <= since:
                    continue
            out.append(r)
    return out


def load_rows(
    s: Settings, plant_code: str | int, cmap: Mapping[str, str], since: datetime | None
) -> list[dict[str, Any]]:
    if s.hr_source == "csv":
        if s.environment != "dev":
            raise ProblemError(503, "not-ready", "the csv HR source holds fake people and is for dev only")
        path = Path(s.hr_sample_path)
        if not path.is_file():
            raise ProblemError(503, "not-ready", "HR sample file not found (SKILLSENSE_HR_SAMPLE_PATH)")
        return read_csv(path, plant_code, cmap, since)
    if s.hr_source_url is None:
        raise ProblemError(503, "not-ready", "HR source is not configured (HR_SOURCE_URL)")
    return fetch_rows(s.hr_source_url.get_secret_value(), s.hr_source_view, plant_code, cmap, since)


# ---------------------------------------------------------------- apply
GENDERS = {"m": "Male", "male": "Male", "f": "Female", "female": "Female"}  # ck_employee_profile_gender


def _education(v: Any) -> Any:
    """education: a JSON list of {level, subject, place, year, score} (or one such object), else plain text."""
    if not isinstance(v, str):
        return v
    s = v.strip()
    if s[:1] in "[{":
        try:
            parsed = json.loads(s)
        except ValueError:
            return s
        return [parsed] if isinstance(parsed, dict) else parsed
    return s


def _profile_value(field: str, v: Any) -> Any:
    """One HR profile value as stored. Empty or unreadable values (bad date, number, gender) are None."""
    if isinstance(v, str):
        v = v.strip()
    if v is None or v == "":
        return None
    if field == "dob":
        return _as_date(v)
    if field == "gender":
        return GENDERS.get(str(v).lower())
    if field == "languages":
        parts = v.split(",") if isinstance(v, str) else v if isinstance(v, list | tuple) else [v]
        return [str(p).strip() for p in parts if str(p).strip()] or None
    if field == "attendance_pct":
        try:
            pct = Decimal(str(v)).quantize(Decimal("0.01"))
        except (InvalidOperation, ValueError):
            return None
        return pct if 0 <= pct <= 100 else None
    if field in ("kaizens", "safety_days"):
        if isinstance(v, int):
            return v
        return int(v) if isinstance(v, str) and v.isdigit() else None
    if field == "education":
        return _education(v)
    return v if isinstance(v, str) else str(v)


def row_state(r: Mapping[str, Any]) -> Literal["active", "inactive", "left"] | None:
    """Leaver rule: status left, or left_on set (any status). None = bad status or bad left_on (pending)."""
    status = str(r.get("status") or "").strip().lower()
    if status not in STATUSES:
        return None
    left_on = r.get("left_on")
    if left_on not in (None, ""):
        return "left" if _as_date(left_on) is not None else None
    if status == "left":
        return "left"
    return "active" if status == "active" else "inactive"


@dataclass
class ApplyResult:
    """Counts of one apply, and why each not-mapped row was refused (index in the rows given, message)."""

    added: int = 0
    updated: int = 0
    removed: int = 0
    skipped: int = 0
    errors: list[tuple[int, str]] = field(default_factory=list)
    reviews: int = 0  # new rows on the HR check list (iot_smm feed)

    @property
    def rejected(self) -> int:
        return len(self.errors)

    @property
    def summary(self) -> str:
        out = (
            f"{self.added} new, {self.updated} updated, {self.removed} left, {self.skipped} skipped, "
            f"{self.rejected} not mapped"
        )
        return out + (f", {self.reviews} to check" if self.reviews else "")


def apply_rows(
    session: Session, plant_id: uuid.UUID, rows: Iterable[Mapping[str, Any]], shop_map: Mapping[str, str]
) -> JobOutcome:
    """Upsert the HR rows (logical names) of one plant. Returns counts; never commits."""
    res = apply_rows_detailed(session, plant_id, rows, shop_map)
    log.info("hr-sync plant=%s %s", plant_id, res.summary)
    return JobOutcome(summary=res.summary, pending=res.rejected)


def _new_person_problem(
    r: Mapping[str, Any], shop_id: uuid.UUID | None, cat_id: uuid.UUID | None, shift: str, joined: date | None
) -> str | None:
    if shop_id is None:
        return f"dept_code {str(r.get('dept_code') or '').strip() or '(blank)'} is not a shop of this plant"
    if cat_id is None:
        return f"category_code {str(r.get('category_code') or '').strip() or '(blank)'} is not a category"
    if shift not in SHIFTS:
        return f"shift must be A, B or C (got {shift or 'blank'})"
    if joined is None:
        return "joined_on is missing or not a date"
    return None


def apply_rows_detailed(
    session: Session, plant_id: uuid.UUID, rows: Iterable[Mapping[str, Any]], shop_map: Mapping[str, str]
) -> ApplyResult:
    """apply_rows with per-row reasons (the admin HR CSV load shows them). Never commits."""
    shops = {s.code.upper(): s.id for s in session.scalars(select(Shop).where(Shop.plant_id == plant_id))}
    cats = categories_by_key(session, plant_id)
    rows = list(rows)
    nos = {normalise_emp_no(str(r.get("emp_no") or "")) for r in rows}
    emps = list(session.scalars(select(Employee).where(Employee.plant_id == plant_id, Employee.emp_no.in_(nos))))
    live = {e.emp_no: e for e in emps if e.deleted_at is None}
    gone = {e.emp_no for e in emps if e.deleted_at is not None} - live.keys()
    profiles = {
        p.employee_id: p
        for p in session.scalars(
            select(EmployeeProfile).where(EmployeeProfile.employee_id.in_([e.id for e in live.values()]))
        )
    }
    now = datetime.now(UTC)
    res = ApplyResult()
    seen: set[str] = set()
    for i, r in enumerate(rows):
        emp_no = normalise_emp_no(str(r.get("emp_no") or ""))
        state = row_state(r)
        if not EMP_NO_RE.match(emp_no):
            res.errors.append((i, f"emp_no {emp_no or '(blank)'} must be 5 to 8 digits"))
            continue
        if emp_no in seen:
            res.errors.append((i, f"emp_no {emp_no} is repeated"))
            continue
        if state is None:
            res.errors.append((i, "status must be active, inactive or left, and left_on a date"))
            continue
        seen.add(emp_no)
        e = live.get(emp_no)
        if state == "left":
            if e is None:
                res.skipped += 1
            else:
                e.deleted_at, e.deleted_by = now, None
                left_on = _as_date(r.get("left_on")) or now.date()
                session.add(
                    EmployeeHistory(
                        id=uuid.uuid4(),
                        plant_id=plant_id,
                        employee_id=e.id,
                        happened_on=left_on,
                        kind="leave",
                        title="Left",
                    )
                )
                del live[emp_no]
                res.removed += 1
            continue
        if state == "inactive" or (e is None and emp_no in gone):  # gone = removed in the app: not brought back
            res.skipped += 1
            continue
        name = str(r.get("name") or "").strip()
        if not name:
            res.errors.append((i, "name is missing"))
            continue
        changed = is_new = False
        if e is None:
            dept = str(r.get("dept_code") or "").strip().upper()
            shop_id = shops.get(shop_map.get(dept, dept).upper()) if dept else None
            cat_id = cats.get(str(r.get("category_code") or "").strip().lower())
            shift = str(r.get("shift") or "").strip().upper()
            joined = _as_date(r.get("joined_on"))
            problem = _new_person_problem(r, shop_id, cat_id, shift, joined)
            if problem is not None or shop_id is None or cat_id is None or joined is None:
                res.errors.append((i, problem or "not mapped"))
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
            res.added += 1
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
            res.updated += 1
    session.flush()
    return res


def open_reviews(session: Session, plant_id: uuid.UUID) -> int:
    from app.modules.people.models import HrReview

    return len(
        session.scalars(select(HrReview.id).where(HrReview.plant_id == plant_id, HrReview.status == "open")).all()
    )


def sync_plant(session: Session, plant_id: uuid.UUID, mode: Mode = "delta") -> JobOutcome:
    """Job runner for 'hr-sync' (registered in app.modules.org.jobs; the API runs it as delta)."""
    s = get_settings()
    plant = session.get(Plant, plant_id)
    if plant is None:
        raise ProblemError(404, "not-found", "plant not found")
    try:
        cmap = column_map(s.hr_column_map, s.hr_preset)
    except ValueError as exc:
        raise ProblemError(503, "not-ready", str(exc)) from exc
    previous = previous_watermark(session, plant_id)
    if s.hr_preset == "iot_smm":
        # No updated_at in this feed: every run is a full read of the plant (by its HR number).
        if plant.hr_id is None:
            raise ProblemError(503, "not-ready", f"Set the HR number of plant {plant.code} in Admin > Plants")
        rows = load_rows(s, plant.hr_id, cmap, None)
        res = hr_iot.apply_iot_rows(session, plant_id, rows)
        return JobOutcome(summary=res.summary, pending=open_reviews(session, plant_id), mode="full", watermark=None)
    since = delta_since(mode, previous, s.hr_overlap_min)
    rows = load_rows(s, plant.code, cmap, since)
    out = apply_rows(session, plant_id, rows, s.hr_shop_map)
    return JobOutcome(
        summary=out.summary,
        pending=out.pending,
        mode="full" if since is None else "delta",
        watermark=next_watermark(rows, previous),
    )


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=get_settings().log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="python -m app.jobs.hr_sync", description="Pull HR changes into Skillsense.")
    parser.add_argument("--mode", choices=("full", "delta"), default="delta", help="default delta")
    parser.add_argument("--plant", help="plant code (default: every plant)")
    args = parser.parse_args(argv)
    mode: Mode = "full" if args.mode == "full" else "delta"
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
                run = run_job(session, "hr-sync", plant.id, runner=lambda ses, pid, _shop: sync_plant(ses, pid, mode))
                session.commit()
            except ProblemError as exc:
                session.rollback()
                log.error("hr-sync plant=%s: %s", plant.code, exc.detail)
                failed += 1
                continue
            log.info("hr-sync plant=%s mode=%s status=%s %s", plant.code, run.mode, run.status, run.summary)
            failed += run.status != "done"
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
