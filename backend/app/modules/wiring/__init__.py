"""Cross-module wiring (W2-8): approval handlers, ports and jobs that join two modules.

Imported once at start-up: `include_module_routers` imports every package under app.modules (this one has no
router), the job CLIs import it (app/jobs/_cli.py), and so do the tests (tests/conftest.py). Registering twice is
harmless: every registry is a dict keyed by kind or job name.

| Hook | From -> to |
|---|---|
| approvals handler `batch` | Forming a batch (WF-16) decision -> batches.service.on_start_decided |
| approvals handler `employee` | Adding an employee (WF-17) decision -> people.service.employee_request_* |
| stations area gate resolver | pathways journey -> stations "Area / line allocation" gate pass |
| jobs `approval-deadlines`, `batch-deadlines`, `refresher-run` | org job registry -> approvals, batches, workflows |
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.modules.approvals import org as aorg
from app.modules.approvals import service as approvals
from app.modules.approvals.models import ApprovalRequest
from app.modules.batches import service as batches
from app.modules.org.jobs import JobOutcome, register_job
from app.modules.org.models import Shop
from app.modules.pathways import service as pathways
from app.modules.people import service as people
from app.modules.stations import rules as station_rules
from app.modules.stations import service as stations
from app.modules.workflows import service as workflows

JOB_ROLES = frozenset({"central", "pctl", "sadmin"})


# ---------------------------------------------------------------- approvals handlers
def _batch_approved(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    batches.on_start_decided(session, req.plant_id, ids, True)


def _batch_sent_back(
    session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor, note: str
) -> None:
    batches.on_start_decided(session, req.plant_id, ids, False, note)


def _batch_withdrawn(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    batches.on_start_withdrawn(session, req.plant_id, ids)


def _employee_approved(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    people.employee_request_approved(session, req.plant_id, ids)


def _employee_sent_back(
    session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor, note: str
) -> None:
    people.employee_request_dropped(session, req.plant_id, ids)


def _employee_withdrawn(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: approvals.Actor) -> None:
    people.employee_request_dropped(session, req.plant_id, ids)


# ---------------------------------------------------------------- stations gate
def _area_gate(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID) -> station_rules.Stage | None:
    g = pathways.current_gate(session, plant_id, employee_id)
    if g is None:
        return None
    return station_rules.Stage(g["pathway_id"], g["stage_key"], g["name"], g["type"], True)


# ---------------------------------------------------------------- jobs
def _system(plant_id: uuid.UUID) -> CurrentUser:
    """The job's own caller for read-only service calls (staff of the plant, no person behind it)."""
    return CurrentUser("system", str(plant_id), frozenset({"central"}))


def approval_deadlines_job(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
    did = approvals.check_deadlines(session, plant_id)
    return JobOutcome(summary=f"{len(did)} late steps handled")


def batch_deadlines_job(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
    n = batches.run_result_deadlines(session, plant_id)
    return JobOutcome(summary=f"{n} late result steps handled")


def _former(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> CurrentUser:
    """Who forms an automatic refresher batch: the first person holding the refresher flow's batch role."""
    f = workflows.active_flow(session, plant_id, shop_id)
    role = aorg.role_codes_by_id(session, [f.batch_role_id]).get(f.batch_role_id, "") if f and f.batch_role_id else ""
    who = aorg.step_people(session, plant_id, role, shop_id, f.batch_people if f else None) if role else []
    if not who:
        raise ValueError(f"nobody holds the refresher batch role {role or '(none)'} in shop {shop_id}")
    return CurrentUser(str(who[0]), str(plant_id), frozenset({role}), frozenset({str(shop_id)}))


def refresher_groups(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[workflows.DueGroup]:
    rows = batches.refreshers_due(session, _system(plant_id), plant_id, shop_id, None)
    return [
        workflows.DueGroup(
            key=str(r["group_key"]),
            training_id=uuid.UUID(str(r["training_id"])),
            name=str(r["name"]),
            due=date.fromisoformat(str(r["due_on"])),
            start=date.fromisoformat(str(r["start_on"])),
            employee_ids=[uuid.UUID(str(e)) for e in r["employee_ids"]],
        )
        for r in rows
    ]


def refresher_run_shop(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, today: date | None = None
) -> list[str]:
    """runRefreshers for one shop: due groups from batches, auto-formed batches through batches.create_batch."""

    def form_batch(g: workflows.DueGroup, refresher_id: uuid.UUID, start: date) -> str:
        user = _former(session, plant_id, shop_id)
        body: dict[str, Any] = {
            "shop_id": str(shop_id),
            "training_id": str(refresher_id),
            "kind": "refresher",
            "employee_ids": [str(e) for e in g.employee_ids],
            "start_on": start.isoformat(),
            "evaluator_id": user.user_id,
            "name": f"{g.name} refresher",
        }
        # The due list already decided who needs it; the batch is formed as the flow's batch role.
        return str(batches.create_batch(session, user, plant_id, body, check_people=False)["id"])

    return workflows.run_refreshers(
        session, plant_id, shop_id, refresher_groups(session, plant_id, shop_id), form_batch, today
    )


def refresher_run_job(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
    shops = [shop_id] if shop_id else list(session.scalars(select(Shop.id).where(Shop.plant_id == plant_id)))
    did: list[str] = []
    for s in shops:
        did += refresher_run_shop(session, plant_id, s)
    return JobOutcome(summary=f"{len(did)} refresher steps in {len(shops)} shops" + (f": {did[0]}" if did else ""))


def wire() -> None:
    approvals.register_handler("batch", approvals.Handler(_batch_approved, _batch_sent_back, _batch_withdrawn))
    approvals.register_handler(
        "employee", approvals.Handler(_employee_approved, _employee_sent_back, _employee_withdrawn)
    )
    stations.set_area_gate_resolver(_area_gate)
    register_job("approval-deadlines", approval_deadlines_job, roles=JOB_ROLES, schedule="every 15 min")
    register_job("batch-deadlines", batch_deadlines_job, roles=JOB_ROLES, schedule="every 15 min")
    register_job("refresher-run", refresher_run_job, roles=JOB_ROLES, schedule="daily 06:00 plant time")


wire()
