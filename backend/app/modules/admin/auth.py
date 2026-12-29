"""Platform admin sign-in (wave 4). Same argon2 hashing, JWT and login rate limit as app.modules.auth.

Access token: HS256 JWT with sub (admin id), scope='platform_admin', typ='access', iat, exp (15 min). It has no
plant_id, and app.auth.deps.get_current_user refuses any token with a scope, so it never passes a plant route.
`get_current_admin` refuses every token without scope='platform_admin', so a plant token never passes here.
Refresh tokens: random strings stored as sha256 hashes in platform_admin_refresh_token, 12 h from sign-in
(absolute), rotated on every use; a used or revoked token shown again revokes the whole family.
"""

from __future__ import annotations

import hashlib
import logging
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.admin.models import AdminRefreshToken, PlatformAdmin
from app.modules.auth import service as staff_auth
from app.modules.auth.service import CommitThenFail

log = logging.getLogger(__name__)

SCOPE = "platform_admin"
BAD_LOGIN = staff_auth.BAD_LOGIN
_bearer = HTTPBearer(auto_error=False)


def _unauthorized(detail: str = "Sign in again") -> ProblemError:
    return ProblemError(401, "unauthorized", detail, headers={"WWW-Authenticate": "Bearer"})


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def find_admin(session: Session, login_name: str) -> PlatformAdmin | None:
    return session.scalars(
        select(PlatformAdmin).where(func.lower(PlatformAdmin.login) == login_name.strip().lower())
    ).first()


# ---------------------------------------------------------------- tokens
def _new_refresh(
    session: Session, admin_id: uuid.UUID, now: datetime, family_id: uuid.UUID | None = None, expires_at: Any = None
) -> str:
    token = secrets.token_urlsafe(32)
    session.add(
        AdminRefreshToken(
            id=uuid.uuid4(),
            admin_id=admin_id,
            family_id=family_id or uuid.uuid4(),
            token_hash=_token_hash(token),
            expires_at=expires_at or now + timedelta(hours=get_settings().jwt_refresh_ttl_h),
        )
    )
    session.flush()
    return token


def _pair(session: Session, admin: PlatformAdmin, now: datetime, refresh: str) -> dict[str, Any]:
    access = staff_auth.encode_access({"sub": str(admin.id), "scope": SCOPE}, now)
    return {
        "access_token": access,
        "refresh_token": refresh,
        "token_type": "Bearer",
        "expires_in": get_settings().jwt_access_ttl_min * 60,
    }


def login(session: Session, login_name: str, password: str, *, now: datetime | None = None) -> dict[str, Any]:
    """POST /admin/auth/login. 401 says nothing about which part was wrong; 429 after too many failures."""
    s = get_settings()
    now = now or datetime.now(UTC)
    key = f"admin:{login_name.strip().lower()}"
    wait = staff_auth.limiter.retry_after(session, key, s.login_max_failures, s.login_window_s)
    if wait is not None:
        log.warning("admin sign-in rate limit hit")
        raise ProblemError(
            429, "rate-limited", "Too many attempts. Wait and try again.", headers={"Retry-After": str(wait)}
        )
    admin = find_admin(session, login_name)
    ok = staff_auth.verify_password(admin.password_hash if admin else None, password)
    if admin is None or not admin.is_active or not ok:
        staff_auth.limiter.hit(session, key)
        log.info("admin login failed")
        raise CommitThenFail(_unauthorized(BAD_LOGIN))
    staff_auth.limiter.reset(session, key)
    if staff_auth.needs_rehash(admin.password_hash):
        admin.password_hash = staff_auth.hash_password(password)
    admin.last_login_at = now
    return _pair(session, admin, now, _new_refresh(session, admin.id, now))


def _revoke_family(session: Session, family_id: uuid.UUID, now: datetime) -> None:
    session.execute(
        update(AdminRefreshToken)
        .where(AdminRefreshToken.family_id == family_id, AdminRefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )


def refresh(session: Session, token: str, *, now: datetime | None = None) -> dict[str, Any]:
    """POST /admin/auth/refresh: rotate. Reuse of a spent token revokes the family and answers 401."""
    now = now or datetime.now(UTC)
    row = session.scalars(
        select(AdminRefreshToken).where(AdminRefreshToken.token_hash == _token_hash(token)).with_for_update()
    ).first()
    if row is None:
        raise _unauthorized()
    if row.used_at is not None or row.revoked_at is not None:
        log.warning("admin refresh token reuse detected family=%s", row.family_id)
        _revoke_family(session, row.family_id, now)
        raise CommitThenFail(_unauthorized())
    if row.expires_at <= now:
        raise _unauthorized()
    admin = session.get(PlatformAdmin, row.admin_id)
    if admin is None or not admin.is_active:
        _revoke_family(session, row.family_id, now)
        raise CommitThenFail(_unauthorized())
    row.used_at = now
    new = _new_refresh(session, admin.id, now, family_id=row.family_id, expires_at=row.expires_at)
    return _pair(session, admin, now, new)


def logout(session: Session, admin: PlatformAdmin, token: str, *, now: datetime | None = None) -> None:
    """Revoke the caller's refresh family. Someone else's or an unknown token: no-op."""
    now = now or datetime.now(UTC)
    row = session.scalars(select(AdminRefreshToken).where(AdminRefreshToken.token_hash == _token_hash(token))).first()
    if row is not None and row.admin_id == admin.id:
        _revoke_family(session, row.family_id, now)


# ---------------------------------------------------------------- guard
@dataclass(frozen=True)
class CurrentAdmin:
    id: uuid.UUID
    login: str
    name: str


def admin_from_token(session: Session, token: str) -> CurrentAdmin:
    s = get_settings()
    if s.jwt_secret is None:
        raise _unauthorized("auth not configured")
    try:
        claims = jwt.decode(
            token, s.jwt_secret.get_secret_value(), algorithms=[s.jwt_algorithm], options={"require": ["sub", "exp"]}
        )
    except jwt.PyJWTError as exc:
        raise _unauthorized("invalid token") from exc
    if claims.get("typ") != "access" or claims.get("scope") != SCOPE or "plant_id" in claims:
        raise _unauthorized("platform admin sign-in needed")
    try:
        admin_id = uuid.UUID(str(claims["sub"]))
    except ValueError as exc:
        raise _unauthorized("invalid token") from exc
    admin = session.get(PlatformAdmin, admin_id)
    if admin is None or not admin.is_active:  # deactivation works at once, not after the token expires
        raise _unauthorized()
    return CurrentAdmin(id=admin.id, login=admin.login, name=admin.name)


def get_current_admin(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    session: Annotated[Session, Depends(get_session)],
) -> CurrentAdmin:
    if creds is None:
        raise _unauthorized("missing bearer token")
    return admin_from_token(session, creds.credentials)


# ---------------------------------------------------------------- create (CLI)
def create_admin(session: Session, login_name: str, name: str, password: str) -> PlatformAdmin:
    login_name, name = login_name.strip(), name.strip()
    if not login_name or len(login_name) > 100 or not name or len(name) > 200:
        raise ValueError("login (1-100 chars) and name (1-200 chars) are required")
    if len(password) < 12 or len(password) > 200:
        raise ValueError("the password must be 12 to 200 characters")
    if find_admin(session, login_name) is not None:
        raise ValueError(f"an admin with login {login_name!r} already exists")
    admin = PlatformAdmin(
        id=uuid.uuid4(), login=login_name, name=name, password_hash=staff_auth.hash_password(password), is_active=True
    )
    session.add(admin)
    session.flush()
    return admin
