"""Small read (and two narrow write) queries on tables other modules own.

The brief says: never import another module's models. These are lightweight Core table
descriptions with only the columns W2-3 reads, so the owner's ORM models stay theirs.
Writes: pathway delete moves people to a placeholder (employee.pathway_hold_*), the missing-pathway
assignment gives them a category, and an unused category is soft-deleted (pathwayDelete.ts).
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import Boolean, Column, Date, Integer, MetaData, Numeric, Table, Text, and_, select, update
from sqlalchemy.dialects.postgresql import JSONB, TIMESTAMP, UUID
from sqlalchemy.orm import Session

from app.modules.approvals.shared import must_uuid, not_found

_md = MetaData()  # private: never mixed into app.core.db.Base.metadata


def _t(name: str, *cols: Column[object]) -> Table:
    return Table(
        name, _md, Column("id", UUID(as_uuid=True), primary_key=True), Column("plant_id", UUID(as_uuid=True)), *cols
    )


TS = TIMESTAMP(timezone=True)
shop_t = _t("shop", Column("code", Text), Column("name", Text), Column("group_name", Text), Column("vertical", Text))
app_user_t = _t("app_user", Column("name", Text), Column("login", Text), Column("deleted_at", TS))
role_t = _t("role", Column("code", Text), Column("name", Text), Column("deleted_at", TS))
role_permission_t = _t("role_permission", Column("role_id", UUID(as_uuid=True)), Column("cap", Text))
user_role_t = _t(
    "user_role",
    Column("user_id", UUID(as_uuid=True)),
    Column("role_id", UUID(as_uuid=True)),
    Column("shop_id", UUID(as_uuid=True)),
    Column("deleted_at", TS),
)
category_t = _t(
    "category",
    Column("code", Text),
    Column("name", Text),
    Column("deleted_at", TS),
    Column("deleted_by", UUID(as_uuid=True)),
)
outcome_t = _t(
    "outcome",
    Column("code", Text),
    Column("name", Text),
    Column("kind", Text),
    Column("sort_order", Integer),
    Column("deleted_at", TS),
)
trigger_t = _t("trigger_event", Column("code", Text), Column("name", Text), Column("deleted_at", TS))
station_t = _t("station", Column("shop_id", UUID(as_uuid=True)), Column("code", Text), Column("deleted_at", TS))
catalogue_t = _t(
    "catalogue_training",
    Column("code", Text),
    Column("name", Text),
    Column("format", Text),
    Column("hours", Numeric(6, 2)),
    Column("subtopics", JSONB),
)
employee_t = _t(
    "employee",
    Column("shop_id", UUID(as_uuid=True)),
    Column("category_id", UUID(as_uuid=True)),
    Column("name", Text),
    Column("pending_request_id", UUID(as_uuid=True)),
    Column("pathway_hold_from", Text),
    Column("pathway_hold_at", TS),
    Column("deleted_at", TS),
)
employee_override_t = _t(
    "employee_override",
    Column("employee_id", UUID(as_uuid=True)),
    Column("training_id", UUID(as_uuid=True)),
    Column("status", Text),
    Column("deleted_at", TS),
)
batch_t = _t(
    "batch",
    Column("shop_id", UUID(as_uuid=True)),
    Column("training_id", UUID(as_uuid=True)),
    Column("status", Text),
    Column("start_on", Date),
)
batch_member_t = _t(
    "batch_member",
    Column("batch_id", UUID(as_uuid=True)),
    Column("employee_id", UUID(as_uuid=True)),
    Column("deleted_at", TS),
)
result_t = _t(
    "result",
    Column("employee_id", UUID(as_uuid=True)),
    Column("training_id", UUID(as_uuid=True)),
    Column("result_on", Date),
    Column("passed", Boolean),
    Column("created_at", TS),
)


# ---------------------------------------------------------------- shops
def shop_row(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, object]:
    row = (
        session.execute(select(shop_t).where(shop_t.c.id == shop_id, shop_t.c.plant_id == plant_id)).mappings().first()
    )
    if row is None:
        raise not_found("shop")
    return dict(row)


def shops_of_plant(session: Session, plant_id: uuid.UUID) -> list[dict[str, object]]:
    return [dict(r) for r in session.execute(select(shop_t).where(shop_t.c.plant_id == plant_id)).mappings()]


# ---------------------------------------------------------------- users and roles
def user_names(session: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = session.execute(select(app_user_t.c.id, app_user_t.c.name).where(app_user_t.c.id.in_(wanted)))
    return {r.id: r.name for r in rows}


def user_name(session: Session, user_id: uuid.UUID | str | None) -> str:
    if user_id is None:
        return "Skillsense"
    uid = must_uuid(user_id)
    return user_names(session, [uid]).get(uid, str(uid))


def roles_by_code(session: Session, plant_id: uuid.UUID, codes: Iterable[str]) -> dict[str, uuid.UUID]:
    wanted = {c for c in codes if c}
    if not wanted:
        return {}
    rows = session.execute(
        select(role_t.c.code, role_t.c.id).where(
            role_t.c.plant_id == plant_id, role_t.c.code.in_(wanted), role_t.c.deleted_at.is_(None)
        )
    )
    return {r.code: r.id for r in rows}


def role_codes_by_id(session: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    return {r.id: r.code for r in session.execute(select(role_t.c.id, role_t.c.code).where(role_t.c.id.in_(wanted)))}


def role_names(session: Session, plant_id: uuid.UUID) -> dict[str, str]:
    rows = session.execute(select(role_t.c.code, role_t.c.name).where(role_t.c.plant_id == plant_id))
    return {r.code: r.name for r in rows}


def require_role_ids(session: Session, plant_id: uuid.UUID, codes: Iterable[str]) -> dict[str, uuid.UUID]:
    codes = [c for c in codes if c]
    found = roles_by_code(session, plant_id, codes)
    missing = sorted(set(codes) - set(found))
    if missing:
        from app.modules.approvals.shared import invalid

        raise invalid(f"Unknown role code(s): {', '.join(missing)}. Add the role in Masters > Roles first.")
    return found


def roles_held(session: Session, user_id: uuid.UUID, shop_id: uuid.UUID | None = None) -> set[str]:
    """Role codes the user holds (in one shop, or anywhere when shop_id is None)."""
    stmt = (
        select(role_t.c.code)
        .select_from(user_role_t.join(role_t, role_t.c.id == user_role_t.c.role_id))
        .where(user_role_t.c.user_id == user_id, user_role_t.c.deleted_at.is_(None), role_t.c.deleted_at.is_(None))
    )
    if shop_id is not None:
        stmt = stmt.where(user_role_t.c.shop_id == shop_id)
    return set(session.scalars(stmt))


def people_for_role(
    session: Session, plant_id: uuid.UUID, role_code: str, shop_id: uuid.UUID | None
) -> list[uuid.UUID]:
    """Users holding a role in a shop (data/org peopleForRole). Central holders count in every shop."""
    if not role_code:
        return []
    stmt = (
        select(user_role_t.c.user_id)
        .select_from(user_role_t.join(role_t, role_t.c.id == user_role_t.c.role_id))
        .where(
            role_t.c.plant_id == plant_id,
            role_t.c.code == role_code,
            user_role_t.c.deleted_at.is_(None),
            role_t.c.deleted_at.is_(None),
        )
        .distinct()
    )
    if shop_id is not None and role_code != "central":
        stmt = stmt.where(user_role_t.c.shop_id == shop_id)
    return sorted(session.scalars(stmt), key=str)


def step_people(
    session: Session, plant_id: uuid.UUID, role_code: str, shop_id: uuid.UUID | None, picked: list[str] | None
) -> list[uuid.UUID]:
    """data/org stepPeople: role holders in the shop, narrowed to the picked people when some are picked."""
    holders = people_for_role(session, plant_id, role_code, shop_id)
    if not picked:
        return holders
    pick = {str(p) for p in picked}
    return [h for h in holders if str(h) in pick]


def roles_with_cap(session: Session, plant_id: uuid.UUID, cap: str) -> list[str]:
    stmt = (
        select(role_t.c.code)
        .select_from(role_permission_t.join(role_t, role_t.c.id == role_permission_t.c.role_id))
        .where(role_t.c.plant_id == plant_id, role_permission_t.c.cap == cap, role_t.c.deleted_at.is_(None))
    )
    return sorted(set(session.scalars(stmt)))


# ---------------------------------------------------------------- masters
def category_names(session: Session, plant_id: uuid.UUID) -> dict[uuid.UUID, str]:
    rows = session.execute(select(category_t.c.id, category_t.c.name).where(category_t.c.plant_id == plant_id))
    return {r.id: r.name for r in rows}


def require_categories(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> None:
    wanted = set(ids)
    if not wanted:
        return
    found = set(
        session.scalars(
            select(category_t.c.id).where(
                category_t.c.plant_id == plant_id, category_t.c.id.in_(wanted), category_t.c.deleted_at.is_(None)
            )
        )
    )
    if wanted - found:
        from app.modules.approvals.shared import invalid

        raise invalid("unknown category")


def drop_category_if_unused(
    session: Session, plant_id: uuid.UUID, category_id: uuid.UUID, by: uuid.UUID | None, used_by_pathway: bool
) -> bool:
    """pathwayDelete.ts dropCategoryIfUnused: no pathway and no person uses it -> soft delete."""
    if used_by_pathway:
        return False
    held = session.scalar(
        select(employee_t.c.id)
        .where(employee_t.c.category_id == category_id, employee_t.c.deleted_at.is_(None))
        .limit(1)
    )
    if held is not None:
        return False
    session.execute(
        update(category_t)
        .where(category_t.c.id == category_id, category_t.c.plant_id == plant_id, category_t.c.deleted_at.is_(None))
        .values(deleted_at=datetime.now().astimezone(), deleted_by=by)
    )
    return True


def outcomes(session: Session, plant_id: uuid.UUID) -> dict[uuid.UUID, dict[str, object]]:
    rows = session.execute(select(outcome_t).where(outcome_t.c.plant_id == plant_id)).mappings()
    return {r["id"]: dict(r) for r in rows}


def trigger_ids_by_code(session: Session, plant_id: uuid.UUID) -> dict[str, uuid.UUID]:
    rows = session.execute(
        select(trigger_t.c.code, trigger_t.c.id).where(
            trigger_t.c.plant_id == plant_id, trigger_t.c.deleted_at.is_(None)
        )
    )
    return {r.code: r.id for r in rows}


def station_ids_by_code(session: Session, shop_id: uuid.UUID) -> dict[str, uuid.UUID]:
    rows = session.execute(
        select(station_t.c.code, station_t.c.id).where(station_t.c.shop_id == shop_id, station_t.c.deleted_at.is_(None))
    )
    return {r.code: r.id for r in rows}


def station_codes_by_id(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    wanted = set(ids)
    if not wanted:
        return {}
    return {
        r.id: r.code
        for r in session.execute(select(station_t.c.id, station_t.c.code).where(station_t.c.id.in_(wanted)))
    }


def catalogue_entry(session: Session, plant_id: uuid.UUID, entry_id: uuid.UUID) -> dict[str, object] | None:
    row = (
        session.execute(select(catalogue_t).where(catalogue_t.c.id == entry_id, catalogue_t.c.plant_id == plant_id))
        .mappings()
        .first()
    )
    return dict(row) if row else None


# ---------------------------------------------------------------- people, batches, results
def employees_of(
    session: Session, shop_id: uuid.UUID, category_id: uuid.UUID | None = None, include_held: bool = False
) -> list[dict[str, object]]:
    stmt = select(employee_t).where(employee_t.c.shop_id == shop_id, employee_t.c.deleted_at.is_(None))
    if category_id is not None:
        stmt = stmt.where(employee_t.c.category_id == category_id)
    if not include_held:
        stmt = stmt.where(employee_t.c.pathway_hold_from.is_(None))
    return [dict(r) for r in session.execute(stmt).mappings()]


def employees_by_id(
    session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, dict[str, object]]:
    wanted = set(ids)
    if not wanted:
        return {}
    rows = session.execute(
        select(employee_t).where(
            employee_t.c.plant_id == plant_id, employee_t.c.id.in_(wanted), employee_t.c.deleted_at.is_(None)
        )
    )
    return {r["id"]: dict(r) for r in rows.mappings()}


def hold_employees(session: Session, ids: list[uuid.UUID], from_name: str, at: datetime) -> None:
    if ids:
        session.execute(
            update(employee_t).where(employee_t.c.id.in_(ids)).values(pathway_hold_from=from_name, pathway_hold_at=at)
        )


def give_category(session: Session, ids: list[uuid.UUID], category_id: uuid.UUID) -> None:
    if ids:
        session.execute(
            update(employee_t)
            .where(employee_t.c.id.in_(ids))
            .values(category_id=category_id, pathway_hold_from=None, pathway_hold_at=None)
        )


def open_batch_members(
    session: Session, training_ids: Iterable[uuid.UUID], employee_ids: Iterable[uuid.UUID] | None = None
) -> set[tuple[uuid.UUID, uuid.UUID]]:
    """(employee_id, training_id) pairs of people in a batch that is not Done."""
    tids = set(training_ids)
    if not tids:
        return set()
    stmt = (
        select(batch_member_t.c.employee_id, batch_t.c.training_id)
        .select_from(batch_member_t.join(batch_t, batch_t.c.id == batch_member_t.c.batch_id))
        .where(batch_t.c.training_id.in_(tids), batch_t.c.status != "Done", batch_member_t.c.deleted_at.is_(None))
    )
    if employee_ids is not None:
        stmt = stmt.where(batch_member_t.c.employee_id.in_(set(employee_ids)))
    return {(r.employee_id, r.training_id) for r in session.execute(stmt)}


def done_trainings(
    session: Session, employee_ids: Iterable[uuid.UUID], training_ids: Iterable[uuid.UUID]
) -> set[tuple[uuid.UUID, uuid.UUID]]:
    """(employee_id, training_id) pairs that count as done: the latest result passed, or an override.

    shortcut: W2-5's full standing rules (series, deskill, refresher due) are not applied here;
    use W2-5's standing service once it exists.
    """
    eids, tids = set(employee_ids), set(training_ids)
    if not eids or not tids:
        return set()
    rows = session.execute(
        select(result_t.c.employee_id, result_t.c.training_id, result_t.c.passed)
        .where(result_t.c.employee_id.in_(eids), result_t.c.training_id.in_(tids))
        .order_by(result_t.c.result_on, result_t.c.created_at)
    )
    latest: dict[tuple[uuid.UUID, uuid.UUID], bool] = {}
    for r in rows:
        latest[(r.employee_id, r.training_id)] = bool(r.passed)
    out = {k for k, ok in latest.items() if ok}
    ov = session.execute(
        select(employee_override_t.c.employee_id, employee_override_t.c.training_id).where(
            and_(
                employee_override_t.c.employee_id.in_(eids),
                employee_override_t.c.training_id.in_(tids),
                employee_override_t.c.deleted_at.is_(None),
            )
        )
    )
    out |= {(r.employee_id, r.training_id) for r in ov}
    return out
