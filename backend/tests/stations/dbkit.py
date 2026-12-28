"""Database fixtures for the W2-2 API tests (masters and stations).

Needs a migrated PostgreSQL 16 database in SKILLSENSE_TEST_DATABASE_URL (alembic upgrade head). The tests
are skipped without it. Once per run the real seed scripts load the masters, the 6 templates and the demo
state (idempotent); every test then runs in a transaction that is rolled back, so tests leave no rows.
"""

from __future__ import annotations

import os
import sys
import time
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import jwt
import pytest
import sqlalchemy as sa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import install_error_handlers

SECRET = "test-secret-not-used-anywhere-else-0123456789"  # noqa: S105 - test-only signing key
REPO = Path(__file__).resolve().parents[3]


def _url() -> str | None:
    return os.environ.get("SKILLSENSE_TEST_DATABASE_URL")


@pytest.fixture(scope="session")
def engine() -> Iterator[sa.Engine]:
    url = _url()
    if not url:
        pytest.skip("SKILLSENSE_TEST_DATABASE_URL is not set")
    eng = sa.create_engine(url)
    if str(REPO) not in sys.path:
        sys.path.insert(0, str(REPO))
    from db.seed._common import session_scope  # type: ignore[import-not-found]
    from db.seed.load_templates import load_templates  # type: ignore[import-not-found]
    from db.seed.seed_demo import seed_demo  # type: ignore[import-not-found]
    from db.seed.seed_masters import seed_masters  # type: ignore[import-not-found]

    with session_scope(eng) as s:
        seed_masters(s)
        load_templates(s)
        seed_demo(s)
    yield eng
    eng.dispose()


@pytest.fixture()
def db(engine: sa.Engine) -> Iterator[Session]:
    conn = engine.connect()
    outer = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", autoflush=False, expire_on_commit=False)
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        conn.close()


@pytest.fixture()
def client(db: Session, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("JWT_SECRET", SECRET)
    get_settings.cache_clear()
    from app.modules.masters import router as masters_router
    from app.modules.stations import router as stations_router

    app = FastAPI()
    install_error_handlers(app)
    app.include_router(masters_router, prefix="/api/v1")
    app.include_router(stations_router, prefix="/api/v1")

    def _session() -> Iterator[Session]:
        yield db
        db.flush()

    app.dependency_overrides[get_session] = _session
    with TestClient(app) as c:
        yield c
    get_settings.cache_clear()


class World:
    """Ids of the seeded plant, shop and people, and tokens for a role."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.plant = db.execute(sa.text("SELECT id FROM plant WHERE code = 'PA'")).scalar_one()
        self.shop = db.execute(
            sa.text("SELECT id FROM shop WHERE plant_id = :p AND code = 'PA-AS1'"), {"p": self.plant}
        ).scalar_one()

    def user(self, login: str) -> uuid.UUID:
        return self.db.execute(  # type: ignore[no-any-return]
            sa.text("SELECT id FROM app_user WHERE plant_id = :p AND login = :l"), {"p": self.plant, "l": login}
        ).scalar_one()

    def emp(self, emp_no: str) -> uuid.UUID:
        return self.db.execute(  # type: ignore[no-any-return]
            sa.text("SELECT id FROM employee WHERE plant_id = :p AND emp_no = :e"), {"p": self.plant, "e": emp_no}
        ).scalar_one()

    def seat(self, key: str) -> uuid.UUID:
        return self.db.execute(  # type: ignore[no-any-return]
            sa.text("SELECT id FROM seat WHERE shop_id = :s AND seat_key = :k"), {"s": self.shop, "k": key}
        ).scalar_one()

    def headers(self, login: str, *roles: str, plant: Any = None, shops: list[Any] | None = None) -> dict[str, str]:
        claims = {
            "sub": str(self.user(login)),
            "plant_id": str(plant or self.plant),
            "roles": list(roles),
            "shop_ids": [str(x) for x in (shops if shops is not None else [self.shop])],
            "typ": "access",
            "exp": int(time.time()) + 600,
        }
        return {"Authorization": f"Bearer {jwt.encode(claims, SECRET, algorithm='HS256')}"}

    @property
    def base(self) -> str:
        return f"/api/v1/plants/{self.plant}"


@pytest.fixture()
def world(db: Session) -> World:
    return World(db)
