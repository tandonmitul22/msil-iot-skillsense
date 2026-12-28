"""Cursor paging for list endpoints: { data: [...], page: { next_cursor, has_more } }.

Keyset on (sort column, id). The cursor is opaque to clients (urlsafe base64 of JSON).
"""

from __future__ import annotations

import base64
import binascii
import json
import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Select, Uuid, literal, tuple_
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.core.errors import ProblemError

MAX_LIMIT = 200


def encode_cursor(sort_value: Any, row_id: uuid.UUID) -> str:
    raw = json.dumps([None if sort_value is None else str(sort_value), str(row_id)]).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[str, uuid.UUID]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        value, row_id = json.loads(base64.urlsafe_b64decode(padded.encode()))
        return str(value), uuid.UUID(str(row_id))
    except (ValueError, TypeError, binascii.Error) as exc:
        raise ProblemError(400, "bad-request", "cursor is not valid") from exc


def paginate[T](
    session: Session,
    stmt: Select[T],
    *,
    sort_col: InstrumentedAttribute[Any],
    id_col: InstrumentedAttribute[uuid.UUID],
    cursor: str | None,
    limit: int,
) -> tuple[Sequence[T], dict[str, Any]]:
    """One page of `stmt` (a select of one ORM entity) ordered by (sort_col, id_col).

    sort_col may be text, uuid or timestamp; pass id_col twice to page by id only.
    """
    limit = max(1, min(limit, MAX_LIMIT))
    if cursor:
        raw, row_id = decode_cursor(cursor)
        value: Any = raw
        try:
            if isinstance(sort_col.type, Uuid):
                value = uuid.UUID(raw)
            elif isinstance(sort_col.type, DateTime):
                value = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise ProblemError(400, "bad-request", "cursor is not valid") from exc
        stmt = stmt.where(
            tuple_(sort_col, id_col) > tuple_(literal(value, type_=sort_col.type), literal(row_id, type_=id_col.type))
        )
    rows = list(session.scalars(stmt.order_by(sort_col, id_col).limit(limit + 1)).all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = None
    if has_more:
        last = rows[-1]
        next_cursor = encode_cursor(getattr(last, sort_col.key), getattr(last, id_col.key))
    return rows, {"next_cursor": next_cursor, "has_more": has_more}
