"""Database fixtures for the papers and assessments service tests (PostgreSQL 16).

Uses SKILLSENSE_TEST_DATABASE_URL when set (an empty throwaway database), otherwise an embedded `pgserver` in a
pytest temp folder; skips when neither is available. The schema is the real migration chain (`alembic upgrade
head`, so 0005_papers is applied between W2-3's 0004 and W2-5's 0006); every test runs in a rolled-back
transaction.
"""

from __future__ import annotations

import json
import os
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[3]
_STATE: dict[str, Any] = {}


def _url(tmp: Path) -> str:
    url = os.environ.get("SKILLSENSE_TEST_DATABASE_URL")
    if url:
        return url
    try:
        import pgserver
    except ImportError:
        pytest.skip("no PostgreSQL: set SKILLSENSE_TEST_DATABASE_URL or install pgserver")
    srv = pgserver.get_server(str(tmp), cleanup_mode="delete")  # type: ignore[attr-defined]
    _STATE["server"] = srv
    srv.psql("CREATE DATABASE w24test;")
    uri: str = srv.get_uri("w24test")
    return uri.replace("postgresql://", "postgresql+psycopg://", 1)


def engine_for(tmp_factory: pytest.TempPathFactory) -> Engine:
    if "engine" in _STATE:
        return _STATE["engine"]  # type: ignore[no-any-return]
    url = _url(tmp_factory.mktemp("pg"))
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(ROOT / "db" / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "db" / "migrations"))
    old = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    try:
        command.upgrade(cfg, "head")
    finally:
        if old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old
    eng = create_engine(url)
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


@dataclass
class World:
    """Seed rows: one plant, two shops of one group, roles, people, trainings, a station and a pathway."""

    plant: uuid.UUID
    user: uuid.UUID
    shop: uuid.UUID
    shop2: uuid.UUID
    category: uuid.UUID
    roles: dict[str, uuid.UUID]
    employees: list[uuid.UUID]
    training: uuid.UUID  # TR-022 classroom test, sub-topics Torque / Clamp / Safety, pass 60
    okng_training: uuid.UUID  # TR-050 OK/NG check
    ojt_training: uuid.UUID  # TR-031 OJT at station 24R
    station: uuid.UUID
    extra: dict[str, uuid.UUID] = field(default_factory=dict)


def _ins(db: Session, table: str, **cols: Any) -> uuid.UUID:
    cols.setdefault("id", uuid.uuid4())
    names = ", ".join(cols)
    marks = ", ".join(f"CAST(:{k} AS jsonb)" if isinstance(v, dict | list) else f":{k}" for k, v in cols.items())
    params = {k: json.dumps(v) if isinstance(v, dict | list) else v for k, v in cols.items()}
    db.execute(text(f"INSERT INTO {table} ({names}) VALUES ({marks})"), params)  # noqa: S608 - test seed, fixed names
    return uuid.UUID(str(cols["id"]))


def _training(
    db: Session,
    w: dict[str, Any],
    shop: uuid.UUID,
    code: str,
    *,
    fmt: str = "Classroom",
    method: str = "Assessment",
    subs: tuple[str, ...] = (),
    stations: tuple[uuid.UUID, ...] = (),
    paper_type: str = "classroom",
    refresher_for: uuid.UUID | None = None,
) -> uuid.UUID:
    p = w["plant"]
    t = _ins(db, "training", plant_id=p, shop_id=shop, code=code, version=1)
    v = _ins(
        db,
        "training_version",
        plant_id=p,
        training_id=t,
        version=1,
        kind="approved",
        name=f"{code} name",
        head_id=w["head"],
        format=fmt,
        hours=4,
        eval_method=method,
        criterion_score=60,
        paper_type=paper_type,
        refresher_for_id=refresher_for,
    )
    for i, title in enumerate(subs):
        _ins(db, "training_subtopic", plant_id=p, training_version_id=v, subtopic_key=f"st{i}", seq=i, title=title)
    for st in stations:
        _ins(db, "training_version_station", plant_id=p, training_version_id=v, station_id=st)
    db.execute(text("UPDATE training SET live_version_id = :v WHERE id = :t"), {"v": v, "t": t})
    return t


@pytest.fixture
def world(db: Session) -> World:
    p = _ins(db, "plant", code="PNE", name="Pune", location="Pune")
    user = _ins(db, "app_user", plant_id=p, login="ravi", name="Ravi Singh")
    shop = _ins(
        db, "shop", plant_id=p, code="PA-AS1", name="Assembly Shop 1", group_name="Assembly", vertical="Production"
    )
    shop2 = _ins(
        db, "shop", plant_id=p, code="PA-AS2", name="Assembly Shop 2", group_name="Assembly", vertical="Production"
    )
    roles = {
        c: _ins(db, "role", plant_id=p, code=c, name=c.upper(), scope="Shop")
        for c in ("central", "ct", "tm", "sup", "qic")
    }
    _ins(db, "role_permission", plant_id=p, role_id=roles["ct"], cap="paper.classroom")
    _ins(db, "role_permission", plant_id=p, role_id=roles["central"], cap="paper.ojt")
    cat = _ins(db, "category", plant_id=p, code="FTE", name="Full-time")
    emps = [
        _ins(
            db,
            "employee",
            plant_id=p,
            shop_id=shop,
            emp_no=f"E{i}",
            name=n,
            category_id=cat,
            shift="A",
            source="Manual",
            joined_at=datetime(2026, 1, 1, tzinfo=UTC),
        )
        for i, n in enumerate(["Asha", "Bhanu", "Chetan", "Divya"])
    ]
    head = _ins(db, "main_head", plant_id=p, shop_id=shop, code="MH1", name="Head")
    station = _ins(db, "station", plant_id=p, shop_id=shop, code="24R", name="Wheel RH", wis_rev=4)
    w: dict[str, Any] = {"plant": p, "head": head}
    tr = _training(db, w, shop, "TR-022", subs=("Torque", "Clamp", "Safety"))
    okng = _training(db, w, shop, "TR-050", method="OkNg")
    ojt = _training(db, w, shop, "TR-031", fmt="On the floor", stations=(station,), paper_type="ojt")
    pw = _ins(
        db,
        "pathway",
        plant_id=p,
        shop_id=shop,
        category_id=cat,
        pathway_key="PA-AS1|FTE",
        vertical="Production",
        shop_group="Assembly",
        version=1,
    )
    pv = _ins(db, "pathway_version", plant_id=p, pathway_id=pw, version=1, kind="approved")
    for t in (tr, okng, ojt):
        _ins(db, "pathway_item", plant_id=p, pathway_version_id=pv, training_id=t, lane="A")
    db.execute(text("UPDATE pathway SET live_version_id = :v WHERE id = :p"), {"v": pv, "p": pw})
    db.flush()
    return World(p, user, shop, shop2, cat, roles, emps, tr, okng, ojt, station, {"head": head, "pathway": pw})


def use_steps(monkeypatch: pytest.MonkeyPatch, use: str, *roles: str) -> None:
    """Make the shop's `use` workflow (paper template or configuration) ask these roles to approve."""
    from app.modules.approvals.service import StepDef
    from app.modules.workflows import service as workflows

    real = workflows.flow_steps

    def fake(session: Session, plant_id: uuid.UUID, u: str, shop_id: uuid.UUID, template_id: Any = None) -> Any:
        if u == use:
            return [StepDef(role_code=r, action="Approve") for r in roles]
        return real(session, plant_id, u, shop_id, template_id)

    monkeypatch.setattr(workflows, "flow_steps", fake)


def link_template(db: Session, w: World, training: uuid.UUID) -> uuid.UUID:
    """Give a training a paper template (the steps come from `use_steps`)."""
    wf = _ins(
        db,
        "workflow",
        plant_id=w.plant,
        shop_id=w.shop,
        workflow_key=f"tpl-{uuid.uuid4().hex[:6]}",
        use="paper",
        version=0,
    )
    db.execute(text("UPDATE training SET paper_workflow_id = :w WHERE id = :t"), {"w": wf, "t": training})
    db.flush()
    return wf


def holder(db: Session, w: World, role: str) -> uuid.UUID:
    """A user who holds `role` in the shop (approvers)."""
    u = _ins(db, "app_user", plant_id=w.plant, login=f"{role}-{uuid.uuid4().hex[:6]}", name=f"{role.upper()} user")
    _ins(db, "user_role", plant_id=w.plant, user_id=u, role_id=w.roles[role], shop_id=w.shop)
    db.flush()
    return u
