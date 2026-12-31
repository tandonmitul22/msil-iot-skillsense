"""HR sync against PostgreSQL: upsert, leavers, full then delta runs on job_run, the DB and CSV sources."""

from __future__ import annotations

import csv
import json
import sqlite3
import uuid
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ProblemError
from app.jobs import hr_sync
from app.modules.org.jobs import run_job
from app.modules.org.models import JobRun, Plant
from app.modules.people.models import Employee, EmployeeHistory, EmployeeProfile
from tests import pg
from tests.auth._db import World, make_category, make_shop
from tests.hrsync.test_units import SAMPLE

IST = timezone(timedelta(hours=5, minutes=30))
SHOP_MAP = {"AS3": "PA-AS1"}
SHOP_MAP_ENV = json.dumps(SHOP_MAP)


@pytest.fixture
def w(db: Session) -> World:
    return World(db)


def _emp(db: Session, plant_id: uuid.UUID, emp_no: str) -> Employee:
    return db.scalars(select(Employee).where(Employee.plant_id == plant_id, Employee.emp_no == emp_no)).one()


def _use(monkeypatch: pytest.MonkeyPatch, **env: str) -> None:
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()


# ---------------------------------------------------------------- apply_rows
def _hr_rows(w: World) -> list[dict[str, Any]]:
    base = {"plant_code": w.plant.code, "category_code": "FTE", "shift": "A", "joined_on": "2026-12-20"}
    base["status"] = "active"
    return [
        {
            **base,
            "emp_no": "104303",
            "name": "Harish Joshi",
            "dept_code": "AS3",
            "blood_group": "O+",
            "attendance_pct": 92.3,
        },
        {**base, "emp_no": "104304", "name": "Nisha Gupta", "dept_code": "PA-WE1"},
        {**base, "emp_no": "104305", "name": "No Shop", "dept_code": "ZZ9"},
        {**base, "emp_no": "104306", "name": "Bad Shift", "dept_code": "AS3", "shift": "Q"},
        {**base, "emp_no": "104307", "name": "General Shift", "dept_code": "AS3", "shift": "G"},
        {**base, "emp_no": "104308", "name": "No Shift", "dept_code": "AS3", "shift": None},
    ]


def test_upserts_and_is_idempotent(db: Session, w: World) -> None:
    out = hr_sync.apply_rows(db, w.plant.id, _hr_rows(w), SHOP_MAP)
    assert out.summary == "2 new, 0 updated, 0 left, 0 skipped, 4 not mapped" and out.pending == 4
    harish = _emp(db, w.plant.id, "104303")
    assert harish.shop_id == w.shop.id and harish.source == "HR" and harish.joined_at.date() == date(2026, 12, 20)
    hist = db.scalars(select(EmployeeHistory).where(EmployeeHistory.employee_id == harish.id)).one()
    assert hist.kind == "join"
    again = hr_sync.apply_rows(db, w.plant.id, _hr_rows(w), SHOP_MAP)
    assert again.summary == "0 new, 0 updated, 0 left, 0 skipped, 4 not mapped"
    rows = _hr_rows(w)
    rows[0].update(name="Harish C. Joshi", shift="G", dept_code="ZZ9")  # app keeps shop and shift: not checked
    harish.shift = "C"  # changed in the app: HR keeps it
    db.flush()
    assert hr_sync.apply_rows(db, w.plant.id, rows, SHOP_MAP).summary.startswith("0 new, 1 updated")
    db.refresh(harish)
    assert harish.name == "Harish C. Joshi" and harish.shift == "C" and harish.shop_id == w.shop.id


def test_people_removed_in_the_app_are_not_brought_back(db: Session, w: World) -> None:
    hr_sync.apply_rows(db, w.plant.id, _hr_rows(w)[:1], SHOP_MAP)
    harish = _emp(db, w.plant.id, "104303")
    harish.deleted_at = datetime.now(UTC)
    db.flush()
    rows = _hr_rows(w)[:1]
    rows[0]["name"] = "Renamed"
    assert (
        hr_sync.apply_rows(db, w.plant.id, rows, SHOP_MAP).summary
        == "0 new, 0 updated, 0 left, 1 skipped, 0 not mapped"
    )
    db.refresh(harish)
    assert harish.name == "Harish Joshi" and harish.deleted_at is not None
    # Re-added in the app with the same number: HR updates the live row, not the removed one.
    again = Employee(
        id=uuid.uuid4(),
        plant_id=w.plant.id,
        shop_id=w.shop.id,
        emp_no="104303",
        name="Harish Joshi",
        category_id=w.fte,
        shift="B",
        source="Manual",
        joined_at=datetime.now(UTC),
    )
    db.add(again)
    db.flush()
    assert hr_sync.apply_rows(db, w.plant.id, rows, SHOP_MAP).summary.startswith("0 new, 1 updated")
    db.refresh(again)
    assert again.name == "Renamed"


def test_leavers_are_soft_removed_and_inactive_is_skipped(db: Session, w: World) -> None:
    hr_sync.apply_rows(db, w.plant.id, _hr_rows(w)[:2], SHOP_MAP)
    rows = _hr_rows(w)[:2]
    rows[0].update(status="left", left_on="2026-12-27")
    rows[1].update(status="inactive", name="Changed While Inactive")
    rows.append({**rows[1], "emp_no": "104399", "status": "left"})  # never in the app
    rows.append({**rows[1], "emp_no": "104398", "status": "unknown"})
    out = hr_sync.apply_rows(db, w.plant.id, rows, SHOP_MAP)
    assert out.summary == "0 new, 0 updated, 1 left, 2 skipped, 1 not mapped"
    harish, nisha = _emp(db, w.plant.id, "104303"), _emp(db, w.plant.id, "104304")
    assert harish.deleted_at is not None and harish.deleted_by is None  # soft delete, row kept
    hist = db.scalars(select(EmployeeHistory).where(EmployeeHistory.employee_id == harish.id)).all()
    assert sorted((h.kind, h.happened_on) for h in hist) == [
        ("join", date(2026, 12, 20)),
        ("leave", date(2026, 12, 27)),
    ]
    assert nisha.deleted_at is None and nisha.name == "Nisha Gupta"
    rows[1].update(left_on="2026-12-28")  # inactive with a leaving date = leaver
    assert (
        hr_sync.apply_rows(db, w.plant.id, rows[:2], SHOP_MAP).summary
        == "0 new, 0 updated, 1 left, 1 skipped, 0 not mapped"
    )
    db.refresh(nisha)
    assert nisha.deleted_at is not None
    assert not db.scalars(select(Employee).where(Employee.emp_no.in_(["104398", "104399"]))).all()


# ---------------------------------------------------------------- runs: mode and watermark
def _write_sample(path: Path, plant_code: str, edits: dict[str, dict[str, str]] | None = None) -> None:
    with SAMPLE.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["plant_code"] = plant_code
        r.update((edits or {}).get(r["emp_no"], {}))
    with path.open("w", encoding="utf-8", newline="") as f:
        out = csv.DictWriter(f, fieldnames=list(rows[0]))
        out.writeheader()
        out.writerows(rows)


@pytest.fixture
def pa(db: Session) -> Plant:
    """Plant with the seed's shops and categories (db/seed/seed_masters.py) for the 200-row sample."""
    p = Plant(id=uuid.uuid4(), code=f"PA{uuid.uuid4().hex[:4]}", name="Plant A", location="Manesar")
    db.add(p)
    db.flush()
    for code in ("PA-AS1", "PA-AS2", "PA-WE1"):
        make_shop(db, p, code)
    for code in ("FTE", "RA", "SUP", "APP", "CW"):
        make_category(db, p, code, code)
    return p


def _run(db: Session, plant: Plant, mode: hr_sync.Mode | None = None) -> JobRun:
    if mode is None:  # the registered runner, as the API runs it
        return run_job(db, "hr-sync", plant.id)
    return run_job(db, "hr-sync", plant.id, runner=lambda s, pid, _shop: hr_sync.sync_plant(s, pid, mode))


def test_csv_sample_full_then_delta(db: Session, pa: Plant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    src = tmp_path / "hr.csv"
    _write_sample(src, pa.code)
    # The dev sample names department AS3; an install sets its own map (no default since wave 5).
    _use(
        monkeypatch, SKILLSENSE_HR_SOURCE="csv", SKILLSENSE_HR_SAMPLE_PATH=str(src), SKILLSENSE_HR_SHOP_MAP=SHOP_MAP_ENV
    )
    first = _run(db, pa, "full")
    wm = datetime(2026, 12, 28, 9, 30, tzinfo=IST)
    assert (first.status, first.mode, first.watermark) == ("done", "full", wm)
    assert first.summary == "182 new, 0 updated, 0 left, 10 skipped, 8 not mapped" and first.pending == 8
    live = db.scalars(select(Employee).where(Employee.plant_id == pa.id, Employee.deleted_at.is_(None))).all()
    assert len(live) == 182 and {e.source for e in live} == {"HR"}
    assert _emp(db, pa.id, "200003").shop_id != _emp(db, pa.id, "200001").shop_id  # PA-AS2 vs AS3 -> PA-AS1

    delta = _run(db, pa)  # API default: delta, 60 min overlap -> the 7 rows of 08:30..09:30 IST
    assert (delta.status, delta.mode, delta.watermark) == ("done", "delta", wm)
    assert delta.summary == "0 new, 0 updated, 0 left, 3 skipped, 0 not mapped"
    assert _run(db, pa, "full").summary == "0 new, 0 updated, 0 left, 10 skipped, 8 not mapped"  # idempotent

    later = "2026-12-28T12:00:00+05:30"
    edits = {
        "200003": {"name": "Test Person 003 Renamed", "updated_at": later},
        "200004": {"status": "left", "left_on": "2026-12-28", "updated_at": later},
    }
    _write_sample(src, pa.code, edits)
    changed = _run(db, pa, "delta")
    assert changed.summary == "0 new, 1 updated, 1 left, 3 skipped, 0 not mapped"
    assert changed.watermark == datetime(2026, 12, 28, 12, 0, tzinfo=IST)
    assert _emp(db, pa.id, "200003").name == "Test Person 003 Renamed"
    assert _emp(db, pa.id, "200004").deleted_at is not None
    edits["200004"]["status"] = "active"  # back to active in HR: removed people are not brought back
    edits["200004"]["left_on"] = ""
    _write_sample(src, pa.code, edits)
    assert _run(db, pa).summary == "0 new, 0 updated, 0 left, 1 skipped, 0 not mapped"  # only the 12:00 rows
    assert _emp(db, pa.id, "200004").deleted_at is not None


def test_first_delta_is_full_and_no_rows_keep_the_watermark(
    db: Session, pa: Plant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    src = tmp_path / "hr.csv"
    _write_sample(src, "OTHER")  # no row for this plant
    _use(monkeypatch, SKILLSENSE_HR_SOURCE="csv", SKILLSENSE_HR_SAMPLE_PATH=str(src))
    empty = _run(db, pa)
    assert (empty.mode, empty.watermark, empty.summary) == (
        "full",
        None,
        "0 new, 0 updated, 0 left, 0 skipped, 0 not mapped",
    )
    wm = datetime(2026, 12, 1, tzinfo=UTC)
    for status, mark in (("done", wm), ("failed", wm + timedelta(days=9)), ("done", None)):
        db.add(
            JobRun(
                id=uuid.uuid4(),
                plant_id=pa.id,
                job_name="hr-sync",
                status=status,
                started_at=datetime.now(UTC),
                finished_at=datetime.now(UTC),
                watermark=mark,
            )
        )
        db.flush()
    assert hr_sync.previous_watermark(db, pa.id) == wm  # failed runs and runs without one are ignored
    again = _run(db, pa)
    assert (again.mode, again.watermark) == ("delta", wm)


def test_bad_config_fails_before_reading(db: Session, pa: Plant, monkeypatch: pytest.MonkeyPatch) -> None:
    """Called directly: through run_job a ProblemError leaves the API request (and its job_run row) rolled back."""
    _use(monkeypatch, SKILLSENSE_HR_SOURCE="csv", SKILLSENSE_HR_COLUMN_MAP='{"emp_no": "PERNR; --"}')
    with pytest.raises(ProblemError, match="plain column names"):
        hr_sync.sync_plant(db, pa.id)
    _use(monkeypatch, SKILLSENSE_HR_COLUMN_MAP="{}", SKILLSENSE_ENVIRONMENT="lan")
    with pytest.raises(ProblemError, match="dev only"):
        hr_sync.sync_plant(db, pa.id)
    _use(monkeypatch, SKILLSENSE_HR_SOURCE="db", SKILLSENSE_ENVIRONMENT="dev")
    monkeypatch.delenv("HR_SOURCE_URL", raising=False)
    get_settings.cache_clear()
    with pytest.raises(ProblemError, match="HR_SOURCE_URL"):
        hr_sync.sync_plant(db, pa.id)


# ---------------------------------------------------------------- DB source
def test_db_source_filters_plant_and_delta_in_sql(engine: Engine) -> None:
    """A committed table in its own schema on the test server, with HR-style column names (dropped after)."""
    schema = f"hr_{uuid.uuid4().hex[:8]}"
    url = pg.url_of(engine)
    admin = create_engine(url, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            conn.execute(text(f'CREATE SCHEMA "{schema}"'))
            conn.execute(
                text(
                    f'CREATE TABLE "{schema}".feed ("WERKS" text, "PERNR" text, ename text, status text, '
                    '"AEDTM" timestamptz)'
                )
            )
            conn.execute(
                text(f'INSERT INTO "{schema}".feed VALUES (:p, :n, :e, :s, :t)'),  # noqa: S608 - test schema name
                [
                    {"p": "PA", "n": "200001", "e": "Old", "s": "active", "t": "2026-12-27T10:00:00+05:30"},
                    {"p": "PA", "n": "200002", "e": "New", "s": "left", "t": "2026-12-28T10:00:00+05:30"},
                    {"p": "PB", "n": "200003", "e": "Other", "s": "active", "t": "2026-12-28T10:00:00+05:30"},
                ],
            )
        cmap = hr_sync.column_map({"plant_code": "WERKS", "emp_no": "PERNR", "name": "ename", "updated_at": "AEDTM"})
        view = f"{schema}.feed"
        assert [r["emp_no"] for r in hr_sync.fetch_rows(url, view, "PA", cmap)] == ["200001", "200002"]
        since = datetime(2026, 12, 28, 4, 0, tzinfo=UTC)  # 09:30 IST
        rows = hr_sync.fetch_rows(url, view, "PA", cmap, since)
        assert rows == [
            {
                "plant_code": "PA",
                "emp_no": "200002",
                "name": "New",
                "status": "left",
                "updated_at": rows[0]["updated_at"],
            }
        ]
        assert hr_sync.next_watermark(rows, None) == datetime(2026, 12, 28, 10, 0, tzinfo=IST)
        assert hr_sync.fetch_rows(url, view, "PA' OR '1'='1", cmap) == []  # a parameter, not SQL
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        admin.dispose()


def test_reads_a_sql_view(tmp_path: Path, db: Session, w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    src = tmp_path / "hr.db"
    con = sqlite3.connect(src)
    con.execute(
        "CREATE TABLE hr (plant_code, emp_no, name, dept_code, category_code, shift, joined_on, status, mobile)"
    )
    con.execute(
        "INSERT INTO hr VALUES (?, '107001', 'Asha Rani', 'AS3', 'FTE', 'B', '2026-12-01', 'active', '+91 90000')",
        (w.plant.code,),
    )
    con.execute(
        "INSERT INTO hr VALUES ('OTHER', '107002', 'Other Plant', 'AS3', 'FTE', 'B', '2026-12-01', 'active', NULL)"
    )
    con.execute("CREATE VIEW skillsense_employees AS SELECT * FROM hr")
    con.commit()
    con.close()
    rows = hr_sync.fetch_rows(f"sqlite:///{src.as_posix()}", "skillsense_employees", w.plant.code)
    assert [r["emp_no"] for r in rows] == ["107001"]
    with pytest.raises(ValueError):
        hr_sync.fetch_rows(f"sqlite:///{src.as_posix()}", "x; DROP TABLE hr", w.plant.code)
    _use(monkeypatch, HR_SOURCE_URL=f"sqlite:///{src.as_posix()}", SKILLSENSE_HR_SHOP_MAP=SHOP_MAP_ENV)
    run = run_job(db, "hr-sync", w.plant.id)
    assert run.status == "done" and run.summary == "1 new, 0 updated, 0 left, 0 skipped, 0 not mapped"
    assert (run.mode, run.watermark) == ("full", None)  # no updated_at column: nothing to resume from
    prof = db.scalars(
        select(EmployeeProfile)
        .join(Employee, Employee.id == EmployeeProfile.employee_id)
        .where(Employee.emp_no == "107001")
    ).one()
    assert prof.mobile == "+91 90000"


# ---------------------------------------------------------------- profile fields (wave 5b)
PROFILE_HEADER = (
    "plant_code,emp_no,name,dept_code,category_code,shift,joined_on,status,updated_at,"
    "dob,gender,blood_group,mobile,emergency_contact,home_address,languages,designation,supervisor_name,"
    "supervisor_emp_no,line,station_text,contract,skill_level_text,attendance_pct,kaizens,safety_days,education\n"
)


def test_csv_sync_fills_every_profile_field_and_blank_or_bad_is_null(
    db: Session, w: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    edu = (
        '"[{""level"": ""ITI"", ""subject"": ""Fitter"", ""place"": ""Govt ITI"", ""year"": 2021, ""score"": ""81%""}]"'
    )
    src = tmp_path / "hr.csv"
    src.write_text(
        PROFILE_HEADER
        + f"{w.plant.code},107101,Full Person,AS3,FTE,A,2026-12-01,active,2026-12-02T10:00:00Z,"
        + '1999-04-05,F,B+,+91 90000 00001,Father +91 80000,Rohtak,"Hindi, English",Operator,Suresh Pal,'
        + f"107001,Line 1 Trim,24R hose fitment,Permanent,L2,92.5,3,140,{edu}\n"
        + f"{w.plant.code},107102,Blank Person,AS3,FTE,B,2026-12-01,active,2026-12-02T10:00:00Z,"
        + "not-a-date,X,,,,,,,,,,,,,abc,many,,\n",
        encoding="utf-8",
    )
    _use(
        monkeypatch,
        SKILLSENSE_ENVIRONMENT="dev",
        SKILLSENSE_HR_SOURCE="csv",
        SKILLSENSE_HR_SAMPLE_PATH=str(src),
        SKILLSENSE_HR_SHOP_MAP=SHOP_MAP_ENV,
    )
    run = _run(db, w.plant, "full")
    assert run.summary == "2 new, 0 updated, 0 left, 0 skipped, 0 not mapped", run.summary
    full = db.scalars(
        select(EmployeeProfile).where(EmployeeProfile.employee_id == _emp(db, w.plant.id, "107101").id)
    ).one()
    assert (full.dob, full.gender, full.blood_group, full.mobile) == (
        date(1999, 4, 5),
        "Female",
        "B+",
        "+91 90000 00001",
    )
    assert (full.emergency_contact, full.home_address, full.languages) == (
        "Father +91 80000",
        "Rohtak",
        ["Hindi", "English"],
    )
    assert (full.designation, full.supervisor_name, full.supervisor_emp_no) == ("Operator", "Suresh Pal", "107001")
    assert (full.line, full.station_text, full.contract, full.skill_level_text) == (
        "Line 1 Trim",
        "24R hose fitment",
        "Permanent",
        "L2",
    )
    assert (float(full.attendance_pct or 0), full.kaizens, full.safety_days) == (92.5, 3, 140)
    assert full.education == [{"level": "ITI", "subject": "Fitter", "place": "Govt ITI", "year": 2021, "score": "81%"}]
    blank = db.scalars(
        select(EmployeeProfile).where(EmployeeProfile.employee_id == _emp(db, w.plant.id, "107102").id)
    ).one()
    assert all(getattr(blank, f) is None for f in hr_sync.PROFILE_FIELDS), {
        f: getattr(blank, f) for f in hr_sync.PROFILE_FIELDS
    }
    assert _run(db, w.plant, "full").summary == "0 new, 0 updated, 0 left, 0 skipped, 0 not mapped"  # idempotent


def test_delta_sync_updates_profile_fields_and_the_column_map_renames_them(
    db: Session, w: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    src = tmp_path / "hr.csv"
    head = "plant_code,emp_no,name,dept_code,category_code,shift,joined_on,status,updated_at,DOB,DESIG,SUP_NO\n"
    row = f"{w.plant.code},107201,Map Person,AS3,FTE,A,2026-12-01,active,"
    src.write_text(head + row + "2026-12-02T10:00:00Z,2000-01-02,Operator,107001\n", encoding="utf-8")
    cmap = json.dumps({"dob": "DOB", "designation": "DESIG", "supervisor_emp_no": "SUP_NO"})
    _use(
        monkeypatch,
        SKILLSENSE_ENVIRONMENT="dev",
        SKILLSENSE_HR_SOURCE="csv",
        SKILLSENSE_HR_SAMPLE_PATH=str(src),
        SKILLSENSE_HR_SHOP_MAP=SHOP_MAP_ENV,
        SKILLSENSE_HR_COLUMN_MAP=cmap,
    )
    assert _run(db, w.plant, "full").summary.startswith("1 new")
    src.write_text(head + row + "2026-12-03T10:00:00Z,2000-01-02,Team leader,\n", encoding="utf-8")
    assert _run(db, w.plant, "delta").summary == "0 new, 1 updated, 0 left, 0 skipped, 0 not mapped"
    p = db.scalars(
        select(EmployeeProfile).where(EmployeeProfile.employee_id == _emp(db, w.plant.id, "107201").id)
    ).one()
    assert (p.dob, p.designation, p.supervisor_emp_no) == (date(2000, 1, 2), "Team leader", None)
