"""/auth and /me endpoints (docs/api/openapi.yaml tags Auth, Me)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Cookie, Depends, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.auth import service
from app.modules.auth.schemas import (
    EmployeeLoginRequest,
    EmployeeOtpRequest,
    LoginRequest,
    Me,
    MePatch,
    RefreshRequest,
    TokenPair,
)

router = APIRouter()
DB = Annotated[Session, Depends(get_session)]
User = Annotated[CurrentUser, Depends(get_current_user)]
COOKIE_PATH = "/api/v1/auth"
REFRESH_COOKIE = "ss_refresh"
RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_COOKIE, max_length=512)]


def _committing[T](session: Session, fn: Callable[[], T]) -> T:
    """Run fn; on CommitThenFail keep its writes (revoked family, OTP attempts), then answer with the problem."""
    try:
        return fn()
    except service.CommitThenFail as exc:
        session.commit()
        raise exc.problem from None


def _with_cookie(response: Response, pair: dict[str, Any]) -> dict[str, Any]:
    """The refresh token travels only in an httpOnly, SameSite=Strict cookie scoped to /api/v1/auth; the body
    keeps the access token (held in memory by the web client)."""
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        str(pair["refresh_token"]),
        max_age=s.jwt_refresh_ttl_h * 3600,
        path=COOKIE_PATH,
        secure=s.refresh_cookie_secure,
        httponly=True,
        samesite="strict",
    )
    return {k: v for k, v in pair.items() if k != "refresh_token"}


@router.post(
    "/auth/login", tags=["Auth"], response_model=TokenPair, response_model_exclude_none=True, operation_id="login"
)
def login(body: LoginRequest, session: DB, response: Response) -> dict[str, Any]:
    pair = _committing(session, lambda: service.login(session, body.login, body.password))
    return _with_cookie(response, pair)


@router.post(
    "/auth/employee-otps",
    tags=["Auth"],
    status_code=status.HTTP_202_ACCEPTED,
    response_class=Response,
    operation_id="requestEmployeeOtp",
)
def request_employee_otp(body: EmployeeOtpRequest, session: DB) -> Response:
    plant_id = body.plant_id or service.install_plant_id(session)
    service.request_otp(session, plant_id, body.emp_no)
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post(
    "/auth/employee-login",
    tags=["Auth"],
    response_model=TokenPair,
    response_model_exclude_none=True,
    operation_id="employeeLogin",
)
def employee_login(body: EmployeeLoginRequest, session: DB, response: Response) -> dict[str, Any]:
    plant_id = body.plant_id or service.install_plant_id(session)
    pair = _committing(
        session,
        lambda: service.employee_login(session, plant_id, body.emp_no, otp=body.otp, qr_token=body.qr_token),
    )
    return _with_cookie(response, pair)


@router.post(
    "/auth/refresh",
    tags=["Auth"],
    response_model=TokenPair,
    response_model_exclude_none=True,
    operation_id="refreshToken",
)
def refresh_token(
    session: DB, response: Response, cookie: RefreshCookie = None, body: RefreshRequest | None = None
) -> dict[str, Any]:
    """The refresh token comes from the httpOnly cookie (browsers) or the body (scripts, older clients)."""
    token = (body.refresh_token if body else None) or cookie
    if not token:
        raise ProblemError(401, "unauthorized", "Sign in again", headers={"WWW-Authenticate": "Bearer"})
    pair = _committing(session, lambda: service.refresh(session, token))
    return _with_cookie(response, pair)


@router.post(
    "/auth/logout",
    tags=["Auth"],
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="logout",
)
def logout(session: DB, user: User, cookie: RefreshCookie = None, body: RefreshRequest | None = None) -> Response:
    token = (body.refresh_token if body else None) or cookie
    if token:
        service.logout(session, user, token)
    out = Response(status_code=status.HTTP_204_NO_CONTENT)
    s = get_settings()
    out.delete_cookie(
        REFRESH_COOKIE, path=COOKIE_PATH, secure=s.refresh_cookie_secure, httponly=True, samesite="strict"
    )
    return out


@router.get("/me", tags=["Me"], response_model=Me, operation_id="getMe")
def get_me(session: DB, user: User) -> dict[str, Any]:
    return service.me(session, user)


@router.patch("/me", tags=["Me"], response_model=Me, operation_id="updateMe")
def update_me(body: MePatch, session: DB, user: User) -> dict[str, Any]:
    return service.update_me(session, user, current_shop_id=body.current_shop_id, ai_enabled=body.ai_enabled)
