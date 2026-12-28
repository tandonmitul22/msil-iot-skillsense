"""Employees, approval hook (WF-17), overrides, retrains, profile, photo, import, intake batches, HR sync."""

from __future__ import annotations

import sqlite3
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.jobs import hr_sync
from app.modules.auth.service import encode_access
from app.modules.people import files, service
from app.modules.people.models import Employee, EmployeeHistory, EmployeeProfile
from tests.auth._db import World, make_training, problem


@pytest.fixture
def w(db: Session) -> World:
    return World(db)


@pytest.fixture
def no_hook() -> Iterator[None]:
    yield
    service.set_employee_submitter(None)


def _new(client: TestClient, w: World, emp_no: str = "emp-4401", who: Any = None, **kw: Any) -> Any:
    body = {
        "emp_no": emp_no,
        "name": "Rahul Sharma",
        "shop_id": str(w.shop.id),
        "category_id": str(w.fte),
        "shift": "A",
        **kw,
    }
    return client.post(w.p("/employees"), json=body, headers=w.h(who or w.u_sadmin))


def test_create_and_read_employee(client: TestClient, w: World) -> None:
    r = _new(client, w)
    assert r.status_code == 201, r.text
    e = r.json()
    assert e["emp_no"] == "EMP-4401" and e["source"] == "Manual" and e["pending_request_id"] is None
    assert e["overrides"] == [] and e["retrains"] == [] and e["pathway_hold"] is None
    assert _new(client, w).status_code == 409
    assert _new(client, w, "EMP 1").status_code == 422
    assert _new(client, w, "EMP-9", category_id=str(uuid.uuid4())).status_code == 422
    assert client.get(w.p(f"/employees/{e['id']}"), headers=w.h(w.u_ct)).json()["name"] == "Rahul Sharma"


def test_people_cap_and_shop_scope(client: TestClient, w: World) -> None:
    assert _new(client, w, who=w.u_ct).status_code == 403  # trainer: not in x-roles
    assert _new(client, w, who=w.u_sadmin2).status_code == 403  # shop admin of another shop
    assert _new(client, w, who=w.u_hr).status_code == 201  # HR is enterprise-wide


def test_new_employee_waits_for_approval_wf17(client: TestClient, w: World, db: Session, no_hook: None) -> None:
    rid = uuid.uuid4()
    seen: list[service.EmployeeSubmission] = []

    def submit(session: Session, sub: service.EmployeeSubmission) -> uuid.UUID:
        seen.append(sub)  # stands in for the approvals module: one open "employee" request
        session.execute(
            text(
                "INSERT INTO approval_request (id, plant_id, shop_id, kind, title) "
                "VALUES (:id, :p, :s, 'employee', 't') ON CONFLICT DO NOTHING"
            ),
            {"id": rid, "p": sub.plant_id, "s": sub.shop_id},
        )
        return rid

    service.set_employee_submitter(submit)
    a = _new(client, w, "EMP-5001").json()
    b = _new(client, w, "EMP-5002").json()
    assert a["pending_request_id"] == str(rid) and seen[0].employees[0].emp_no == "EMP-5001"
    pending = client.get(w.p("/employees"), params={"pending": "true"}, headers=w.h(w.u_ct)).json()["data"]
    assert {x["emp_no"] for x in pending} == {"EMP-5001", "EMP-5002"}
    service.employee_request_approved(db, w.plant.id, [uuid.UUID(a["id"])])
    service.employee_request_dropped(db, w.plant.id, [uuid.UUID(b["id"])])  # sent back: not added
    assert client.get(w.p(f"/employees/{a['id']}"), headers=w.h(w.u_ct)).json()["pending_request_id"] is None
    assert client.get(w.p(f"/employees/{b['id']}"), headers=w.h(w.u_ct)).status_code == 404


def test_list_filters_and_paging(client: TestClient, w: World) -> None:
    for n in ("EMP-1003", "EMP-1001", "EMP-1002"):
        _new(client, w, n)
    _new(client, w, "EMP-2001", name="Neha Gupta", category_id=str(w.ra))
    h = w.h(w.u_ct)
    p1 = client.get(w.p("/employees"), params={"limit": 2}, headers=h).json()
    assert [x["emp_no"] for x in p1["data"]] == ["EMP-1001", "EMP-1002"] and p1["page"]["has_more"]
    p2 = client.get(w.p("/employees"), params={"limit": 2, "cursor": p1["page"]["next_cursor"]}, headers=h).json()
    assert [x["emp_no"] for x in p2["data"]] == ["EMP-1003", "EMP-2001"] and not p2["page"]["has_more"]
    assert [x["emp_no"] for x in client.get(w.p("/employees"), params={"q": "neha"}, headers=h).json()["data"]] == [
        "EMP-2001"
    ]
    assert len(client.get(w.p("/employees"), params={"category_id": str(w.ra)}, headers=h).json()["data"]) == 1
    assert len(client.get(w.p("/employees"), params={"emp_no": "emp-1002"}, headers=h).json()["data"]) == 1


def test_trainee_reads_only_self(client: TestClient, w: World) -> None:
    a, b = _new(client, w, "EMP-6001").json(), _new(client, w, "EMP-6002").json()
    tok = encode_access(
        {"sub": a["id"], "plant_id": str(w.plant.id), "roles": ["self"], "shop_ids": [str(w.shop.id)], "emp": a["id"]},
        datetime.now(UTC),
    )
    h = {"Authorization": f"Bearer {tok}"}
    assert client.get(w.p(f"/employees/{a['id']}"), headers=h).status_code == 200
    assert client.get(w.p(f"/employees/{a['id']}/profile"), headers=h).status_code == 200
    assert client.get(w.p(f"/employees/{b['id']}"), headers=h).status_code == 403
    assert client.get(w.p("/employees"), headers=h).status_code == 403


def test_patch_remove_move(client: TestClient, w: World) -> None:
    e = _new(client, w).json()
    h = w.h(w.u_sadmin)
    r = client.patch(w.p(f"/employees/{e['id']}"), json={"shift": "B", "category_id": str(w.ra)}, headers=h)
    assert r.json()["shift"] == "B" and r.json()["category_id"] == str(w.ra)
    batch = client.post(
        w.p("/intake-batches"),
        json={
            "shop_id": str(w.shop.id),
            "name": "FTE December",
            "category_id": str(w.fte),
            "start_on": "2026-12-07",
            "shift": "A",
        },
        headers=h,
    ).json()
    assert batch["code"] == "B-1207" and batch["name"] == "B-1207 · FTE December"
    other = client.post(
        w.p("/intake-batches"),
        json={
            "shop_id": str(w.shop2.id),
            "name": "Weld",
            "category_id": str(w.fte),
            "start_on": "2026-12-07",
            "shift": "A",
        },
        headers=w.h(w.u_central),
    ).json()
    assert (
        client.post(
            w.p("/employee-moves"), json={"employee_ids": [e["id"]], "intake_batch_id": other["id"]}, headers=h
        ).status_code
        == 422
    )
    assert (
        client.post(
            w.p("/employee-moves"), json={"employee_ids": [e["id"]], "intake_batch_id": batch["id"]}, headers=h
        ).status_code
        == 204
    )
    listed = client.get(w.p("/employees"), params={"intake_batch_id": batch["id"]}, headers=h).json()["data"]
    assert [x["id"] for x in listed] == [e["id"]]
    assert (
        client.post(
            w.p("/employee-moves"), json={"employee_ids": [e["id"]], "intake_batch_id": None}, headers=h
        ).status_code
        == 204
    )
    batches = client.get(w.p("/intake-batches"), params={"shop_id": str(w.shop.id)}, headers=h).json()["data"]
    assert [b["code"] for b in batches] == ["B-1207"]
    assert (
        client.post(w.p("/employee-removals"), json={"employee_ids": [str(uuid.uuid4())]}, headers=h).status_code == 404
    )
    assert client.post(w.p("/employee-removals"), json={"employee_ids": [e["id"]]}, headers=h).status_code == 204
    assert client.get(w.p(f"/employees/{e['id']}"), headers=h).status_code == 404


def test_overrides_and_retrains(client: TestClient, w: World, db: Session) -> None:
    e = _new(client, w).json()
    t1, t2 = make_training(db, w.plant, w.shop, "TR-1"), make_training(db, w.plant, w.shop, "TR-2")
    h = w.h(w.u_sadmin)
    body = {
        "employee_ids": [e["id"]],
        "training_ids": [str(t1), str(t2)],
        "override": {"status": "done", "reason": "Done at Plant B"},
    }
    assert client.put(w.p("/employee-overrides"), json=body, headers=h).status_code == 204
    got = client.get(w.p(f"/employees/{e['id']}"), headers=h).json()["overrides"]
    assert {(o["status"], o["by"]) for o in got} == {("done", "Anil")} and len(got) == 2
    body = {"employee_ids": [e["id"]], "training_ids": [str(t1)], "override": None}
    assert client.put(w.p("/employee-overrides"), json=body, headers=h).status_code == 204
    assert [o["training_id"] for o in client.get(w.p(f"/employees/{e['id']}"), headers=h).json()["overrides"]] == [
        str(t2)
    ]
    bad = {"employee_ids": [e["id"]], "training_ids": [str(uuid.uuid4())], "override": None}
    assert client.put(w.p("/employee-overrides"), json=bad, headers=h).status_code == 422
    r = client.post(
        w.p(f"/employees/{e['id']}/retrains"), json={"training_ids": [str(t1)], "reason": "New station"}, headers=h
    )
    assert r.status_code == 201 and r.json()["retrains"][0]["reason"] == "New station"
    r = client.post(
        w.p(f"/employees/{e['id']}/retrains"), json={"training_ids": [str(t1)], "reason": "WIS change"}, headers=h
    )
    assert [x["reason"] for x in r.json()["retrains"]] == ["WIS change"]


def test_profile_and_photo(client: TestClient, w: World, db: Session) -> None:
    e = _new(client, w).json()
    eid = uuid.UUID(e["id"])
    db.add(
        EmployeeProfile(id=uuid.uuid4(), plant_id=w.plant.id, employee_id=eid, blood_group="B+", languages=["Hindi"])
    )
    db.add(
        EmployeeHistory(
            id=uuid.uuid4(),
            plant_id=w.plant.id,
            employee_id=eid,
            happened_on=date(2026, 1, 2),
            kind="join",
            title="Joined",
            place="Assembly Shop 1",
        )
    )
    db.flush()
    h = w.h(w.u_sadmin)
    p = client.get(w.p(f"/employees/{e['id']}/profile"), headers=h).json()
    assert p["details"] == {"blood_group": "B+", "languages": ["Hindi"]} and p["photo_url"] is None
    assert p["history"] == [{"kind": "join", "happened_on": "2026-01-02", "text": "Joined · Assembly Shop 1"}]
    assert client.get(w.p(f"/employees/{e['id']}/photo"), headers=h).status_code == 404
    png = files.PNG + b"\x00rest-of-image"
    r = client.put(w.p(f"/employees/{e['id']}/photo"), files={"file": ("me.png", png, "image/png")}, headers=h)
    assert r.status_code == 204, r.text
    got = client.get(w.p(f"/employees/{e['id']}/photo"), headers=h)
    assert got.status_code == 200 and got.content == png and got.headers["content-type"] == "image/png"
    assert client.get(w.p(f"/employees/{e['id']}/profile"), headers=h).json()["photo_url"].endswith("/photo")
    gif = client.put(
        w.p(f"/employees/{e['id']}/photo"), files={"file": ("a.gif", b"GIF89a....", "image/gif")}, headers=h
    )
    assert gif.status_code == 422
    big = client.put(
        w.p(f"/employees/{e['id']}/photo"),
        files={"file": ("a.png", files.PNG + b"0" * (3 * 1024 * 1024), "image/png")},
        headers=h,
    )
    assert big.status_code == 422


def test_import_file(client: TestClient, w: World, db: Session, no_hook: None) -> None:
    _new(client, w, "EMP-4101")
    h = w.h(w.u_sadmin)
    csv = (
        "Employee ID,Name,Category,Shift\r\nEMP-4401,Rahul Sharma,FTE,A\r\n"
        "EMP-4402,Meera Singh,Regular associate,b\r\nEMP-4101,Ajay Verma,FTE,B\r\n"
    )
    r = client.post(
        w.p("/employee-imports"),
        data={"shop_id": str(w.shop.id)},
        files={"file": ("p.csv", csv.encode(), "text/csv")},
        headers=h,
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert (body["rows_total"], body["rows_added"], body["rows_replaced"]) == (3, 2, 1) and body["change"][
        "status"
    ] == "done"
    ajay = client.get(w.p("/employees"), params={"emp_no": "EMP-4101"}, headers=h).json()["data"][0]
    assert ajay["name"] == "Ajay Verma" and ajay["shift"] == "B" and ajay["source"] == "Upload"
    bad = "Employee ID,Name,Category,Shift\r\nEMP-4501,X,NOPE,A\r\n"
    r = client.post(
        w.p("/employee-imports"),
        data={"shop_id": str(w.shop.id)},
        files={"file": ("p.csv", bad.encode(), "text/csv")},
        headers=h,
    )
    assert r.json()["rows_added"] == 0 and r.json()["errors"][0]["field"] == "Category"
    assert client.get(w.p("/employees"), params={"emp_no": "EMP-4501"}, headers=h).json()["data"] == []
    r = client.post(w.p("/employee-imports"), files={"file": ("p.csv", csv.encode(), "text/csv")}, headers=h)
    assert r.status_code == 422 and problem(r)["code"] == "validation-failed"


# ---------------------------------------------------------------- HR sync
def _hr_rows(w: World) -> list[dict[str, Any]]:
    base = {"plant_code": w.plant.code, "category_code": "FTE", "shift": "A", "joined_on": "2026-12-20"}
    return [
        {
            **base,
            "emp_no": "emp-4303",
            "name": "Harish Joshi",
            "dept_code": "AS3",
            "blood_group": "O+",
            "attendance_pct": 92.3,
        },
        {**base, "emp_no": "EMP-4304", "name": "Nisha Gupta", "dept_code": "PA-WE1"},
        {**base, "emp_no": "EMP-4305", "name": "No Shop", "dept_code": "ZZ9"},
        {**base, "emp_no": "EMP-4306", "name": "Bad Shift", "dept_code": "AS3", "shift": "Q"},
    ]


def test_hr_sync_upserts_and_is_idempotent(db: Session, w: World) -> None:
    out = hr_sync.apply_rows(db, w.plant.id, _hr_rows(w), {"AS3": "PA-AS1"})
    assert out.summary == "2 new, 0 updated, 2 not mapped" and out.pending == 2
    harish = db.scalars(select(Employee).where(Employee.plant_id == w.plant.id, Employee.emp_no == "EMP-4303")).one()
    assert harish.shop_id == w.shop.id and harish.source == "HR" and harish.joined_at.date() == date(2026, 12, 20)
    again = hr_sync.apply_rows(db, w.plant.id, _hr_rows(w), {"AS3": "PA-AS1"})
    assert again.summary == "0 new, 0 updated, 2 not mapped"
    rows = _hr_rows(w)
    rows[0]["name"] = "Harish C. Joshi"
    harish.shift = "C"  # changed in the app: HR keeps it
    db.flush()
    assert hr_sync.apply_rows(db, w.plant.id, rows, {"AS3": "PA-AS1"}).summary.startswith("0 new, 1 updated")
    db.refresh(harish)
    assert harish.name == "Harish C. Joshi" and harish.shift == "C"
    harish.deleted_at = datetime.now(UTC)  # removed in the app: not brought back
    db.flush()
    assert hr_sync.apply_rows(db, w.plant.id, rows, {"AS3": "PA-AS1"}).summary.startswith("0 new")


def test_hr_sync_reads_a_sql_view(tmp_path: Path, db: Session, w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    src = tmp_path / "hr.db"
    con = sqlite3.connect(src)
    con.execute("CREATE TABLE hr (plant_code, emp_no, name, dept_code, category_code, shift, joined_on, mobile)")
    con.execute(
        "INSERT INTO hr VALUES (?, 'EMP-7001', 'Asha Rani', 'AS3', 'FTE', 'B', '2026-12-01', '+91 90000')",
        (w.plant.code,),
    )
    con.execute("INSERT INTO hr VALUES ('OTHER', 'EMP-7002', 'Other Plant', 'AS3', 'FTE', 'B', '2026-12-01', NULL)")
    con.execute("CREATE VIEW skillsense_employees AS SELECT * FROM hr")
    con.commit()
    con.close()
    rows = hr_sync.fetch_rows(f"sqlite:///{src.as_posix()}", "skillsense_employees", w.plant.code)
    assert [r["emp_no"] for r in rows] == ["EMP-7001"]
    with pytest.raises(ValueError):
        hr_sync.fetch_rows(f"sqlite:///{src.as_posix()}", "x; DROP TABLE hr", w.plant.code)
    monkeypatch.setenv("HR_SOURCE_URL", f"sqlite:///{src.as_posix()}")
    from app.core.config import get_settings
    from app.modules.org.jobs import run_job

    get_settings.cache_clear()
    run = run_job(db, "hr-sync", w.plant.id)
    assert run.status == "done" and run.summary == "1 new, 0 updated, 0 not mapped"
    prof = db.scalars(
        select(EmployeeProfile)
        .join(Employee, Employee.id == EmployeeProfile.employee_id)
        .where(Employee.emp_no == "EMP-7001")
    ).one()
    assert prof.mobile == "+91 90000"
