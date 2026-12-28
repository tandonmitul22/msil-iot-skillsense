"""Masters business rules (W2-2): categories, outcomes, trigger events, stations and WIS steps, catalogue.

Ported from frontend/src/store/masters.ts, data/org.ts (seed shapes, wisFor) and store/stationData.ts
(fourMStep). No FastAPI imports except the shared HTTP errors from common.py.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.modules.masters.common import conflict, invalid, not_found
from app.modules.masters.models import (
    CatalogueTraining,
    Category,
    Outcome,
    Station,
    StationWisStep,
    TriggerEvent,
)

CATEGORY_COLORS = ["#7c3aed", "#db2777", "#0891b2", "#65a30d", "#b45309", "#4f46e5"]

pathway_t = sa.table("pathway", sa.column("category_id"), sa.column("deleted_at"))
employee_t = sa.table("employee", sa.column("category_id"), sa.column("deleted_at"))
tv_reward_t = sa.table("training_version_reward", sa.column("outcome_id"))
result_reward_t = sa.table("result_reward", sa.column("outcome_id"))


def now() -> datetime:
    return datetime.now(UTC)


# ---------------------------------------------------------------- codes
def initials(name: str) -> str:
    """Prototype catInitials: first letter of each word, up to 3, upper case."""
    return "".join(w[0] for w in name.split() if w)[:3].upper() or "CAT"


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:16] or "item"


def unique_code(base: str, taken: Iterable[str], max_len: int = 16) -> str:
    """`base`, or `base2`, `base3`, ... when it is taken (case-insensitive)."""
    have = {t.lower() for t in taken}
    base = base[:max_len]
    if base.lower() not in have:
        return base
    n = 2
    while f"{base[: max_len - len(str(n))]}{n}".lower() in have:
        n += 1
    return f"{base[: max_len - len(str(n))]}{n}"


def _codes(
    session: Session, model: type[Category] | type[Outcome] | type[TriggerEvent], plant_id: uuid.UUID
) -> list[str]:
    return list(
        session.execute(sa.select(model.code).where(model.plant_id == plant_id, model.deleted_at.is_(None))).scalars()
    )


def _get(session: Session, model: Any, plant_id: uuid.UUID, row_id: uuid.UUID, what: str) -> Any:
    row = session.get(model, row_id)
    if row is None or row.plant_id != plant_id or getattr(row, "deleted_at", None) is not None:
        raise not_found(what)
    return row


def _new_code(session: Session, model: Any, plant_id: uuid.UUID, code: str | None, name: str, make: Any) -> str:
    taken = _codes(session, model, plant_id)
    if code:
        if code.lower() in {t.lower() for t in taken}:
            raise conflict("conflict", f"code {code} already exists")
        return code
    return unique_code(make(name), taken)


def _soft_delete(row: Any, actor: uuid.UUID | None) -> None:
    row.deleted_at = now()
    row.deleted_by = actor


# ---------------------------------------------------------------- categories
def list_categories(plant_id: uuid.UUID) -> sa.Select[Any]:
    return (
        sa.select(Category)
        .where(Category.plant_id == plant_id, Category.deleted_at.is_(None))
        .order_by(Category.created_at, Category.code)
    )


def create_category(
    session: Session, plant_id: uuid.UUID, actor: uuid.UUID | None, name: str, note: str = "", code: str | None = None
) -> Category:
    name = name.strip()
    if not name:
        raise invalid("give the category a name")
    code = _new_code(session, Category, plant_id, code, name, initials)
    count = len(_codes(session, Category, plant_id))
    row = Category(
        plant_id=plant_id,
        code=code,
        name=name,
        note=note,
        headcount=0,
        color=CATEGORY_COLORS[count % len(CATEGORY_COLORS)],
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def update_category(session: Session, plant_id: uuid.UUID, category_id: uuid.UUID, changes: dict[str, Any]) -> Category:
    row: Category = _get(session, Category, plant_id, category_id, "category")
    if "name" in changes and changes["name"] is not None:
        if not str(changes["name"]).strip():
            raise invalid("give the category a name")
        row.name = str(changes["name"]).strip()
    if "note" in changes and changes["note"] is not None:
        row.note = str(changes["note"])
    session.flush()
    return row


def category_in_use(session: Session, category_id: uuid.UUID) -> bool:
    """A category is used while a live pathway or a person (not deleted) has it."""
    for t in (pathway_t, employee_t):
        hit = session.execute(
            sa.select(sa.literal(1)).where(t.c.category_id == category_id, t.c.deleted_at.is_(None)).limit(1)
        ).first()
        if hit is not None:
            return True
    return False


def delete_category(session: Session, plant_id: uuid.UUID, category_id: uuid.UUID, actor: uuid.UUID | None) -> Category:
    row: Category = _get(session, Category, plant_id, category_id, "category")
    if category_in_use(session, row.id):
        raise conflict("in-use", f"category {row.code} is still used by a pathway or a person")
    _soft_delete(row, actor)
    session.flush()
    return row


# ---------------------------------------------------------------- outcomes
def list_outcomes(plant_id: uuid.UUID) -> sa.Select[Any]:
    return (
        sa.select(Outcome)
        .where(Outcome.plant_id == plant_id, Outcome.deleted_at.is_(None))
        .order_by(Outcome.sort_order, Outcome.code)
    )


def create_outcome(
    session: Session,
    plant_id: uuid.UUID,
    actor: uuid.UUID | None,
    name: str,
    kind: str,
    order: int = 0,
    validity_months: int = 0,
    code: str | None = None,
) -> Outcome:
    name = name.strip()
    if not name:
        raise invalid("give the outcome a name")
    row = Outcome(
        plant_id=plant_id,
        code=_new_code(session, Outcome, plant_id, code, name, slug),
        name=name,
        kind=kind,
        sort_order=order,
        validity_months=validity_months,
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def update_outcome(session: Session, plant_id: uuid.UUID, outcome_id: uuid.UUID, changes: dict[str, Any]) -> Outcome:
    row: Outcome = _get(session, Outcome, plant_id, outcome_id, "outcome")
    for field, col in (
        ("name", "name"),
        ("kind", "kind"),
        ("order", "sort_order"),
        ("validity_months", "validity_months"),
    ):
        if changes.get(field) is not None:
            setattr(row, col, changes[field].strip() if field == "name" else changes[field])
    if not row.name:
        raise invalid("give the outcome a name")
    session.flush()
    return row


def outcome_in_use(session: Session, outcome_id: uuid.UUID) -> bool:
    """An outcome is used while a training rewards it or a result holds it."""
    for t in (tv_reward_t, result_reward_t):
        if session.execute(sa.select(sa.literal(1)).where(t.c.outcome_id == outcome_id).limit(1)).first():
            return True
    return False


def delete_outcome(session: Session, plant_id: uuid.UUID, outcome_id: uuid.UUID, actor: uuid.UUID | None) -> Outcome:
    row: Outcome = _get(session, Outcome, plant_id, outcome_id, "outcome")
    if outcome_in_use(session, row.id):
        raise conflict("in-use", f"outcome {row.name} is on a training or a result")
    _soft_delete(row, actor)
    session.flush()
    return row


# ---------------------------------------------------------------- trigger events
def list_trigger_events(plant_id: uuid.UUID) -> sa.Select[Any]:
    return (
        sa.select(TriggerEvent)
        .where(TriggerEvent.plant_id == plant_id, TriggerEvent.deleted_at.is_(None))
        .order_by(TriggerEvent.created_at, TriggerEvent.code)
    )


def create_trigger_event(
    session: Session, plant_id: uuid.UUID, actor: uuid.UUID | None, name: str, source: str, code: str | None = None
) -> TriggerEvent:
    name = name.strip()
    if not name:
        raise invalid("give the trigger a name")
    row = TriggerEvent(
        plant_id=plant_id,
        code=_new_code(session, TriggerEvent, plant_id, code, name, slug),
        name=name,
        source=source,
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def update_trigger_event(
    session: Session, plant_id: uuid.UUID, trigger_event_id: uuid.UUID, changes: dict[str, Any]
) -> TriggerEvent:
    row: TriggerEvent = _get(session, TriggerEvent, plant_id, trigger_event_id, "trigger event")
    if changes.get("name") is not None:
        if not str(changes["name"]).strip():
            raise invalid("give the trigger a name")
        row.name = str(changes["name"]).strip()
    if changes.get("source") is not None:
        row.source = str(changes["source"])
    session.flush()
    return row


def delete_trigger_event(
    session: Session, plant_id: uuid.UUID, trigger_event_id: uuid.UUID, actor: uuid.UUID | None
) -> TriggerEvent:
    row: TriggerEvent = _get(session, TriggerEvent, plant_id, trigger_event_id, "trigger event")
    _soft_delete(row, actor)
    session.flush()
    return row


# ---------------------------------------------------------------- stations and WIS
@dataclass(frozen=True)
class Step:
    text: str
    kind: str


def four_m_step(name: str, four_m: str | None) -> str:
    """The 4M checkpoint becomes one extra OK/NG step only when it says more than the description."""
    f = (four_m or "").strip()
    return f if f and f.lower() != name.strip().lower() else ""


def wis_for(name: str, four_m: str | None) -> list[Step]:
    """Standard WIS of a station read from the area master (data/org.ts wisFor): 4 steps, plus 4M when it differs."""
    four = four_m_step(name, four_m)
    steps = [
        Step(f"Check the parts and tools for: {name}", "quality"),
        Step(f"{name}, in the standard sequence", "normal"),
        Step("Keep hands clear of moving parts and wear the PPE", "safety"),
    ]
    if four:
        steps.append(Step(f"4M check: {four}", "quality"))
    steps.append(Step("Confirm quality and mark OK on the station check sheet", "quality"))
    return steps


def new_station_steps(name: str) -> list[Step]:
    """WIS of a station added in the app (stations.ts newStation): two steps."""
    return [
        Step(f"{name}, in the standard sequence", "normal"),
        Step("Confirm quality and mark OK on the station check sheet", "quality"),
    ]


def changed_step_numbers(old: Sequence[Step], new: Sequence[Step]) -> list[int]:
    """1-based numbers of the steps that differ (text or kind), including added steps."""
    return [i + 1 for i, s in enumerate(new) if i >= len(old) or old[i] != s]


def list_stations(
    plant_id: uuid.UUID,
    shop_id: uuid.UUID | None = None,
    group_name: str | None = None,
    code: str | None = None,
    include_retired: bool = False,
) -> sa.Select[Any]:
    stmt = sa.select(Station).where(Station.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(Station.shop_id == shop_id)
    if group_name:
        stmt = stmt.where(Station.group_name == group_name)
    if code:
        stmt = stmt.where(Station.code == code)
    if not include_retired:
        stmt = stmt.where(Station.deleted_at.is_(None))
    return stmt.order_by(Station.shop_id, Station.seq, Station.code, Station.id)


def wis_steps_of(session: Session, station_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[StationWisStep]]:
    out: dict[uuid.UUID, list[StationWisStep]] = {sid: [] for sid in station_ids}
    if not station_ids:
        return out
    rows = session.execute(
        sa.select(StationWisStep)
        .where(StationWisStep.station_id.in_(list(station_ids)))
        .order_by(StationWisStep.station_id, StationWisStep.seq)
    ).scalars()
    for r in rows:
        out[r.station_id].append(r)
    return out


def get_station(session: Session, plant_id: uuid.UUID, station_id: uuid.UUID) -> Station:
    row = session.get(Station, station_id)
    if row is None or row.plant_id != plant_id:
        raise not_found("station")
    return row


def put_wis_rows(session: Session, station: Station, steps: Sequence[Step], actor: uuid.UUID | None) -> None:
    session.execute(sa.delete(StationWisStep).where(StationWisStep.station_id == station.id))
    session.flush()
    for i, s in enumerate(steps, start=1):
        session.add(
            StationWisStep(
                plant_id=station.plant_id, station_id=station.id, seq=i, step_text=s.text, kind=s.kind, created_by=actor
            )
        )
    session.flush()


def set_wis_steps(
    session: Session,
    plant_id: uuid.UUID,
    station_id: uuid.UUID,
    steps: Sequence[tuple[int, str, str]],
    changed: Sequence[int] | None,
    actor: uuid.UUID | None,
) -> Station:
    """Replace the WIS steps and raise wis_rev by one. Steps are (seq, text, kind); seq must be 1..n."""
    station = get_station(session, plant_id, station_id)
    if station.deleted_at is not None:
        raise conflict("conflict", f"station {station.code} is retired")
    ordered = sorted(steps, key=lambda s: s[0])
    if [s[0] for s in ordered] != list(range(1, len(ordered) + 1)):
        raise invalid("step numbers must run 1, 2, 3 ... without gaps")
    if any(not s[1].strip() for s in ordered):
        raise invalid("every step needs text")
    new = [Step(s[1].strip(), s[2]) for s in ordered]
    old = [Step(r.step_text, r.kind) for r in wis_steps_of(session, [station.id])[station.id]]
    if new == old:
        return station
    put_wis_rows(session, station, new, actor)
    station.wis_rev += 1
    station.changed_steps = sorted(set(changed)) if changed is not None else changed_step_numbers(old, new)
    session.flush()
    return station


def list_catalogue(plant_id: uuid.UUID) -> sa.Select[Any]:
    return sa.select(CatalogueTraining).where(CatalogueTraining.plant_id == plant_id).order_by(CatalogueTraining.code)
