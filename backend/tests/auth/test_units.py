"""Unit tests without a database: problem+json, limiter, passwords, join tokens, schemas, idempotency helpers."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel, ValidationError

from app.core import idempotency
from app.core.errors import ProblemError, install_error_handlers
from app.modules.auth import service
from app.modules.auth.schemas import EmployeeLoginRequest, LoginRequest
from app.modules.org.paging import decode_cursor, encode_cursor


class Body(BaseModel):
    n: int


def _app() -> TestClient:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/known")
    def known() -> None:
        raise HTTPException(409, detail="in-use")

    @app.get("/plain")
    def plain() -> None:
        raise HTTPException(404, detail="no such batch")

    @app.get("/dict")
    def as_dict() -> None:
        raise HTTPException(409, detail={"code": "paper-missing", "detail": "No live paper"})

    @app.get("/problem")
    def prob() -> None:
        raise ProblemError(429, "rate-limited", "wait", headers={"Retry-After": "7"})

    @app.post("/body")
    def body(b: Body) -> int:
        return b.n

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("secret internals")

    return TestClient(app, raise_server_exceptions=False)


def test_problem_json_shapes() -> None:
    c = _app()
    r = c.get("/known")
    assert r.status_code == 409 and r.headers["content-type"] == "application/problem+json"
    assert r.json()["code"] == "in-use" and r.json()["type"].endswith("/problems/in-use")
    r = c.get("/plain").json()
    assert r["code"] == "not-found" and r["detail"] == "no such batch" and r["status"] == 404
    assert c.get("/dict").json()["code"] == "paper-missing"
    r2 = c.get("/problem")
    assert r2.headers["retry-after"] == "7" and r2.json()["title"] == "Too many requests"
    v = c.post("/body", json={"n": "x"}).json()
    assert v["code"] == "validation-failed" and v["errors"][0]["field"] == "n"
    assert c.get("/nope").json()["code"] == "not-found"


def test_unhandled_error_hides_internals() -> None:
    r = _app().get("/boom")
    assert r.status_code == 500
    assert "secret internals" not in r.text and r.json()["trace_id"]


def test_limiter_window() -> None:
    t0 = datetime(2026, 12, 28, 10, 0, tzinfo=UTC)
    hits = [t0 + timedelta(seconds=100 + t) for t in range(3)]
    at = t0 + timedelta(seconds=103)
    assert service.retry_after_of(hits, 3, 60, at) == 58
    assert service.retry_after_of(hits, 4, 60, at) is None
    assert service.retry_after_of(hits, 3, 60, t0 + timedelta(seconds=161)) is None  # first hit left the window
    assert service.retry_after_of([], 1, 60, at) is None


def test_password_hash_and_verify() -> None:
    h = service.hash_password("correct-horse-1")
    assert h.startswith("$argon2id$")
    assert service._verify(h, "correct-horse-1")
    assert not service._verify(h, "wrong-horse-1")
    assert not service._verify(None, "anything-at-all")
    assert not service._verify("not-a-hash", "anything-at-all")


def test_join_token_round_trip() -> None:
    plant, sid = uuid.uuid4(), uuid.uuid4()
    tok = service.issue_join_token(plant, sid)
    assert service.verify_join_token(tok, plant) == sid
    assert service.verify_join_token(tok, uuid.uuid4()) is None
    old = service.issue_join_token(plant, sid, now=datetime.now(UTC) - timedelta(hours=1))
    assert service.verify_join_token(old, plant) is None
    access = service.encode_access({"sub": "x", "plant_id": str(plant)}, datetime.now(UTC))
    assert service.verify_join_token(access, plant) is None  # an access token is not a join token


def test_login_schemas() -> None:
    with pytest.raises(ValidationError):
        LoginRequest(login="x", password="short")  # noqa: S106 - test value
    p = uuid.uuid4()
    assert EmployeeLoginRequest(plant_id=p, emp_no="100001", otp="123456").otp == "123456"
    with pytest.raises(ValidationError):
        EmployeeLoginRequest(plant_id=p, emp_no="100001")
    with pytest.raises(ValidationError):
        EmployeeLoginRequest(plant_id=p, emp_no="100001", otp="123456", qr_token="t")  # noqa: S106 - test value
    with pytest.raises(ValidationError):
        EmployeeLoginRequest(plant_id=p, emp_no="100001", otp="12345a")


def test_idempotency_helpers() -> None:
    k = uuid.uuid4()
    assert idempotency.parse_key(str(k)) == k
    with pytest.raises(ProblemError) as e:
        idempotency.parse_key(None)
    assert e.value.code == "idempotency-key-missing"
    with pytest.raises(ProblemError) as e:
        idempotency.parse_key("nope")
    assert e.value.code == "bad-request"
    a = idempotency.request_hash("put", "/x", {"b": 1, "a": 2})
    assert a == idempotency.request_hash("PUT", "/x", {"a": 2, "b": 1})
    assert a != idempotency.request_hash("PUT", "/x", {"a": 2, "b": 2})


def test_cursor_round_trip() -> None:
    rid = uuid.uuid4()
    assert decode_cursor(encode_cursor("100001", rid)) == ("100001", rid)
    with pytest.raises(ProblemError):
        decode_cursor("!!not-a-cursor")
