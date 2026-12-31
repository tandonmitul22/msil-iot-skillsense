"""Stations service (W2-2): seats, skills, allocation, auto allocate, gaps, OJT placements, level and
station change requests, file imports, level sync. Database side; the rules themselves are in rules.py
(pure) and parse.py. No FastAPI imports except the shared HTTP errors from masters/common.py.

Tables of other modules (employee, training, batch, result, approval_request, ...) are used through
`sa.table()` clauses, never through their ORM classes.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.modules.approvals import service as approvals
from app.modules.masters.common import app_user_t, conflict, invalid, not_found, shop_row
from app.modules.masters.models import Category, Outcome, Station
from app.modules.masters.service import new_station_steps, put_wis_rows, wis_for
from app.modules.org import service as org
from app.modules.org.jobs import JobOutcome, register_job
from app.modules.stations import parse, rules
from app.modules.stations.models import (
    AllocEvent,
    EmployeeSkill,
    LevelEvent,
    Placement,
    Seat,
    SeatPlanConfirmation,
    StationImport,
    StationLead,
    StationOfflineStaff,
)
from app.modules.stations.xlsx import Row
from app.modules.workflows import service as workflows

# ---------------------------------------------------------------- other modules' tables
employee_t = sa.table(
    "employee",
    *(sa.column(c) for c in ("id", "plant_id", "shop_id", "emp_no", "name", "category_id", "shift", "source")),
    *(sa.column(c) for c in ("joined_at", "pathway_hold_from", "pending_request_id", "deleted_at", "created_by")),
)
training_t = sa.table("training", sa.column("id"), sa.column("shop_id"), sa.column("code"), sa.column("deleted_at"))
result_t = sa.table(
    "result",
    *(sa.column(c) for c in ("id", "employee_id", "training_id", "batch_id", "passed", "result_on")),
)
result_reward_t = sa.table("result_reward", sa.column("result_id"), sa.column("outcome_id"))
override_t = sa.table(
    "employee_override",
    sa.column("employee_id"),
    sa.column("training_id"),
    sa.column("status"),
    sa.column("deleted_at"),
)
retrain_t = sa.table(
    "employee_retrain",
    *(sa.column(c) for c in ("id", "plant_id", "employee_id", "training_id", "reason", "created_by")),
)
batch_t = sa.table(
    "batch",
    *(sa.column(c) for c in ("id", "plant_id", "shop_id", "name", "training_id", "kind", "start_on", "days")),
    *(sa.column(c) for c in ("shift", "venue", "evaluator_id", "status", "created_by")),
)
batch_member_t = sa.table(
    "batch_member",
    *(sa.column(c) for c in ("id", "plant_id", "batch_id", "employee_id", "station_id", "deleted_at", "created_by")),
)
batch_category_t = sa.table(
    "batch_category", sa.column("id"), sa.column("plant_id"), sa.column("batch_id"), sa.column("category_id")
)
gate_pass_t = sa.table(
    "gate_pass",
    *(sa.column(c) for c in ("id", "plant_id", "employee_id", "pathway_id", "stage_key", "note", "created_by")),
)
approval_request_t = sa.table("approval_request", sa.column("id"), sa.column("kind"), sa.column("status"))
approval_part_t = sa.table(
    "approval_part",
    *(sa.column(c) for c in ("id", "plant_id", "request_id", "seq", "kind", "doc_key", "label", "version_label")),
    sa.column("payload", JSONB),
)


def now() -> datetime:
    return datetime.now(UTC)


def today() -> date:
    return now().date()


# ---------------------------------------------------------------- pathway gate hook
# The pathways module (W2-3) knows a person's current stage. It registers a resolver here at import time:
#   stations.service.set_area_gate_resolver(fn)  with  fn(session, plant_id, employee_id) -> rules.Stage | None
AreaGateResolver = Callable[[Session, uuid.UUID, uuid.UUID], rules.Stage | None]
_area_gate_resolver: AreaGateResolver | None = None


def set_area_gate_resolver(fn: AreaGateResolver | None) -> None:
    global _area_gate_resolver  # noqa: PLW0603 - one process-wide hook, set once at import
    _area_gate_resolver = fn


def pass_area_gate(
    session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID, note: str, actor: uuid.UUID | None
) -> bool:
    """Passes the pathway gate "Area / line allocation", only when it is the person's current stage."""
    stage = _area_gate_resolver(session, plant_id, employee_id) if _area_gate_resolver else None
    if not rules.passes_area_gate(stage) or stage is None:
        return False
    session.execute(
        pg_insert(gate_pass_t)
        .values(
            id=uuid.uuid4(),
            plant_id=plant_id,
            employee_id=employee_id,
            pathway_id=uuid.UUID(stage.pathway_id),
            stage_key=stage.stage_key,
            note=note,
            created_by=actor,
        )
        .on_conflict_do_nothing(index_elements=["employee_id", "pathway_id", "stage_key"])
    )
    return True


# ---------------------------------------------------------------- lookups
def stations_of(session: Session, shop_id: uuid.UUID, include_retired: bool = False) -> dict[str, Station]:
    stmt = sa.select(Station).where(Station.shop_id == shop_id)
    if not include_retired:
        stmt = stmt.where(Station.deleted_at.is_(None))
    return {s.code: s for s in session.execute(stmt.order_by(Station.seq, Station.code)).scalars()}


def training_by_code(session: Session, shop_id: uuid.UUID, code: str) -> uuid.UUID | None:
    return session.execute(
        sa.select(training_t.c.id).where(
            training_t.c.shop_id == shop_id, training_t.c.code == code, training_t.c.deleted_at.is_(None)
        )
    ).scalar_one_or_none()


def employee_row(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID) -> sa.Row[Any]:
    row = session.execute(
        sa.select(employee_t).where(
            employee_t.c.id == employee_id, employee_t.c.plant_id == plant_id, employee_t.c.deleted_at.is_(None)
        )
    ).first()
    if row is None:
        raise not_found("employee")
    return row


def seat_row(session: Session, plant_id: uuid.UUID, seat_id: uuid.UUID, lock: bool = False) -> Seat:
    stmt = sa.select(Seat).where(Seat.id == seat_id, Seat.plant_id == plant_id)
    if lock:
        stmt = stmt.with_for_update()
    seat = session.execute(stmt).scalar_one_or_none()
    if seat is None:
        raise not_found("seat")
    return seat


def category_id(session: Session, plant_id: uuid.UUID, code: str) -> uuid.UUID | None:
    return session.execute(
        sa.select(Category.id).where(
            Category.plant_id == plant_id, Category.code == code, Category.deleted_at.is_(None)
        )
    ).scalar_one_or_none()


# ---------------------------------------------------------------- context
@dataclass
class Loaded:
    ctx: rules.Ctx
    station_ids: dict[str, uuid.UUID]  # code -> id
    shop_id: uuid.UUID


def load_ctx(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> Loaded:
    """Everything the rules read for one shop, in one go."""
    stations = stations_of(session, shop_id)
    sid_code = {s.id: s.code for s in stations.values()}
    people = [
        rules.Person(
            str(r.id), r.emp_no, r.name, r.code or "", r.pending_request_id is not None, r.pathway_hold_from is not None
        )
        for r in session.execute(
            sa.select(
                employee_t.c.id,
                employee_t.c.emp_no,
                employee_t.c.name,
                Category.code,
                employee_t.c.pending_request_id,
                employee_t.c.pathway_hold_from,
            )
            .outerjoin(Category, Category.id == employee_t.c.category_id)
            .where(employee_t.c.shop_id == shop_id, employee_t.c.deleted_at.is_(None))
            .order_by(employee_t.c.emp_no)
        )
    ]
    seats = [
        rules.Seat(str(s.id), s.group_code, s.kind, s.code, str(s.employee_id) if s.employee_id else None)
        for s in session.execute(
            sa.select(Seat).where(Seat.shop_id == shop_id).order_by(Seat.group_code, Seat.seq, Seat.seat_key)
        ).scalars()
    ]
    skills: dict[str, dict[str, int]] = {}
    if sid_code:
        for es in session.execute(
            sa.select(EmployeeSkill).where(EmployeeSkill.station_id.in_(list(sid_code)))
        ).scalars():
            skills.setdefault(str(es.employee_id), {})[sid_code[es.station_id]] = es.level
    levels = [
        rules.LevelEv(
            str(lv.employee_id), sid_code[lv.station_id], lv.from_level, lv.to_level, lv.source, lv.created_at, lv.ref
        )
        for lv in session.execute(
            sa.select(LevelEvent)
            .where(LevelEvent.station_id.in_(list(sid_code) or [uuid.uuid4()]))
            .order_by(LevelEvent.created_at.desc(), LevelEvent.id.desc())
        ).scalars()
    ]
    placements = [
        rules.Placement(
            str(p.id),
            str(p.employee_id),
            sid_code[p.station_id],
            p.group_code,
            str(p.mentor_id),
            p.status,
            str(p.batch_id) if p.batch_id else None,
        )
        for p in session.execute(
            sa.select(Placement)
            .where(Placement.station_id.in_(list(sid_code) or [uuid.uuid4()]))
            .order_by(Placement.started_at.desc(), Placement.id)
        ).scalars()
    ]
    return Loaded(
        rules.Ctx(
            people=people,
            seats=seats,
            stations={c: s.maru for c, s in stations.items()},
            skills=skills,
            levels=levels,
            placements=placements,
            batch_passes=_batch_passes(session, shop_id, sid_code),
            maru_passed=_maru_passed(session, plant_id, shop_id),
        ),
        {c: s.id for c, s in stations.items()},
        shop_id,
    )


def _batch_passes(session: Session, shop_id: uuid.UUID, sid_code: dict[uuid.UUID, str]) -> list[rules.BatchPass]:
    """Passed results of Done batches whose member was trained at a station, with the highest Level reward."""
    if not sid_code:
        return []
    rank = sa.func.coalesce(sa.func.max(sa.case((Outcome.kind == "Level", Outcome.sort_order), else_=0)), 0)
    rows = session.execute(
        sa.select(batch_member_t.c.employee_id, batch_member_t.c.station_id, batch_t.c.id, result_t.c.result_on, rank)
        .select_from(batch_t)
        .join(batch_member_t, batch_member_t.c.batch_id == batch_t.c.id)
        .join(
            result_t,
            sa.and_(
                result_t.c.batch_id == batch_t.c.id,
                result_t.c.employee_id == batch_member_t.c.employee_id,
                result_t.c.passed.is_(True),
            ),
        )
        .outerjoin(result_reward_t, result_reward_t.c.result_id == result_t.c.id)
        .outerjoin(Outcome, Outcome.id == result_reward_t.c.outcome_id)
        .where(
            batch_t.c.shop_id == shop_id,
            batch_t.c.status == "Done",
            batch_member_t.c.deleted_at.is_(None),
            batch_member_t.c.station_id.in_(list(sid_code)),
        )
        .group_by(batch_member_t.c.employee_id, batch_member_t.c.station_id, batch_t.c.id, result_t.c.result_on)
    ).all()
    out = []
    for r in rows:
        on = datetime(r.result_on.year, r.result_on.month, r.result_on.day, 12, tzinfo=UTC) if r.result_on else None
        out.append(rules.BatchPass(str(r[0]), sid_code[r[1]], str(r[2]), int(r[4] or 0), on))
    return out


def _maru_passed(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> set[str]:
    maru = training_by_code(session, shop_id, org.station_codes_of(session, plant_id)["maru_code"])
    if maru is None:
        return set()
    passed = session.execute(
        sa.select(result_t.c.employee_id).where(result_t.c.training_id == maru, result_t.c.passed.is_(True))
    ).scalars()
    done = session.execute(
        sa.select(override_t.c.employee_id).where(
            override_t.c.training_id == maru, override_t.c.status == "done", override_t.c.deleted_at.is_(None)
        )
    ).scalars()
    return {str(x) for x in passed} | {str(x) for x in done}


# ---------------------------------------------------------------- allocation
def _event(
    seat: Seat, employee_id: uuid.UUID, how: str, actor: uuid.UUID | None, code: str | None = None
) -> AllocEvent:
    return AllocEvent(
        plant_id=seat.plant_id,
        shop_id=seat.shop_id,
        seat_id=seat.id,
        employee_id=employee_id,
        code=code or seat.code,
        group_code=seat.group_code,
        how=how,
        created_by=actor,
    )


def allocate(
    session: Session, plant_id: uuid.UUID, seat_id: uuid.UUID, employee_id: uuid.UUID, how: str, actor: uuid.UUID | None
) -> Seat:
    """Put a person on a seat: their old seat is freed (one person, one seat), the move is logged
    (it feeds the "Allocated to station" rule) and the area gate is passed when it is the current stage."""
    seat = seat_row(session, plant_id, seat_id, lock=True)
    emp = employee_row(session, plant_id, employee_id)
    if emp.shop_id != seat.shop_id:
        raise invalid("the person is in another shop")
    session.execute(
        sa.update(Seat)
        .where(Seat.shop_id == seat.shop_id, Seat.employee_id == employee_id, Seat.id != seat.id)
        .values(employee_id=None)
    )
    seat.employee_id = employee_id
    session.add(_event(seat, employee_id, how, actor))
    session.flush()
    pass_area_gate(
        session, plant_id, employee_id, f"Allocated at station {parse.seat_label(seat.kind, seat.code)}", actor
    )
    return seat


def free(session: Session, plant_id: uuid.UUID, seat_id: uuid.UUID, actor: uuid.UUID | None) -> Seat:
    seat = seat_row(session, plant_id, seat_id, lock=True)
    if seat.employee_id is None:
        return seat
    session.add(_event(seat, seat.employee_id, "freed", actor))
    seat.employee_id = None
    session.flush()
    return seat


def apply_allocations(
    session: Session, plant_id: uuid.UUID, items: Sequence[tuple[uuid.UUID, uuid.UUID]], actor: uuid.UUID | None
) -> list[Seat]:
    """Auto allocate accepted: every item is one allocation with how = auto. Nobody twice, no seat twice."""
    seats = [s for s, _ in items]
    people = [e for _, e in items]
    if len(set(seats)) != len(seats) or len(set(people)) != len(people):
        raise invalid("a seat or a person is in the list twice")
    return [allocate(session, plant_id, s, e, "auto", actor) for s, e in items]


def propose(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, group: str) -> tuple[rules.Proposal, rules.Ctx]:
    loaded = load_ctx(session, plant_id, shop_id)
    return rules.propose(loaded.ctx, group), loaded.ctx


def confirm_seat_plan(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, actor: uuid.UUID | None
) -> SeatPlanConfirmation:
    row = SeatPlanConfirmation(
        plant_id=plant_id, shop_id=shop_id, confirmed_at=now(), confirmed_by=actor, created_by=actor
    )
    session.add(row)
    session.flush()
    return row


def gaps(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[dict[str, Any]]:
    """Station gaps of both groups, one row per seat that has a problem (API shape StationGap)."""
    c = load_ctx(session, plant_id, shop_id).ctx
    out: list[dict[str, Any]] = []
    for g in ("A", "B"):
        rows = {r.seat.id: r for r in rules.seat_rows(c, g)}
        by_seat: dict[str, list[rules.Gap]] = {}
        for gap in rules.gaps_of(c, g):
            by_seat.setdefault(gap.seat.id, []).append(gap)
        for seat_id, gs in by_seat.items():
            r = rows[seat_id]
            seat = r.seat
            trainee = rules.trainee_of(c, g, seat.code) if seat.kind == "station" else None
            out.append(
                {
                    "seat_id": seat.id,
                    "station_code": seat.code,
                    "label": parse.seat_label(seat.kind, seat.code),
                    "group_code": g,
                    "skilled": r.others + (1 if r.state == "ok" else 0),
                    "l4": len(r.l4s),
                    "trainee": trainee.employee_id if trainee else None,
                    "cover_min": rules.COVER_MIN if seat.kind == "cover" else None,
                    "issues": [x.text for x in gs],
                    "kinds": [x.kind for x in gs],
                    "steps": [x.step for x in gs],
                    "employee_id": seat.employee_id,
                }
            )
    return out


# ---------------------------------------------------------------- OJT placements
def _line_incharge_user(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, group: str) -> uuid.UUID | None:
    """The line incharge of the group from the role master (fallback: any group) as a sign-in user."""
    leads = session.execute(
        sa.select(StationLead.staff_no, StationLead.group_code).where(
            StationLead.shop_id == shop_id, StationLead.role == "Line incharge", StationLead.origin == "role_master"
        )
    ).all()
    ordered = [lead for lead in leads if lead.group_code == group] + [
        lead for lead in leads if lead.group_code != group
    ]
    for lead in ordered:
        uid = session.execute(
            sa.select(app_user_t.c.id).where(
                app_user_t.c.plant_id == plant_id, app_user_t.c.login == f"lic-{lead.staff_no}"
            )
        ).scalar_one_or_none()
        if uid is not None:
            return uid  # type: ignore[no-any-return]
    return None


def start_ojt(
    session: Session,
    plant_id: uuid.UUID,
    seat_id: uuid.UUID,
    employee_id: uuid.UUID,
    code: str | None,
    actor: uuid.UUID | None,
) -> Placement:
    """A one-person OJT batch at the station with an L4 of the station; the station must have no trainee
    in this group. Passes the area gate, marks the OJT training to be done again for the new station."""
    seat = seat_row(session, plant_id, seat_id, lock=True)
    emp = employee_row(session, plant_id, employee_id)
    if emp.shop_id != seat.shop_id:
        raise invalid("the person is in another shop")
    station_code = code or seat.code
    loaded = load_ctx(session, plant_id, seat.shop_id)
    station_id = loaded.station_ids.get(station_code)
    if station_id is None:
        raise invalid(f"{station_code} is not a station of this shop")
    m = rules.mentor_for(loaded.ctx, seat.group_code, station_code, str(employee_id))
    if m.id is None:
        raise conflict("conflict", f"Cannot start training at {station_code}: {m.reason}")
    if any(p.employee_id == str(employee_id) and p.status == "ojt" for p in loaded.ctx.placements):
        raise conflict("conflict", f"{emp.name} is already in training")
    ojt_code = org.station_codes_of(session, plant_id)["ojt_code"]
    ojt = training_by_code(session, seat.shop_id, ojt_code)
    if ojt is None:
        raise conflict(
            "conflict",
            f"The station OJT training {ojt_code} does not exist in this shop. Add it in Trainings, or set the plant's "
            "OJT code on the developer admin page",
        )
    pass_area_gate(session, plant_id, employee_id, f"Allocated at station {station_code}", actor)
    batch_id = uuid.uuid4()
    session.execute(
        sa.insert(batch_t).values(
            id=batch_id,
            plant_id=plant_id,
            shop_id=seat.shop_id,
            name=f"OJT {station_code} {emp.emp_no}",
            training_id=ojt,
            kind="new",
            start_on=today(),
            days=1,
            shift=emp.shift or "",
            venue=f"Station {station_code}",
            evaluator_id=_line_incharge_user(session, plant_id, seat.shop_id, seat.group_code),
            status="Planned",
            created_by=actor,
        )
    )
    session.execute(
        sa.insert(batch_member_t).values(
            id=uuid.uuid4(),
            plant_id=plant_id,
            batch_id=batch_id,
            employee_id=employee_id,
            station_id=station_id,
            created_by=actor,
        )
    )
    session.execute(
        sa.insert(batch_category_t).values(
            id=uuid.uuid4(), plant_id=plant_id, batch_id=batch_id, category_id=emp.category_id
        )
    )
    # The "Allocated to station" start rule: the OJT training is to be done again for the new station.
    session.execute(
        pg_insert(retrain_t)
        .values(
            id=uuid.uuid4(),
            plant_id=plant_id,
            employee_id=employee_id,
            training_id=ojt,
            reason=f"Allocated to station {station_code}",
            created_by=actor,
        )
        .on_conflict_do_update(
            index_elements=["employee_id", "training_id"], set_={"reason": f"Allocated to station {station_code}"}
        )
    )
    session.add(_event(seat, employee_id, "ojt", actor, station_code))
    placement = Placement(
        plant_id=plant_id,
        employee_id=employee_id,
        station_id=station_id,
        group_code=seat.group_code,
        mentor_id=uuid.UUID(m.id),
        started_at=now(),
        batch_id=batch_id,
        status="ojt",
        created_by=actor,
    )
    session.add(placement)
    session.flush()
    return placement


def stop_placement(
    session: Session, plant_id: uuid.UUID, placement_id: uuid.UUID, note: str | None, actor: uuid.UUID | None
) -> Placement:
    """The trainee leaves: the placement stops and the station has room for a new trainee."""
    p = session.get(Placement, placement_id)
    if p is None or p.plant_id != plant_id:
        raise not_found("placement")
    if p.status != "ojt":
        raise conflict("conflict", f"the placement is already {p.status}")
    p.status = "stopped"
    p.ended_at = now()
    p.note = note or "Stopped"
    session.flush()
    return p


def station_codes(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = list(set(ids))
    if not ids:
        return {}
    return {r.id: r.code for r in session.execute(sa.select(Station.id, Station.code).where(Station.id.in_(ids)))}


# ---------------------------------------------------------------- level sync (job "level-sync")
def sync_levels(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, int]:
    """Writes the level 3 / 4 event of every passed OJT / L4 batch that has none yet and closes the
    placements that reached level 3. Safe to run again and again."""
    loaded = load_ctx(session, plant_id, shop_id)
    plan = rules.sync_levels(loaded.ctx)
    for ev in plan.add:
        session.add(
            LevelEvent(
                plant_id=plant_id,
                employee_id=uuid.UUID(ev.employee_id),
                station_id=loaded.station_ids[ev.code],
                from_level=ev.from_level,
                to_level=ev.to_level,
                source=ev.source,
                ref=ev.ref,
            )
        )
    if plan.close:
        session.execute(
            sa.update(Placement)
            .where(Placement.id.in_([uuid.UUID(x) for x in plan.close]), Placement.status == "ojt")
            .values(status="passed", ended_at=now())
        )
    session.flush()
    return {"levels_added": len(plan.add), "placements_passed": len(plan.close)}


def level_sync_job(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
    """Job `level-sync` (W2-1 job registry): every shop of the plant that has stations, or one shop."""
    added = passed = 0
    for shop in shops_in_scope(session, plant_id, shop_id):
        r = sync_levels(session, plant_id, shop)
        added, passed = added + r["levels_added"], passed + r["placements_passed"]
    return JobOutcome(summary=f"{added} level events written, {passed} placements passed")


register_job("level-sync", level_sync_job, roles={"central", "pctl", "sadmin"}, schedule="after batch results")


# ---------------------------------------------------------------- approval requests (W2-3 engine)
LEVEL_CHAIN = [approvals.StepDef("mgr", "Approve")]  # DEFAULT_CHAINS.level: the shop manager approves


def _actor(session: Session, actor: uuid.UUID | None) -> approvals.Actor:
    name = None
    if actor is not None:
        name = session.execute(sa.select(app_user_t.c.name).where(app_user_t.c.id == actor)).scalar()
    return approvals.Actor(actor, str(name) if name else "System")


def _submit(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    kind: str,
    title: str,
    label: str,
    payload: dict[str, Any],
    steps: list[approvals.StepDef] | None,
    diff: list[dict[str, Any]],
    link: str,
    note: str,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """One request with one part; the change itself rides in the part payload. With no step to sign the
    engine approves it at once and calls our handler, so the change is live when this returns (status done)."""
    part = approvals.PartIn(kind=kind, document_id=uuid.uuid4(), label=label, version="New", payload=payload)
    req = approvals.submit(
        session, plant_id, _actor(session, actor), shop_id, kind, [part], title, "new", link, diff, note, steps
    )
    return {"status": "done" if req.status == "approved" else "pending", "approval_request_id": req.id}


def level_request_waiting(session: Session, employee_id: uuid.UUID, code: str) -> bool:
    payload = approval_part_t.c.payload
    hit = session.execute(
        sa.select(sa.literal(1))
        .select_from(approval_part_t)
        .join(approval_request_t, approval_request_t.c.id == approval_part_t.c.request_id)
        .where(
            approval_request_t.c.kind == "level",
            approval_request_t.c.status == "pending",
            payload["employee_id"].astext == str(employee_id),
            payload["station_code"].astext == code,
        )
        .limit(1)
    ).first()
    return hit is not None


def _lvl(n: int) -> str:
    return f"L{n}" if n else "None"


def request_level_change(
    session: Session,
    plant_id: uuid.UUID,
    employee_id: uuid.UUID,
    code: str,
    to: int,
    reason: str,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """A manual level change: the line incharge asks, the shop manager approves (DEFAULT_CHAINS.level)."""
    emp = employee_row(session, plant_id, employee_id)
    loaded = load_ctx(session, plant_id, emp.shop_id)
    if code not in loaded.station_ids:
        raise invalid(f"{code} is not a station of this shop")
    current = rules.level_of(loaded.ctx, str(employee_id), code)
    problem = rules.level_change_problem(level_request_waiting(session, employee_id, code), current, to)
    if problem == "A change is already waiting":
        raise conflict("request-waiting", problem)
    if problem:
        raise invalid(problem)
    out = _submit(
        session,
        plant_id,
        emp.shop_id,
        "level",
        f"{emp.name}: {code} to {f'L{to}' if to else 'not skilled'}",
        f"{emp.name}, {code}",
        {"employee_id": str(employee_id), "station_code": code, "to_level": to, "reason": reason},
        LEVEL_CHAIN,
        [
            {
                "kind": "changed",
                "section": "Level",
                "label": f"{code} level",
                "before": _lvl(current),
                "after": _lvl(to),
            },
            {"kind": "added", "section": "Level", "label": "Reason", "after": reason},
        ],
        f"/training/people/{employee_id}",
        reason,
        actor,
    )
    return {**out, "resource_id": employee_id}


def apply_level_change(
    session: Session, plant_id: uuid.UUID, payload: dict[str, Any], approver: uuid.UUID | None
) -> None:
    """Approval handler `level`: write the manual level event (from = the level now)."""
    employee_id = uuid.UUID(str(payload["employee_id"]))
    code = str(payload["station_code"])
    emp = employee_row(session, plant_id, employee_id)
    loaded = load_ctx(session, plant_id, emp.shop_id)
    station_id = loaded.station_ids.get(code)
    if station_id is None:
        return  # the station was retired meanwhile; nothing to write
    session.add(
        LevelEvent(
            plant_id=plant_id,
            employee_id=employee_id,
            station_id=station_id,
            from_level=rules.level_of(loaded.ctx, str(employee_id), code),
            to_level=int(payload["to_level"]),
            source="manual",
            note=str(payload.get("reason") or ""),
            created_by=approver,
        )
    )
    session.flush()


def _sd(s: Station) -> rules.StationData:
    return rules.StationData(s.code, s.name, s.line, s.area, s.maru, s.four_m)


def _station_line(d: rules.StationData) -> str:
    return f"{d.name}, {d.line}, {d.area}, Maru {d.maru or 'none'}"


def request_station_change(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    title: str,
    upsert: Sequence[rules.StationData],
    retire: Sequence[str],
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Add, edit or retire stations. Retiring is blocked while somebody sits there or is in OJT there.
    With a configuration workflow the change waits for approval; without one it is applied now."""
    shop_row(session, plant_id, shop_id)
    for u in upsert:
        if u.maru not in ("", "A", "A/AR"):
            raise invalid(f"Maru of {u.code} must be empty, A or A/AR")
    loaded = load_ctx(session, plant_id, shop_id)
    block = rules.retire_blocked(retire, loaded.ctx.seats, loaded.ctx.placements)
    if block:
        raise conflict("seats-occupied", f"{block} still has people on it. Free the seats and close the OJT first")
    current = stations_of(session, shop_id)
    diff: list[dict[str, Any]] = []
    for u in upsert:
        old = current.get(u.code)
        if old is None:
            diff.append({"kind": "added", "section": "Stations", "label": u.code, "after": _station_line(u)})
        elif not rules.same_station(_sd(old), u):
            diff.append(
                {
                    "kind": "changed",
                    "section": "Stations",
                    "label": u.code,
                    "before": _station_line(_sd(old)),
                    "after": _station_line(u),
                }
            )
    for code in retire:
        if code in current:
            diff.append({"kind": "removed", "section": "Stations", "label": code, "before": current[code].name})
    if not diff:
        raise invalid("nothing to change")
    payload = {"shop_id": str(shop_id), "upsert": [u.__dict__ for u in upsert], "retire": list(retire)}
    steps = workflows.flow_steps(session, plant_id, "configuration", shop_id)
    out = _submit(
        session, plant_id, shop_id, "area", title, title, payload, steps, diff, "/stations/stations", "", actor
    )
    return {**out, "resource_id": None}


def _next_seq(session: Session, model: type[Station] | type[Seat], shop_id: uuid.UUID) -> int:
    return int(
        session.execute(
            sa.select(sa.func.coalesce(sa.func.max(model.seq), 0)).where(model.shop_id == shop_id)
        ).scalar_one()
    )


def apply_area_change(session: Session, plant_id: uuid.UUID, payload: dict[str, Any], actor: uuid.UUID | None) -> None:
    """Approval handler `area` (or a shop without a configuration workflow): edit known stations (their WIS
    stays), add new ones with a seat in both groups, retire stations and remove their station seats."""
    shop_id = uuid.UUID(str(payload["shop_id"]))
    upsert = [rules.StationData(**u) for u in payload.get("upsert", [])]
    retire = [str(x) for x in payload.get("retire", [])]
    current = stations_of(session, shop_id)
    seats = session.execute(sa.select(Seat).where(Seat.shop_id == shop_id)).scalars().all()
    plan = rules.area_plan(current, [s.code for s in seats if s.kind == "station"], upsert, retire)
    for u in plan.update:
        st = current[u.code]
        st.name, st.line, st.area, st.maru, st.four_m = u.name, u.line, u.area, u.maru, u.four_m
    seq = _next_seq(session, Station, shop_id)
    added: dict[str, Station] = {}
    for i, u in enumerate(plan.add, start=1):
        st = Station(
            plant_id=plant_id,
            shop_id=shop_id,
            code=u.code,
            name=u.name,
            line=u.line,
            area=u.area,
            maru=u.maru,
            four_m=u.four_m,
            wis_rev=1,
            seq=seq + i,
            created_by=actor,
        )
        session.add(st)
        session.flush()
        put_wis_rows(session, st, new_station_steps(u.name), actor)
        added[u.code] = st
    for code in plan.retire:
        st = current[code]
        st.deleted_at = now()
        st.deleted_by = actor
    if plan.drop_seat_codes:
        session.execute(
            sa.delete(Seat).where(
                Seat.shop_id == shop_id,
                Seat.kind == "station",
                Seat.code.in_(plan.drop_seat_codes),
                Seat.employee_id.is_(None),
            )
        )
    # Station seats stay before the cover seats of their group: new seats take the next seq and the
    # cover seats move behind them.
    seat_seq = _next_seq(session, Seat, shop_id)
    for i, (g, code) in enumerate(plan.new_seat_keys, start=1):
        session.add(
            Seat(
                plant_id=plant_id,
                shop_id=shop_id,
                seat_key=f"{g}-{code}",
                group_code=g,
                kind="station",
                code=code,
                station_id=added[code].id if code in added else None,
                seq=seat_seq + i,
                created_by=actor,
            )
        )
    if plan.new_seat_keys:
        session.execute(
            sa.update(Seat)
            .where(Seat.shop_id == shop_id, Seat.kind == "cover")
            .values(seq=Seat.seq + seat_seq + len(plan.new_seat_keys))
        )
    session.flush()


def _payloads(session: Session, req: Any, ids: Sequence[uuid.UUID]) -> list[dict[str, Any]]:
    rows = session.execute(
        sa.select(approval_part_t.c.payload).where(
            approval_part_t.c.request_id == req.id, approval_part_t.c.doc_key.in_([str(i) for i in ids])
        )
    ).scalars()
    return [r for r in rows if isinstance(r, dict)]


def _level_approved(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    for p in _payloads(session, req, ids):
        apply_level_change(session, req.plant_id, p, actor.user_id)


def _area_approved(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    for p in _payloads(session, req, ids):
        apply_area_change(session, req.plant_id, p, actor.user_id)


def _sent_back(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor, note: str) -> None:
    """The waiting change lives only in the part payload, so a returned request leaves nothing to undo."""


def _withdrawn(session: Session, req: Any, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    """As _sent_back."""


approvals.register_handler("level", approvals.Handler(_level_approved, _sent_back, _withdrawn))
approvals.register_handler("area", approvals.Handler(_area_approved, _sent_back, _withdrawn))


# ---------------------------------------------------------------- station imports
def _staff_employees(session: Session, plant_id: uuid.UUID, staff: Iterable[str]) -> dict[str, uuid.UUID]:
    staff = sorted(set(staff))
    if not staff:
        return {}
    rows = session.execute(
        sa.select(employee_t.c.emp_no, employee_t.c.id).where(
            employee_t.c.plant_id == plant_id, employee_t.c.emp_no.in_(staff), employee_t.c.deleted_at.is_(None)
        )
    ).all()
    return {r.emp_no: r.id for r in rows}


def import_checks(p: parse.Parsed) -> list[dict[str, str]]:
    return [{"check_key": c.id, "level": "warn", "text": c.text} for c in p.checks]


def import_diff(session: Session, shop_id: uuid.UUID, p: parse.Parsed) -> dict[str, Any]:
    app_rows = [_sd(s) for s in stations_of(session, shop_id).values()]
    file_rows = [rules.StationData(s.code, s.name, s.line, s.area, s.maru, s.four_m) for s in p.stations]
    d = rules.diff_stations(file_rows, app_rows)
    return {
        "added": [x.__dict__ for x in d.added],
        "changed": [x.__dict__ for x in d.changed],
        "retired_codes": d.removed,
    }


def upload_import(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    books: dict[str, dict[str, list[Row]]],
    names: dict[str, str],
    actor: uuid.UUID | None,
) -> StationImport:
    """Parse the uploaded files and keep the result with its checks and the station diff. Loads nothing."""
    shop_row(session, plant_id, shop_id)
    if not books:
        raise invalid("attach at least one file")
    p = parse.parse_files(parse.files_from_books(books))
    row = StationImport(
        plant_id=plant_id,
        shop_id=shop_id,
        files={"names": names},
        checks=import_checks(p),
        parsed=p.to_json(),
        diff=import_diff(session, shop_id, p),
        counts={
            "stations": len(p.stations),
            "seats": len(p.seats),
            "skills": len(p.skills),
            "leads": len(p.leads),
            "role_leads": len(p.role_leads),
            "offline": len(p.offline),
        },
        status="parsed",
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def get_import(session: Session, plant_id: uuid.UUID, import_id: uuid.UUID) -> StationImport:
    row = session.get(StationImport, import_id)
    if row is None or row.plant_id != plant_id:
        raise not_found("station import")
    return row


def apply_import(
    session: Session, plant_id: uuid.UUID, import_id: uuid.UUID, accept: Iterable[str], actor: uuid.UUID | None
) -> StationImport:
    imp = get_import(session, plant_id, import_id)
    if imp.status != "parsed":
        raise conflict("conflict", f"the import is already {imp.status}")
    keys = set(accept)
    open_keys = [c["check_key"] for c in imp.checks if c["check_key"] not in keys]
    if open_keys:
        raise conflict("conflict", f"tick every check first: {', '.join(open_keys)}")
    counts = load_parsed(session, plant_id, imp.shop_id, parse.Parsed.from_json(imp.parsed or {}), "Upload", actor)
    imp.status = "applied"
    imp.applied_at = now()
    imp.confirmed = True
    imp.confirmed_at = imp.applied_at
    imp.counts = {**(imp.counts or {}), "loaded": counts}
    session.flush()
    return imp


def ensure_employees(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    staff: dict[str, str],
    source: str,
    actor: uuid.UUID | None,
) -> dict[str, uuid.UUID]:
    """Employees for the staff IDs (staff -> shift), created when missing: category RA, name from nameFor."""
    have = _staff_employees(session, plant_id, staff)
    missing = [s for s in staff if s not in have]
    if missing:
        ra = category_id(session, plant_id, get_settings().stations_new_person_category)
        if ra is None:
            raise conflict("conflict", "category RA is missing; seed the masters first")
        for s in missing:
            eid = uuid.uuid4()
            session.execute(
                sa.insert(employee_t).values(
                    id=eid,
                    plant_id=plant_id,
                    shop_id=shop_id,
                    emp_no=s,
                    name=parse.name_for(s),
                    category_id=ra,
                    shift=staff[s] if staff[s] in ("A", "B", "C") else "A",
                    source=source,
                    joined_at=now(),
                    created_by=actor,
                )
            )
            have[s] = eid
    return have


def load_parsed(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, p: parse.Parsed, source: str, actor: uuid.UUID | None
) -> dict[str, int]:
    """Load parsed files: stations (first load only; later changes go through a station change request),
    seats with who sits there, skill levels (+ level events for 3 and 4), leads and offline staff.
    shortcut: seats not in the file are deleted with their history; keep them if a shop ever needs it."""
    counts = {
        "stations_added": 0,
        "seats": 0,
        "skills": 0,
        "level_events": 0,
        "employees_added": 0,
        "leads": 0,
        "offline": 0,
        "skipped_seats": 0,
        "skipped_skills": 0,
    }
    current = stations_of(session, shop_id)
    if not stations_of(session, shop_id, include_retired=True):
        for i, fst in enumerate(p.stations, start=1):
            new_st = Station(
                plant_id=plant_id,
                shop_id=shop_id,
                code=fst.code,
                name=fst.name,
                line=fst.line,
                area=fst.area,
                maru=fst.maru,
                four_m=fst.four_m,
                wis_rev=1,
                seq=i,
                created_by=actor,
            )
            session.add(new_st)
            session.flush()
            put_wis_rows(session, new_st, wis_for(fst.name, fst.four_m), actor)
            current[fst.code] = new_st
            counts["stations_added"] += 1
    staff: dict[str, str] = {}
    for seat in p.seats:
        if seat.staff_id:
            staff.setdefault(seat.staff_id, seat.group)
    for sk in p.skills:
        staff.setdefault(sk.staff_id, sk.group or "A")
    before = len(_staff_employees(session, plant_id, staff))
    emp = ensure_employees(session, plant_id, shop_id, staff, source, actor)
    counts["employees_added"] = len(emp) - before

    old = {s.seat_key: s for s in session.execute(sa.select(Seat).where(Seat.shop_id == shop_id)).scalars()}
    keep: set[str] = set()
    occupied: set[uuid.UUID] = set()
    for i, fseat in enumerate(p.seats, start=1):
        seat_st = current.get(fseat.code) if fseat.kind == "station" else None
        if fseat.kind == "station" and seat_st is None:
            counts["skipped_seats"] += 1
            continue
        who = emp.get(fseat.staff_id) if fseat.staff_id else None
        if who in occupied:
            who = None  # one person, one seat: the first seat in the file wins
        if who:
            occupied.add(who)
        row = old.get(fseat.seat_key)
        if row is None:
            row = Seat(plant_id=plant_id, shop_id=shop_id, seat_key=fseat.seat_key, created_by=actor)
            session.add(row)
        row.group_code, row.kind, row.code, row.seq = fseat.group, fseat.kind, fseat.code, i
        row.station_id = seat_st.id if seat_st else None
        row.employee_id = who
        row.import_staff_no = fseat.staff_id
        keep.add(fseat.seat_key)
        counts["seats"] += 1
    gone = [k for k in old if k not in keep]
    if gone:
        session.execute(sa.delete(Seat).where(Seat.shop_id == shop_id, Seat.seat_key.in_(gone)))

    matrix = {
        (r.employee_id, r.station_id): r
        for r in session.execute(
            sa.select(EmployeeSkill).where(
                EmployeeSkill.station_id.in_([s.id for s in current.values()] or [uuid.uuid4()])
            )
        ).scalars()
    }
    for sk in p.skills:
        sk_st = current.get(sk.code)
        who = emp.get(sk.staff_id)
        if sk_st is None or who is None:
            counts["skipped_skills"] += 1
            continue
        level = max(0, min(4, sk.level))
        prev = matrix.get((who, sk_st.id))
        before_level = prev.level if prev else 0
        if prev is None:
            prev = EmployeeSkill(
                plant_id=plant_id, employee_id=who, station_id=sk_st.id, level=level, source="import", created_by=actor
            )
            session.add(prev)
            matrix[(who, sk_st.id)] = prev
        prev.level, prev.source = level, "import"
        counts["skills"] += 1
        if level >= rules.SKILLED and level != before_level:
            session.add(
                LevelEvent(
                    plant_id=plant_id,
                    employee_id=who,
                    station_id=sk_st.id,
                    from_level=before_level,
                    to_level=level,
                    source="import",
                    created_by=actor,
                )
            )
            counts["level_events"] += 1

    session.execute(sa.delete(StationLead).where(StationLead.shop_id == shop_id))
    lead_emp = _staff_employees(session, plant_id, [x.staff_id for x in [*p.leads, *p.role_leads]])
    seen: set[tuple[str, str, str, str]] = set()
    for origin, rows in (("deployment", p.leads), ("role_master", p.role_leads)):
        for lead in rows:
            k = (origin, lead.role, lead.group, lead.staff_id)
            if k in seen:
                continue
            seen.add(k)
            session.add(
                StationLead(
                    plant_id=plant_id,
                    shop_id=shop_id,
                    group_code=lead.group,
                    role=lead.role,
                    staff_no=lead.staff_id,
                    origin=origin,
                    employee_id=lead_emp.get(lead.staff_id),
                    created_by=actor,
                )
            )
            counts["leads"] += 1
    session.execute(sa.delete(StationOfflineStaff).where(StationOfflineStaff.shop_id == shop_id))
    for o in p.offline:
        session.add(
            StationOfflineStaff(
                plant_id=plant_id, shop_id=shop_id, label=o.label, staff_no=o.staff_id, created_by=actor
            )
        )
        counts["offline"] += 1
    session.flush()
    return counts


# ---------------------------------------------------------------- reads
def effective_skills(c: rules.Ctx) -> list[tuple[str, str, int, str]]:
    """(employee, station code, level, source) for every pair with a matrix row, a level event or a batch pass."""
    pairs: dict[tuple[str, str], str] = {}
    for e, m in c.skills.items():
        for code in m:
            pairs[(e, code)] = "import"
    for lv in reversed(c.levels):
        pairs[(lv.employee_id, lv.code)] = lv.source
    for bp in c.batch_passes:
        pairs.setdefault((bp.employee_id, bp.code), "ojt")
    return [(e, code, rules.level_of(c, e, code), src) for (e, code), src in sorted(pairs.items())]


def shops_in_scope(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> list[uuid.UUID]:
    if shop_id is not None:
        shop_row(session, plant_id, shop_id)
        return [shop_id]
    return list(session.execute(sa.select(Station.shop_id).where(Station.plant_id == plant_id).distinct()).scalars())
