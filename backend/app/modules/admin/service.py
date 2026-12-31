"""Developer admin rules (wave 4): plants, shops, staff sign-in accounts, HR CSV load, station files, catalogue.

No FastAPI imports. Every write is logged to `activity` with admin_id and no plant or shop (0008), so admin rows
never show in a plant's feed and never block a delete. Deletes answer 409 with the tables that still point at
the row (read from the foreign keys in pg_catalog, so a table added later is covered too).
"""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import Iterable, Mapping
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import sqlalchemy as sa
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ProblemError
from app.jobs import hr_iot, hr_sync
from app.modules.admin.auth import CurrentAdmin
from app.modules.auth import service as staff_auth
from app.modules.auth.models import RefreshToken
from app.modules.masters.models import CatalogueTraining
from app.modules.org import service as org_service
from app.modules.org.functions import FUNCTIONS, SCREENS, SET_MARK, fn_cap, is_switch, screen_cap
from app.modules.org.models import AppUser, Plant, Role, RolePermission, Shop, UserRole
from app.modules.people.models import Employee
from app.modules.people.service import normalise_emp_no
from app.modules.stations import service as stations
from app.modules.stations.xlsx import Row

PLANT_WIDE = frozenset({"Plant", "Enterprise"})
TRAINEE = "self"
TRAINEE_CODE = TRAINEE
slug_code = org_service.slug_code

# A new plant starts with no roles: the admin makes them on the Roles screen. Only the hidden trainee role
# (code "self", used by tablet sign-in) is made, because the app needs it.
DEFAULT_ROLES: tuple[tuple[str, str, str], ...] = (("self", "Trainee (self)", "Trainee"),)

activity_t = sa.table(
    "activity",
    sa.column("id"),
    sa.column("plant_id"),
    sa.column("shop_id"),
    sa.column("admin_id"),
    sa.column("by_name"),
    sa.column("verb"),
    sa.column("what"),
    sa.column("link_to"),
)


def not_found(what: str) -> ProblemError:
    return ProblemError(404, "not-found", f"{what} not found")


def conflict(detail: str) -> ProblemError:
    return ProblemError(409, "conflict", detail)


def invalid(field: str, message: str) -> ProblemError:
    return ProblemError(422, "validation-failed", message, errors=[{"field": field, "message": message}])


def log_admin(session: Session, admin: CurrentAdmin, verb: str, what: str, link: str | None = None) -> None:
    """One activity row per admin write (who = the admin, what = the text)."""
    session.execute(
        sa.insert(activity_t).values(
            id=uuid.uuid4(),
            plant_id=None,
            shop_id=None,
            admin_id=admin.id,
            by_name=f"{admin.name} (platform admin)",
            verb=verb,
            what=what,
            link_to=link,
        )
    )


# ---------------------------------------------------------------- references (409 on delete)
_FK_SQL = sa.text(
    """
    SELECT cl.relname AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f' AND c.confrelid = CAST(:target AS regclass) AND n.nspname = current_schema()
    ORDER BY cl.relname, a.attname
    """
)


_SOFT_SQL = sa.text(
    "SELECT table_name FROM information_schema.columns"
    " WHERE table_schema = current_schema() AND column_name = 'deleted_at'"
)
LOG_TABLES = frozenset({"activity", "refresh_token"})  # a log or old sign-in session never blocks a delete (gap 3)


def _soft_tables(session: Session) -> set[str]:
    return {r[0] for r in session.execute(_SOFT_SQL).all()}


def references(session: Session, table: str, row_id: uuid.UUID, *, ignore: Iterable[str] = ()) -> dict[str, int]:
    """Table -> number of LIVE rows whose foreign key points at `table`.id = row_id (tables in `ignore` left out).
    Log rows (activity) and soft-deleted rows (deleted_at set) do not count (gaps 3, 4)."""
    skip = set(ignore) | LOG_TABLES
    soft = _soft_tables(session)
    quote = session.get_bind().dialect.identifier_preparer.quote
    out: dict[str, int] = {}
    for tbl, col in session.execute(_FK_SQL, {"target": table}).all():
        if tbl in skip:
            continue
        live = " AND deleted_at IS NULL" if tbl in soft else ""
        sql = sa.text(f"SELECT count(*) FROM {quote(tbl)} WHERE {quote(col)} = :id{live}")  # noqa: S608 - names from pg_catalog, quoted
        n = int(session.execute(sql, {"id": row_id}).scalar_one())
        if n:
            out[tbl] = out.get(tbl, 0) + n
    return out


def clear_dead_refs(session: Session, table: str, row_id: uuid.UUID, *, ignore: Iterable[str] = ()) -> None:
    """Before a hard delete: unlink log rows (their text keeps the name) and remove soft-deleted rows that still
    point at the row, so the RESTRICT keys let it go. A few passes, because removed rows can point at each other."""
    skip = set(ignore)
    soft = _soft_tables(session)
    quote = session.get_bind().dialect.identifier_preparer.quote
    pending = [(t, c) for t, c in session.execute(_FK_SQL, {"target": table}).all() if t not in skip]
    for _ in range(4):
        left = []
        for tbl, col in pending:
            if tbl in LOG_TABLES:
                # ck_activity_owner (0008) needs plant and shop on staff rows, so they cannot be unlinked: the feed
                # of a deleted shop or plant goes with it. The admin's own "deleted ..." line stays.
                sql = f"DELETE FROM {quote(tbl)} WHERE {quote(col)} = :id"  # noqa: S608
            elif tbl in soft:
                sql = f"DELETE FROM {quote(tbl)} WHERE {quote(col)} = :id AND deleted_at IS NOT NULL"  # noqa: S608
            else:
                continue
            try:
                with session.begin_nested():
                    session.execute(sa.text(sql), {"id": row_id})
            except sa.exc.IntegrityError:
                left.append((tbl, col))
        if not left:
            return
        pending = left
    raise ProblemError(409, "in-use", "Old removed records still point at this. It cannot be deleted.")


# Plain words for the 409 message (gap 5): table -> (what it is, where to fix it). Never show table names.
_PLAIN: dict[str, tuple[str, str]] = {
    "app_user": ("sign-in user", "Delete them on the Users tab first."),
    "user_role": ("person with a role", "Remove their roles on the Users tab first."),
    "employee": ("employee", "Remove them in People first."),
    "shop": ("shop", "Delete the shops on the Shops tab first."),
    "training": ("training", "Delete the trainings in Trainings first."),
    "pathway": ("pathway", "Delete the pathways in Pathways first."),
    "pathway_group": ("pathway group", "Delete the groups in Pathways first."),
    "batch": ("batch", "Cancel or delete the batches first."),
    "batch_member": ("batch place", "Remove the people from their batches first."),
    "workflow": ("workflow", "Delete the workflows in Workflows first."),
    "catalogue_training": ("catalogue training", "Delete them on the Catalogue tab first."),
    "category": ("category", "Delete the categories in Masters first."),
    "station": ("station", "Remove the stations in Stations first."),
    "result": ("result", "Results are kept for ever, so this cannot be deleted."),
}


def _in_use(what: str, refs: Mapping[str, int]) -> ProblemError:
    parts: list[str] = []
    fixes: list[str] = []
    other = 0
    for t, n in sorted(refs.items()):
        if t in _PLAIN:
            noun, fix = _PLAIN[t]
            parts.append(f"{n} {noun}{'' if n == 1 else 's'}")
            if fix not in fixes:
                fixes.append(fix)
        else:
            other += n
    if other:
        parts.append(f"{other} other record{'' if other == 1 else 's'} (trainings, papers or results)")
        fixes.append("Remove what uses it in the plant's own screens first.")
    return ProblemError(409, "in-use", f"{what} still has {', '.join(parts)}. {' '.join(fixes)}")


# ---------------------------------------------------------------- plants
def plants_query() -> sa.Select[Plant]:
    return select(Plant).order_by(Plant.code)


def get_plant(session: Session, plant_id: uuid.UUID) -> Plant:
    plant = session.get(Plant, plant_id)
    if plant is None:
        raise not_found("plant")
    return plant


def _plant_code_free(session: Session, code: str, but: uuid.UUID | None = None) -> None:
    stmt = select(Plant.id).where(func.lower(Plant.code) == code.lower())
    if but is not None:
        stmt = stmt.where(Plant.id != but)
    if session.scalars(stmt).first() is not None:
        raise conflict(f"plant code {code} is taken")


def seed_roles(session: Session, plant_id: uuid.UUID) -> int:
    """The standard role master for a new plant (only when it has no roles). Returns roles added."""
    if session.scalars(select(Role.id).where(Role.plant_id == plant_id).limit(1)).first() is not None:
        return 0
    for code, name, scope in DEFAULT_ROLES:
        rid = uuid.uuid4()
        session.add(Role(id=rid, plant_id=plant_id, code=code, name=name, scope=scope))
        session.flush()
    session.flush()
    return len(DEFAULT_ROLES)


# ---------------------------------------------------------------- roles (admin Roles screen)
def _role_or_404(session: Session, plant_id: uuid.UUID, role_id: uuid.UUID) -> Role:
    role = session.get(Role, role_id)
    if role is None or role.plant_id != plant_id or role.deleted_at is not None or role.code == TRAINEE_CODE:
        raise ProblemError(404, "not-found", "role not found in this plant")
    return role


def roles_out(session: Session, plant_id: uuid.UUID) -> list[dict[str, Any]]:
    roles = list(
        session.scalars(
            select(Role)
            .where(Role.plant_id == plant_id, Role.deleted_at.is_(None), Role.code != TRAINEE_CODE)
            .order_by(Role.name)
        )
    )
    ids = [r.id for r in roles]
    caps: dict[uuid.UUID, list[str]] = {i: [] for i in ids}
    people: dict[uuid.UUID, int] = {}
    if ids:
        for rid, cap in session.execute(
            select(RolePermission.role_id, RolePermission.cap).where(RolePermission.role_id.in_(ids))
        ):
            if is_switch(cap) and cap != SET_MARK:
                caps[rid].append(cap)
        people = dict(
            session.execute(
                select(UserRole.role_id, sa.func.count(sa.distinct(UserRole.user_id)))
                .join(AppUser, AppUser.id == UserRole.user_id)
                .where(UserRole.role_id.in_(ids), UserRole.deleted_at.is_(None), AppUser.deleted_at.is_(None))
                .group_by(UserRole.role_id)
            ).all()
        )
    return [
        {
            "id": r.id, "plant_id": r.plant_id, "code": r.code, "name": r.name, "scope": r.scope,
            "parent_id": r.parent_id, "switches": sorted(caps[r.id]), "people": people.get(r.id, 0),
            "full_access": r.code == "central",
        }
        for r in roles
    ]  # fmt: skip


def _check_parent(session: Session, plant_id: uuid.UUID, role: Role | None, parent_id: uuid.UUID | None) -> None:
    if parent_id is None:
        return
    parent = _role_or_404(session, plant_id, parent_id)
    seen: Role | None = parent
    while seen is not None:  # no loops: the new parent must not sit under this role
        if role is not None and seen.id == role.id:
            raise ProblemError(409, "conflict", "A role can't report to a role below it.")
        seen = session.get(Role, seen.parent_id) if seen.parent_id else None


def create_role(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, body: Mapping[str, Any]) -> Role:
    get_plant(session, plant_id)
    name = body["name"].strip()
    taken = list(session.scalars(select(Role.name).where(Role.plant_id == plant_id, Role.deleted_at.is_(None))))
    if name.lower() in {t.lower() for t in taken}:
        raise ProblemError(409, "conflict", f"A role named {name} already exists.")
    _check_parent(session, plant_id, None, body.get("parent_id"))
    codes = set(session.scalars(select(Role.code).where(Role.plant_id == plant_id)))
    role = Role(id=uuid.uuid4(), plant_id=plant_id, code=slug_code(name, codes), name=name, scope=body["scope"])
    role.parent_id = body.get("parent_id")
    session.add(role)
    session.flush()
    session.add(RolePermission(id=uuid.uuid4(), plant_id=plant_id, role_id=role.id, cap=SET_MARK))
    session.flush()
    log_admin(session, admin, "created", f"role {name}")
    return role


def update_role(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, role_id: uuid.UUID, ch: Mapping[str, Any]
) -> Role:
    role = _role_or_404(session, plant_id, role_id)
    if "name" in ch and ch["name"] is not None:
        role.name = ch["name"].strip()
    if "scope" in ch and ch["scope"] is not None and ch["scope"] != role.scope:
        if role.code == "central":
            raise ProblemError(409, "conflict", "Central team always works in all plants.")
        role.scope = ch["scope"]
    if "parent_id" in ch:
        _check_parent(session, plant_id, role, ch["parent_id"])
        role.parent_id = ch["parent_id"]
    session.flush()
    log_admin(session, admin, "updated", f"role {role.name}")
    return role


def delete_role(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, role_id: uuid.UUID) -> None:
    role = _role_or_404(session, plant_id, role_id)
    if role.code == "central":
        raise ProblemError(409, "conflict", "Central team can't be deleted.")
    n = session.scalar(
        select(sa.func.count(sa.distinct(UserRole.user_id)))
        .join(AppUser, AppUser.id == UserRole.user_id)
        .where(UserRole.role_id == role.id, UserRole.deleted_at.is_(None), AppUser.deleted_at.is_(None))
    )
    if n:
        who = "1 person has" if n == 1 else f"{n} people have"
        raise ProblemError(409, "in-use", f"{who} this role. Remove it from them in Users first.")
    for child in session.scalars(select(Role).where(Role.parent_id == role.id)):
        child.parent_id = role.parent_id  # the roles under it move up one step
    role.deleted_at = datetime.now(UTC)
    session.flush()
    log_admin(session, admin, "deleted", f"role {role.name}")


def set_role_switches(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, role_id: uuid.UUID, wanted: list[str]
) -> Role:
    role = _role_or_404(session, plant_id, role_id)
    if role.code == "central":
        raise ProblemError(409, "conflict", "Central team always has full access.")
    valid = {screen_cap(s) for s, _ in SCREENS} | {fn_cap(f.key) for f in FUNCTIONS}
    bad = sorted(set(wanted) - valid)
    if bad:
        raise ProblemError(422, "validation", f"Unknown switch: {bad[0]}")
    keep = {*wanted, SET_MARK}
    have = {p.cap: p for p in session.scalars(select(RolePermission).where(RolePermission.role_id == role.id))}
    for cap, p in have.items():
        if is_switch(cap) and cap not in keep:
            session.delete(p)
    for cap in sorted(keep - set(have)):
        session.add(RolePermission(id=uuid.uuid4(), plant_id=plant_id, role_id=role.id, cap=cap))
    session.flush()
    log_admin(session, admin, "updated", f"switches of role {role.name}")
    return role


def create_plant(session: Session, admin: CurrentAdmin, code: str, name: str, location: str) -> Plant:
    _plant_code_free(session, code)
    plant = Plant(id=uuid.uuid4(), code=code, name=name, location=location)
    session.add(plant)
    session.flush()
    seed_roles(session, plant.id)
    log_admin(session, admin, "created", f"plant {code}", f"/admin/plants/{plant.id}")
    return plant


def _hr_id_free(
    session: Session, model: Any, hr_id: int | None, *, but: uuid.UUID | None = None, plant_id: uuid.UUID | None = None
) -> int | None:
    """409 when another plant (or another shop of the plant) already has this HR number."""
    if hr_id is None:
        return None
    stmt = select(model.id).where(model.hr_id == hr_id)
    if plant_id is not None:
        stmt = stmt.where(model.plant_id == plant_id)
    other = session.scalars(stmt).first()
    if other is not None and other != but:
        what = "plant" if plant_id is None else "shop of this plant"
        raise ProblemError(409, "conflict", f"Another {what} already has HR number {hr_id}.")
    return hr_id


def update_plant(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, changes: Mapping[str, Any]) -> Plant:
    plant = get_plant(session, plant_id)
    if changes.get("code") is not None:
        _plant_code_free(session, changes["code"], but=plant.id)
    for k in ("code", "name", "location"):
        if changes.get(k) is not None:
            setattr(plant, k, changes[k])
    if "hr_id" in changes:
        _hr_id_free(session, Plant, changes["hr_id"], but=plant.id)
        plant.hr_id = changes["hr_id"]
    session.flush()
    log_admin(session, admin, "edited", f"plant {plant.code}", f"/admin/plants/{plant.id}")
    return plant


def station_settings(plant: Plant) -> dict[str, Any]:
    """GET /admin/plants/{plant_id}/station-settings."""
    s = get_settings()
    return {
        **org_service.station_codes(plant),
        "maru_code_stored": plant.station_maru_code,
        "ojt_code_stored": plant.station_ojt_code,
        "maru_code_default": s.stations_maru_code,
        "ojt_code_default": s.stations_ojt_code,
    }


def set_station_settings(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, maru_code: str | None, ojt_code: str | None
) -> dict[str, Any]:
    """PUT /admin/plants/{plant_id}/station-settings: the only place the codes are set (None = settings default).
    One activity line names what changed."""
    plant = get_plant(session, plant_id)
    before = org_service.station_codes(plant)
    plant.station_maru_code, plant.station_ojt_code = maru_code, ojt_code
    session.flush()
    after = org_service.station_codes(plant)
    changes = [
        f"{label} {before[k]} -> {after[k]}"
        for k, label in (("maru_code", "Maru code"), ("ojt_code", "OJT code"))
        if before[k] != after[k]
    ]
    what = ", ".join(changes) or "no change"
    log_admin(
        session,
        admin,
        "edited",
        f"station codes of plant {plant.code}: {what}",
        f"/admin/plants/{plant.id}/station-settings",
    )
    return station_settings(plant)


def delete_plant(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID) -> None:
    """409 when anything but its own role master points at the plant; the role master goes with it."""
    plant = get_plant(session, plant_id)
    refs = references(session, "plant", plant.id, ignore=("role", "role_permission"))
    if refs:
        raise _in_use(f"Plant {plant.code}", refs)
    role_ids = list(session.scalars(select(Role.id).where(Role.plant_id == plant.id)))
    if role_ids:
        role_refs: dict[str, int] = {}
        for rid in role_ids:
            for t, n in references(session, "role", rid, ignore=("role_permission", "role")).items():
                role_refs[t] = role_refs.get(t, 0) + n
        if role_refs:
            raise _in_use(f"Plant {plant.code}", role_refs)
        for rid in role_ids:
            session.execute(sa.update(Role).where(Role.plant_id == plant.id).values(parent_id=None))
            clear_dead_refs(session, "role", rid, ignore=("role_permission", "role"))
        session.execute(sa.delete(RolePermission).where(RolePermission.plant_id == plant.id))
        session.execute(sa.delete(Role).where(Role.plant_id == plant.id))
    clear_dead_refs(session, "plant", plant.id, ignore=("role", "role_permission"))
    code = plant.code
    session.delete(plant)
    session.flush()
    log_admin(session, admin, "deleted", f"plant {code}")


# ---------------------------------------------------------------- shops
def shops_query(plant_id: uuid.UUID) -> sa.Select[Shop]:
    return select(Shop).where(Shop.plant_id == plant_id).order_by(Shop.code)


def get_shop(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> Shop:
    shop = session.get(Shop, shop_id)
    if shop is None or shop.plant_id != plant_id:
        raise not_found("shop")
    return shop


def _shop_code_free(session: Session, plant_id: uuid.UUID, code: str, but: uuid.UUID | None = None) -> None:
    stmt = select(Shop.id).where(Shop.plant_id == plant_id, func.lower(Shop.code) == code.lower())
    if but is not None:
        stmt = stmt.where(Shop.id != but)
    if session.scalars(stmt).first() is not None:
        raise conflict(f"shop code {code} is taken in this plant")


def create_shop(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, data: Mapping[str, Any]) -> Shop:
    plant = get_plant(session, plant_id)
    _shop_code_free(session, plant.id, data["code"])
    shop = Shop(
        id=uuid.uuid4(),
        plant_id=plant.id,
        code=data["code"],
        name=data["name"],
        group_name=data["group_name"],
        vertical=data["vertical"],
        short_name=data.get("short_name") or "",
        hr_id=_hr_id_free(session, Shop, data.get("hr_id"), plant_id=plant_id),
    )
    session.add(shop)
    session.flush()
    from app.modules.trainings import service as trainings  # lazy: trainings pulls in approvals and workflows

    trainings.copy_to_new_shop(session, plant.id, shop.id)  # E4: copies of the plant's Enterprise trainings
    log_admin(session, admin, "created", f"shop {shop.code} in plant {plant.code}", f"/admin/plants/{plant.id}/shops")
    return shop


def update_shop(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, shop_id: uuid.UUID, changes: Mapping[str, Any]
) -> Shop:
    shop = get_shop(session, plant_id, shop_id)
    if changes.get("code") is not None:
        _shop_code_free(session, plant_id, changes["code"], but=shop.id)
    for k in ("code", "name", "group_name", "vertical", "short_name"):
        if changes.get(k) is not None:
            setattr(shop, k, changes[k])
    if "hr_id" in changes:
        _hr_id_free(session, Shop, changes["hr_id"], but=shop.id, plant_id=plant_id)
        shop.hr_id = changes["hr_id"]
    session.flush()
    log_admin(session, admin, "edited", f"shop {shop.code}", f"/admin/plants/{plant_id}/shops")
    return shop


def delete_shop(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, shop_id: uuid.UUID) -> None:
    shop = get_shop(session, plant_id, shop_id)
    from app.modules.trainings import service as trainings  # lazy, as in create_shop

    sp = session.begin_nested()  # the shop's Enterprise copies alone do not keep it (E4 adds them)
    trainings.drop_copies_of_shop(session, shop.id)
    refs = references(session, "shop", shop.id)
    if refs:
        sp.rollback()
    else:
        sp.commit()
    if refs:
        raise _in_use(f"Shop {shop.code}", refs)
    clear_dead_refs(session, "shop", shop.id)
    code = shop.code
    session.delete(shop)
    session.flush()
    log_admin(session, admin, "deleted", f"shop {code}", f"/admin/plants/{plant_id}/shops")


# ---------------------------------------------------------------- roles and users
def roles_query(plant_id: uuid.UUID) -> sa.Select[Role]:
    return select(Role).where(Role.plant_id == plant_id, Role.deleted_at.is_(None)).order_by(Role.code)


def users_query(plant_id: uuid.UUID) -> sa.Select[AppUser]:
    return select(AppUser).where(AppUser.plant_id == plant_id, AppUser.deleted_at.is_(None)).order_by(AppUser.login)


def users_out(session: Session, users: list[AppUser]) -> list[dict[str, Any]]:
    ids = [u.id for u in users]
    grants: dict[uuid.UUID, list[dict[str, Any]]] = {i: [] for i in ids}
    if ids:
        rows = session.execute(
            select(UserRole.id, UserRole.user_id, Role.id, Role.code, Role.name, Shop.id, Shop.code)
            .join(Role, Role.id == UserRole.role_id)
            .join(Shop, Shop.id == UserRole.shop_id)
            .where(UserRole.user_id.in_(ids), UserRole.deleted_at.is_(None), Role.deleted_at.is_(None))
            .order_by(Shop.code, Role.code)
        ).all()
        for ur_id, uid, rid, rcode, rname, sid, scode in rows:
            grants[uid].append(
                {
                    "id": ur_id,
                    "role_id": rid,
                    "role_code": rcode,
                    "role_name": rname,
                    "shop_id": sid,
                    "shop_code": scode,
                }
            )
    emp_ids = {u.employee_id for u in users if u.employee_id}
    emp_nos: dict[uuid.UUID, str] = {}
    if emp_ids:
        emp_nos = {
            i: n for i, n in session.execute(select(Employee.id, Employee.emp_no).where(Employee.id.in_(emp_ids)))
        }
    return [
        {
            "id": u.id,
            "plant_id": u.plant_id,
            "login": u.login,
            "name": u.name,
            "title": u.title or "",
            "employee_id": u.employee_id,
            "employee_no": emp_nos.get(u.employee_id) if u.employee_id else None,
            "is_active": u.is_active,
            "has_password": bool(u.password_hash),
            "last_login_at": u.last_login_at,
            "roles": grants[u.id],
            "created_at": u.created_at,
            "updated_at": u.updated_at,
        }
        for u in users
    ]


def get_user(session: Session, plant_id: uuid.UUID, user_id: uuid.UUID) -> AppUser:
    user = session.get(AppUser, user_id)
    if user is None or user.plant_id != plant_id or user.deleted_at is not None:
        raise not_found("user")
    return user


def _grants(
    session: Session, plant_id: uuid.UUID, roles: Iterable[Mapping[str, Any]]
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """(role id, shop id) pairs, checked. A Plant or Enterprise role with no shop is held in the first shop."""
    first_shop = session.scalars(select(Shop.id).where(Shop.plant_id == plant_id).order_by(Shop.code).limit(1)).first()
    out: list[tuple[uuid.UUID, uuid.UUID]] = []
    for i, g in enumerate(roles):
        role = session.get(Role, g["role_id"])
        if role is None or role.plant_id != plant_id or role.deleted_at is not None:
            raise invalid(f"roles[{i}].role_id", "not a role of this plant")
        if role.code == TRAINEE:
            raise invalid(f"roles[{i}].role_id", "the trainee role comes with a tablet sign-in")
        shop_id = g.get("shop_id")
        if shop_id is None:
            if role.scope not in PLANT_WIDE:
                raise invalid(f"roles[{i}].shop_id", f"{role.name} is a shop role: pick the shop")
            if first_shop is None:
                raise invalid(f"roles[{i}].shop_id", "the plant has no shop yet: add a shop first")
            shop_id = first_shop
        else:
            get_shop(session, plant_id, shop_id)
        if (role.id, shop_id) not in out:
            out.append((role.id, shop_id))
    return out


def create_user(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, data: Mapping[str, Any]) -> AppUser:
    plant = get_plant(session, plant_id)
    login = str(data["login"])
    taken = session.scalars(
        select(AppUser.id).where(
            AppUser.plant_id == plant.id, func.lower(AppUser.login) == login.lower(), AppUser.deleted_at.is_(None)
        )
    ).first()
    if taken is not None:
        raise conflict(f"login {login} is taken in this plant")
    employee_id: uuid.UUID | None = None
    if data.get("employee_no"):
        employee_id = session.scalars(
            select(Employee.id).where(
                Employee.plant_id == plant.id,
                Employee.emp_no == normalise_emp_no(str(data["employee_no"])),
                Employee.deleted_at.is_(None),
            )
        ).first()
        if employee_id is None:
            raise invalid("employee_no", "no such employee in this plant")
    grants = _grants(session, plant.id, data.get("roles") or [])
    user = AppUser(
        id=uuid.uuid4(),
        plant_id=plant.id,
        login=login,
        name=data["name"],
        title=data.get("title") or "",
        employee_id=employee_id,
        password_hash=staff_auth.hash_password(str(data["password"])),
        is_active=True,
        preferences={},
    )
    session.add(user)
    session.flush()
    for role_id, shop_id in grants:
        session.add(UserRole(id=uuid.uuid4(), plant_id=plant.id, user_id=user.id, role_id=role_id, shop_id=shop_id))
    session.flush()
    log_admin(session, admin, "created", f"sign-in {login} in plant {plant.code}", f"/admin/plants/{plant.id}/users")
    return user


def _end_sessions(session: Session, user_id: uuid.UUID) -> None:
    session.execute(
        sa.update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=func.now())
    )


def update_user(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, user_id: uuid.UUID, changes: Mapping[str, Any]
) -> AppUser:
    """Edit name, title, active; a password resets it. Reset or deactivate ends the user's open sessions."""
    user = get_user(session, plant_id, user_id)
    did: list[str] = []
    for k in ("name", "title"):
        if changes.get(k) is not None:
            setattr(user, k, changes[k])
            did.append(k)
    if changes.get("is_active") is not None and changes["is_active"] != user.is_active:
        user.is_active = bool(changes["is_active"])
        did.append("activated" if user.is_active else "deactivated")
        if not user.is_active:
            _end_sessions(session, user.id)
    if changes.get("password") is not None:
        user.password_hash = staff_auth.hash_password(str(changes["password"]))
        did.append("password reset")
        _end_sessions(session, user.id)
    session.flush()
    log_admin(
        session,
        admin,
        "edited",
        f"sign-in {user.login} ({', '.join(did) or 'no change'})",
        f"/admin/plants/{plant_id}/users",
    )
    return user


def delete_user(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, user_id: uuid.UUID) -> None:
    """Soft delete (gap 1): deleted_at set, sign-in blocked, open sessions ended, live role grants removed.
    History rows keep pointing at the user. Platform admins are a separate table, so self and last-admin
    cannot be hit here."""
    user = get_user(session, plant_id, user_id)
    now = func.now()
    session.execute(
        sa.update(UserRole).where(UserRole.user_id == user.id, UserRole.deleted_at.is_(None)).values(deleted_at=now)
    )
    user.deleted_at, user.is_active = now, False
    _end_sessions(session, user.id)
    session.flush()
    log_admin(session, admin, "deleted", f"sign-in {user.login}", f"/admin/plants/{plant_id}/users")


def remove_user_role(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, user_id: uuid.UUID, user_role_id: uuid.UUID
) -> None:
    """Gap 6: the admin may remove any role grant (soft delete, same as plant staff do)."""
    user = get_user(session, plant_id, user_id)
    ur = session.get(UserRole, user_role_id)
    if ur is None or ur.user_id != user.id or ur.deleted_at is not None:
        raise not_found("role assignment")
    ur.deleted_at = func.now()
    session.flush()
    log_admin(session, admin, "edited", f"sign-in {user.login} (role removed)", f"/admin/plants/{plant_id}/users")


# ---------------------------------------------------------------- HR CSV (full load)
REQUIRED_HR_COLUMNS = ("emp_no", "name", "status")


def read_hr_csv(data: bytes) -> list[dict[str, Any]]:
    """Rows of an HR CSV with the hr-feed.md column names (any case). Blank cells are None."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise invalid("file", "the file is not UTF-8 text") from exc
    reader = csv.DictReader(io.StringIO(text, newline=""))
    header = {str(h).strip().lower() for h in (reader.fieldnames or [])}
    iot = hr_iot.is_iot_header(header) or get_settings().hr_preset == "iot_smm"
    cmap = hr_sync.column_map(preset="iot_smm" if iot else "")
    missing = [cmap[c] for c in REQUIRED_HR_COLUMNS if cmap[c].lower() not in header]
    if missing:
        raise invalid("file", f"missing column(s): {', '.join(missing)} (see docs/hr-feed.md)")
    out: list[dict[str, Any]] = []
    for raw in reader:
        cells = {str(k).strip(): (v.strip() or None) if isinstance(v, str) else None for k, v in raw.items() if k}
        out.append(hr_sync.to_logical(cells, cmap))
    return out


def import_hr(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, data: bytes) -> dict[str, Any]:
    """POST /admin/plants/{plant_id}/hr-imports: one full load through the HR sync apply (same rules). Rows of
    another plant are refused. No job_run is written, so the nightly delta still starts from its own watermark
    (with none it reads everything once)."""
    plant = get_plant(session, plant_id)
    rows = read_hr_csv(data)
    if not rows:
        raise invalid("file", "the file has no rows")
    if any("plant_hr_id" in r or "shop_hr_id" in r for r in rows):
        return _import_hr_iot(session, admin, plant, rows)
    errors: list[dict[str, Any]] = []
    mine: list[dict[str, Any]] = []
    line_of: list[int] = []
    for i, r in enumerate(rows):
        line = i + 2  # line 1 is the header
        code = str(r.get("plant_code") or "").strip()
        if code and code.upper() != plant.code.upper():
            errors.append({"row": line, "message": f"plant_code {code} is not this plant ({plant.code})"})
            continue
        mine.append(r)
        line_of.append(line)
    res = hr_sync.apply_rows_detailed(session, plant.id, mine, get_settings().hr_shop_map)
    errors += [{"row": line_of[i], "message": msg} for i, msg in res.errors]
    errors.sort(key=lambda e: int(e["row"]))
    log_admin(
        session,
        admin,
        "loaded",
        f"HR file for plant {plant.code}: {res.summary}, {len(errors) - res.rejected} other plant",
        f"/admin/plants/{plant.id}/employees",
    )
    return {
        "created": res.added,
        "updated": res.updated,
        "skipped": res.skipped,
        "left": res.removed,
        "errors": errors,
    }


def _import_hr_iot(session: Session, admin: CurrentAdmin, plant: Plant, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The iot-smm-staff-details-temp layout: rows of another HR plant number are refused; unsure rows go to the
    HR check list (hr_review) and the shop is told once."""
    errors: list[dict[str, Any]] = []
    mine: list[dict[str, Any]] = []
    line_of: list[int] = []
    for i, r in enumerate(rows):
        line = i + 2
        code = str(r.get("plant_hr_id") or "").strip()
        if plant.hr_id is None:
            raise invalid("file", f"Set the HR number of plant {plant.code} first (Plants, HR number)")
        if code and code.split(".")[0] != str(plant.hr_id):
            errors.append({"row": line, "message": f"plant_id {code} is not this plant (HR number {plant.hr_id})"})
            continue
        mine.append(r)
        line_of.append(line)
    res = hr_iot.apply_iot_rows(session, plant.id, mine)
    errors += [{"row": line_of[i], "message": msg} for i, msg in res.errors]
    errors.sort(key=lambda e: int(e["row"]))
    log_admin(
        session,
        admin,
        "loaded",
        f"HR file for plant {plant.code}: {res.summary}",
        f"/admin/plants/{plant.id}/employees",
    )
    return {
        "created": res.added,
        "updated": res.updated,
        "skipped": res.skipped,
        "left": res.removed,
        "review": res.reviews,
        "errors": errors,
    }


# ---------------------------------------------------------------- station files
def preview_out(imp: Any) -> dict[str, Any]:
    counts = imp.counts or {}
    names = (imp.files or {}).get("names", {})
    return {
        "import_id": imp.id,
        "shop_id": imp.shop_id,
        "status": imp.status,
        "stations": int(counts.get("stations", 0)),
        "seats": int(counts.get("seats", 0)),
        "files": [f"{k}: {v}" for k, v in names.items()],
        "warnings": [{"check_key": c["check_key"], "text": c["text"]} for c in imp.checks or []],
    }


def upload_stations(
    session: Session,
    admin: CurrentAdmin,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    books: dict[str, dict[str, list[Row]]],
    names: dict[str, str],
) -> dict[str, Any]:
    plant = get_plant(session, plant_id)
    shop = get_shop(session, plant.id, shop_id)
    imp = stations.upload_import(session, plant.id, shop.id, books, names, None)
    log_admin(session, admin, "checked", f"station files for shop {shop.code}", f"/admin/plants/{plant.id}/stations")
    return preview_out(imp)


def apply_stations(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, import_id: uuid.UUID, accept: list[str] | None
) -> dict[str, Any]:
    """Load a checked import. Leaving out accept_check_keys accepts every warning shown in the preview."""
    plant = get_plant(session, plant_id)
    imp = stations.get_import(session, plant.id, import_id)
    keys = [c["check_key"] for c in imp.checks or []] if accept is None else accept
    imp = stations.apply_import(session, plant.id, imp.id, keys, None)
    shop = session.get(Shop, imp.shop_id)
    loaded = {k: int(v) for k, v in ((imp.counts or {}).get("loaded") or {}).items()}
    log_admin(
        session,
        admin,
        "loaded",
        f"station files for shop {shop.code if shop else imp.shop_id}",
        f"/admin/plants/{plant.id}/stations",
    )
    return {"import_id": imp.id, "status": imp.status, "counts": loaded}


UPLOAD_FIELDS = ("area", "deployment", "skill", "supervisor", "incharge")


def books_from_files(
    files: Mapping[str, tuple[str, bytes]], read: Any
) -> tuple[dict[str, dict[str, list[Row]]], dict[str, str]]:
    """Workbooks per upload field. `file` is the area master (the admin page sends one file)."""
    books: dict[str, dict[str, list[Row]]] = {}
    names: dict[str, str] = {}
    for f in ("file", *UPLOAD_FIELDS):
        if f in files and files[f][1]:
            target = "area" if f == "file" else f
            filename, data = files[f]
            if not filename.lower().endswith(".xlsx"):
                raise invalid(f, "send an .xlsx file")
            books[target] = read(f, data)
            names[target] = filename
    if not books:
        raise invalid("file", "attach the area master (.xlsx)")
    return books, names


# ---------------------------------------------------------------- catalogue
def catalogue_query(plant_id: uuid.UUID) -> sa.Select[CatalogueTraining]:
    return select(CatalogueTraining).where(CatalogueTraining.plant_id == plant_id).order_by(CatalogueTraining.code)


def catalogue_out(c: CatalogueTraining) -> dict[str, Any]:
    return {
        "id": c.id,
        "plant_id": c.plant_id,
        "code": c.code,
        "name": c.name,
        "format": c.format,
        "hours": float(c.hours),
        "subtopics": [str(s) for s in c.subtopics or []],
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }


def get_entry(session: Session, plant_id: uuid.UUID, entry_id: uuid.UUID) -> CatalogueTraining:
    c = session.get(CatalogueTraining, entry_id)
    if c is None or c.plant_id != plant_id:
        raise not_found("catalogue training")
    return c


def _entry_code_free(session: Session, plant_id: uuid.UUID, code: str, but: uuid.UUID | None = None) -> None:
    stmt = select(CatalogueTraining.id).where(
        CatalogueTraining.plant_id == plant_id, func.lower(CatalogueTraining.code) == code.lower()
    )
    if but is not None:
        stmt = stmt.where(CatalogueTraining.id != but)
    if session.scalars(stmt).first() is not None:
        raise conflict(f"catalogue code {code} is taken in this plant")


def _topics(items: Iterable[str]) -> list[str]:
    out: list[str] = []
    for s in items:
        s = s.strip()
        if s and s not in out:
            out.append(s)
    return out


def create_entry(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, data: Mapping[str, Any]
) -> CatalogueTraining:
    plant = get_plant(session, plant_id)
    _entry_code_free(session, plant.id, data["code"])
    c = CatalogueTraining(
        id=uuid.uuid4(),
        plant_id=plant.id,
        code=data["code"],
        name=data["name"],
        format=data["format"],
        hours=Decimal(str(data["hours"])).quantize(Decimal("0.01")),
        subtopics=_topics(data.get("subtopics") or []),
    )
    session.add(c)
    session.flush()
    session.refresh(c)
    log_admin(session, admin, "created", f"catalogue training {c.code}", f"/admin/plants/{plant.id}/catalogue")
    return c


def update_entry(
    session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, entry_id: uuid.UUID, changes: Mapping[str, Any]
) -> CatalogueTraining:
    c = get_entry(session, plant_id, entry_id)
    if changes.get("code") is not None:
        _entry_code_free(session, plant_id, changes["code"], but=c.id)
    for k in ("code", "name", "format"):
        if changes.get(k) is not None:
            setattr(c, k, changes[k])
    if changes.get("hours") is not None:
        c.hours = Decimal(str(changes["hours"])).quantize(Decimal("0.01"))
    if changes.get("subtopics") is not None:
        c.subtopics = _topics(changes["subtopics"])
    session.flush()
    session.refresh(c)
    log_admin(session, admin, "edited", f"catalogue training {c.code}", f"/admin/plants/{plant_id}/catalogue")
    return c


def delete_entry(session: Session, admin: CurrentAdmin, plant_id: uuid.UUID, entry_id: uuid.UUID) -> None:
    c = get_entry(session, plant_id, entry_id)
    refs = references(session, "catalogue_training", c.id)
    if refs:
        raise _in_use(f"Catalogue training {c.code}", refs)
    clear_dead_refs(session, "catalogue_training", c.id)
    code = c.code
    session.delete(c)
    session.flush()
    log_admin(session, admin, "deleted", f"catalogue training {code}", f"/admin/plants/{plant_id}/catalogue")
