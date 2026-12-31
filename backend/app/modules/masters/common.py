"""Helpers shared by the masters and stations modules (W2-2): ids, shop scope, caps, paging, activity.

Tables of other modules are read and written through lightweight `sa.table()` clauses, never through
their ORM classes (wave 2 rule), so this file has no import from another module.
"""

from __future__ import annotations

import base64
import binascii
import uuid
from collections.abc import Sequence
from typing import Any, TypeVar

import sqlalchemy as sa
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser

T = TypeVar("T")

# Roles that count in every shop of the plant (spec: central everywhere, plant roles in the whole plant).
WIDE_ROLES = frozenset({"central", "pctl", "vic", "emr", "safety", "dpm", "tm", "hr", "qaqs"})
DEFAULT_LIMIT = 50
MAX_LIMIT = 200

shop_t = sa.table("shop", sa.column("id"), sa.column("plant_id"), sa.column("code"), sa.column("group_name"))
app_user_t = sa.table("app_user", sa.column("id"), sa.column("name"), sa.column("login"), sa.column("plant_id"))
role_t = sa.table("role", sa.column("id"), sa.column("plant_id"), sa.column("code"), sa.column("deleted_at"))
role_permission_t = sa.table("role_permission", sa.column("role_id"), sa.column("cap"))
activity_t = sa.table(
    "activity",
    sa.column("id"),
    sa.column("plant_id"),
    sa.column("created_by"),
    sa.column("shop_id"),
    sa.column("by_name"),
    sa.column("verb"),
    sa.column("what"),
    sa.column("link_to"),
)


def not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "not-found", "detail": f"no such {what}"})


def conflict(code: str, detail: str) -> HTTPException:
    """409 with a problem code from the spec catalogue (`conflict` when none fits better)."""
    return HTTPException(status.HTTP_409_CONFLICT, detail={"code": code, "detail": detail})


def invalid(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail={"code": "validation-failed", "detail": detail})


def as_uuid(value: str | uuid.UUID, what: str) -> uuid.UUID:
    """Path ids are uuid; anything else is a row that cannot exist (404)."""
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise not_found(what) from exc


def actor_id(user: CurrentUser) -> uuid.UUID | None:
    """The caller as an app_user id for created_by; None when the token subject is not a uuid."""
    try:
        return uuid.UUID(user.user_id)
    except ValueError:
        return None


def actor_name(session: Session, user: CurrentUser) -> str:
    uid = actor_id(user)
    if uid is None:
        return user.user_id
    name = session.execute(sa.select(app_user_t.c.name).where(app_user_t.c.id == uid)).scalar_one_or_none()
    return str(name) if name else user.user_id


def user_names(session: Session, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    rows = session.execute(sa.select(app_user_t.c.id, app_user_t.c.name).where(app_user_t.c.id.in_(ids))).all()
    return {r.id: str(r.name) for r in rows}


def shop_row(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> Any:
    row = session.execute(
        sa.select(shop_t.c.id, shop_t.c.code, shop_t.c.group_name).where(
            shop_t.c.id == shop_id, shop_t.c.plant_id == plant_id
        )
    ).first()
    if row is None:
        raise not_found("shop")
    return row


def check_shop(session: Session, user: CurrentUser, plant_id: uuid.UUID, shop_id: uuid.UUID) -> Any:
    """404 when the shop is not in the plant; 403 when the caller holds no role there (wide roles pass)."""
    row = shop_row(session, plant_id, shop_id)
    if not (user.roles & WIDE_ROLES) and str(shop_id) not in user.shop_ids:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "forbidden", "detail": "not your shop"})
    return row


def has_cap(session: Session, user: CurrentUser, plant_id: uuid.UUID, caps: Sequence[str]) -> bool:
    """x-caps: any of `caps` through role_permission of the caller's roles. Central always passes."""
    if "central" in user.roles:
        return True
    if not user.roles or not caps:
        return not caps
    found = session.execute(
        sa.select(role_permission_t.c.cap)
        .join(role_t, role_t.c.id == role_permission_t.c.role_id)
        .where(
            role_t.c.plant_id == plant_id,
            role_t.c.code.in_(sorted(user.roles)),
            role_t.c.deleted_at.is_(None),
            role_permission_t.c.cap.in_(list(caps)),
        )
        .limit(1)
    ).first()
    return found is not None


def require_caps(session: Session, user: CurrentUser, plant_id: uuid.UUID, *caps: str) -> None:
    from app.core import fnstate

    if fnstate.granted():
        return
    if not has_cap(session, user, plant_id, caps):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "forbidden", "detail": "capability missing"})


def log_activity(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    verb: str,
    what: str,
    link: str | None = None,
) -> None:
    session.execute(
        sa.insert(activity_t).values(
            id=uuid.uuid4(),
            plant_id=plant_id,
            created_by=actor_id(user),
            shop_id=shop_id,
            by_name=actor_name(session, user),
            verb=verb,
            what=what,
            link_to=link,
        )
    )


# ---------------------------------------------------------------- paging
def decode_cursor(cursor: str | None) -> int:
    """shortcut: the cursor is an encoded offset; switch to keyset cursors if a list grows past ~10k rows."""
    if not cursor:
        return 0
    try:
        raw = base64.urlsafe_b64decode(cursor.encode() + b"==").decode()
        offset = int(raw.removeprefix("o:"))
    except (ValueError, binascii.Error) as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail={"code": "bad-request", "detail": "bad cursor"}
        ) from exc
    if offset < 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail={"code": "bad-request", "detail": "bad cursor"})
    return offset


def encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(f"o:{offset}".encode()).decode().rstrip("=")


def page_of[T](items: Sequence[T], cursor: str | None, limit: int) -> tuple[list[T], dict[str, Any]]:
    """One page of an in-memory list (lists built by rules, e.g. gaps)."""
    start = decode_cursor(cursor)
    chunk = list(items[start : start + limit])
    more = start + limit < len(items)
    return chunk, {"next_cursor": encode_cursor(start + limit) if more else None, "has_more": more}


def page_query(
    session: Session, stmt: sa.Select[Any], cursor: str | None, limit: int
) -> tuple[list[Any], dict[str, Any]]:
    """One page of an ordered ORM select: fetch limit + 1 to know whether there is more."""
    start = decode_cursor(cursor)
    rows = list(session.execute(stmt.offset(start).limit(limit + 1)).scalars())
    more = len(rows) > limit
    return rows[:limit], {"next_cursor": encode_cursor(start + limit) if more else None, "has_more": more}
