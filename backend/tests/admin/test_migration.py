"""0008_platform_admin goes up, down and up again on a fresh database (real migration chain)."""

from __future__ import annotations

import os

import pytest
import sqlalchemy as sa
from sqlalchemy.engine import make_url

from tests import pg


def _downgrade(url: str, revision: str) -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(pg.DB_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(pg.DB_DIR / "migrations"))
    old = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    try:
        command.downgrade(cfg, revision)
    finally:
        if old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old


def _tables(eng: sa.Engine) -> set[str]:
    return set(sa.inspect(eng).get_table_names())


def test_0008_up_down_up(tmp_path_factory: pytest.TempPathFactory) -> None:
    eng = pg.database("admin_migration", tmp_path_factory)
    url = pg.url_of(eng)
    assert make_url(url).database == "ss_test_admin_migration"
    assert {"platform_admin", "platform_admin_refresh_token"} <= _tables(eng)
    with eng.begin() as conn:
        conn.execute(sa.text("INSERT INTO platform_admin (login, name, password_hash) VALUES ('a', 'A', 'x')"))
        conn.execute(
            sa.text(
                "INSERT INTO activity (admin_id, by_name, verb, what) SELECT id, 'A', 'created', 'plant X' "
                "FROM platform_admin"
            )
        )
        with pytest.raises(sa.exc.IntegrityError), conn.begin_nested():
            conn.execute(sa.text("INSERT INTO platform_admin (login, name, password_hash) VALUES ('A', 'B', 'x')"))
    eng.dispose()
    _downgrade(url, "0007_integration")
    assert not {"platform_admin", "platform_admin_refresh_token"} & _tables(eng)
    cols = {c["name"]: c for c in sa.inspect(eng).get_columns("activity")}
    assert "admin_id" not in cols and cols["plant_id"]["nullable"] is False and cols["shop_id"]["nullable"] is False
    eng.dispose()
    pg.migrate(url)
    assert {"platform_admin", "platform_admin_refresh_token"} <= _tables(eng)
    eng.dispose()
