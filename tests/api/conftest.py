"""Shared set-up for the API contract tests.

The contract is docs/api/openapi.yaml (owner W1-B). Every test here is skipped when that file is missing, so the
suite stays green in a checkout that has not got the spec yet. Override the path with OPENAPI_SPEC.

Live tests (marker ``live``) call a running backend at API_BASE_URL, e.g. http://127.0.0.1:8000. Optional staff
credentials for signed-in checks come from API_LOGIN and API_PASSWORD (never commit them; CI reads a secret).
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
SPEC_PATH = Path(os.environ.get("OPENAPI_SPEC", ROOT / "docs" / "api" / "openapi.yaml"))
METHODS = ("get", "put", "post", "patch", "delete")


def _load_spec() -> dict[str, Any] | None:
    if not SPEC_PATH.is_file():
        return None
    with SPEC_PATH.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    return data if isinstance(data, dict) else None


SPEC: dict[str, Any] | None = _load_spec()


def operations() -> list[tuple[str, str, dict[str, Any], list[dict[str, Any]]]]:
    """(method, path, operation, path-level parameters) for every operation in the spec."""
    if SPEC is None:
        return []
    out = []
    for path, item in (SPEC.get("paths") or {}).items():
        shared = item.get("parameters", [])
        for method in METHODS:
            if method in item:
                out.append((method, path, item[method], shared))
    return out


def op_id(value: Any) -> str:
    if isinstance(value, tuple) and len(value) >= 3 and isinstance(value[2], dict):
        return str(value[2].get("operationId", f"{value[0]} {value[1]}"))
    return str(value)


def resolve(node: Any) -> Any:
    """Follows a local $ref (#/components/...) once."""
    if isinstance(node, dict) and "$ref" in node and SPEC is not None:
        target: Any = SPEC
        for part in node["$ref"].lstrip("#/").split("/"):
            target = target[part]
        return target
    return node


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    skip_spec = pytest.mark.skip(reason=f"OpenAPI spec not found at {SPEC_PATH}")
    skip_live = pytest.mark.skip(reason="API_BASE_URL is not set (live contract tests need a running backend)")
    for item in items:
        if SPEC is None:
            item.add_marker(skip_spec)
        elif "live" in item.keywords and not os.environ.get("API_BASE_URL"):
            item.add_marker(skip_live)


@pytest.fixture(scope="session")
def spec() -> dict[str, Any]:
    assert SPEC is not None
    return SPEC


@pytest.fixture(scope="session")
def api() -> Iterator[httpx.Client]:
    base = os.environ.get("API_BASE_URL", "").rstrip("/")
    verify = os.environ.get("API_CA_BUNDLE") or os.environ.get("API_TLS_VERIFY", "1") != "0"
    with httpx.Client(base_url=base, timeout=10.0, verify=verify) as client:
        yield client


@pytest.fixture(scope="session")
def staff_token(api: httpx.Client) -> str:
    login, password = os.environ.get("API_LOGIN"), os.environ.get("API_PASSWORD")
    if not login or not password:
        pytest.skip("API_LOGIN / API_PASSWORD not set")
    r = api.post("/api/v1/auth/login", json={"login": login, "password": password})
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    assert isinstance(token, str)
    return token
