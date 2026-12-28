"""Test database for the W2-5 integration tests (batches, exam) and a small seed.

The database is the shared one of tests/pg.py (alembic upgrade head once per run). Each test runs in a transaction
that is rolled back.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from tests import pg

TEST_SECRET = "test-only-secret-not-for-production-0123456789"  # noqa: S105 - test signing key


@pytest.fixture(scope="session")
def engine(tmp_path_factory: pytest.TempPathFactory) -> Iterator[sa.Engine]:
    yield pg.database("main", tmp_path_factory)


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


# ---------------------------------------------------------------- seed
def ins(session: Session, table: str, **cols: Any) -> uuid.UUID:
    cols.setdefault("id", uuid.uuid4())
    names = ", ".join(cols)
    binds = ", ".join(f":{k}" for k in cols)
    session.execute(sa.text(f"INSERT INTO {table} ({names}) VALUES ({binds})"), cols)  # noqa: S608 - test seed, fixed names
    return uuid.UUID(str(cols["id"]))


@dataclass
class World:
    plant: uuid.UUID
    shop: uuid.UUID
    training: uuid.UUID
    users: dict[str, uuid.UUID]
    people: dict[str, uuid.UUID]
    paper_version: uuid.UUID | None
    subs: tuple[str, ...]

    def staff(self, role: str) -> CurrentUser:
        return CurrentUser(str(self.users[role]), str(self.plant), frozenset({role}), frozenset({str(self.shop)}))

    def trainee(self, name: str) -> CurrentUser:
        return CurrentUser(str(self.people[name]), str(self.plant), frozenset({"self"}), frozenset({str(self.shop)}))


def token(user: CurrentUser) -> str:
    claims = {
        "sub": user.user_id,
        "plant_id": user.plant_id,
        "roles": sorted(user.roles),
        "shop_ids": sorted(user.shop_ids),
        "typ": "access",
        "exp": datetime.now(UTC) + timedelta(minutes=15),
    }
    return jwt.encode(claims, TEST_SECRET, algorithm="HS256")


SUBS = ("Torque", "Clamp", "Safety")
QUESTIONS = [
    # key, type, subtopic, correct, okng, marks
    ("t1", "single", "Torque", [1], "OK", 1),
    ("t2", "okng", "Torque", [], "NG", 1),
    ("c1", "single", "Clamp", [0], "OK", 1),
    ("c2", "multi", "Clamp", [0, 2], "OK", 1),
    ("s1", "single", "Safety", [2], "OK", 1),
    ("s2", "subjective", "Safety", [], "OK", 2),
]


def seed(
    session: Session,
    *,
    test_plan: str = "post",
    crit: str = "Score",
    method: str = "Assessment",
    with_paper: bool = True,
    flow: dict[str, Any] | None = None,
    people: tuple[str, ...] = ("asha", "bhanu", "chetan", "divya"),
) -> World:
    plant = ins(session, "plant", code=f"P{uuid.uuid4().hex[:6]}", name="Plant", location="X")
    shop = ins(session, "shop", plant_id=plant, code="PA-AS1", name="Assembly", group_name="PA", vertical="Production")
    roles = {
        c: ins(session, "role", plant_id=plant, code=c, name=c, scope="Plant" if c == "central" else "Shop")
        for c in ("central", "ct", "sup", "mgr", "hr")
    }
    users: dict[str, uuid.UUID] = {}
    for c in ("central", "ct", "sup", "mgr", "hr"):
        users[c] = ins(session, "app_user", plant_id=plant, login=f"{c}-{uuid.uuid4().hex[:4]}", name=c.upper())
        ins(session, "user_role", plant_id=plant, user_id=users[c], role_id=roles[c], shop_id=shop)
    cat = ins(session, "category", plant_id=plant, code="RA", name="RA")
    head = ins(session, "main_head", plant_id=plant, shop_id=shop, code="common", name="Common")
    tid = ins(session, "training", plant_id=plant, shop_id=shop, code="TR-1")
    tv = ins(
        session,
        "training_version",
        plant_id=plant,
        training_id=tid,
        version=1,
        kind="direct",
        name="Fixing",
        head_id=head,
        format="Classroom",
        hours=8,
        eval_method=method,
        test_plan=test_plan,
        criterion_type=crit,
        criterion_score=60,
    )
    for i, s in enumerate(SUBS):
        ins(
            session,
            "training_subtopic",
            plant_id=plant,
            training_version_id=tv,
            subtopic_key=s.lower(),
            seq=i + 1,
            title=s,
            criterion_score=60,
        )
    session.execute(
        sa.text("UPDATE training SET live_version_id = :v, result_flow = CAST(:f AS jsonb) WHERE id = :t"),
        {"v": tv, "t": tid, "f": None if flow is None else json.dumps(flow)},
    )
    pv = None
    if with_paper:
        pid = ins(session, "paper", plant_id=plant, shop_id=shop, paper_key=f"k-{tid}", training_id=tid)
        pv = ins(session, "paper_version", plant_id=plant, paper_id=pid, version=3, kind="approved")
        for i, (k, typ, sub, correct, okng, marks) in enumerate(QUESTIONS):
            session.execute(
                sa.text(
                    "INSERT INTO paper_question (id, plant_id, paper_version_id, question_key, seq, q_type,"
                    " question_text, options, correct, okng, marks, subtopic) VALUES (:id, :p, :v, :k, :seq, :t, :txt,"
                    " CAST(:o AS jsonb), CAST(:c AS smallint[]), :ok, :m, :s)"
                ),
                {
                    "id": uuid.uuid4(),
                    "p": plant,
                    "v": pv,
                    "k": k,
                    "seq": i + 1,
                    "t": typ,
                    "txt": f"Q {k}",
                    "o": '["a", "b", "c"]',
                    "c": "{" + ",".join(map(str, correct)) + "}",
                    "ok": okng,
                    "m": marks,
                    "s": sub,
                },
            )
        session.execute(sa.text("UPDATE paper SET live_version_id = :v WHERE id = :p"), {"v": pv, "p": pid})
    ppl = {
        n: ins(
            session,
            "employee",
            plant_id=plant,
            shop_id=shop,
            emp_no=f"E{i + 1}",
            name=n.title(),
            category_id=cat,
            shift="A",
            source="Manual",
            joined_at=datetime(2026, 12, 1, tzinfo=UTC),
        )
        for i, n in enumerate(people)
    }
    session.flush()
    return World(plant, shop, tid, users, ppl, pv, SUBS)


def new_batch(session: Session, w: World, names: tuple[str, ...] | None = None, **kw: Any) -> dict[str, Any]:
    from app.modules.batches import service

    body: dict[str, Any] = {
        "shop_id": str(w.shop),
        "training_id": str(w.training),
        "kind": "new",
        "employee_ids": [str(w.people[n]) for n in (names or tuple(w.people))],
        "start_on": "2027-01-04",
        "shift": "A",
        "venue": "Room 1",
    }
    body.update(kw)
    return service.create_batch(session, w.staff("ct"), w.plant, body)
