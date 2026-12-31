"""Org rules: plants, shops, roles and permissions, users and who holds which role where (store/roster.ts,
store/masters.ts). No FastAPI imports."""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Select, delete, exists, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ProblemError
from app.modules.org.access import CENTRAL, TRAINEE, get_shop, not_found
from app.modules.org.models import AppUser, Plant, Role, RolePermission, Shop, UserRole

SYSTEM_ROLES = frozenset({CENTRAL, TRAINEE})
SHOP_SCOPE = "Shop"


def _now() -> datetime:
    return datetime.now(UTC)


# ---------------------------------------------------------------- plants and shops
def station_codes(plant: Plant) -> dict[str, str]:
    """Training codes the Stations rules use in this plant: the plant row (developer admin page, 0011), else the
    settings default (SKILLSENSE_STATIONS_MARU_CODE / SKILLSENSE_STATIONS_OJT_CODE)."""
    s = get_settings()
    return {
        "maru_code": plant.station_maru_code or s.stations_maru_code,
        "ojt_code": plant.station_ojt_code or s.stations_ojt_code,
    }


def station_codes_of(session: Session, plant_id: uuid.UUID) -> dict[str, str]:
    plant = session.get(Plant, plant_id)
    if plant is None:
        raise not_found("plant")
    return station_codes(plant)


def plants_query(plant_id: uuid.UUID) -> Select[Plant]:
    """A token is for one plant, so the list holds that plant."""
    return select(Plant).where(Plant.id == plant_id)


def shops_query(plant_id: uuid.UUID) -> Select[Shop]:
    return select(Shop).where(Shop.plant_id == plant_id)


# ---------------------------------------------------------------- roles
def roles_query(plant_id: uuid.UUID) -> Select[Role]:
    return select(Role).where(Role.plant_id == plant_id, Role.deleted_at.is_(None))


def caps_by_role(session: Session, role_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, list[str]]:
    ids = list(role_ids)
    out: dict[uuid.UUID, list[str]] = {i: [] for i in ids}
    if ids:
        rows = session.execute(
            select(RolePermission.role_id, RolePermission.cap)
            .where(RolePermission.role_id.in_(ids))
            .order_by(RolePermission.cap)
        )
        for rid, cap in rows:
            out[rid].append(cap)
    return out


def role_out(role: Role, caps: list[str]) -> dict[str, Any]:
    return {
        "id": role.id,
        "plant_id": role.plant_id,
        "code": role.code,
        "name": role.name,
        "scope": role.scope,
        "caps": caps,
        "created_at": role.created_at,
        "updated_at": role.updated_at,
        "created_by": role.created_by,
    }


def get_role(session: Session, plant_id: uuid.UUID, role_id: uuid.UUID) -> Role:
    role = session.get(Role, role_id)
    if role is None or role.plant_id != plant_id or role.deleted_at is not None:
        raise not_found("role")
    return role


def slug_code(name: str, taken: set[str]) -> str:
    """A role code from a name: 'Line incharge' -> 'line_incharge' (unique, matches ^[a-z][a-z0-9_]{1,31}$)."""
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    if not base or not base[0].isalpha():
        base = "r_" + base
    base = base[:28].rstrip("_")
    if len(base) < 2:
        base = (base + "_r")[:2]
    code, n = base, 2
    while code in taken:
        code = f"{base}_{n}"
        n += 1
    return code


def create_role(
    session: Session, plant_id: uuid.UUID, by: uuid.UUID, *, code: str | None, name: str, scope: str
) -> Role:
    taken = set(session.scalars(select(Role.code).where(Role.plant_id == plant_id, Role.deleted_at.is_(None))).all())
    if code is None:
        code = slug_code(name, taken)
    elif code in taken:
        raise ProblemError(409, "conflict", f"role code {code} already exists")
    role = Role(id=uuid.uuid4(), plant_id=plant_id, code=code, name=name, scope=scope, created_by=by)
    session.add(role)
    session.flush()
    return role


def update_role(
    session: Session, plant_id: uuid.UUID, role_id: uuid.UUID, *, name: str | None, scope: str | None
) -> Role:
    role = get_role(session, plant_id, role_id)
    if scope is not None and scope != role.scope and role.code in SYSTEM_ROLES:
        raise ProblemError(409, "conflict", f"the scope of {role.code} is fixed")
    if name is not None:
        role.name = name
    if scope is not None:
        role.scope = scope
    session.flush()
    return role


def delete_role(session: Session, plant_id: uuid.UUID, role_id: uuid.UUID, by: uuid.UUID) -> None:
    """Retire a role. 409 in-use while someone holds it; central and self cannot be retired."""
    role = get_role(session, plant_id, role_id)
    if role.code in SYSTEM_ROLES:
        raise ProblemError(409, "conflict", f"{role.code} is a system role")
    held = session.scalar(select(exists().where(UserRole.role_id == role.id, UserRole.deleted_at.is_(None))))
    if held:
        raise ProblemError(409, "in-use", "People still hold this role; remove them first")
    role.deleted_at, role.deleted_by = _now(), by
    session.flush()


def set_role_caps(
    session: Session, plant_id: uuid.UUID, role_id: uuid.UUID, caps: Iterable[str], by: uuid.UUID
) -> Role:
    """Replace the caps of one role (the Masters screen toggles one cap of one role per call)."""
    role = get_role(session, plant_id, role_id)
    wanted = set(caps)
    session.execute(delete(RolePermission).where(RolePermission.role_id == role.id, RolePermission.cap.not_in(wanted)))
    have = set(session.scalars(select(RolePermission.cap).where(RolePermission.role_id == role.id)).all())
    for cap in sorted(wanted - have):
        session.add(RolePermission(id=uuid.uuid4(), plant_id=plant_id, role_id=role.id, cap=cap, created_by=by))
    session.flush()
    return role


# ---------------------------------------------------------------- users and roster
def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def users_query(
    plant_id: uuid.UUID, *, role_id: uuid.UUID | None, shop_id: uuid.UUID | None, q: str | None
) -> Select[AppUser]:
    stmt = select(AppUser).where(AppUser.plant_id == plant_id, AppUser.deleted_at.is_(None))
    if role_id is not None or shop_id is not None:
        held = select(UserRole.id).where(UserRole.user_id == AppUser.id, UserRole.deleted_at.is_(None))
        if role_id is not None:
            held = held.where(UserRole.role_id == role_id)
        if shop_id is not None:
            held = held.where(UserRole.shop_id == shop_id)
        stmt = stmt.where(held.exists())
    if q:
        stmt = stmt.where(func.lower(AppUser.name).like(_like(q.lower()), escape="\\"))
    return stmt


def user_roles_query(
    plant_id: uuid.UUID, *, shop_id: uuid.UUID | None, role_id: uuid.UUID | None, user_id: uuid.UUID | None
) -> Select[UserRole]:
    stmt = select(UserRole).where(UserRole.plant_id == plant_id, UserRole.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where(UserRole.shop_id == shop_id)
    if role_id is not None:
        stmt = stmt.where(UserRole.role_id == role_id)
    if user_id is not None:
        stmt = stmt.where(UserRole.user_id == user_id)
    return stmt


def can_edit_holders(held_in_shop: set[str], role_code: str, role_scope: str) -> bool:
    """roster.ts canEditHolders: central and plant control change any role; a shop admin changes only Shop-scope
    roles in their own shop, never the shop admin role itself. A role set up with switches: the "Give roles to
    people" switch decides (org/gate.py), except that only the central team gives the full-access role."""
    from app.core import fnstate

    if fnstate.granted():
        return role_code != CENTRAL or CENTRAL in held_in_shop
    if CENTRAL in held_in_shop or "pctl" in held_in_shop:
        return True
    return "sadmin" in held_in_shop and role_scope == SHOP_SCOPE and role_code != "sadmin"


def add_user_role(
    session: Session,
    plant_id: uuid.UUID,
    by: uuid.UUID,
    held_in_shop: set[str],
    *,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
    shop_id: uuid.UUID | None,
) -> UserRole:
    if shop_id is None:
        # user_role.shop_id is NOT NULL in 0001_initial: plant roles are held per shop, as in the prototype.
        raise ProblemError(
            422, "validation-failed", "shop_id is required", errors=[{"field": "shop_id", "message": "required"}]
        )
    get_shop(session, plant_id, shop_id)
    role = get_role(session, plant_id, role_id)
    user = session.get(AppUser, user_id)
    if user is None or user.plant_id != plant_id or user.deleted_at is not None:
        raise not_found("user")
    if role.code == TRAINEE:
        raise ProblemError(422, "validation-failed", "The trainee role comes with a tablet sign-in, not the roster")
    if not can_edit_holders(held_in_shop, role.code, role.scope):
        raise ProblemError(
            403, "forbidden", "Your role can't give this role to people. An admin can switch it on in Roles."
        )
    dup = session.scalar(
        select(
            exists().where(
                UserRole.user_id == user_id,
                UserRole.role_id == role_id,
                UserRole.shop_id == shop_id,
                UserRole.deleted_at.is_(None),
            )
        )
    )
    if dup:
        raise ProblemError(409, "conflict", "This person already holds this role in this shop")
    ur = UserRole(id=uuid.uuid4(), plant_id=plant_id, user_id=user_id, role_id=role_id, shop_id=shop_id, created_by=by)
    session.add(ur)
    session.flush()
    return ur


def get_user_role(session: Session, plant_id: uuid.UUID, user_role_id: uuid.UUID) -> UserRole:
    ur = session.get(UserRole, user_role_id)
    if ur is None or ur.plant_id != plant_id or ur.deleted_at is not None:
        raise not_found("role assignment")
    return ur


def remove_user_role(
    session: Session, plant_id: uuid.UUID, ur: UserRole, by: uuid.UUID, held_in_shop: set[str]
) -> None:
    role = session.get(Role, ur.role_id)
    if role is None:
        raise not_found("role")
    if not can_edit_holders(held_in_shop, role.code, role.scope):
        raise ProblemError(
            403, "forbidden", "Your role can't give this role to people. An admin can switch it on in Roles."
        )
    ur.deleted_at, ur.deleted_by = _now(), by
    session.flush()
