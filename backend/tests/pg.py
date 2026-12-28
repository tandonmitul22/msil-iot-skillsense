"""One PostgreSQL 16 for the whole backend test run, shared by every module's DB fixtures.

Server: SKILLSENSE_TEST_DATABASE_URL or DATABASE_URL (CI postgres service) when set, else an embedded `pgserver`
in a pytest temp folder (local runs). Neither: DB tests are skipped.
Each named database (`main`, `seeded`, ...) is created fresh on that server once per run and migrated with the real
chain (`alembic upgrade head`), so every module tests against the same schema the cluster gets. Tests then run in
transactions that are rolled back.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import sqlalchemy as sa
from sqlalchemy.engine import make_url

DB_DIR = Path(__file__).resolve().parents[2] / "db"
_STATE: dict[str, Any] = {}


def _psycopg(url: str) -> str:
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url.removeprefix("postgresql://")
    return url


def server_url(tmp_factory: pytest.TempPathFactory) -> str:
    """URL of a database on the test server (used as the admin connection to create the named databases)."""
    if "server_url" in _STATE:
        return str(_STATE["server_url"])
    url = os.environ.get("SKILLSENSE_TEST_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not url:
        try:
            import pgserver  # type: ignore[import-not-found,import-untyped,unused-ignore]
        except ImportError:
            pytest.skip("no PostgreSQL: set DATABASE_URL or install pgserver")
        srv = pgserver.get_server(str(tmp_factory.mktemp("pg")), cleanup_mode="delete")  # type: ignore[attr-defined,unused-ignore]
        _STATE["server"] = srv
        url = str(srv.get_uri())
    _STATE["server_url"] = _psycopg(url)
    return str(_STATE["server_url"])


def migrate(url: str, revision: str = "head") -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(DB_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(DB_DIR / "migrations"))
    old = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    try:
        command.upgrade(cfg, revision)
    finally:
        if old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old


def database(
    name: str, tmp_factory: pytest.TempPathFactory, *, prepare: Callable[[sa.Engine], None] | None = None
) -> sa.Engine:
    """A fresh database `ss_test_<name>` migrated to head (once per run). `prepare` runs once after migrating."""
    key = f"db:{name}"
    if key in _STATE:
        return _STATE[key]  # type: ignore[no-any-return]
    base = server_url(tmp_factory)
    db_name = f"ss_test_{name}"
    admin = sa.create_engine(base, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            conn.execute(sa.text(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)'))
            conn.execute(sa.text(f'CREATE DATABASE "{db_name}"'))
    finally:
        admin.dispose()
    url = make_url(base).set(database=db_name).render_as_string(hide_password=False)
    migrate(url)
    eng = sa.create_engine(url)
    if prepare is not None:
        prepare(eng)
    _STATE[key] = eng
    return eng


def url_of(eng: sa.Engine) -> str:
    return eng.url.render_as_string(hide_password=False)
