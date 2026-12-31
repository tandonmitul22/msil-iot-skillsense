"""Exam check-in and the evaluator's roll call (issue 42 / 22).

Revision ID: 0015_exam_checkin
Revises: 0014_no_conditional
Create Date: 2026-12-30

- exam_session.started_at: when the evaluator pressed Start test (attempts open only after it).
- exam_checkin: one row per person per exam session. joined_at = the person typed their employee ID on a phone
  or the evaluator's desktop; present = the evaluator marked them present (Take attendance). No auto attendance.
Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0015_exam_checkin"
down_revision = "0014_no_conditional"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)


def upgrade() -> None:
    op.add_column("exam_session", sa.Column("started_at", TSTZ, nullable=True))
    op.create_table(
        "exam_checkin",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
        sa.Column(
            "session_id", UUID(as_uuid=True), sa.ForeignKey("exam_session.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("employee_id", UUID(as_uuid=True), sa.ForeignKey("employee.id", ondelete="CASCADE"), nullable=False),
        sa.Column("joined_at", TSTZ, nullable=True),
        sa.Column("present", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("marked_at", TSTZ, nullable=True),
        sa.Column("marked_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
        sa.UniqueConstraint("session_id", "employee_id", name="uq_exam_checkin_session_employee"),
    )
    op.create_index("ix_exam_checkin_plant_id", "exam_checkin", ["plant_id"])
    op.create_index("ix_exam_checkin_session_id", "exam_checkin", ["session_id"])
    op.execute(
        "CREATE TRIGGER trg_exam_checkin_updated_at BEFORE UPDATE ON exam_checkin "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
    )


def downgrade() -> None:
    op.drop_table("exam_checkin")
    op.drop_column("exam_session", "started_at")
