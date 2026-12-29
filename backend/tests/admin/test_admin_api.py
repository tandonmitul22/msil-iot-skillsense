"""Developer admin API (wave 4): platform admin sign-in, scope separation, master data, imports, CLI (PostgreSQL)."""

from __future__ import annotations

import io
import uuid
from pathlib import Path
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import cli
from app.modules.admin import auth as admin_auth
from app.modules.admin import service
from app.modules.admin.models import PlatformAdmin
from tests.auth._db import PASSWORD, TEST_SECRET, World, problem

ADMIN_PW = "admin-password-123"  # noqa: S105 - test password
A = "/api/v1/admin"
TEMPLATES = Path(__file__).resolve().parents[3] / "db" / "seed" / "templates"


@pytest.fixture
def admin(db: Session) -> PlatformAdmin:
    return admin_auth.create_admin(db, f"dev-{uuid.uuid4().hex[:6]}", "Dev One", ADMIN_PW)


def _login(client: TestClient, admin: PlatformAdmin) -> dict[str, Any]:
    r = client.post(f"{A}/auth/login", json={"login": admin.login, "password": ADMIN_PW})
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


@pytest.fixture
def h(client: TestClient, admin: PlatformAdmin) -> dict[str, str]:
    return {"Authorization": f"Bearer {_login(client, admin)['access_token']}"}


def _plant(client: TestClient, h: dict[str, str], code: str | None = None) -> dict[str, Any]:
    code = code or f"Z{uuid.uuid4().hex[:5].upper()}"
    r = client.post(f"{A}/plants", headers=h, json={"code": code, "name": "Plant Z", "location": "Rohtak"})
    assert r.status_code == 201, r.text
    body: dict[str, Any] = r.json()
    return body


def _shop(client: TestClient, h: dict[str, str], plant_id: str, code: str = "Z-AS1") -> dict[str, Any]:
    r = client.post(
        f"{A}/plants/{plant_id}/shops",
        headers=h,
        json={
            "code": code,
            "name": "Assembly 1",
            "group_name": "Assembly",
            "vertical": "Production",
            "short_name": "A1",
        },
    )
    assert r.status_code == 201, r.text
    body: dict[str, Any] = r.json()
    return body


def _roles(client: TestClient, h: dict[str, str], plant_id: str) -> dict[str, str]:
    r = client.get(f"{A}/plants/{plant_id}/roles", headers=h)
    assert r.status_code == 200, r.text
    return {x["code"]: x["id"] for x in r.json()["data"]}


def _admin_activity(db: Session, admin: PlatformAdmin) -> list[str]:
    rows = db.execute(
        text("SELECT verb || ' ' || what FROM activity WHERE admin_id = :a ORDER BY created_at, what"), {"a": admin.id}
    ).scalars()
    return list(rows)


# ---------------------------------------------------------------- auth and scope
def test_login_gives_admin_scope_and_me(client: TestClient, admin: PlatformAdmin, db: Session) -> None:
    pair = _login(client, admin)
    assert pair["token_type"] == "Bearer" and pair["expires_in"] == 15 * 60  # noqa: S105 - token type
    assert pair["refresh_token"]
    claims = jwt.decode(pair["access_token"], TEST_SECRET, algorithms=["HS256"])
    assert claims["scope"] == "platform_admin" and claims["sub"] == str(admin.id) and "plant_id" not in claims
    me = client.get(f"{A}/me", headers={"Authorization": f"Bearer {pair['access_token']}"})
    assert me.status_code == 200 and me.json() == {"id": str(admin.id), "login": admin.login, "name": "Dev One"}
    db.refresh(admin)
    assert admin.last_login_at is not None


def test_bad_login_is_rate_limited(client: TestClient, admin: PlatformAdmin) -> None:
    for _ in range(5):
        r = client.post(f"{A}/auth/login", json={"login": admin.login, "password": "wrong-password"})
        assert r.status_code == 401 and problem(r)["detail"] == admin_auth.BAD_LOGIN
    r = client.post(f"{A}/auth/login", json={"login": admin.login, "password": ADMIN_PW})
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0


def test_unknown_and_inactive_admin_refused(client: TestClient, admin: PlatformAdmin, db: Session) -> None:
    r = client.post(f"{A}/auth/login", json={"login": "nobody", "password": ADMIN_PW})
    assert r.status_code == 401
    pair = _login(client, admin)
    admin.is_active = False
    db.flush()
    assert client.post(f"{A}/auth/login", json={"login": admin.login, "password": ADMIN_PW}).status_code == 401
    me = client.get(f"{A}/me", headers={"Authorization": f"Bearer {pair['access_token']}"})
    assert me.status_code == 401  # deactivation works at once
    assert client.post(f"{A}/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_refresh_rotates_and_reuse_revokes_family(client: TestClient, admin: PlatformAdmin) -> None:
    first = _login(client, admin)
    r = client.post(f"{A}/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert r.status_code == 200, r.text
    second = r.json()
    assert second["refresh_token"] != first["refresh_token"]
    again = client.post(f"{A}/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert again.status_code == 401  # reuse
    gone = client.post(f"{A}/auth/refresh", json={"refresh_token": second["refresh_token"]})
    assert gone.status_code == 401  # the whole family is revoked


def test_logout_revokes(client: TestClient, admin: PlatformAdmin) -> None:
    pair = _login(client, admin)
    hh = {"Authorization": f"Bearer {pair['access_token']}"}
    assert client.post(f"{A}/auth/logout", json={"refresh_token": pair["refresh_token"]}).status_code == 401
    assert client.post(f"{A}/auth/logout", headers=hh, json={"refresh_token": pair["refresh_token"]}).status_code == 204
    assert client.post(f"{A}/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_plant_token_never_passes_admin_and_back(client: TestClient, db: Session, h: dict[str, str]) -> None:
    w = World(db)
    staff = w.h(w.u_central)
    for path in ("/me", "/plants", f"/plants/{w.plant.id}/shops"):
        r = client.get(f"{A}{path}", headers=staff)
        assert r.status_code == 401, (path, r.text)
    assert client.get(f"{A}/plants").status_code == 401  # no token
    # the admin token is refused on plant routes
    for path in ("/api/v1/me", f"/api/v1/plants/{w.plant.id}/shops", "/api/v1/plants"):
        r = client.get(path, headers=h)
        assert r.status_code == 401, (path, r.text)
    # a forged admin-scoped token that also carries plant_id passes neither
    forged = jwt.encode(
        {"sub": str(w.u_central.id), "plant_id": str(w.plant.id), "scope": "platform_admin", "typ": "access",
         "exp": 4102444800, "roles": ["central"]},
        TEST_SECRET,
        algorithm="HS256",
    )  # fmt: skip
    fh = {"Authorization": f"Bearer {forged}"}
    assert client.get(f"{A}/plants", headers=fh).status_code == 401
    assert client.get(f"/api/v1/plants/{w.plant.id}/shops", headers=fh).status_code == 401


# ---------------------------------------------------------------- plants and shops
def test_plant_crud_seeds_roles_and_logs(client: TestClient, h: dict[str, str], db: Session, admin: Any) -> None:
    p = _plant(client, h, "ZQ1")
    roles = _roles(client, h, p["id"])
    assert {"central", "pctl", "sadmin", "self"} <= set(roles) and len(roles) == len(service.DEFAULT_ROLES)
    caps = db.execute(
        text("SELECT count(*) FROM role_permission rp JOIN role r ON r.id = rp.role_id WHERE r.id = :r"),
        {"r": roles["central"]},
    ).scalar()
    assert caps == 13
    dup = client.post(f"{A}/plants", headers=h, json={"code": "zq1", "name": "Other", "location": ""})
    assert dup.status_code == 409
    r = client.patch(f"{A}/plants/{p['id']}", headers=h, json={"name": "Plant Q"})
    assert r.status_code == 200 and r.json()["name"] == "Plant Q" and r.json()["code"] == "ZQ1"
    listed = client.get(f"{A}/plants", headers=h, params={"limit": 200}).json()
    assert any(x["id"] == p["id"] for x in listed["data"]) and "page" in listed
    assert client.delete(f"{A}/plants/{p['id']}", headers=h).status_code == 204  # roles go with it
    assert client.patch(f"{A}/plants/{p['id']}", headers=h, json={"name": "x"}).status_code == 404
    log = _admin_activity(db, admin)
    assert sorted(log) == ["created plant ZQ1", "deleted plant ZQ1", "edited plant ZQ1"]
    n = db.execute(text("SELECT count(*) FROM activity WHERE admin_id = :a AND plant_id IS NULL"), {"a": admin.id})
    assert n.scalar() == 3


def test_delete_in_use_is_409_with_reason(client: TestClient, h: dict[str, str]) -> None:
    p = _plant(client, h)
    s = _shop(client, h, p["id"])
    r = client.delete(f"{A}/plants/{p['id']}", headers=h)
    assert r.status_code == 409 and problem(r)["code"] == "in-use" and "shop (1)" in problem(r)["detail"]
    roles = _roles(client, h, p["id"])
    grant = {"role_id": roles["sadmin"], "shop_id": s["id"]}
    body = {"login": "asha", "name": "Asha", "password": PASSWORD, "roles": [grant]}
    u = client.post(f"{A}/plants/{p['id']}/users", headers=h, json=body)
    assert u.status_code == 201, u.text
    r = client.delete(f"{A}/plants/{p['id']}/shops/{s['id']}", headers=h)
    assert r.status_code == 409 and "user_role (1)" in problem(r)["detail"]


def test_shop_crud(client: TestClient, h: dict[str, str]) -> None:
    p = _plant(client, h)
    s = _shop(client, h, p["id"])
    dup = client.post(
        f"{A}/plants/{p['id']}/shops",
        headers=h,
        json={"code": "z-as1", "name": "x", "group_name": "Assembly", "vertical": "QA"},
    )
    assert dup.status_code == 409
    bad = client.post(
        f"{A}/plants/{p['id']}/shops", headers=h, json={"code": "Z2", "name": "x", "group_name": "A", "vertical": "Ops"}
    )
    assert bad.status_code == 422
    r = client.patch(f"{A}/plants/{p['id']}/shops/{s['id']}", headers=h, json={"vertical": "QA", "short_name": "Q1"})
    assert r.status_code == 200 and r.json()["vertical"] == "QA" and r.json()["short_name"] == "Q1"
    assert len(client.get(f"{A}/plants/{p['id']}/shops", headers=h).json()["data"]) == 1
    other = _plant(client, h)
    assert client.patch(f"{A}/plants/{other['id']}/shops/{s['id']}", headers=h, json={"name": "x"}).status_code == 404
    assert client.delete(f"{A}/plants/{p['id']}/shops/{s['id']}", headers=h).status_code == 204
    assert client.get(f"{A}/plants/{uuid.uuid4()}/shops", headers=h).status_code == 404


# ---------------------------------------------------------------- users
def test_user_create_sign_in_and_reset(client: TestClient, h: dict[str, str], db: Session) -> None:
    p = _plant(client, h)
    s1 = _shop(client, h, p["id"], "Z-AS1")
    s2 = _shop(client, h, p["id"], "Z-AS2")
    roles = _roles(client, h, p["id"])
    body = {
        "login": "kavita",
        "name": "Kavita",
        "title": "Central team lead",
        "password": PASSWORD,
        "roles": [{"role_id": roles["central"]}, {"role_id": roles["sup"], "shop_id": s2["id"]}],
    }
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json=body)
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["has_password"] and u["is_active"] and u["employee_no"] is None
    held = {(g["role_code"], g["shop_code"]) for g in u["roles"]}
    assert held == {("central", s1["code"]), ("sup", s2["code"])}  # plant-wide role: first shop
    assert client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**body, "login": "KAVITA"}).status_code == 409
    # the new account signs in on the staff login
    staff = client.post("/api/v1/auth/login", json={"login": "kavita", "password": PASSWORD})
    assert staff.status_code == 200, staff.text
    refresh = staff.cookies["ss_refresh"]
    # reset the password: old sessions end, the new password works
    r = client.patch(f"{A}/plants/{p['id']}/users/{u['id']}", headers=h, json={"password": "new-password-9"})
    assert r.status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"login": "kavita", "password": "new-password-9"}).status_code == 200
    r = client.patch(f"{A}/plants/{p['id']}/users/{u['id']}", headers=h, json={"is_active": False, "title": "Left"})
    assert r.status_code == 200 and r.json()["is_active"] is False and r.json()["title"] == "Left"
    assert client.post("/api/v1/auth/login", json={"login": "kavita", "password": "new-password-9"}).status_code == 401
    listed = client.get(f"{A}/plants/{p['id']}/users", headers=h).json()["data"]
    assert [x["login"] for x in listed] == ["kavita"]


def test_user_rules(client: TestClient, h: dict[str, str], db: Session) -> None:
    p = _plant(client, h)
    roles = _roles(client, h, p["id"])
    base = {"login": "ravi", "name": "Ravi", "password": PASSWORD}
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "roles": [{"role_id": roles["pctl"]}]})
    assert r.status_code == 422 and "no shop" in problem(r)["detail"]
    _shop(client, h, p["id"])
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "roles": [{"role_id": roles["ct"]}]})
    assert r.status_code == 422 and "shop role" in problem(r)["detail"]
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "roles": [{"role_id": roles["self"]}]})
    assert r.status_code == 422
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "roles": [{"role_id": str(uuid.uuid4())}]})
    assert r.status_code == 422
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "employee_no": "NOPE-1"})
    assert r.status_code == 422 and problem(r)["errors"][0]["field"] == "employee_no"
    r = client.post(f"{A}/plants/{p['id']}/users", headers=h, json={**base, "password": "short"})
    assert r.status_code == 422
    r = client.patch(f"{A}/plants/{p['id']}/users/{uuid.uuid4()}", headers=h, json={"name": "x"})
    assert r.status_code == 404


# ---------------------------------------------------------------- HR CSV
HR_HEADER = "plant_code,emp_no,name,dept_code,category_code,designation,shift,joined_on,left_on,status,updated_at\n"


def _upload(client: TestClient, url: str, h: dict[str, str], files: dict[str, tuple[str, bytes]], **fields: str) -> Any:
    boundary = "----adminboundary"
    out = b""
    for k, v in fields.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    for k, (name, data) in files.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n\r\n'.encode()
        out += data + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return client.post(url, headers={**h, "Content-Type": f"multipart/form-data; boundary={boundary}"}, content=out)


def test_hr_import_full_load(client: TestClient, h: dict[str, str], db: Session, admin: PlatformAdmin) -> None:
    p = _plant(client, h, "ZHR")
    _shop(client, h, p["id"], "ZHR-AS1")
    db.execute(
        text("INSERT INTO category (id, plant_id, code, name) VALUES (gen_random_uuid(), :p, 'RA', 'Regular')"),
        {"p": p["id"]},
    )
    csv = HR_HEADER + (
        "ZHR,HR-0001,Person One,ZHR-AS1,RA,Operator,A,2025-01-02,,active,2026-12-01T10:00:00Z\n"
        "ZHR,HR-0002,Person Two,ZHR-AS1,RA,Operator,G,2025-01-02,,active,\n"
        "ZHR,HR-0003,Person Three,NOPE,RA,Operator,A,2025-01-02,,active,\n"
        "PA,HR-0004,Other Plant,ZHR-AS1,RA,Operator,A,2025-01-02,,active,\n"
        ",HR-0005,Person Five,ZHR-AS1,ra,Operator,B,2025-01-02,,inactive,\n"
        "ZHR,HR-0001,Repeat,ZHR-AS1,RA,Operator,A,2025-01-02,,active,\n"
    )
    url = f"{A}/plants/{p['id']}/hr-imports"
    r = _upload(client, url, h, {"file": ("hr.csv", csv.encode())})
    assert r.status_code == 200, r.text
    res = r.json()
    assert (res["created"], res["updated"], res["skipped"], res["left"]) == (1, 0, 1, 0)
    rows = {e["row"]: e["message"] for e in res["errors"]}
    assert set(rows) == {3, 4, 5, 7}
    assert "shift" in rows[3] and "NOPE" in rows[4] and "other" not in rows[4] and "PA" in rows[5]
    assert "repeated" in rows[7]
    # a second load with a change and a leaver
    csv2 = HR_HEADER + (
        "ZHR,HR-0001,Person One Renamed,ZHR-AS1,RA,Operator,A,2025-01-02,,active,\n"
        "ZHR,HR-0001X,Bad,ZHR-AS1,RA,Operator,A,2025-01-02,,active,\n"
    )
    r = _upload(client, url, h, {"file": ("hr.csv", csv2.encode())})
    assert r.json()["updated"] == 1, r.text
    r = _upload(client, url, h, {"file": ("hr.csv", (HR_HEADER + "ZHR,HR-0001,P,,,,,,2026-12-20,left,\n").encode())})
    assert r.json()["left"] == 1, r.text
    bad = _upload(client, url, h, {"file": ("hr.csv", b"emp_no,name\nX,Y\n")})
    assert bad.status_code == 422 and "status" in problem(bad)["detail"]
    assert _upload(client, url, h, {}).status_code == 422
    assert any(x.startswith("loaded HR file for plant ZHR") for x in _admin_activity(db, admin))
    n = db.execute(text("SELECT count(*) FROM job_run WHERE plant_id = :p"), {"p": p["id"]}).scalar()
    assert n == 0  # the nightly delta keeps its own watermark


def test_station_codes_read_update_and_logged(
    client: TestClient, h: dict[str, str], db: Session, admin: PlatformAdmin
) -> None:
    from app.core.config import get_settings
    from app.modules.org.models import Plant
    from app.modules.org.service import station_codes_of

    p = _plant(client, h, "ZST")
    url = f"{A}/plants/{p['id']}/station-settings"
    s = get_settings()
    got = client.get(url, headers=h).json()
    assert got == {
        "maru_code": s.stations_maru_code,
        "ojt_code": s.stations_ojt_code,
        "maru_code_stored": None,
        "ojt_code_stored": None,
        "maru_code_default": s.stations_maru_code,
        "ojt_code_default": s.stations_ojt_code,
    }
    r = client.put(url, headers=h, json={"maru_code": "ZS-TE-001", "ojt_code": "ZS-OJT-9"})
    assert r.status_code == 200, r.text
    assert (r.json()["maru_code"], r.json()["ojt_code"], r.json()["maru_code_stored"]) == (
        "ZS-TE-001",
        "ZS-OJT-9",
        "ZS-TE-001",
    )
    plant_id = uuid.UUID(p["id"])
    assert station_codes_of(db, plant_id) == {"maru_code": "ZS-TE-001", "ojt_code": "ZS-OJT-9"}
    assert db.get(Plant, plant_id).station_ojt_code == "ZS-OJT-9"  # type: ignore[union-attr]
    back = client.put(url, headers=h, json={"maru_code": "", "ojt_code": "ZS-OJT-9"}).json()
    assert back["maru_code"] == s.stations_maru_code and back["maru_code_stored"] is None  # "" = settings default
    assert client.put(url, headers=h, json={"maru_code": "bad code!"}).status_code == 422
    assert client.put(url, headers=h, json={"other": "x"}).status_code == 422
    assert client.get(f"{A}/plants/{uuid.uuid4()}/station-settings", headers=h).status_code == 404
    log = _admin_activity(db, admin)
    first = f"Maru code {s.stations_maru_code} -> ZS-TE-001, OJT code {s.stations_ojt_code} -> ZS-OJT-9"
    assert f"edited station codes of plant ZST: {first}" in log
    assert f"edited station codes of plant ZST: Maru code ZS-TE-001 -> {s.stations_maru_code}" in log


def test_hr_import_fills_profile_fields(client: TestClient, h: dict[str, str], db: Session) -> None:
    p = _plant(client, h, "ZHP")
    _shop(client, h, p["id"], "ZHP-AS1")
    db.execute(
        text("INSERT INTO category (id, plant_id, code, name) VALUES (gen_random_uuid(), :p, 'RA', 'Regular')"),
        {"p": p["id"]},
    )
    head = "plant_code,emp_no,name,dept_code,category_code,shift,joined_on,status,dob,mobile,line,supervisor_name,"
    head += "supervisor_emp_no,designation,education,gender\n"
    csv = head + (
        "ZHP,HR-0101,Person One,ZHP-AS1,RA,A,2025-01-02,active,1998-07-08,+91 90000,Line 2,Rekha Nair,HR-0050,"
        "Operator,ITI Fitter 2019,M\n"
        "ZHP,HR-0102,Person Two,ZHP-AS1,RA,B,2025-01-02,active,,,,,,,,\n"
    )
    r = _upload(client, f"{A}/plants/{p['id']}/hr-imports", h, {"file": ("hr.csv", csv.encode())})
    assert r.status_code == 200 and r.json()["created"] == 2, r.text
    rows = db.execute(
        text(
            "SELECT e.emp_no, p.dob::text, p.mobile, p.line, p.supervisor_name, p.supervisor_emp_no, p.designation, "
            "p.education, p.gender FROM employee_profile p JOIN employee e ON e.id = p.employee_id "
            "WHERE e.plant_id = :p ORDER BY e.emp_no"
        ),
        {"p": p["id"]},
    ).all()
    assert [tuple(x) for x in rows] == [
        (
            "HR-0101",
            "1998-07-08",
            "+91 90000",
            "Line 2",
            "Rekha Nair",
            "HR-0050",
            "Operator",
            "ITI Fitter 2019",
            "Male",
        ),
        ("HR-0102", None, None, None, None, None, None, None, None),
    ]


# ---------------------------------------------------------------- station files
def test_station_import_preview_and_apply(client: TestClient, h: dict[str, str], db: Session) -> None:
    p = _plant(client, h)
    s = _shop(client, h, p["id"])
    db.execute(
        text("INSERT INTO category (id, plant_id, code, name) VALUES (gen_random_uuid(), :p, 'RA', 'Regular')"),
        {"p": p["id"]},
    )
    area = (TEMPLATES / "area_master_template.xlsx").read_bytes()
    url = f"{A}/plants/{p['id']}/station-imports"
    r = _upload(client, url, h, {"file": ("area.xlsx", area)}, shop_id=s["id"])
    assert r.status_code == 201, r.text
    pre = r.json()
    assert pre["status"] == "parsed" and pre["stations"] > 0 and isinstance(pre["warnings"], list)
    assert pre["files"] == ["area: area.xlsx"]
    r = client.post(f"{url}/{pre['import_id']}/apply", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "applied" and r.json()["counts"]
    n = db.execute(text("SELECT count(*) FROM station WHERE shop_id = :s"), {"s": s["id"]}).scalar()
    assert n == pre["stations"]
    assert client.post(f"{url}/{pre['import_id']}/apply", headers=h).status_code == 409  # already applied
    assert _upload(client, url, h, {"file": ("a.txt", b"x")}, shop_id=s["id"]).status_code == 422
    assert _upload(client, url, h, {"file": ("a.xlsx", b"not a zip")}, shop_id=s["id"]).status_code == 422
    assert _upload(client, url, h, {"file": ("a.xlsx", area)}).status_code == 422  # no shop
    other = _plant(client, h)
    assert (
        client.post(f"{A}/plants/{other['id']}/station-imports/{pre['import_id']}/apply", headers=h).status_code == 404
    )


# ---------------------------------------------------------------- catalogue
def test_catalogue_crud(client: TestClient, h: dict[str, str]) -> None:
    p = _plant(client, h)
    url = f"{A}/plants/{p['id']}/catalogue"
    body = {
        "code": "STD-01",
        "name": "Safety basics",
        "format": "Classroom",
        "hours": 2.5,
        "subtopics": ["PPE", " PPE", "Fire"],
    }
    r = client.post(url, headers=h, json=body)
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["hours"] == 2.5 and c["subtopics"] == ["PPE", "Fire"]
    assert client.post(url, headers=h, json=body).status_code == 409
    assert client.post(url, headers=h, json={**body, "code": "X", "format": "Video"}).status_code == 422
    r = client.patch(f"{url}/{c['id']}", headers=h, json={"hours": 4, "subtopics": ["A"]})
    assert r.status_code == 200 and r.json()["hours"] == 4 and r.json()["subtopics"] == ["A"]
    assert [x["code"] for x in client.get(url, headers=h).json()["data"]] == ["STD-01"]
    assert client.delete(f"{url}/{c['id']}", headers=h).status_code == 204
    assert client.delete(f"{url}/{c['id']}", headers=h).status_code == 404


# ---------------------------------------------------------------- CLI
def test_cli_create_admin_reads_password_from_stdin(
    db: Session, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(cli, "get_engine", lambda: db.connection())
    code = cli.main(
        ["create-admin", "--login", "root-dev", "--name", "Root Dev"], stdin=io.StringIO("long-password-42\n")
    )
    assert code == 0, capsys.readouterr().err
    found = db.execute(text("SELECT name, password_hash FROM platform_admin WHERE login = 'root-dev'")).one()
    assert found.name == "Root Dev" and found.password_hash.startswith("$argon2id$")
    assert "long-password-42" not in capsys.readouterr().out
    again = cli.main(["create-admin", "--login", "ROOT-DEV", "--name", "x"], stdin=io.StringIO("long-password-42\n"))
    assert again == 1 and "already exists" in capsys.readouterr().err
    short = cli.main(["create-admin", "--login", "b", "--name", "x"], stdin=io.StringIO("short\n"))
    assert short == 1 and "12 to 200" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        cli.main(["create-admin", "--login", "c", "--name", "x", "--password", "p"])


def test_default_roles_match_the_seed() -> None:
    """A plant made on the admin page gets the same role master as db/seed/seed_masters.py (prototype org.ts)."""
    import ast

    src = (TEMPLATES.parent / "seed_masters.py").read_text(encoding="utf-8")
    consts = {
        n.targets[0].id: ast.literal_eval(n.value)
        for n in ast.parse(src).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id in ("ROLES", "ALL_CAPS")
    }
    perm = next(
        n for n in ast.parse(src).body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "PERMISSIONS"
    )
    permissions = {
        ast.literal_eval(k): (consts["ALL_CAPS"] if isinstance(v, ast.Name) else ast.literal_eval(v))
        for k, v in zip(perm.value.keys, perm.value.values, strict=True)  # type: ignore[attr-defined]
    }

    assert list(service.DEFAULT_ROLES) == [tuple(r) for r in consts["ROLES"]]
    want = {k: tuple(v) for k, v in permissions.items() if v}
    assert service.DEFAULT_PERMISSIONS == want
