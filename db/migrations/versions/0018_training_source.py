"""training.source_training_id: a shop's linked copy of an Enterprise training (30 Dec).

When an Enterprise training goes live, every other shop of the plant gets a linked copy. This column points
the copy at its source training, so later changes of the source flow to the copies.

Revision ID: 0018_training_source
Revises: 0017_history_id_change
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0018_training_source"
down_revision = "0017_history_id_change"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("training", sa.Column("source_training_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.create_index("ix_training_source_training_id", "training", ["source_training_id"])


def downgrade() -> None:
    op.drop_index("ix_training_source_training_id", table_name="training")
    op.drop_column("training", "source_training_id")
