"""/auth and /me endpoints (docs/api/openapi.yaml tags Auth, Me)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.db import get_session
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


def _committing[T](session: Session, fn: Callable[[], T]) -> T:
    """Run fn; on CommitThenFail keep its writes (revoked family, OTP attempts), then answer with the problem."""
    try:
        return fn()
    except service.CommitThenFail as exc:
        session.commit()
        raise exc.problem from None


@router.post("/auth/login", tags=["Auth"], response_model=TokenPair, operation_id="login")
def login(body: LoginRequest, session: DB) -> dict[str, Any]:
    return service.login(session, body.login, body.password)


@router.post(
    "/auth/employee-otps",
    tags=["Auth"],
    status_code=status.HTTP_202_ACCEPTED,
    response_class=Response,
    operation_id="requestEmployeeOtp",
)
def request_employee_otp(body: EmployeeOtpRequest, session: DB) -> Response:
    service.request_otp(session, body.plant_id, body.emp_no)
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post("/auth/employee-login", tags=["Auth"], response_model=TokenPair, operation_id="employeeLogin")
def employee_login(body: EmployeeLoginRequest, session: DB) -> dict[str, Any]:
    return _committing(
        session,
        lambda: service.employee_login(session, body.plant_id, body.emp_no, otp=body.otp, qr_token=body.qr_token),
    )


@router.post("/auth/refresh", tags=["Auth"], response_model=TokenPair, operation_id="refreshToken")
def refresh_token(body: RefreshRequest, session: DB) -> dict[str, Any]:
    return _committing(session, lambda: service.refresh(session, body.refresh_token))


@router.post(
    "/auth/logout",
    tags=["Auth"],
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="logout",
)
def logout(body: RefreshRequest, session: DB, user: User) -> Response:
    service.logout(session, user, body.refresh_token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", tags=["Me"], response_model=Me, operation_id="getMe")
def get_me(session: DB, user: User) -> dict[str, Any]:
    return service.me(session, user)


@router.patch("/me", tags=["Me"], response_model=Me, operation_id="updateMe")
def update_me(body: MePatch, session: DB, user: User) -> dict[str, Any]:
    return service.update_me(session, user, current_shop_id=body.current_shop_id, ai_enabled=body.ai_enabled)
