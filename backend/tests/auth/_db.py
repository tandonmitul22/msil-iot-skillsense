"""Shared test set-up for the W2-1 modules (auth, org, people).

DB tests need DATABASE_URL (CI postgres service, or a local throwaway server); they are skipped without it.
The schema is migrated once per run (TEST_DB_REVISION, default head). Each test runs in a transaction that is
rolled back, so tests never see each other's rows and leave nothing behind.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_session
from app.modules.auth import service as auth_service
from app.modules.org.models import AppUser, Plant, Role, RolePermission, Shop, UserRole

TEST_SECRET = "test-only-jwt-secret-for-pytest-runs-not-used-anywhere-else"  # noqa: S105 - not a real secret
PASSWORD = "correct-horse-1"  # noqa: S105 - test user password
DB_ROOT = Path(__file__).resolve().parents[3] / "db"


def _url() -> str | None:
    url = os.environ.get("DATABASE_URL")
    if url and url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url.removeprefix("postgresql://")
    return url


@pytest.fixture(autouse=True)
def _settings(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[None]:
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    monkeypatch.setenv("SKILLSENSE_UPLOAD_DIR", str(tmp_path / "uploads"))
    get_settings.cache_clear()
    auth_service.limiter.clear()
    yield
    get_settings.cache_clear()
    auth_service.limiter.clear()


@pytest.fixture(scope="session")
def engine() -> Iterator[Engine]:
    url = _url()
    if not url:
        pytest.skip("needs DATABASE_URL (PostgreSQL 16)")
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(DB_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(DB_ROOT / "migrations"))
    old = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    revision = os.environ.get("TEST_DB_REVISION", "head")  # "none": the database is migrated already
    try:
        if revision != "none":
            command.upgrade(cfg, revision)
    finally:
        if old is not None:
            os.environ["DATABASE_URL"] = old
    eng = create_engine(url)
    yield eng
    eng.dispose()


@pytest.fixture
def db(engine: Engine) -> Iterator[Session]:
    conn = engine.connect()
    outer = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False, autoflush=False)
    yield session
    session.close()
    outer.rollback()
    conn.close()


@pytest.fixture
def client(db: Session) -> Iterator[TestClient]:
    from app.main import app

    def _session() -> Iterator[Session]:
        nested = db.begin_nested()
        try:
            yield db
            db.flush()
            if nested.is_active:
                nested.commit()
        except Exception:
            if nested.is_active:
                nested.rollback()
            raise

    app.dependency_overrides[get_session] = _session
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c
    app.dependency_overrides.pop(get_session, None)


# ---------------------------------------------------------------- factories
def make_plant(db: Session) -> Plant:
    p = Plant(id=uuid.uuid4(), code=f"P{uuid.uuid4().hex[:6]}", name="Plant A", location="Manesar")
    db.add(p)
    db.flush()
    return p


def make_shop(db: Session, plant: Plant, code: str = "PA-AS1") -> Shop:
    s = Shop(
        id=uuid.uuid4(), plant_id=plant.id, code=code, name=f"Shop {code}", group_name="Assembly", vertical="Production"
    )
    db.add(s)
    db.flush()
    return s


def make_role(db: Session, plant: Plant, code: str, scope: str = "Shop", caps: tuple[str, ...] = ()) -> Role:
    r = Role(id=uuid.uuid4(), plant_id=plant.id, code=code, name=code.upper(), scope=scope)
    db.add(r)
    db.flush()
    for c in caps:
        db.add(RolePermission(id=uuid.uuid4(), plant_id=plant.id, role_id=r.id, cap=c))
    db.flush()
    return r


def make_user(
    db: Session,
    plant: Plant,
    login: str,
    holds: list[tuple[Role, Shop]] | None = None,
    password: str | None = PASSWORD,
) -> AppUser:
    u = AppUser(
        id=uuid.uuid4(),
        plant_id=plant.id,
        login=login,
        name=login.title(),
        password_hash=auth_service.hash_password(password) if password else None,
    )
    db.add(u)
    db.flush()
    for role, shop in holds or []:
        db.add(UserRole(id=uuid.uuid4(), plant_id=plant.id, user_id=u.id, role_id=role.id, shop_id=shop.id))
    db.flush()
    return u


def make_category(db: Session, plant: Plant, code: str = "FTE", name: str = "Fixed-term") -> uuid.UUID:
    cid = uuid.uuid4()
    db.execute(
        text("INSERT INTO category (id, plant_id, code, name) VALUES (:id, :p, :c, :n)"),
        {"id": cid, "p": plant.id, "c": code, "n": name},
    )
    return cid


def make_training(db: Session, plant: Plant, shop: Shop, code: str = "TR-001") -> uuid.UUID:
    tid = uuid.uuid4()
    db.execute(
        text("INSERT INTO training (id, plant_id, shop_id, code) VALUES (:id, :p, :s, :c)"),
        {"id": tid, "p": plant.id, "s": shop.id, "c": code},
    )
    return tid


def token_for(db: Session, user: AppUser) -> str:
    from datetime import UTC, datetime

    return auth_service.encode_access(auth_service.staff_claims(db, user), datetime.now(UTC))


def auth(db: Session, user: AppUser) -> dict[str, str]:
    return {"Authorization": f"Bearer {token_for(db, user)}"}


class World:
    """One plant, two shops, the seeded roles with their prototype caps, and some users."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.plant = make_plant(db)
        self.shop = make_shop(db, self.plant, "PA-AS1")
        self.shop2 = make_shop(db, self.plant, "PA-WE1")
        all_caps = (
            "trainings", "sections", "pathway", "scope", "paper.classroom", "paper.ojt", "paper.l4", "paper.wis",
            "paper.refresher", "paper.msta", "workflows", "masters", "people",
        )  # fmt: skip
        self.central = make_role(db, self.plant, "central", "Enterprise", all_caps)
        self.pctl = make_role(db, self.plant, "pctl", "Plant", ("masters", "people", "workflows"))
        self.sadmin = make_role(db, self.plant, "sadmin", "Shop", ("people", "trainings"))
        self.sup = make_role(db, self.plant, "sup", "Shop", ("paper.wis", "people"))
        self.mgr = make_role(db, self.plant, "mgr", "Shop")
        self.ct = make_role(db, self.plant, "ct", "Shop", ("paper.classroom",))
        self.hr = make_role(db, self.plant, "hr", "Enterprise", ("people", "paper.msta"))
        self.u_central = make_user(db, self.plant, "kavita", [(self.central, self.shop)])
        self.u_pctl = make_user(db, self.plant, "vikram", [(self.pctl, self.shop)])
        self.u_sadmin = make_user(db, self.plant, "anil", [(self.sadmin, self.shop), (self.sup, self.shop)])
        self.u_ct = make_user(db, self.plant, "ravi", [(self.ct, self.shop)])
        self.u_sadmin2 = make_user(db, self.plant, "imran", [(self.sadmin, self.shop2)])
        self.u_hr = make_user(db, self.plant, "deepa", [(self.hr, self.shop)])
        self.fte = make_category(db, self.plant, "FTE", "Fixed-term")
        self.ra = make_category(db, self.plant, "RA", "Regular associate")

    def h(self, user: AppUser) -> dict[str, str]:
        return auth(self.db, user)

    def p(self, path: str) -> str:
        return f"/api/v1/plants/{self.plant.id}{path}"


def problem(r: Any) -> dict[str, Any]:
    assert r.headers["content-type"].startswith("application/problem+json"), r.text
    body: dict[str, Any] = r.json()
    return body
