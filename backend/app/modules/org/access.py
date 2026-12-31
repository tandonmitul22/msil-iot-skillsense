"""Who may do what, from the database (roles can change after a token was issued).

Rule (openapi.yaml): a role counts only in the shop it is held in, except central (everywhere) and plant-wide
roles (scope Plant or Enterprise: the whole plant). x-caps is checked on top of x-roles: some role the caller
holds in that shop must have the cap in role_permission. Central always passes.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant
from app.core.errors import ProblemError
from app.modules.org.models import AppUser, Role, RolePermission, Shop, UserRole

CENTRAL = "central"
TRAINEE = "self"
PLANT_WIDE_SCOPES = frozenset({"Enterprise", "Plant"})
ALL_CAPS = (
    "trainings",
    "sections",
    "pathway",
    "scope",
    "paper.classroom",
    "paper.ojt",
    "paper.l4",
    "paper.wis",
    "paper.refresher",
    "paper.msta",
    "workflows",
    "masters",
    "people",
)


def forbidden(detail: str = "not allowed") -> ProblemError:
    return ProblemError(403, "forbidden", detail)


def not_found(what: str) -> ProblemError:
    return ProblemError(404, "not-found", f"{what} not found in this plant")


def is_trainee(user: CurrentUser) -> bool:
    """A tablet token (role self only)."""
    return not (user.roles - {TRAINEE})


def plant_of(user: CurrentUser, plant_id: uuid.UUID) -> uuid.UUID:
    """check_plant for a uuid path parameter (routers call this first)."""
    check_plant(user, str(plant_id))
    return plant_id


def staff_plant(user: CurrentUser, plant_id: uuid.UUID) -> uuid.UUID:
    """x-roles '@any': any signed-in staff user of this plant (not a trainee token)."""
    plant_of(user, plant_id)
    if is_trainee(user):
        raise forbidden("staff only")
    return plant_id


def _user_uuid(user: CurrentUser) -> uuid.UUID | None:
    try:
        return uuid.UUID(user.user_id)
    except ValueError:
        return None


def role_rows(session: Session, user_id: uuid.UUID, plant_id: uuid.UUID) -> list[tuple[str, str, uuid.UUID]]:
    """(role code, role scope, shop id) for every live role assignment of an active user."""
    stmt = (
        select(Role.code, Role.scope, UserRole.shop_id)
        .join(UserRole, UserRole.role_id == Role.id)
        .join(AppUser, AppUser.id == UserRole.user_id)
        .where(
            UserRole.user_id == user_id,
            UserRole.plant_id == plant_id,
            UserRole.deleted_at.is_(None),
            Role.deleted_at.is_(None),
            AppUser.deleted_at.is_(None),
            AppUser.is_active.is_(True),
        )
    )
    return [(c, s, sh) for c, s, sh in session.execute(stmt).all()]


def roles_in(rows: Iterable[tuple[str, str, uuid.UUID]], shop_id: uuid.UUID | None) -> set[str]:
    """Role codes that count in `shop_id` (None = anywhere in the plant)."""
    out: set[str] = set()
    for code, scope, held_shop in rows:
        if shop_id is None or held_shop == shop_id or code == CENTRAL or scope in PLANT_WIDE_SCOPES:
            out.add(code)
    return out


def caps_for(session: Session, plant_id: uuid.UUID, codes: Iterable[str]) -> set[str]:
    codes = set(codes)
    if CENTRAL in codes:
        return set(ALL_CAPS)
    if not codes:
        return set()
    stmt = (
        select(RolePermission.cap)
        .join(Role, Role.id == RolePermission.role_id)
        .where(Role.plant_id == plant_id, Role.code.in_(codes), Role.deleted_at.is_(None))
    )
    return set(session.scalars(stmt).all())


def authorize(
    session: Session,
    user: CurrentUser,
    plant_id: uuid.UUID,
    *,
    roles: Iterable[str],
    cap: str | None = None,
    shop_id: uuid.UUID | None = None,
) -> set[str]:
    """403 unless the caller holds one of `roles` in `shop_id` (and a role with `cap` there). Returns held roles."""
    if user.plant_id != str(plant_id):
        raise forbidden("other plant")
    uid = _user_uuid(user)
    if uid is None or is_trainee(user):
        raise forbidden("staff only")
    held = roles_in(role_rows(session, uid, plant_id), shop_id)
    if CENTRAL in held:
        return held
    from app.core import fnstate

    st = fnstate.FN_STATE.get()
    if st is not None:  # a role-switch function: the switches decide, not the role list
        from app.modules.org.functions import BY_KEY
        from app.modules.org.gate import blocked_text, check_shop

        if not st[1]:
            raise ProblemError(403, "forbidden", blocked_text(BY_KEY[st[0]]))
        if not held:
            raise forbidden("you have no role in this shop")
        check_shop(session, user.user_id, plant_id, shop_id)
        return held
    if not held & set(roles):
        raise forbidden("role not allowed here")
    if cap is not None and cap not in caps_for(session, plant_id, held):
        raise forbidden(f"needs the {cap} permission")
    return held


def get_shop(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> Shop:
    shop = session.get(Shop, shop_id)
    if shop is None or shop.plant_id != plant_id:
        raise not_found("shop")
    return shop


def shop_roles(
    session: Session, plant_id: uuid.UUID, rows: Iterable[tuple[str, str, uuid.UUID]]
) -> dict[uuid.UUID, set[str]]:
    """Shop id -> role codes that count there, for every shop of the plant where the user has a role."""
    rows = list(rows)
    out: dict[uuid.UUID, set[str]] = {}
    shop_ids = session.scalars(select(Shop.id).where(Shop.plant_id == plant_id).order_by(Shop.code)).all()
    for sid in shop_ids:
        codes = roles_in(rows, sid)
        if codes:
            out[sid] = codes
    return out
