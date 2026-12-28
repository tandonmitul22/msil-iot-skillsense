"""Port to the approvals engine (W2-3) for Workflows > Forming a batch (WF-16).

A shop with a live `batch` workflow sends a new batch for approval before teaching starts; without one the batch
can start at once. Creating the approval request is the engine's job (approval_request / approval_step belong to
W2-3), so this port only finds out whether a workflow applies and hands over.

TODO(W2-3): when app.modules.approvals exposes a submit function, call it from `_submit` and have its decision
handler call batches.service.on_start_decided(session, plant_id, batch_ids, approved, note).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.core.errors import ProblemError
from app.modules.batches.models import Batch

U = UUID(as_uuid=True)
workflow_t = sa.table(
    "workflow",
    sa.column("id", U),
    sa.column("plant_id", U),
    sa.column("shop_id", U),
    sa.column("use", sa.Text),
    sa.column("live_version_id", U),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
wv_t = sa.table("workflow_version", sa.column("id", U), sa.column("steps", JSONB))
setup_t = sa.table("workflow_setup", sa.column("shop_id", U), sa.column("enabled", JSONB))

Submit = Callable[[Session, Batch, CurrentUser, list[Mapping[str, Any]]], uuid.UUID]
_submit: Submit | None = None


def set_submitter(fn: Submit | None) -> None:
    """The approvals engine registers how a batch start request is made (tests register a fake)."""
    global _submit  # one process-wide port
    _submit = fn


def batch_steps(session: Session, b: Batch) -> list[Mapping[str, Any]]:
    """Steps of the live `batch` workflow for the batch's shop (or plant-wide), empty when none applies."""
    enabled = session.scalar(sa.select(setup_t.c.enabled).where(setup_t.c.shop_id == b.shop_id))
    if isinstance(enabled, Mapping) and enabled.get("batch") is False:
        return []
    row = session.execute(
        sa.select(wv_t.c.steps)
        .join(workflow_t, workflow_t.c.live_version_id == wv_t.c.id)
        .where(
            workflow_t.c.plant_id == b.plant_id,
            workflow_t.c.use == "batch",
            workflow_t.c.deleted_at.is_(None),
            sa.or_(workflow_t.c.shop_id == b.shop_id, workflow_t.c.shop_id.is_(None)),
        )
        .order_by(workflow_t.c.shop_id.is_(None))  # the shop's own first
    ).first()
    steps = row.steps if row is not None else None
    return [s for s in steps if isinstance(s, Mapping)] if isinstance(steps, list) else []


def submit_batch_start(session: Session, b: Batch, user: CurrentUser) -> uuid.UUID | None:
    """None = no workflow: start at once. Else the approval request id."""
    steps = batch_steps(session, b)
    if not steps:
        return None
    if _submit is None:
        raise ProblemError(
            503, "not-ready", "This shop needs approval to start a batch; the approvals engine is not wired yet"
        )
    return _submit(session, b, user, steps)
