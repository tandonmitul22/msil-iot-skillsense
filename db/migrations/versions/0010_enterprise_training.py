"""Enterprise training flag (wave 5b).

Revision ID: 0010_enterprise_training
Revises: 0009_profile_fields
Create Date: 2026-12-29

training_version.enterprise: "Enterprise training (required for everyone)". Set only in Add training and Edit
training, so it is versioned with the rest of the training content (a change goes through the Edit approval).
The library coverage check lists every live enterprise training of the plant that a shop does not have
(replaces the prototype's fixed codes ENT-01..03). Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0010_enterprise_training"
down_revision = "0009_profile_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "training_version",
        sa.Column("enterprise", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("training_version", "enterprise")
