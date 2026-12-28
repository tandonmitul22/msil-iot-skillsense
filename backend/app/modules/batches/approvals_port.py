"""Port to the approvals engine (W2-3) for Workflows > Forming a batch (WF-16).

A shop with a live `batch` workflow sends a new batch for approval before teaching starts; without one the batch
can start at once. The steps come from `workflows.flow_steps(..., "batch", shop)`; the request is made by
`approvals.service.submit` (kind `batch`, one part per batch). The decision comes back through the `batch`
handler registered in app.modules.wiring, which calls `batches.service.on_start_decided`.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable

from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.modules.approvals import service as approvals
from app.modules.approvals.service import StepDef
from app.modules.batches.models import Batch
from app.modules.workflows import service as workflows

Submit = Callable[[Session, Batch, CurrentUser, list[StepDef]], uuid.UUID]


def _engine_submit(session: Session, b: Batch, user: CurrentUser, steps: list[StepDef]) -> uuid.UUID:
    actor = approvals.actor_for(session, user.user_id, user.roles)
    req = approvals.submit(
        session,
        b.plant_id,
        actor,
        b.shop_id,
        "batch",
        [approvals.PartIn("batch", b.id, b.name, f"{b.start_on.isoformat()}")],
        f"Start batch {b.name}",
        b.start_on.isoformat(),
        f"/batches/{b.id}",
        [{"field": "start_on", "after": b.start_on.isoformat()}],
        "",
        steps,
    )
    return req.id


_submit: Submit = _engine_submit


def set_submitter(fn: Submit | None) -> None:
    """Swap how a batch start request is made (tests may register a fake). None restores the approvals engine."""
    global _submit  # one process-wide port
    _submit = fn or _engine_submit


def batch_steps(session: Session, b: Batch) -> list[StepDef]:
    """Steps of the shop's live `batch` workflow, empty when none applies (or the screen is switched off)."""
    return workflows.flow_steps(session, b.plant_id, "batch", b.shop_id) or []


def submit_batch_start(session: Session, b: Batch, user: CurrentUser) -> uuid.UUID | None:
    """None = no workflow: start at once. Else the approval request id (approved at once when no step is left)."""
    steps = batch_steps(session, b)
    if not steps:
        return None
    return _submit(session, b, user, steps)
