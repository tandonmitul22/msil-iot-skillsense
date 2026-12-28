"""Idempotency-Key storage (W2-1, used by W2-5 exam answer save and submit).

Contract (docs/api/openapi.yaml): a replay with the same key and body returns the first response with header
`Idempotent-Replayed: true`; the same key with another body gives 422 idempotency-key-reuse; keys live 24 h.

Use inside one request transaction (the `get_session` session), so the stored reply commits with the write:

    key = parse_key(request.headers.get("Idempotency-Key"))          # 400 when missing or not a uuid
    h = request_hash("PUT", request.url.path, payload)               # payload: the parsed JSON body (or bytes)
    replay = begin(session, plant_id=..., user_id=user.user_id, key=key, request_hash=h)
    if replay is not None:
        return JSONResponse(replay.body, status_code=replay.status_code, headers={REPLAY_HEADER: "true"})
    body = ...do the write...
    finish(session, plant_id=..., user_id=user.user_id, key=key, status_code=200, body=body)

`begin` inserts a placeholder row. A second request with the same key waits on the unique index until the first
transaction ends, then sees the stored reply. If the first transaction rolls back, the placeholder goes with it.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import DateTime, Integer, Text, delete, func, select
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.db import Base
from app.core.errors import ProblemError

KEY_TTL = timedelta(hours=24)
REPLAY_HEADER = "Idempotent-Replayed"


class IdempotencyKey(Base):
    __tablename__ = "idempotency_key"

    id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    user_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True))
    key: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True))
    request_hash: Mapped[str] = mapped_column(Text)
    status_code: Mapped[int | None] = mapped_column(Integer)
    response: Mapped[Any | None] = mapped_column(JSONB)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


@dataclass(frozen=True)
class Replay:
    """The stored first reply for a repeated key."""

    status_code: int
    body: Any


def parse_key(header: str | None) -> uuid.UUID:
    """The Idempotency-Key header as a uuid. 400 idempotency-key-missing / bad-request otherwise."""
    if not header:
        raise ProblemError(400, "idempotency-key-missing", "Idempotency-Key header is required")
    try:
        return uuid.UUID(header.strip())
    except ValueError as exc:
        raise ProblemError(400, "bad-request", "Idempotency-Key must be a uuid") from exc


def request_hash(method: str, path: str, body: Any) -> str:
    """Stable sha256 of method, path and body (bytes as-is; anything else as canonical JSON)."""
    raw = (
        body
        if isinstance(body, bytes)
        else json.dumps(body, sort_keys=True, separators=(",", ":"), default=str).encode()
    )
    h = hashlib.sha256()
    h.update(method.upper().encode() + b"\n" + path.encode() + b"\n")
    h.update(raw)
    return h.hexdigest()


def _as_uuid(v: uuid.UUID | str) -> uuid.UUID:
    return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))


def begin(
    session: Session,
    *,
    plant_id: uuid.UUID | str,
    user_id: uuid.UUID | str,
    key: uuid.UUID,
    request_hash: str,
    now: datetime | None = None,
) -> Replay | None:
    """Claim `key` for this caller. None = first time, go on and call `finish`. Replay = answer with it.

    Raises ProblemError 422 idempotency-key-reuse when the key was used with another body, and 409 conflict
    when the first request with this key is still running in this same transaction (should not happen).
    """
    now = now or datetime.now(UTC)
    pid, uid = _as_uuid(plant_id), _as_uuid(user_id)
    # An expired key may be used again: drop it first.
    session.execute(
        delete(IdempotencyKey).where(
            IdempotencyKey.plant_id == pid,
            IdempotencyKey.user_id == uid,
            IdempotencyKey.key == key,
            IdempotencyKey.expires_at <= now,
        )
    )
    stmt = (
        insert(IdempotencyKey)
        .values(
            id=uuid.uuid4(),
            plant_id=pid,
            user_id=uid,
            key=key,
            request_hash=request_hash,
            expires_at=now + KEY_TTL,
            created_by=None,
        )
        .on_conflict_do_nothing(index_elements=["plant_id", "user_id", "key"])
        .returning(IdempotencyKey.id)
    )
    if session.execute(stmt).first() is not None:
        return None
    row = session.execute(
        select(IdempotencyKey).where(
            IdempotencyKey.plant_id == pid, IdempotencyKey.user_id == uid, IdempotencyKey.key == key
        )
    ).scalar_one()
    if row.request_hash != request_hash:
        raise ProblemError(422, "idempotency-key-reuse", "This Idempotency-Key was used with another request")
    if row.status_code is None:
        raise ProblemError(409, "conflict", "The first request with this Idempotency-Key has not finished")
    return Replay(status_code=row.status_code, body=row.response)


def finish(
    session: Session,
    *,
    plant_id: uuid.UUID | str,
    user_id: uuid.UUID | str,
    key: uuid.UUID,
    status_code: int,
    body: Any,
) -> None:
    """Store the reply for `key` (call after the write, in the same transaction as `begin`)."""
    row = session.execute(
        select(IdempotencyKey).where(
            IdempotencyKey.plant_id == _as_uuid(plant_id),
            IdempotencyKey.user_id == _as_uuid(user_id),
            IdempotencyKey.key == key,
        )
    ).scalar_one()
    row.status_code = status_code
    row.response = json.loads(json.dumps(body, default=str))
    session.flush()


def purge_expired(session: Session, now: datetime | None = None) -> int:
    """Delete keys past their 24 h life. Returns the number removed (for a nightly job)."""
    result = session.execute(delete(IdempotencyKey).where(IdempotencyKey.expires_at <= (now or datetime.now(UTC))))
    return int(getattr(result, "rowcount", 0) or 0)
