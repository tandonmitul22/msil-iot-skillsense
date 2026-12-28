"""Helpers shared by the W2-3 modules (trainings, pathways, workflows, approvals, inbox).

Kept here so the five modules agree on row columns, problem codes, paging and enum spellings.
No FastAPI imports except HTTPException (raised as typed problems).
"""

from __future__ import annotations

import base64
import binascii
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import TIMESTAMP, FetchedValue, Integer, Select, Text, func, select, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, Session, mapped_column

# The plants are in India (no daylight saving), so a fixed offset is exact.
# shortcut: one plant time zone for every plant; move to a per-plant setting if a plant outside India joins.
PLANT_TZ = timezone(timedelta(hours=5, minutes=30))


def utcnow() -> datetime:
    return datetime.now(UTC)


def plant_today(now: datetime | None = None) -> date:
    return (now or utcnow()).astimezone(PLANT_TZ).date()


def as_uuid(value: str | uuid.UUID | None) -> uuid.UUID | None:
    if value is None or isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


def must_uuid(value: str | uuid.UUID) -> uuid.UUID:
    out = as_uuid(value)
    if out is None:
        raise ProblemError(422, "validation-failed", f"not a uuid: {value}")
    return out


# ---------------------------------------------------------------- columns
class RowMixin:
    """Columns every table has (W1-A conventions). The DB trigger keeps updated_at."""

    __mapper_args__ = {"eager_defaults": True}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(
        TIMESTAMP(timezone=True), server_default=text("now()"), server_onupdate=FetchedValue()
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class SoftDeleteMixin:
    deleted_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    deleted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class DocHeaderMixin:
    """Versioned<T> state on a document header (0001 doc_header())."""

    version: Mapped[int] = mapped_column(Integer, default=0)
    minor: Mapped[int] = mapped_column(Integer, default=0)
    live_version_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    draft: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    request_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    sent_back_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    sent_back_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    sent_back_note: Mapped[str | None] = mapped_column(Text, nullable=True)


class DocVersionMixin:
    """VersionEntry<T>: one immutable approved, sequence or direct version (0001 doc_version())."""

    version: Mapped[int] = mapped_column(Integer)
    minor: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(Text)  # approved | sequence | direct
    note: Mapped[str] = mapped_column(Text, default="")
    request_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


# ---------------------------------------------------------------- problems
class ProblemError(HTTPException):
    """HTTPException with the spec's problem type code (openapi Problem types).

    The global problem+json handler (W2-1, app/core/errors.py) turns it into the spec's Problem body.
    """

    def __init__(self, status_code: int, code: str, detail: str, headers: dict[str, str] | None = None) -> None:
        # app/core/errors.py (W2-1) reads a Mapping detail as {"code", "detail"}.
        super().__init__(status_code=status_code, detail={"code": code, "detail": detail}, headers=headers)
        self.code = code
        self.text = detail


def not_found(what: str) -> ProblemError:
    return ProblemError(404, "not-found", f"{what} not found in this plant")


def conflict(detail: str, code: str = "conflict") -> ProblemError:
    return ProblemError(409, code, detail)


def locked(detail: str = "The document is in review; withdraw first") -> ProblemError:
    return ProblemError(409, "document-locked", detail)


def invalid(detail: str) -> ProblemError:
    return ProblemError(422, "validation-failed", detail)


def forbidden(detail: str) -> ProblemError:
    return ProblemError(403, "forbidden", detail)


# ---------------------------------------------------------------- enum spellings
# The DB keeps the prototype's camelCase value; the API spells it snake_case.
_API_TO_DB = {"pathway_delete": "pathwayDelete"}
_DB_TO_API = {v: k for k, v in _API_TO_DB.items()}


def kind_to_db(value: str) -> str:
    return _API_TO_DB.get(value, value)


def kind_to_api(value: str) -> str:
    return _DB_TO_API.get(value, value)


# ---------------------------------------------------------------- paging
# shortcut: the cursor is an offset; switch to keyset paging if a list grows past a few thousand rows.
def decode_cursor(cursor: str | None) -> int:
    if not cursor:
        return 0
    try:
        raw = base64.urlsafe_b64decode(cursor.encode() + b"=" * (-len(cursor) % 4)).decode()
        offset = int(raw.removeprefix("o:"))
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise ProblemError(400, "bad-request", "bad cursor") from exc
    if offset < 0:
        raise ProblemError(400, "bad-request", "bad cursor")
    return offset


def encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(f"o:{offset}".encode()).decode().rstrip("=")


def page_list[T](items: Sequence[T], cursor: str | None, limit: int) -> tuple[list[T], dict[str, Any]]:
    """Pages an in-memory list (lists that are filtered in Python)."""
    start = decode_cursor(cursor)
    chunk = list(items[start : start + limit])
    more = start + limit < len(items)
    return chunk, {"next_cursor": encode_cursor(start + limit) if more else None, "has_more": more}


def page_query[T](session: Session, stmt: Select[T], cursor: str | None, limit: int) -> tuple[list[T], dict[str, Any]]:
    """Pages a select by offset; fetches one extra row to know whether there is more."""
    start = decode_cursor(cursor)
    rows = list(session.scalars(stmt.offset(start).limit(limit + 1)))
    more = len(rows) > limit
    return rows[:limit], {"next_cursor": encode_cursor(start + limit) if more else None, "has_more": more}


def count(session: Session, stmt: Select[Any]) -> int:
    return int(session.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
