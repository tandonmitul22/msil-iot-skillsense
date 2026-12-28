"""Shared helpers for the seed scripts (W2-2): database session, get-or-create on business keys, report.

The scripts import the backend package (parser, station service) from ../../backend, so the seed and the
upload endpoint read the template files with the same code.
"""

from __future__ import annotations

import os
import sys
import uuid
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parents[1] / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import sqlalchemy as sa  # noqa: E402
from sqlalchemy.dialects.postgresql import JSONB  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

TEMPLATES = HERE / "templates"


def engine_from_env() -> sa.Engine:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    return sa.create_engine(url)


@contextmanager
def session_scope(engine: sa.Engine) -> Iterator[Session]:
    """One transaction: commit on success, roll back on any error (a bad file leaves the DB as it was)."""
    with Session(engine, autoflush=False, expire_on_commit=False) as s:
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise


JSON_COLS = {
    "subtopics",
    "options",
    "payload",
    "diff",
    "steps",
    "enabled",
    "files",
    "checks",
    "groups",
    "delivered",
    "parsed",
    "counts",
    "approver_role_codes",
}


def t(name: str, *cols: str) -> sa.TableClause:
    """Lightweight table clause; JSONB columns get their type so dicts and lists bind as JSON."""
    return sa.table(name, *(sa.column(c, JSONB) if c in JSON_COLS else sa.column(c) for c in cols))


class Report:
    """Rows written per table, rows read and skipped per sheet (validation gate L11)."""

    def __init__(self) -> None:
        self.written: Counter[str] = Counter()
        self.found: Counter[str] = Counter()
        self.read: Counter[str] = Counter()
        self.skipped: dict[str, list[str]] = {}

    def wrote(self, table: str, created: bool) -> None:
        (self.written if created else self.found)[table] += 1

    def skip(self, sheet: str, reason: str) -> None:
        self.skipped.setdefault(sheet, []).append(reason)

    def merge_counts(self, prefix: str, counts: dict[str, int]) -> None:
        for k, v in counts.items():
            self.written[f"{prefix}.{k}"] += v

    def text(self) -> str:
        lines = ["table / sheet                         new   existing"]
        for k in sorted(set(self.written) | set(self.found)):
            lines.append(f"{k:<36} {self.written[k]:>5} {self.found[k]:>10}")
        for k in sorted(self.read):
            sk = self.skipped.get(k, [])
            lines.append(
                f"read {k:<31} {self.read[k]:>5}  skipped {len(sk)}"
                + (f" ({'; '.join(sorted(set(sk)))})" if sk else "")
            )
        return "\n".join(lines)


def get_or_create(
    s: Session,
    table: sa.TableClause,
    keys: dict[str, Any],
    values: dict[str, Any],
    report: Report | None = None,
    update: bool = False,
) -> uuid.UUID:
    """Row id by business keys; insert with `values` when missing (idempotent). `update` refreshes values."""
    cond = [table.c[k].is_(None) if v is None else table.c[k] == v for k, v in keys.items()]
    if "deleted_at" in table.c:
        cond.append(table.c.deleted_at.is_(None))
    found = s.execute(sa.select(table.c.id).where(*cond)).scalar()
    if found is not None:
        if update and values:
            s.execute(sa.update(table).where(table.c.id == found).values(**values))
        if report:
            report.wrote(table.name, False)
        return found  # type: ignore[no-any-return]
    rid = uuid.uuid4()
    s.execute(sa.insert(table).values(id=rid, **keys, **values))
    if report:
        report.wrote(table.name, True)
    return rid


def plant_id(s: Session, code: str) -> uuid.UUID:
    pid = s.execute(sa.text("SELECT id FROM plant WHERE code = :c"), {"c": code}).scalar()
    if pid is None:
        raise SystemExit(f"plant {code} is missing: run seed_masters.py first")
    return pid  # type: ignore[no-any-return]


def shop_id(s: Session, plant: uuid.UUID, code: str) -> uuid.UUID:
    sid = s.execute(sa.text("SELECT id FROM shop WHERE plant_id = :p AND code = :c"), {"p": plant, "c": code}).scalar()
    if sid is None:
        raise SystemExit(f"shop {code} is missing: run seed_masters.py first")
    return sid  # type: ignore[no-any-return]
