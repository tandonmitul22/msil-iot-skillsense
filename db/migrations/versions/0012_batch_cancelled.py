"""Batch status Cancelled (gap 7).

Revision ID: 0012_batch_cancelled
Revises: 0011_plant_station_codes
Create Date: 2026-12-29

A batch made by mistake or no longer needed can be cancelled with a reason (the reason goes to batch_event).
Only the check constraint on batch.status changes. Hand-written, same conventions as 0001.
"""

from __future__ import annotations

from alembic import op

revision = "0012_batch_cancelled"
down_revision = "0011_plant_station_codes"
branch_labels = None
depends_on = None

OLD = ["Planned", "Pre-test open", "Training", "Test open", "Scoring", "Approval", "Done"]
NEW = [*OLD, "Cancelled"]


def _cond(values: list[str]) -> str:
    return "status IN (" + ", ".join("'" + v.replace("'", "''") + "'" for v in values) + ")"


def upgrade() -> None:
    op.drop_constraint("ck_batch_status", "batch", type_="check")
    op.create_check_constraint("ck_batch_status", "batch", _cond(NEW))


def downgrade() -> None:
    op.execute("UPDATE batch SET status = 'Done' WHERE status = 'Cancelled'")
    op.drop_constraint("ck_batch_status", "batch", type_="check")
    op.create_check_constraint("ck_batch_status", "batch", _cond(OLD))
