"""Wave 5b migrations (0009 profile fields, 0010 enterprise flag, 0011 plant station codes) go up, down and up
again on a fresh PostgreSQL database (real migration chain)."""

from __future__ import annotations

import pytest
import sqlalchemy as sa

from tests import pg
from tests.admin.test_migration import _downgrade

NEW = {
    "employee_profile": {"designation", "supervisor_emp_no"},
    "training_version": {"enterprise"},
    "plant": {"station_maru_code", "station_ojt_code"},
}


def _cols(eng: sa.Engine, table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(eng).get_columns(table)}


def test_w5b_up_down_up(tmp_path_factory: pytest.TempPathFactory) -> None:
    eng = pg.database("w5b_migration", tmp_path_factory)
    url = pg.url_of(eng)
    for table, cols in NEW.items():
        assert cols <= _cols(eng, table), table
    with eng.begin() as conn:
        conn.execute(sa.text("INSERT INTO plant (code, name, location) VALUES ('ZM', 'Plant M', 'X')"))
        code = conn.execute(sa.text("SELECT station_ojt_code FROM plant WHERE code = 'ZM'")).scalar()
        assert code is None  # NULL = the settings default
    eng.dispose()
    _downgrade(url, "0008_platform_admin")
    for table, cols in NEW.items():
        assert not cols & _cols(eng, table), table
    eng.dispose()
    pg.migrate(url)
    for table, cols in NEW.items():
        assert cols <= _cols(eng, table), table
    cols = {c["name"]: c for c in sa.inspect(eng).get_columns("training_version")}
    assert cols["enterprise"]["nullable"] is False
    eng.dispose()
