"""Live contract tests: a running backend answers as docs/api/openapi.yaml says.

Skipped unless API_BASE_URL is set. Signed-in checks also need API_LOGIN / API_PASSWORD (a test user from the
seed, never a real person). Tests marked ``planned`` are stubs for wave 2 modules: they name the rule and the
module that must make them pass, and stay skipped until that module and its seed data exist.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest

from conftest import operations
from schema_check import errors_for, response_schema

pytestmark = pytest.mark.live
OPS = {op["operationId"]: (method, path, op) for method, path, op, _ in operations()}


def body_errors(spec: dict[str, Any], operation_id: str, r: httpx.Response) -> list[str]:
    schema = response_schema(spec, OPS[operation_id][2], str(r.status_code))
    assert schema is not None, f"{operation_id} documents no schema for {r.status_code}"
    return errors_for(spec, schema, r.json())


def test_api_l01_healthz(api: httpx.Client, spec: dict[str, Any]) -> None:
    r = api.get("/healthz")
    assert r.status_code == 200
    assert body_errors(spec, "getHealthz", r) == []


def test_api_l02_readyz_is_200_or_503(api: httpx.Client, spec: dict[str, Any]) -> None:
    r = api.get("/readyz")
    assert r.status_code in (200, 503)


def test_api_l03_no_token_gives_401_problem(api: httpx.Client, spec: dict[str, Any]) -> None:
    r = api.get("/api/v1/me")
    assert r.status_code == 401
    assert r.headers["content-type"].startswith("application/problem+json")
    assert body_errors(spec, "getMe", r) == []


def test_api_l04_bad_login_is_401_and_says_nothing_more(api: httpx.Client, spec: dict[str, Any]) -> None:
    unknown = api.post("/api/v1/auth/login", json={"login": "no-such-user-w1f", "password": "wrong-password-1"})
    assert unknown.status_code in (401, 429)
    if unknown.status_code == 401:
        assert body_errors(spec, "login", unknown) == []
        assert "no-such-user" not in unknown.text, "the reply must not echo or confirm the login"


def test_api_l05_short_password_is_422(api: httpx.Client) -> None:
    r = api.post("/api/v1/auth/login", json={"login": "x", "password": "short"})
    assert r.status_code in (422, 429)


def test_api_l06_signed_in_me_matches_schema(api: httpx.Client, spec: dict[str, Any], staff_token: str) -> None:
    r = api.get("/api/v1/me", headers={"Authorization": f"Bearer {staff_token}"})
    assert r.status_code == 200
    assert body_errors(spec, "getMe", r) == []


def _plant_collections() -> list[str]:
    """GET collections whose only path parameter is plant_id: safe to call with no seed knowledge."""
    out = []
    for oid, (method, path, op) in OPS.items():
        if method == "get" and path.startswith("/plants/{plant_id}/") and path.count("{") == 1:
            schema = op["responses"].get("200", {}).get("content", {}).get("application/json", {}).get("schema", {})
            if {"data", "page"} <= set(schema.get("required", [])):
                out.append(oid)
    return sorted(out)


@pytest.mark.parametrize("operation_id", _plant_collections())
def test_api_l07_plant_collections_match_schema(
    api: httpx.Client, spec: dict[str, Any], staff_token: str, operation_id: str
) -> None:
    auth = {"Authorization": f"Bearer {staff_token}"}
    plants = api.get("/api/v1/plants", headers=auth)
    assert plants.status_code == 200
    data = plants.json().get("data", [])
    if not data:
        pytest.skip("no plant visible to the test user")
    path = OPS[operation_id][1].replace("{plant_id}", data[0]["id"])
    r = api.get(f"/api/v1{path}", headers=auth, params={"limit": 5})
    assert r.status_code in (200, 403), r.text
    assert body_errors(spec, operation_id, r) == []


def test_api_l08_other_plant_is_403(api: httpx.Client, staff_token: str) -> None:
    r = api.get(
        "/api/v1/plants/00000000-0000-4000-8000-000000000000/trainings",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert r.status_code in (403, 404)


# ---- Stubs for wave 2. Each names the rule (test-plan id) and the module that owns it. ----

PLANNED = [
    (
        "API-L20",
        "W2-5",
        "saveAnswer replay with the same Idempotency-Key returns the first body and Idempotent-Replayed: true",
    ),
    ("API-L21", "W2-5", "saveAnswer with the same key and another body gives 422 idempotency-key-reuse"),
    (
        "API-L22",
        "W2-5",
        "saveAnswer after deadline_at + 30 s gives 409 attempt-time-up; submit then returns submit_reason time_up",
    ),
    ("API-L23", "W2-5", "startAttempt twice returns 201 then 200 with the same attempt (resume after Wi-Fi drop)"),
    (
        "API-L24",
        "W2-5",
        "AttemptQuestion bodies never carry the answer key; getAttemptResult for self only after results are final",
    ),
    (
        "API-L25",
        "W2-3",
        "saveTrainingDraft with a stale If-Match gives 412; equal-to-live draft is dropped (nothing to send)",
    ),
    ("API-L26", "W2-3", "submitTrainings in a shop with no workflow returns ChangeResult status done (live at once)"),
    ("API-L27", "W2-4", "scoring: sub-topic below its mark fails the test even when the total passes (RT-01b)"),
    (
        "API-L28",
        "W2-5",
        "listRetrainDue gives only failed sub-topics, round number and last flag (RT-01f, RT-02j, RT-03d)",
    ),
    (
        "API-L29",
        "W2-2",
        "proposeSeatAllocations saves nothing; applySeatAllocations: one person one seat (ST-33, ST-38)",
    ),
    ("API-L30", "W2-2", "startOjt refuses a second trainee on a station and a station with no L4 (ST-62, ST-64)"),
    ("API-L31", "W2-1", "login is rate limited per IP and per login: 429 with Retry-After"),
    ("API-L32", "W2-1", "a token for plant A gets 403 on every /plants/{B} path (sampled over all operations)"),
]


@pytest.mark.planned
@pytest.mark.parametrize(("test_id", "module", "rule"), PLANNED, ids=[p[0] for p in PLANNED])
def test_planned_contract(test_id: str, module: str, rule: str) -> None:
    pytest.skip(f"{test_id} planned for {module}: {rule}")
