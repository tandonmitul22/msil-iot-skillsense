"""Sign-in, refresh rotation, logout, OTP / QR tablet sign-in, /me, idempotency storage (PostgreSQL)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core import idempotency
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.modules.auth import service
from app.modules.auth.models import RefreshToken
from app.modules.people.models import Employee
from tests.auth._db import PASSWORD, TEST_SECRET, World, problem


@pytest.fixture
def w(db: Session) -> World:
    return World(db)


def _emp(w: World, emp_no: str = "EMP-4101") -> Employee:
    e = Employee(
        id=uuid.uuid4(),
        plant_id=w.plant.id,
        shop_id=w.shop.id,
        emp_no=emp_no,
        name="Ajay Verma",
        category_id=w.fte,
        shift="A",
        source="HR",
        joined_at=datetime.now(UTC),
    )
    w.db.add(e)
    w.db.flush()
    return e


def _pair(client: TestClient, login: str) -> dict[str, Any]:
    """Sign in; the refresh token comes back only in the httpOnly cookie (W2-8)."""
    r = client.post("/api/v1/auth/login", json={"login": login, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return {**r.json(), "refresh_token": r.cookies["ss_refresh"]}


def test_login_gives_contract_claims(client: TestClient, w: World) -> None:
    r = client.post("/api/v1/auth/login", json={"login": "anil", "password": PASSWORD})
    assert r.status_code == 200, r.text
    pair = r.json()
    assert pair["token_type"] == "Bearer" and pair["expires_in"] == 15 * 60  # noqa: S105 - token type
    claims = jwt.decode(pair["access_token"], TEST_SECRET, algorithms=["HS256"])
    assert claims["sub"] == str(w.u_sadmin.id) and claims["plant_id"] == str(w.plant.id)
    assert claims["typ"] == "access" and sorted(claims["roles"]) == ["sadmin", "sup"]
    assert claims["shop_ids"] == [str(w.shop.id)]
    assert claims["exp"] - claims["iat"] == 15 * 60
    central = jwt.decode(
        client.post("/api/v1/auth/login", json={"login": "kavita", "password": PASSWORD}).json()["access_token"],
        TEST_SECRET,
        algorithms=["HS256"],
    )
    assert set(central["shop_ids"]) == {str(w.shop.id), str(w.shop2.id)}  # central counts everywhere


def test_bad_login_says_nothing_and_is_rate_limited(client: TestClient, w: World) -> None:
    for _ in range(5):
        r = client.post("/api/v1/auth/login", json={"login": "anil", "password": "wrong-password"})
        assert r.status_code == 401
        assert problem(r)["detail"] == service.BAD_LOGIN
    unknown = client.post("/api/v1/auth/login", json={"login": "nobody-here", "password": "wrong-password"})
    assert unknown.status_code == 401 and "nobody-here" not in unknown.text
    r = client.post("/api/v1/auth/login", json={"login": "anil", "password": PASSWORD})
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
    assert problem(r)["code"] == "rate-limited"
    # another login is not blocked (limit is per login, not per IP)
    assert client.post("/api/v1/auth/login", json={"login": "ravi", "password": PASSWORD}).status_code == 200


def test_short_password_is_422(client: TestClient) -> None:
    r = client.post("/api/v1/auth/login", json={"login": "x", "password": "short"})
    assert r.status_code == 422 and problem(r)["code"] == "validation-failed"


def test_me_requires_token(client: TestClient) -> None:
    r = client.get("/api/v1/me")
    assert r.status_code == 401 and problem(r)["code"] == "unauthorized"


def test_refresh_rotates_and_reuse_revokes_family(client: TestClient, w: World, db: Session) -> None:
    first = _pair(client, "anil")
    second = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert second.status_code == 200
    new = {**second.json(), "refresh_token": second.cookies["ss_refresh"]}
    assert new["refresh_token"] != first["refresh_token"]
    # the spent token shown again: reuse -> 401 and the whole family is revoked
    again = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert again.status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": new["refresh_token"]}).status_code == 401
    rows = db.scalars(select(RefreshToken).where(RefreshToken.user_id == w.u_sadmin.id)).all()
    assert rows and all(r.revoked_at is not None for r in rows)
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": "made-up"}).status_code == 401


def test_refresh_keeps_absolute_expiry_and_rejects_expired(db: Session, w: World) -> None:
    now = datetime.now(UTC)
    pair = service.login(db, "anil", PASSWORD, now=now)
    later = service.refresh(db, pair["refresh_token"], now=now + timedelta(hours=1))
    rows = db.scalars(select(RefreshToken).where(RefreshToken.user_id == w.u_sadmin.id)).all()
    assert len({r.expires_at for r in rows}) == 1  # 12 h from sign-in, not from the last refresh
    with pytest.raises(ProblemError):
        service.refresh(db, later["refresh_token"], now=now + timedelta(hours=13))


def test_logout_revokes(client: TestClient, w: World) -> None:
    pair = _pair(client, "anil")
    h = {"Authorization": f"Bearer {pair['access_token']}"}
    assert (
        client.post("/api/v1/auth/logout", json={"refresh_token": pair["refresh_token"]}, headers=h).status_code == 204
    )
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_logout_cannot_revoke_someone_else(client: TestClient, w: World) -> None:
    mine = _pair(client, "anil")
    other = _pair(client, "ravi")
    h = {"Authorization": f"Bearer {mine['access_token']}"}
    assert (
        client.post("/api/v1/auth/logout", json={"refresh_token": other["refresh_token"]}, headers=h).status_code == 204
    )
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": other["refresh_token"]}).status_code == 200


def test_otp_sign_in(client: TestClient, w: World, db: Session) -> None:
    e = _emp(w)
    assert (
        client.post("/api/v1/auth/employee-otps", json={"plant_id": str(w.plant.id), "emp_no": "nobody"}).status_code
        == 202
    )
    code = service.request_otp(db, w.plant.id, "emp-4101")
    assert code is not None and len(code) == 6
    r = client.post(
        "/api/v1/auth/employee-login", json={"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "otp": code}
    )
    assert r.status_code == 200, r.text
    claims = jwt.decode(r.json()["access_token"], TEST_SECRET, algorithms=["HS256"])
    assert claims["roles"] == ["self"] and claims["emp"] == str(e.id) and claims["sub"] == str(e.id)
    # one use only
    r = client.post(
        "/api/v1/auth/employee-login", json={"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "otp": code}
    )
    assert r.status_code == 401
    me = client.get("/api/v1/me", headers={"Authorization": f"Bearer {_token(client, w, db)}"})
    body = me.json()
    assert me.status_code == 200 and body["employee_id"] == str(e.id) and body["shops"][0]["role_codes"] == ["self"]


def _token(client: TestClient, w: World, db: Session) -> str:
    code = service.request_otp(db, w.plant.id, "EMP-4101")
    r = client.post(
        "/api/v1/auth/employee-login", json={"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "otp": code}
    )
    token: str = r.json()["access_token"]
    return token


def test_wrong_otp_three_times_gives_429(client: TestClient, w: World, db: Session) -> None:
    _emp(w)
    code = service.request_otp(db, w.plant.id, "EMP-4101")
    wrong = "000000" if code != "000000" else "111111"
    body = {"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "otp": wrong}
    for _ in range(3):
        assert client.post("/api/v1/auth/employee-login", json=body).status_code == 401
    r = client.post("/api/v1/auth/employee-login", json={**body, "otp": code})
    assert r.status_code == 429 and "retry-after" in r.headers


def test_otp_requests_are_limited(client: TestClient, w: World) -> None:
    _emp(w)
    body = {"plant_id": str(w.plant.id), "emp_no": "EMP-4101"}
    for _ in range(3):
        assert client.post("/api/v1/auth/employee-otps", json=body).status_code == 202
    assert client.post("/api/v1/auth/employee-otps", json=body).status_code == 429


def test_qr_sign_in(client: TestClient, w: World) -> None:
    _emp(w)
    sid = uuid.uuid4()
    tok = service.issue_join_token(w.plant.id, sid)
    r = client.post(
        "/api/v1/auth/employee-login", json={"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "qr_token": tok}
    )
    assert r.status_code == 200
    assert jwt.decode(r.json()["access_token"], TEST_SECRET, algorithms=["HS256"])["sid"] == str(sid)
    other = service.issue_join_token(uuid.uuid4(), sid)
    r = client.post(
        "/api/v1/auth/employee-login", json={"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "qr_token": other}
    )
    assert r.status_code == 401


def test_me_and_patch_me(client: TestClient, w: World) -> None:
    r = client.get("/api/v1/me", headers=w.h(w.u_sadmin))
    assert r.status_code == 200
    me = r.json()
    assert me["user"]["login"] == "anil" and me["plant_ids"] == [str(w.plant.id)]
    assert me["shops"] == [
        {"shop_id": str(w.shop.id), "role_codes": ["sadmin", "sup"], "caps": ["paper.wis", "people", "trainings"]}
    ]
    assert me["preferences"] == {"current_shop_id": str(w.shop.id), "ai_enabled": False} and me["features"] == {
        "ai": False
    }
    bad = client.patch("/api/v1/me", json={"current_shop_id": str(w.shop2.id)}, headers=w.h(w.u_sadmin))
    assert bad.status_code == 422
    ok = client.patch("/api/v1/me", json={"ai_enabled": True}, headers=w.h(w.u_sadmin))
    assert ok.status_code == 200 and ok.json()["preferences"]["ai_enabled"] is True
    pctl = client.patch("/api/v1/me", json={"current_shop_id": str(w.shop2.id)}, headers=w.h(w.u_pctl))
    assert pctl.json()["preferences"]["current_shop_id"] == str(w.shop2.id)  # plant role: every shop


def test_me_carries_the_plants_station_codes_w5b(client: TestClient, w: World, db: Session) -> None:
    s = get_settings()
    me = client.get("/api/v1/me", headers=w.h(w.u_sadmin)).json()
    assert me["station_codes"] == {"maru_code": s.stations_maru_code, "ojt_code": s.stations_ojt_code}  # default
    w.plant.station_maru_code, w.plant.station_ojt_code = "PX-TE-1", "PX-OJT-1"  # set on the admin page
    db.flush()
    me = client.get("/api/v1/me", headers=w.h(w.u_sadmin)).json()
    assert me["station_codes"] == {"maru_code": "PX-TE-1", "ojt_code": "PX-OJT-1"}
    _emp(w)
    trainee = client.get("/api/v1/me", headers={"Authorization": f"Bearer {_token(client, w, db)}"}).json()
    assert trainee["station_codes"] == {"maru_code": "PX-TE-1", "ojt_code": "PX-OJT-1"}


def test_idempotency_store(db: Session, w: World) -> None:
    key, user = uuid.uuid4(), w.u_ct.id
    h = idempotency.request_hash("PUT", "/a", {"x": 1})
    assert idempotency.begin(db, plant_id=w.plant.id, user_id=user, key=key, request_hash=h) is None
    idempotency.finish(db, plant_id=w.plant.id, user_id=user, key=key, status_code=200, body={"saved": True})
    replay = idempotency.begin(db, plant_id=w.plant.id, user_id=user, key=key, request_hash=h)
    assert replay == idempotency.Replay(200, {"saved": True})
    with pytest.raises(ProblemError) as e:
        idempotency.begin(db, plant_id=w.plant.id, user_id=user, key=key, request_hash="other")
    assert e.value.code == "idempotency-key-reuse"
    # another caller may use the same key
    assert idempotency.begin(db, plant_id=w.plant.id, user_id=w.u_hr.id, key=key, request_hash=h) is None
    # after 24 h the key is free again
    later = datetime.now(UTC) + timedelta(hours=25)
    assert idempotency.begin(db, plant_id=w.plant.id, user_id=user, key=key, request_hash="other", now=later) is None
    assert idempotency.purge_expired(db, now=later + timedelta(hours=25)) >= 1


# ---------------------------------------------------------------- W2-8 defaults
def test_refresh_token_is_an_httponly_cookie_not_in_the_body(client: TestClient, w: World) -> None:
    r = client.post("/api/v1/auth/login", json={"login": "anil", "password": PASSWORD})
    assert "refresh_token" not in r.json()
    cookie = r.headers["set-cookie"].lower()
    assert "ss_refresh=" in cookie and "httponly" in cookie and "samesite=strict" in cookie and "secure" in cookie
    assert "path=/api/v1/auth" in cookie
    tok = r.cookies["ss_refresh"]
    client.cookies.clear()
    again = client.post("/api/v1/auth/refresh", cookies={"ss_refresh": tok})  # cookie only, no body
    assert again.status_code == 200 and "refresh_token" not in again.json()
    new = again.cookies["ss_refresh"]
    assert new != tok
    client.cookies.clear()
    assert client.post("/api/v1/auth/refresh").status_code == 401  # nothing sent
    h = {"Authorization": f"Bearer {again.json()['access_token']}"}
    out = client.post("/api/v1/auth/logout", cookies={"ss_refresh": new}, headers=h)
    assert (
        out.status_code == 204
        and "ss_refresh=" in out.headers["set-cookie"]
        and "max-age=0" in out.headers["set-cookie"].lower()
    )
    client.cookies.clear()
    assert client.post("/api/v1/auth/refresh", cookies={"ss_refresh": new}).status_code == 401


def test_tablet_plant_defaults_to_the_install_plant(client: TestClient, w: World, db: Session) -> None:
    _emp(w)
    monkey = pytest.MonkeyPatch()
    try:
        monkey.setenv("SKILLSENSE_INSTALL_PLANT_CODE", w.plant.code)
        get_settings.cache_clear()
        assert service.install_plant_id(db) == w.plant.id
        assert client.post("/api/v1/auth/employee-otps", json={"emp_no": "EMP-4101"}).status_code == 202
        code = service.request_otp(db, w.plant.id, "EMP-4101")
        r = client.post("/api/v1/auth/employee-login", json={"emp_no": "EMP-4101", "otp": code})
        assert r.status_code == 200, r.text
        monkey.setenv("SKILLSENSE_INSTALL_PLANT_CODE", "NO-SUCH-PLANT")
        get_settings.cache_clear()
        r = client.post("/api/v1/auth/employee-otps", json={"emp_no": "EMP-4101"})
        assert r.status_code == 422 and problem(r)["code"] == "validation-failed"
    finally:
        monkey.undo()
        get_settings.cache_clear()


def test_trainer_codes_sign_a_trainee_in(client: TestClient, w: World, db: Session) -> None:
    e = _emp(w)
    rows = service.issue_codes(db, w.plant.id, [e])
    assert [(r["emp_no"], len(r["code"])) for r in rows] == [("EMP-4101", 6)]
    again = service.issue_codes(db, w.plant.id, [e])  # a new code replaces the old one
    body = {"plant_id": str(w.plant.id), "emp_no": "EMP-4101", "otp": rows[0]["code"]}
    if rows[0]["code"] != again[0]["code"]:
        assert client.post("/api/v1/auth/employee-login", json=body).status_code == 401
    body["otp"] = again[0]["code"]
    assert client.post("/api/v1/auth/employee-login", json=body).status_code == 200


def test_rate_limit_is_shared_through_the_database(client: TestClient, w: World, db: Session) -> None:
    """Failures recorded by another replica (rows in login_failure) count here too."""
    for _ in range(5):
        service.limiter.hit(db, "login:anil")
    r = client.post("/api/v1/auth/login", json={"login": "anil", "password": PASSWORD})
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
    n = db.execute(text("SELECT count(*) FROM login_failure WHERE key = 'login:anil'")).scalar()
    assert n == 5
    old = datetime.now(UTC) - timedelta(days=2)
    service.limiter.hit(db, "login:old", now=old)
    assert service.purge_login_failures(db) >= 1
