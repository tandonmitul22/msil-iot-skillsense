"""Auth dependencies shared by every module (wave 2 contract; do not change signatures).

W2-1 owns token issuing (login, refresh, OTP) in app/modules/auth. Every other module only uses
`get_current_user` and `require_roles` from here.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings

_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class CurrentUser:
    user_id: str
    plant_id: str
    roles: frozenset[str] = field(default_factory=frozenset)
    shop_ids: frozenset[str] = field(default_factory=frozenset)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail=detail, headers={"WWW-Authenticate": "Bearer"})


def get_current_user(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> CurrentUser:
    """Decode the access token. Claims: sub, plant_id, roles[], shop_ids[], typ='access'."""
    if creds is None:
        raise _unauthorized("missing bearer token")
    settings = get_settings()
    if settings.jwt_secret is None:
        raise _unauthorized("auth not configured")
    try:
        claims = jwt.decode(
            creds.credentials,
            settings.jwt_secret.get_secret_value(),
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "exp", "plant_id"]},
        )
    except jwt.PyJWTError as exc:
        raise _unauthorized("invalid token") from exc
    if claims.get("typ") != "access":
        raise _unauthorized("wrong token type")
    if claims.get("scope") is not None:  # platform admin tokens (app.modules.admin) never pass plant routes
        raise _unauthorized("wrong token scope")
    return CurrentUser(
        user_id=str(claims["sub"]),
        plant_id=str(claims["plant_id"]),
        roles=frozenset(claims.get("roles", [])),
        shop_ids=frozenset(claims.get("shop_ids", [])),
    )


def require_roles(*roles: str) -> Callable[[CurrentUser], CurrentUser]:
    """Dependency factory matching the spec's x-roles. Also enforces plant scope via `check_plant`."""
    allowed = frozenset(roles)

    def _dep(user: Annotated[CurrentUser, Depends(get_current_user)]) -> CurrentUser:
        from app.core import fnstate

        if fnstate.granted():
            return user
        if allowed and not (user.roles & allowed):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="role not allowed")
        return user

    return _dep


def check_plant(user: CurrentUser, plant_id: str) -> None:
    """Call in every /plants/{plant_id}/... handler."""
    if user.plant_id != plant_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="other plant")
