"""Database and API fixtures for the W2-3 module tests (PostgreSQL 16).

Uses SKILLSENSE_TEST_DATABASE_URL when set (a throwaway database: the schema is loaded into it), otherwise an
embedded `pgserver` in a pytest temp folder; the DB tests skip when neither is available. db/schema.sql (0001)
plus 0004_content is loaded once; every test runs in a transaction that is rolled back.
"""

from __future__ import annotations

import importlib.util
import os
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.db import get_session

ROOT = Path(__file__).resolve().parents[3]
_STATE: dict[str, Any] = {}


def _url(tmp: Path) -> str:
    url = os.environ.get("SKILLSENSE_TEST_DATABASE_URL")
    if url:
        return url
    try:
        import pgserver  # type: ignore[import-not-found]
    except ImportError:
        pytest.skip("no PostgreSQL: set SKILLSENSE_TEST_DATABASE_URL or install pgserver")
    srv = pgserver.get_server(str(tmp), cleanup_mode="delete")
    _STATE["server"] = srv
    srv.psql("CREATE DATABASE w23test;")
    uri: str = srv.get_uri("w23test")
    return uri.replace("postgresql://", "postgresql+psycopg://", 1)


def _run_0004(eng: Engine) -> None:
    path = ROOT / "db" / "migrations" / "versions" / "0004_content.py"
    spec = importlib.util.spec_from_file_location("m0004", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with eng.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()


def engine_for(tmp_factory: pytest.TempPathFactory) -> Engine:
    if "engine" in _STATE:
        return _STATE["engine"]  # type: ignore[no-any-return]
    eng = create_engine(_url(tmp_factory.mktemp("pg")))
    raw = eng.raw_connection()
    try:
        cur = raw.cursor()
        cur.execute((ROOT / "db" / "schema.sql").read_text(encoding="utf-8"))
        raw.commit()
    finally:
        raw.close()
    _run_0004(eng)
    _STATE["engine"] = eng
    return eng


@pytest.fixture(scope="session")
def pg_engine(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Engine]:
    yield engine_for(tmp_path_factory)


@pytest.fixture
def db(pg_engine: Engine) -> Iterator[Session]:
    conn = pg_engine.connect()
    trans = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", autoflush=False, expire_on_commit=False)
    try:
        yield session
    finally:
        session.close()
        trans.rollback()
        conn.close()


# ---------------------------------------------------------------- a small plant
@dataclass
class World:
    plant: uuid.UUID
    shop: uuid.UUID
    shop2: uuid.UUID
    roles: dict[str, uuid.UUID]
    users: dict[str, uuid.UUID]
    cat: uuid.UUID
    cat2: uuid.UUID
    level: uuid.UUID
    employees: list[uuid.UUID] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


def _ins(db: Session, table: str, **cols: Any) -> uuid.UUID:
    cols.setdefault("id", uuid.uuid4())
    names = ", ".join(cols)
    vals = ", ".join(f":{k}" for k in cols)
    db.execute(text(f"INSERT INTO {table} ({names}) VALUES ({vals})"), cols)  # noqa: S608 - test helper, fixed names
    return cols["id"]  # type: ignore[no-any-return]


ROLE_CODES = ["central", "sadmin", "mgr", "tm", "ct", "sup", "cc", "hr", "lic", "qic"]
# user -> roles they hold in the demo shop
PEOPLE = {
    "anil": ["sadmin"],
    "mahesh": ["mgr"],
    "tara": ["tm"],
    "ravi": ["ct"],
    "suresh": ["sup"],
    "priya": ["central"],
    "neha": ["sadmin"],
}


@pytest.fixture
def world(db: Session) -> World:
    plant = _ins(db, "plant", code=f"P{uuid.uuid4().hex[:6]}", name="Plant A", location="Gurugram")
    shop = _ins(
        db, "shop", plant_id=plant, code="PA-AS1", name="Assembly Shop 1", group_name="Assembly", vertical="Production"
    )
    shop2 = _ins(
        db, "shop", plant_id=plant, code="PA-AS2", name="Assembly Shop 2", group_name="Assembly", vertical="Production"
    )
    roles = {c: _ins(db, "role", plant_id=plant, code=c, name=c.upper(), scope="Shop") for c in ROLE_CODES}
    _ins(db, "role_permission", plant_id=plant, role_id=roles["ct"], cap="paper.classroom")
    users: dict[str, uuid.UUID] = {}
    for login, held in PEOPLE.items():
        uid = _ins(db, "app_user", plant_id=plant, login=login, name=login.capitalize())
        users[login] = uid
        for r in held:
            _ins(db, "user_role", plant_id=plant, user_id=uid, role_id=roles[r], shop_id=shop)
    cat = _ins(db, "category", plant_id=plant, code="FTE", name="FTE")
    cat2 = _ins(db, "category", plant_id=plant, code="RA", name="RA")
    level = _ins(db, "outcome", plant_id=plant, code="l3", name="L3", kind="Level", sort_order=3)
    _ins(db, "trigger_event", plant_id=plant, code="join", name="Joins", source="HR")
    _ins(db, "station", plant_id=plant, shop_id=shop, code="24R", name="Right side 24")
    w = World(plant, shop, shop2, roles, users, cat, cat2, level)
    for n in range(3):
        w.employees.append(
            _ins(
                db,
                "employee",
                plant_id=plant,
                shop_id=shop,
                emp_no=f"E{n}{uuid.uuid4().hex[:5]}",
                name=f"Person {n}",
                category_id=cat,
                shift="A",
                source="Manual",
                joined_at="2026-12-01",
            )
        )
    db.flush()
    return w


def add_result(db: Session, w: World, employee: uuid.UUID, training: uuid.UUID, passed: bool) -> None:
    _ins(
        db,
        "result",
        plant_id=w.plant,
        employee_id=employee,
        shop_id=w.shop,
        training_id=training,
        result_on="2026-12-20",
        pct=100 if passed else 10,
        passed=passed,
    )


def add_open_batch(db: Session, w: World, employee: uuid.UUID, training: uuid.UUID) -> uuid.UUID:
    b = _ins(
        db,
        "batch",
        plant_id=w.plant,
        shop_id=w.shop,
        name="B1",
        training_id=training,
        start_on="2026-12-21",
        status="Training",
    )
    _ins(db, "batch_member", plant_id=w.plant, batch_id=b, employee_id=employee)
    return b


# ---------------------------------------------------------------- API client
class Api:
    """TestClient whose caller is switched with `as_(login)`; the DB session is the test's transaction."""

    def __init__(self, db: Session, w: World) -> None:
        from app.main import app

        self.app, self.db, self.w = app, db, w
        self.user = "anil"

        def _session() -> Iterator[Session]:
            yield db
            db.flush()

        def _user() -> CurrentUser:
            held = PEOPLE[self.user]
            return CurrentUser(
                user_id=str(w.users[self.user]),
                plant_id=str(w.plant),
                roles=frozenset(held),
                shop_ids=frozenset({str(w.shop)}),
            )

        app.dependency_overrides[get_session] = _session
        app.dependency_overrides[get_current_user] = _user
        self.client = TestClient(app)

    def as_(self, login: str) -> Api:
        self.user = login
        return self

    def url(self, path: str) -> str:
        return f"/api/v1/plants/{self.w.plant}{path}"

    def get(self, path: str, **kw: Any) -> Any:
        return self.client.get(self.url(path), **kw)

    def post(self, path: str, json: Any = None, **kw: Any) -> Any:
        return self.client.post(self.url(path), json=json, **kw)

    def put(self, path: str, json: Any = None, **kw: Any) -> Any:
        return self.client.put(self.url(path), json=json, **kw)

    def patch(self, path: str, json: Any = None, **kw: Any) -> Any:
        return self.client.patch(self.url(path), json=json, **kw)

    def delete(self, path: str, **kw: Any) -> Any:
        return self.client.delete(self.url(path), **kw)

    def close(self) -> None:
        self.app.dependency_overrides.pop(get_session, None)
        self.app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture
def api(db: Session, world: World) -> Iterator[Api]:
    a = Api(db, world)
    try:
        yield a
    finally:
        a.close()


def heads(api: Api, shop: uuid.UUID | None = None) -> dict[str, str]:
    r = api.get(f"/shops/{shop or api.w.shop}/main-heads")
    assert r.status_code == 200, r.text
    return {h["code"]: h["id"] for h in r.json()["data"]}


def training_body(api: Api, name: str = "Safety Orientation", **over: Any) -> dict[str, Any]:
    content = {
        "name": name,
        "main_head_id": heads(api)["common"],
        "format": "Classroom",
        "hours": 2,
        "subtopics": [{"subtopic_key": "ppe", "title": "PPE usage", "criterion": {"type": "Score", "score": 80}}],
        "category_ids": [str(api.w.cat)],
        "rules": {"method": "Assessment", "criterion": {"type": "Score", "score": 70}},
        "evaluator_role_code": "ct",
        "approver_role_codes": ["sup"],
    }
    content.update(over.pop("content", {}))
    return {"shop_id": str(api.w.shop), "content": content, **over}


def set_single_workflow(
    api: Api, use: str, steps: list[dict[str, Any]], shop: uuid.UUID | None = None
) -> dict[str, Any]:
    api.as_("priya")
    r = api.put(f"/shops/{shop or api.w.shop}/single-workflows/{use}")
    assert r.status_code in (200, 201), r.text
    w = r.json()
    body = {"shop_id": str(shop or api.w.shop), "name": w["name"], "use": use, "steps": steps}
    r = api.put(f"/workflows/{w['id']}", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def step(key: str, action: str, role: str, **kw: Any) -> dict[str, Any]:
    return {"step_key": key, "action": action, "role_code": role, **kw}
