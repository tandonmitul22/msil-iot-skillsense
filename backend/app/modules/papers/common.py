"""Helpers shared by the papers and assessments services: errors, paging, and small reads of other modules'
tables (shop, training, workflow, role, app_user, approval_request). No FastAPI imports.

Other modules' tables are read with plain SQL by id, never through their ORM classes (wave 2 brief).
"""

from __future__ import annotations

import base64
import binascii
import json
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from app.core.errors import ProblemError

MAX_LIMIT = 200
# Roles that see the answer key: the paper authors and evaluators of the spec's getPaper x-roles.
KEY_ROLES = frozenset({"central", "vic", "sadmin", "ct", "cc", "qic", "sup", "lic", "hr", "mgr", "tm"})


@dataclass(frozen=True)
class Actor:
    """The caller as the services see it."""

    plant_id: uuid.UUID
    user_id: uuid.UUID | None
    roles: frozenset[str]
    key_by_switch: bool = False  # a role made on the admin Roles screen with Papers or Evaluator switched on

    @property
    def sees_key(self) -> bool:
        return self.key_by_switch or bool(self.roles & KEY_ROLES)


def now() -> datetime:
    return datetime.now(UTC)


class ServiceError(ProblemError):
    """A business rule refused the call. It is a ProblemError, so the global handler answers with problem+json also
    when another module (approvals previews, the exam engine) calls these services outside service_errors()."""

    def __init__(self, status: int, code: str, detail: str = "") -> None:
        super().__init__(status, code, detail or None)
        self.detail: str = detail


def not_found(what: str) -> ServiceError:
    return ServiceError(404, "not-found", f"{what} not found")


def conflict(detail: str, code: str = "conflict") -> ServiceError:
    return ServiceError(409, code, detail)


def invalid(detail: str) -> ServiceError:
    return ServiceError(422, "validation-failed", detail)


# ---------------------------------------------------------------- paging
def _decode(cursor: str | None) -> int:
    if not cursor:
        return 0
    try:
        raw = base64.urlsafe_b64decode((cursor + "=" * (-len(cursor) % 4)).encode())
        off = int(json.loads(raw)["o"])
    except (ValueError, KeyError, TypeError, binascii.Error) as exc:
        raise ServiceError(400, "bad-request", "cursor is not valid") from exc
    if off < 0:
        raise ServiceError(400, "bad-request", "cursor is not valid")
    return off


def _encode(offset: int) -> str:
    return base64.urlsafe_b64encode(json.dumps({"o": offset}).encode()).decode().rstrip("=")


@dataclass(frozen=True)
class Page:
    offset: int
    limit: int


def page_of(cursor: str | None, limit: int) -> Page:
    # shortcut: offset cursor; rows added while paging can shift a page. Upgrade to keyset if lists grow large.
    return Page(_decode(cursor), max(1, min(limit, MAX_LIMIT)))


def page_meta(page: Page, fetched: int) -> dict[str, Any]:
    """`fetched` = rows read with limit + 1."""
    more = fetched > page.limit
    return {"next_cursor": _encode(page.offset + page.limit) if more else None, "has_more": more}


def slice_page[T](items: Sequence[T], cursor: str | None, limit: int) -> tuple[list[T], dict[str, Any]]:
    p = page_of(cursor, limit)
    chunk = list(items[p.offset : p.offset + p.limit + 1])
    return chunk[: p.limit], page_meta(p, len(chunk))


# ---------------------------------------------------------------- reads of other modules' tables
def shop_row(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, Any]:
    row = (
        session.execute(
            text("SELECT id, code, name, group_name FROM shop WHERE id = :id AND plant_id = :p"),
            {"id": shop_id, "p": plant_id},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise not_found("shop")
    return dict(row)


def station_by_code(session: Session, shop_id: uuid.UUID, code: str) -> dict[str, Any]:
    row = (
        session.execute(
            text("SELECT id, code, wis_rev FROM station WHERE shop_id = :s AND code = :c AND deleted_at IS NULL"),
            {"s": shop_id, "c": code},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise not_found(f"station {code}")
    return dict(row)


def station_codes(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    stmt = text("SELECT id, code FROM station WHERE id IN :ids").bindparams(bindparam("ids", expanding=True))
    return {r.id: r.code for r in session.execute(stmt, {"ids": ids})}


@dataclass(frozen=True)
class TrainingInfo:
    """What the papers rules need from a training's live version (or its draft when it has none)."""

    id: uuid.UUID
    shop_id: uuid.UUID
    code: str
    name: str
    format: str
    paper_type: str
    eval_method: str
    criterion_type: str
    criterion_score: float
    refresher_for_id: uuid.UUID | None
    paper_workflow_id: uuid.UUID | None
    subtopics: tuple[str, ...]
    station_ids: tuple[uuid.UUID, ...]

    @property
    def is_ojt(self) -> bool:
        return self.format == "On the floor" and bool(self.station_ids)

    @property
    def needs_paper(self) -> bool:
        """Prototype `needsPaper`: evaluated, and OJT or assessed by a test or an OK/NG check."""
        return self.criterion_type != "None" and (self.is_ojt or self.eval_method in ("Assessment", "OkNg"))

    @property
    def okng(self) -> bool:
        return self.eval_method == "OkNg" and self.criterion_type != "None"

    @property
    def pass_mark(self) -> float:
        return self.criterion_score if self.criterion_type == "Score" else 70.0


def training_info(session: Session, plant_id: uuid.UUID, training_id: uuid.UUID) -> TrainingInfo:
    found = trainings_info(session, plant_id, [training_id])
    if training_id not in found:
        raise not_found("training")
    return found[training_id]


def trainings_info(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, TrainingInfo]:
    ids = list(set(ids))
    if not ids:
        return {}
    stmt = text(
        """
        SELECT t.id, t.shop_id, t.code, t.paper_workflow_id, v.id AS vid, v.name, v.format, v.paper_type,
               v.eval_method, v.criterion_type, v.criterion_score, v.refresher_for_id
        FROM training t JOIN training_version v ON v.id = t.live_version_id
        WHERE t.id IN :ids AND t.plant_id = :p AND t.deleted_at IS NULL
        """
    ).bindparams(bindparam("ids", expanding=True))
    rows = list(session.execute(stmt, {"ids": ids, "p": plant_id}).mappings())
    vids = [r["vid"] for r in rows]
    subs: dict[uuid.UUID, list[str]] = {v: [] for v in vids}
    stations: dict[uuid.UUID, list[uuid.UUID]] = {v: [] for v in vids}
    if vids:
        q = text(
            "SELECT training_version_id AS v, title FROM training_subtopic WHERE training_version_id IN :v ORDER BY seq"
        ).bindparams(bindparam("v", expanding=True))
        for r in session.execute(q, {"v": vids}):
            subs[r.v].append(r.title)
        q = text(
            "SELECT training_version_id AS v, station_id FROM training_version_station WHERE training_version_id IN :v"
        ).bindparams(bindparam("v", expanding=True))
        for r in session.execute(q, {"v": vids}):
            stations[r.v].append(r.station_id)
    return {
        r["id"]: TrainingInfo(
            id=r["id"],
            shop_id=r["shop_id"],
            code=r["code"],
            name=r["name"],
            format=r["format"],
            paper_type=r["paper_type"],
            eval_method=r["eval_method"],
            criterion_type=r["criterion_type"],
            criterion_score=float(r["criterion_score"]),
            refresher_for_id=r["refresher_for_id"],
            paper_workflow_id=r["paper_workflow_id"],
            subtopics=tuple(subs[r["vid"]]),
            station_ids=tuple(stations[r["vid"]]),
        )
        for r in rows
    }


def role_ids(session: Session, plant_id: uuid.UUID, codes: Iterable[str]) -> dict[str, uuid.UUID]:
    codes = list(set(codes))
    if not codes:
        return {}
    stmt = text("SELECT code, id FROM role WHERE plant_id = :p AND code IN :c AND deleted_at IS NULL").bindparams(
        bindparam("c", expanding=True)
    )
    return {r.code: r.id for r in session.execute(stmt, {"p": plant_id, "c": codes})}


def role_codes(session: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    stmt = text("SELECT id, code FROM role WHERE id IN :i").bindparams(bindparam("i", expanding=True))
    return {r.id: r.code for r in session.execute(stmt, {"i": ids})}


def user_names(session: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    stmt = text("SELECT id, name FROM app_user WHERE id IN :i").bindparams(bindparam("i", expanding=True))
    return {r.id: r.name for r in session.execute(stmt, {"i": ids})}


def caps_of(session: Session, plant_id: uuid.UUID, roles: Iterable[str]) -> set[str]:
    """Capabilities held by the caller's role codes (role_permission)."""
    roles = list(set(roles))
    if not roles:
        return set()
    stmt = text(
        "SELECT DISTINCT rp.cap FROM role_permission rp JOIN role r ON r.id = rp.role_id "
        "WHERE r.plant_id = :p AND r.code IN :c AND r.deleted_at IS NULL"
    ).bindparams(bindparam("c", expanding=True))
    return {r.cap for r in session.execute(stmt, {"p": plant_id, "c": roles})}


def existing_employees(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    ids = list(set(ids))
    if not ids:
        return set()
    stmt = text("SELECT id FROM employee WHERE plant_id = :p AND id IN :i AND deleted_at IS NULL").bindparams(
        bindparam("i", expanding=True)
    )
    return {r.id for r in session.execute(stmt, {"p": plant_id, "i": ids})}
