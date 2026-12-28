"""Content gaps for trainings, pathways, workflows, approvals and the inbox (W2-3).

Revision ID: 0004_content
Revises: 0003_stations
Create Date: 2026-12-28

Paper requests are notices of kind 'paper' (store/notices.ts requestPaper), so no paper_request
table is needed. The API's PaperRequest names the training and the batch it is for; the notice
had no columns for them, so they are added here.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0004_content"
down_revision = "0003_stations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notice", sa.Column("training_id", UUID(as_uuid=True), nullable=True))
    op.add_column("notice", sa.Column("batch_id", UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_notice_training_id", "notice", "training", ["training_id"], ["id"], ondelete="SET NULL")
    op.create_foreign_key("fk_notice_batch_id", "notice", "batch", ["batch_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_notice_training_id", "notice", ["training_id"])
    op.create_index("ix_notice_batch_id", "notice", ["batch_id"])
    # One open paper request per paper (notices.ts requestPaper: a second ask adds the name).
    op.create_index(
        "uq_notice_open_paper_request",
        "notice",
        ["plant_id", "paper_key"],
        unique=True,
        postgresql_where=sa.text("kind = 'paper' AND closed_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_notice_open_paper_request", table_name="notice")
    op.drop_index("ix_notice_batch_id", table_name="notice")
    op.drop_index("ix_notice_training_id", table_name="notice")
    op.drop_constraint("fk_notice_batch_id", "notice", type_="foreignkey")
    op.drop_constraint("fk_notice_training_id", "notice", type_="foreignkey")
    op.drop_column("notice", "batch_id")
    op.drop_column("notice", "training_id")
