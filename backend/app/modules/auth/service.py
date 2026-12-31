"""Sign-in rules (W2-1). No FastAPI imports: routers turn ProblemError into problem+json.

Tokens (contract in app/auth/deps.py): HS256 access JWT with sub, plant_id, roles[], shop_ids[], typ='access', exp
(15 min). Trainee tokens add emp (employee id) and have roles ['self']. Refresh tokens are random strings stored as
sha256 hashes, 12 h from sign-in (absolute), rotated on every use; a used or revoked token shown again revokes the
whole family (reuse detection). Sign-in failures are limited per login / per employee number, not per IP.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.core.config import Settings, get_settings
from app.core.errors import ProblemError
from app.modules.auth.models import EmployeeOtp, LoginFailure, RefreshToken
from app.modules.org import service as org
from app.modules.org.access import CENTRAL, TRAINEE, caps_for, role_rows, shop_roles
from app.modules.org.models import AppUser, Plant, Shop
from app.modules.people.models import Employee

log = logging.getLogger(__name__)

BAD_LOGIN = "Login or password is wrong"
BAD_CODE = "Employee number or code is wrong"


class CommitThenFail(Exception):  # noqa: N818 - a control-flow signal, not an error type
    """Keep the writes made so far (revoked family, OTP attempt count), then answer with `problem`."""

    def __init__(self, problem: ProblemError) -> None:
        super().__init__(problem.detail)
        self.problem = problem


# ---------------------------------------------------------------- passwords
def _hasher(s: Settings | None = None) -> PasswordHasher:
    s = s or get_settings()
    return PasswordHasher(
        time_cost=s.argon2_time_cost, memory_cost=s.argon2_memory_kib, parallelism=s.argon2_parallelism
    )


def hash_password(password: str) -> str:
    """argon2id hash for app_user.password_hash."""
    return _hasher().hash(password)


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return _hasher().hash(secrets.token_urlsafe(16))


def _verify(stored: str | None, password: str) -> bool:
    """Constant-ish time: an unknown user still costs one argon2 verify."""
    ph = _hasher()
    if stored is None:
        stored = _dummy_hash()
        password = password + "\x00never"
    try:
        return ph.verify(stored, password)
    except (VerificationError, InvalidHashError):
        return False


def verify_password(stored: str | None, password: str) -> bool:
    """Check a password against an argon2 hash; None still costs one verify (no timing hint)."""
    return _verify(stored, password)


def needs_rehash(stored: str) -> bool:
    return _hasher().check_needs_rehash(stored)


# ---------------------------------------------------------------- rate limit
def retry_after_of(times: list[datetime], max_hits: int, window_s: int, now: datetime) -> int | None:
    """Seconds to wait when `max_hits` failures fall in the sliding window ending now, else None."""
    recent = sorted(t for t in times if t > now - timedelta(seconds=window_s))
    if len(recent) < max_hits:
        return None
    oldest = recent[-max_hits]
    return max(1, int((oldest + timedelta(seconds=window_s) - now).total_seconds()) + 1)


class DbLimiter:
    """Failures per key in a sliding window, kept in the shared table login_failure (0007), so the limit holds
    with N backend replicas. Writes go in the request transaction: a failed sign-in answers through
    CommitThenFail so its row is kept."""

    def retry_after(
        self, session: Session, key: str, max_hits: int, window_s: int, now: datetime | None = None
    ) -> int | None:
        now = now or datetime.now(UTC)
        times = session.scalars(
            select(LoginFailure.failed_at).where(
                LoginFailure.key == key, LoginFailure.failed_at > now - timedelta(seconds=window_s)
            )
        ).all()
        return retry_after_of(list(times), max_hits, window_s, now)

    def hit(self, session: Session, key: str, now: datetime | None = None) -> None:
        now = now or datetime.now(UTC)
        # Old rows of this key are dropped as it goes; purge_login_failures clears the rest.
        session.execute(
            delete(LoginFailure).where(LoginFailure.key == key, LoginFailure.failed_at < now - timedelta(days=1))
        )
        session.add(LoginFailure(id=uuid.uuid4(), key=key, failed_at=now))
        session.flush()

    def reset(self, session: Session, key: str) -> None:
        session.execute(delete(LoginFailure).where(LoginFailure.key == key))


limiter = DbLimiter()


def purge_login_failures(session: Session, now: datetime | None = None) -> int:
    """Drop failures older than a day (the window is minutes; nothing reads older rows)."""
    now = now or datetime.now(UTC)
    res = session.execute(delete(LoginFailure).where(LoginFailure.failed_at < now - timedelta(days=1)))
    return int(getattr(res, "rowcount", 0) or 0)


def _guard(session: Session, key: str, max_hits: int, window_s: int) -> None:
    wait = limiter.retry_after(session, key, max_hits, window_s)
    if wait is not None:
        log.warning("sign-in rate limit hit key=%s", key.split(":", 1)[0])
        raise ProblemError(
            429, "rate-limited", "Too many attempts. Wait and try again.", headers={"Retry-After": str(wait)}
        )


# ---------------------------------------------------------------- tokens
def _secret(s: Settings) -> str:
    if s.jwt_secret is None:
        raise ProblemError(503, "not-ready", "Sign-in is not configured (JWT_SECRET)")
    return s.jwt_secret.get_secret_value()


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def encode_access(claims: dict[str, Any], now: datetime, s: Settings | None = None) -> str:
    s = s or get_settings()
    body = {
        **claims,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": now + timedelta(minutes=s.jwt_access_ttl_min),
    }
    return jwt.encode(body, _secret(s), algorithm=s.jwt_algorithm)


@dataclass(frozen=True)
class Subject:
    """Who a token is for: a staff user or a trainee (employee)."""

    plant_id: uuid.UUID
    user_id: uuid.UUID | None = None
    employee_id: uuid.UUID | None = None


def staff_claims(session: Session, user: AppUser) -> dict[str, Any]:
    rows = role_rows(session, user.id, user.plant_id)
    shops = shop_roles(session, user.plant_id, rows)
    return {
        "sub": str(user.id),
        "plant_id": str(user.plant_id),
        "roles": sorted({code for code, _, _ in rows}),
        "shop_ids": [str(sid) for sid in shops],
    }


def trainee_claims(emp: Employee, session_id: uuid.UUID | None = None) -> dict[str, Any]:
    claims: dict[str, Any] = {
        "sub": str(emp.id),
        "plant_id": str(emp.plant_id),
        "roles": [TRAINEE],
        "shop_ids": [str(emp.shop_id)],
        "emp": str(emp.id),
    }
    if session_id is not None:
        claims["sid"] = str(session_id)
    return claims


def _new_refresh(
    session: Session,
    subject: Subject,
    now: datetime,
    family_id: uuid.UUID | None = None,
    expires_at: datetime | None = None,
) -> str:
    s = get_settings()
    token = secrets.token_urlsafe(32)
    session.add(
        RefreshToken(
            id=uuid.uuid4(),
            plant_id=subject.plant_id,
            user_id=subject.user_id,
            employee_id=subject.employee_id,
            family_id=family_id or uuid.uuid4(),
            token_hash=_token_hash(token),
            expires_at=expires_at or now + timedelta(hours=s.jwt_refresh_ttl_h),
            created_by=subject.user_id,
        )
    )
    session.flush()
    return token


def _pair(access: str, refresh: str) -> dict[str, Any]:
    return {
        "access_token": access,
        "refresh_token": refresh,
        "token_type": "Bearer",
        "expires_in": get_settings().jwt_access_ttl_min * 60,
    }


# ---------------------------------------------------------------- staff sign-in
def login(session: Session, login_name: str, password: str, *, now: datetime | None = None) -> dict[str, Any]:
    """POST /auth/login. 401 says nothing about which part was wrong; 429 after too many failures."""
    s = get_settings()
    now = now or datetime.now(UTC)
    login_name = login_name.strip()
    key = f"login:{login_name.lower()}"
    _guard(session, key, s.login_max_failures, s.login_window_s)
    users = session.scalars(
        select(AppUser).where(AppUser.login == login_name, AppUser.deleted_at.is_(None), AppUser.is_active.is_(True))
    ).all()
    found: AppUser | None = None
    for u in users:
        if u.password_hash and _verify(u.password_hash, password):
            found = u
            break
    if not users or all(not u.password_hash for u in users):
        _verify(None, password)
    if found is None:
        limiter.hit(session, key)
        log.info("login failed")
        raise CommitThenFail(ProblemError(401, "unauthorized", BAD_LOGIN, headers={"WWW-Authenticate": "Bearer"}))
    limiter.reset(session, key)
    if found.password_hash and _hasher(s).check_needs_rehash(found.password_hash):
        found.password_hash = hash_password(password)
    found.last_login_at = now
    access = encode_access(staff_claims(session, found), now, s)
    refresh = _new_refresh(session, Subject(found.plant_id, user_id=found.id), now)
    return _pair(access, refresh)


# ---------------------------------------------------------------- trainee sign-in
def normalise_emp_no(emp_no: str) -> str:
    return emp_no.strip().upper()


def _employee(session: Session, plant_id: uuid.UUID, emp_no: str) -> Employee | None:
    return session.scalars(
        select(Employee).where(
            Employee.plant_id == plant_id, Employee.emp_no == normalise_emp_no(emp_no), Employee.deleted_at.is_(None)
        )
    ).first()


def install_plant_id(session: Session) -> uuid.UUID:
    """The install's plant for tablets that send none: SKILLSENSE_INSTALL_PLANT_CODE, else the only plant."""
    code = get_settings().install_plant_code
    stmt = select(Plant.id)
    if code:
        stmt = stmt.where(Plant.code == code)
    ids = session.scalars(stmt.limit(2)).all()
    if len(ids) != 1:
        raise ProblemError(
            422,
            "validation-failed",
            "Send plant_id: this install has more than one plant",
            errors=[{"field": "plant_id", "message": "required on a multi-plant install"}],
        )
    return ids[0]


def issue_codes(
    session: Session, plant_id: uuid.UUID, employees: Sequence[Employee], *, now: datetime | None = None
) -> list[dict[str, Any]]:
    """One-time sign-in codes for the trainer's Test monitor (no SMS in the plant): a fresh code per person,
    shown to the trainer once and read out or shown in a supervised room. Only the hash is stored."""
    s = get_settings()
    now = now or datetime.now(UTC)
    out: list[dict[str, Any]] = []
    for emp in employees:
        code = _new_otp(session, plant_id, emp, now, s)
        out.append(
            {
                "employee_id": emp.id,
                "emp_no": emp.emp_no,
                "name": emp.name,
                "code": code,
                "expires_at": now + timedelta(seconds=s.otp_ttl_s),
            }
        )
    return out


def _otp_hash(otp_id: uuid.UUID, code: str, s: Settings) -> str:
    return hmac.new(_secret(s).encode(), f"{otp_id}:{code}".encode(), hashlib.sha256).hexdigest()


def request_otp(session: Session, plant_id: uuid.UUID, emp_no: str, *, now: datetime | None = None) -> str | None:
    """POST /auth/employee-otps. Same 202 either way; returns the code (for delivery and tests) or None."""
    s = get_settings()
    now = now or datetime.now(UTC)
    key = f"otp-req:{plant_id}:{normalise_emp_no(emp_no)}"
    _guard(session, key, s.otp_max_requests, s.login_window_s)
    limiter.hit(session, key)
    emp = _employee(session, plant_id, emp_no)
    if emp is None:
        return None
    code = _new_otp(session, plant_id, emp, now, s)
    _deliver_otp(emp, code, s)
    return code


def _new_otp(session: Session, plant_id: uuid.UUID, emp: Employee, now: datetime, s: Settings) -> str:
    """A fresh 6-digit code for one person; any code still open for them stops working."""
    session.execute(
        update(EmployeeOtp).where(EmployeeOtp.employee_id == emp.id, EmployeeOtp.used_at.is_(None)).values(used_at=now)
    )
    code = f"{secrets.randbelow(1_000_000):06d}"
    otp_id = uuid.uuid4()
    session.add(
        EmployeeOtp(
            id=otp_id,
            plant_id=plant_id,
            employee_id=emp.id,
            code_hash=_otp_hash(otp_id, code, s),
            expires_at=now + timedelta(seconds=s.otp_ttl_s),
            attempts=0,
        )
    )
    session.flush()
    return code


def _deliver_otp(emp: Employee, code: str, s: Settings) -> None:
    # shortcut: no SMS / display channel exists yet (open question in the W2-1 report). Dev may log the code.
    if s.otp_delivery == "log" and s.environment == "dev":
        log.warning("dev only: sign-in code for %s is %s", emp.emp_no, code)


def issue_join_token(plant_id: uuid.UUID, session_id: uuid.UUID, *, now: datetime | None = None) -> str:
    """Short-lived QR join token for an exam session (W2-5 GET .../exam-sessions/{id}/join-code)."""
    s = get_settings()
    now = now or datetime.now(UTC)
    claims = {
        "typ": "join",
        "plant_id": str(plant_id),
        "sid": str(session_id),
        "iat": int(now.timestamp()),
        "exp": now + timedelta(minutes=s.jwt_join_ttl_min),
    }
    return jwt.encode(claims, _secret(s), algorithm=s.jwt_algorithm)


def verify_join_token(token: str, plant_id: uuid.UUID) -> uuid.UUID | None:
    """The exam session id in a valid join token for this plant, else None."""
    s = get_settings()
    try:
        claims = jwt.decode(token, _secret(s), algorithms=[s.jwt_algorithm], options={"require": ["exp", "sid"]})
        if claims.get("typ") != "join" or claims.get("plant_id") != str(plant_id):
            return None
        return uuid.UUID(str(claims["sid"]))
    except (jwt.PyJWTError, ValueError):
        return None


def test_code(session_id: uuid.UUID) -> str:
    """The 4-digit test code shown under the QR (same rule as the app's testCode())."""
    return f"{int(session_id.hex[-8:], 16) % 10000:04d}"


def _session_by_code(session: Session, plant_id: uuid.UUID, code: str, employee_id: uuid.UUID) -> uuid.UUID | None:
    """The open phone test with this 4-digit code. When two open tests share a code, the one with this person wins."""
    if not (len(code) == 4 and code.isdigit()):
        return None
    from app.modules.batches.models import BatchMember
    from app.modules.exam.models import ExamSession

    rows = session.scalars(
        select(ExamSession).where(
            ExamSession.plant_id == plant_id, ExamSession.status == "open", ExamSession.share_mode == "devices"
        )
    ).all()
    hits = [es for es in rows if test_code(es.id) == code]
    for es in hits:
        if es.batch_id is None or session.scalar(
            select(BatchMember.id).where(
                BatchMember.batch_id == es.batch_id,
                BatchMember.employee_id == employee_id,
                BatchMember.deleted_at.is_(None),
                BatchMember.moved_to_batch_id.is_(None),
            )
        ):
            return es.id
    return hits[0].id if hits else None


def employee_login(
    session: Session,
    plant_id: uuid.UUID,
    emp_no: str,
    *,
    otp: str | None = None,
    qr_token: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """POST /auth/employee-login with an OTP or a QR join token. 3 wrong tries: 429 (tablet sheet T2)."""
    s = get_settings()
    now = now or datetime.now(UTC)
    key = f"emp:{plant_id}:{normalise_emp_no(emp_no)}"
    _guard(session, key, s.otp_max_attempts, s.login_window_s)
    emp = _employee(session, plant_id, emp_no)
    session_id: uuid.UUID | None = None
    ok = False
    if emp is not None and qr_token:
        session_id = verify_join_token(qr_token, plant_id) or _session_by_code(session, plant_id, qr_token, emp.id)
        ok = session_id is not None
    elif emp is not None and otp:
        row = session.scalars(
            select(EmployeeOtp)
            .where(EmployeeOtp.employee_id == emp.id, EmployeeOtp.used_at.is_(None), EmployeeOtp.expires_at > now)
            .order_by(EmployeeOtp.created_at.desc())
            .limit(1)
            .with_for_update()
        ).first()
        if row is not None and row.attempts < s.otp_max_attempts:
            if hmac.compare_digest(row.code_hash, _otp_hash(row.id, otp, s)):
                row.used_at = now
                ok = True
            else:
                row.attempts += 1
                if row.attempts >= s.otp_max_attempts:
                    row.used_at = now
    if not ok or emp is None:
        limiter.hit(session, key)
        log.info("employee sign-in failed")
        raise CommitThenFail(ProblemError(401, "unauthorized", BAD_CODE, headers={"WWW-Authenticate": "Bearer"}))
    if session_id is not None:  # issue 42: a QR test is only for people in that batch
        from app.modules.batches.models import BatchMember
        from app.modules.exam.models import ExamSession

        es = session.get(ExamSession, session_id)
        if (
            es is not None
            and es.batch_id is not None
            and not session.scalar(
                select(BatchMember.id).where(
                    BatchMember.batch_id == es.batch_id,
                    BatchMember.employee_id == emp.id,
                    BatchMember.deleted_at.is_(None),
                    BatchMember.moved_to_batch_id.is_(None),
                )
            )
        ):
            raise ProblemError(403, "forbidden", f"Employee {emp.emp_no} is not in this batch. Ask the evaluator.")
        if es is not None and es.status != "open":
            raise ProblemError(409, "conflict", "This test is closed.")
    limiter.reset(session, key)
    access = encode_access(trainee_claims(emp, session_id), now, s)
    refresh = _new_refresh(session, Subject(plant_id, employee_id=emp.id), now)
    return _pair(access, refresh)


# ---------------------------------------------------------------- refresh and logout
def _revoke_family(session: Session, family_id: uuid.UUID, now: datetime) -> None:
    session.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )


def refresh(session: Session, token: str, *, now: datetime | None = None) -> dict[str, Any]:
    """POST /auth/refresh: rotate. Reuse of a spent token revokes the family and answers 401."""
    s = get_settings()
    now = now or datetime.now(UTC)
    unauthorized = ProblemError(401, "unauthorized", "Sign in again", headers={"WWW-Authenticate": "Bearer"})
    row = session.scalars(
        select(RefreshToken).where(RefreshToken.token_hash == _token_hash(token)).with_for_update()
    ).first()
    if row is None:
        raise unauthorized
    if row.used_at is not None or row.revoked_at is not None:
        log.warning("refresh token reuse detected family=%s", row.family_id)
        _revoke_family(session, row.family_id, now)
        raise CommitThenFail(unauthorized)
    if row.expires_at <= now:
        raise unauthorized
    claims: dict[str, Any] | None = None
    if row.user_id is not None:
        user = session.get(AppUser, row.user_id)
        if user is not None and user.deleted_at is None and user.is_active:
            claims = staff_claims(session, user)
    elif row.employee_id is not None:
        emp = session.get(Employee, row.employee_id)
        if emp is not None and emp.deleted_at is None:
            claims = trainee_claims(emp)
    if claims is None:
        _revoke_family(session, row.family_id, now)
        raise CommitThenFail(unauthorized)
    row.used_at = now
    new = _new_refresh(
        session,
        Subject(row.plant_id, user_id=row.user_id, employee_id=row.employee_id),
        now,
        family_id=row.family_id,
        expires_at=row.expires_at,
    )
    return _pair(encode_access(claims, now, s), new)


def logout(session: Session, user: CurrentUser, token: str, *, now: datetime | None = None) -> None:
    """POST /auth/logout: revoke the caller's refresh family. Someone else's or unknown token: no-op."""
    now = now or datetime.now(UTC)
    row = session.scalars(select(RefreshToken).where(RefreshToken.token_hash == _token_hash(token))).first()
    if row is None:
        return
    owner = row.user_id or row.employee_id
    if owner is not None and str(owner) == user.user_id:
        _revoke_family(session, row.family_id, now)


# ---------------------------------------------------------------- /me
FEATURES = {"ai": False}  # release 1 ships without AI


def _uuid(v: str) -> uuid.UUID:
    try:
        return uuid.UUID(v)
    except ValueError as exc:
        raise ProblemError(401, "unauthorized", "Sign in again") from exc


def _caps_of(session: Session, plant_id: uuid.UUID, codes: set[str]) -> set[str]:
    """Caps of these roles here. The full-access role (Central) also has every role switch on."""
    caps = caps_for(session, plant_id, codes)
    if CENTRAL in codes:
        from app.modules.org.functions import FUNCTIONS, SCREENS, SET_MARK, fn_cap, screen_cap

        caps |= {screen_cap(s) for s, _ in SCREENS} | {fn_cap(f.key) for f in FUNCTIONS} | {SET_MARK}
    return caps


def me(session: Session, user: CurrentUser) -> dict[str, Any]:
    """GET /me: the user, their shops with role codes and caps per shop, preferences and feature flags."""
    if TRAINEE in user.roles and not (user.roles - {TRAINEE}):
        emp = session.get(Employee, _uuid(user.user_id))
        if emp is None or emp.deleted_at is not None or str(emp.plant_id) != user.plant_id:
            raise ProblemError(401, "unauthorized", "Sign in again")
        return {
            "user": {
                "id": str(emp.id),
                "plant_id": str(emp.plant_id),
                "login": emp.emp_no,
                "name": emp.name,
                "title": "Trainee",
                "employee_id": str(emp.id),
            },
            "employee_id": str(emp.id),
            "plant_ids": [str(emp.plant_id)],
            "shops": [{"shop_id": str(emp.shop_id), "role_codes": [TRAINEE], "caps": []}],
            "preferences": {"current_shop_id": str(emp.shop_id), "ai_enabled": False},
            "features": dict(FEATURES),
            "station_codes": org.station_codes_of(session, emp.plant_id),
        }
    u = session.get(AppUser, _uuid(user.user_id))
    if u is None or u.deleted_at is not None or not u.is_active or str(u.plant_id) != user.plant_id:
        raise ProblemError(401, "unauthorized", "Sign in again")
    shops = shop_roles(session, u.plant_id, role_rows(session, u.id, u.plant_id))
    prefs = dict(u.preferences or {})
    current = prefs.get("current_shop_id")
    if current not in {str(k) for k in shops}:
        current = str(next(iter(shops))) if shops else None
    return {
        "user": {
            "id": str(u.id),
            "plant_id": str(u.plant_id),
            "login": u.login,
            "name": u.name,
            "title": u.title or "",
            "employee_id": str(u.employee_id) if u.employee_id else None,
        },
        "employee_id": str(u.employee_id) if u.employee_id else None,
        "plant_ids": [str(u.plant_id)],
        "shops": [
            {"shop_id": str(sid), "role_codes": sorted(codes), "caps": sorted(_caps_of(session, u.plant_id, codes))}
            for sid, codes in shops.items()
        ],
        "preferences": {"current_shop_id": current, "ai_enabled": bool(prefs.get("ai_enabled", False))},
        "features": dict(FEATURES),
        "station_codes": org.station_codes_of(session, u.plant_id),
        "full_access": any(CENTRAL in codes for codes in shops.values()),
    }


def update_me(
    session: Session, user: CurrentUser, *, current_shop_id: uuid.UUID | None, ai_enabled: bool | None
) -> dict[str, Any]:
    """PATCH /me. The shop must be one the user has a role in; the server never trusts it for access."""
    if not (user.roles - {TRAINEE}):
        raise ProblemError(403, "forbidden", "Trainee sign-ins have no saved preferences")
    u = session.get(AppUser, _uuid(user.user_id))
    if u is None or u.deleted_at is not None:
        raise ProblemError(401, "unauthorized", "Sign in again")
    prefs = dict(u.preferences or {})
    if current_shop_id is not None:
        shops = shop_roles(session, u.plant_id, role_rows(session, u.id, u.plant_id))
        shop = session.get(Shop, current_shop_id)
        if shop is None or shop.plant_id != u.plant_id or current_shop_id not in shops:
            raise ProblemError(
                422,
                "validation-failed",
                "You have no role in that shop",
                errors=[{"field": "current_shop_id", "message": "not one of your shops"}],
            )
        prefs["current_shop_id"] = str(current_shop_id)
    if ai_enabled is not None:
        prefs["ai_enabled"] = ai_enabled
    u.preferences = prefs
    session.flush()
    return me(session, user)
