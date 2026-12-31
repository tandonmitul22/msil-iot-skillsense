"""Role switches: one check in front of every plant route (added to all routers in app.modules).

For a route that is a switch function (org/functions.py), find the caller's roles that count here and
say whether any of them has the function and its screen on. Off: 403 with plain words (or, for a function
the named evaluator may still do, leave the 403 to the service). On: the old role-code checks step aside.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.fnstate import FN_STATE
from app.modules.org.functions import BY_OP, SCREEN_LABEL, SET_MARK, Function, allowed

_OPS: dict[int, str] = {}


def _op_of(request: Request) -> str | None:
    route = request.scope.get("route")
    if route is not None and getattr(route, "endpoint", None) is not None:
        return getattr(route, "operation_id", None) or getattr(route, "name", None)
    endpoint = request.scope.get("endpoint")
    if endpoint is None:
        return None
    if not _OPS:  # walk each module's own router (the app may hold included routers, not flat routes)
        import importlib
        import pkgutil

        import app.modules as mods

        for info in pkgutil.iter_modules(mods.__path__):
            r = getattr(importlib.import_module(f"app.modules.{info.name}"), "router", None)
            for rt in getattr(r, "routes", []):
                ep = getattr(rt, "endpoint", None)
                if ep is not None:
                    _OPS[id(ep)] = getattr(rt, "operation_id", None) or getattr(rt, "name", "")
    return _OPS.get(id(endpoint))


def blocked_text(f: Function) -> str:
    where = f"{SCREEN_LABEL[f.screen]}: {f.label}" if f.screen else f.label
    return f"Your role can't do this ({where}). An admin can switch it on in Roles."


def caps_here(
    session: Session, user_id: uuid.UUID, plant_id: uuid.UUID, shop_id: uuid.UUID | None
) -> tuple[set[str], set[str]]:
    """(role codes that count in shop_id, their caps). Central gets every cap."""
    from app.modules.org.access import CENTRAL, caps_for, role_rows, roles_in

    held = roles_in(role_rows(session, user_id, plant_id), shop_id)
    return held, (set() if CENTRAL in held else caps_for(session, plant_id, held))


def _uuid(v: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v))
    except (TypeError, ValueError):
        return None


# A trainee token (roles ['self'] only) reaches the test routes and nothing else of the plant (issue 4).
# Routes of these modules check per route who may act (a trainee only their own attempt or check-in).
TRAINEE_MODULES = ("app.modules.exam",)
# Own-record reads check "only themself" in the route (people router).
TRAINEE_OPS = frozenset({"getPaperMedia", "getEmployee", "getEmployeeProfile", "getEmployeePhoto"})


def _endpoint_of(request: Request) -> Any:
    route = request.scope.get("route")
    return getattr(route, "endpoint", None) or request.scope.get("endpoint")


def _trainee_gate(request: Request) -> None:
    """403 for a trainee-only token on any plant route outside the test routes."""
    if "plant_id" not in request.path_params:
        return
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return
    try:
        user = get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=auth[7:].strip()))
    except HTTPException:
        return  # the route answers 401
    from app.modules.org.access import TRAINEE

    if TRAINEE not in user.roles or user.roles - {TRAINEE}:
        return
    ep = _endpoint_of(request)
    module = getattr(ep, "__module__", "") or ""
    if module.startswith(TRAINEE_MODULES) or (_op_of(request) or "") in TRAINEE_OPS:
        return
    raise ProblemError(403, "forbidden", "Staff only. Open the test link from the QR code.")


async def function_gate(request: Request, session: Annotated[Session, Depends(get_session)]) -> None:
    # async on purpose: a value set here is seen by the later (threadpool) dependencies and the route.
    FN_STATE.set(None)
    from app.core.fnstate import SEES_KEY

    SEES_KEY.set(False)
    _trainee_gate(request)
    f = BY_OP.get(_op_of(request) or "")
    keyed = any(k in request.url.path for k in ("/papers", "/paper-", "/assessment", "/exam-", "/batches"))
    if f is None and not keyed:
        return
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return
    try:
        user = get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=auth[7:].strip()))
    except HTTPException:
        return  # the route itself answers 401
    pid, uid = _uuid(request.path_params.get("plant_id")), _uuid(user.user_id)
    if pid is None or uid is None or user.plant_id != str(pid):
        return  # the route answers (other plant, trainee token)
    from app.modules.org.access import CENTRAL

    held, caps = caps_here(session, uid, pid, _uuid(request.path_params.get("shop_id")))
    SEES_KEY.set(
        CENTRAL in held or bool(caps & {"scr:papers", "fn:papers.write", "fn:papers.open", "fn:evaluator.scores"})
    )
    if f is None:
        return
    if CENTRAL not in held and SET_MARK not in caps:
        return  # roles not set up with switches yet: the old role-code rules apply
    ok = CENTRAL in held or allowed(caps, f)
    FN_STATE.set((f.key, ok))
    if not ok and not f.defer:
        raise ProblemError(403, "forbidden", blocked_text(f))


def check_shop(session: Session, user_id: str, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> None:
    """When the gate said yes plant-wide, the function must also be on for a role held in this shop."""
    st = FN_STATE.get()
    if st is None or not st[1] or shop_id is None:
        return
    from app.modules.org.access import CENTRAL
    from app.modules.org.functions import BY_KEY

    uid = _uuid(user_id)
    if uid is None:
        return
    held, caps = caps_here(session, uid, plant_id, shop_id)
    f = BY_KEY[st[0]]
    if CENTRAL not in held and SET_MARK in caps and not allowed(caps, f):
        raise ProblemError(403, "forbidden", blocked_text(f))
