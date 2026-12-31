"""HR sync for the iot-smm-staff-details-temp feed (issues 31, 32).

- plant.hr_id / shop.hr_id: the HR system's numbers (plant_id / shop_id ints) for each plant and shop.
- employee.shift may be NULL: HR has no shift; the shop sets it ("Not set" until then). Non-null values keep the check.
- employee.hr_temp_id: the temporary HR ID (T-...) a person came in with, kept after the real ID arrives.
- hr_review: rows the sync could not decide (unknown status, shop or category, unsure match, ID clash).

Revision ID: 0016_hr_sync
Revises: 0015_exam_checkin
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "0016_hr_sync"
down_revision = "0015_exam_checkin"
branch_labels = None
depends_on = None

TSTZ = sa.DateTime(timezone=True)
HISTORY_KINDS = ["join", "move", "role", "cert", "award", "level", "leave"]


def _history_check(kinds: list[str]) -> None:
    vals = ", ".join(f"'{k}'" for k in kinds)
    op.drop_constraint("ck_employee_history_kind", "employee_history", type_="check")
    op.create_check_constraint("ck_employee_history_kind", "employee_history", f"kind IN ({vals})")


def upgrade() -> None:
    _history_check([*HISTORY_KINDS, "id_change"])
    op.add_column("plant", sa.Column("hr_id", sa.Integer(), nullable=True))
    op.create_index("ux_plant_hr_id", "plant", ["hr_id"], unique=True, postgresql_where=sa.text("hr_id IS NOT NULL"))
    op.add_column("shop", sa.Column("hr_id", sa.Integer(), nullable=True))
    op.create_index(
        "ux_shop_plant_hr_id", "shop", ["plant_id", "hr_id"], unique=True, postgresql_where=sa.text("hr_id IS NOT NULL")
    )
    op.alter_column("employee", "shift", existing_type=sa.Text(), nullable=True)
    op.add_column("employee", sa.Column("hr_temp_id", sa.Text(), nullable=True))
    op.create_table(
        "hr_review",
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("plant_id", pg.UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="CASCADE"), nullable=False),
        sa.Column("shop_id", pg.UUID(as_uuid=True), sa.ForeignKey("shop.id", ondelete="SET NULL"), nullable=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("emp_no", sa.Text(), nullable=False),
        sa.Column("employee_id", pg.UUID(as_uuid=True), sa.ForeignKey("employee.id", ondelete="SET NULL"), nullable=True),
        sa.Column("candidate_ids", pg.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("row", pg.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="open"),
        sa.Column("resolved_by", pg.UUID(as_uuid=True), nullable=True),
        sa.Column("resolved_at", TSTZ, nullable=True),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.func.now()),
        sa.Column("created_by", pg.UUID(as_uuid=True), nullable=True),
        sa.CheckConstraint("kind IN ('status', 'shop', 'category', 'match', 'id_change')", name="ck_hr_review_kind"),
        sa.CheckConstraint("status IN ('open', 'resolved', 'ignored')", name="ck_hr_review_status"),
    )
    op.create_index("ix_hr_review_plant_status", "hr_review", ["plant_id", "status"])


def downgrade() -> None:
    op.drop_index("ix_hr_review_plant_status", table_name="hr_review")
    op.drop_table("hr_review")
    op.drop_column("employee", "hr_temp_id")
    op.execute("UPDATE employee SET shift = 'A' WHERE shift IS NULL")
    op.alter_column("employee", "shift", existing_type=sa.Text(), nullable=False)
    op.drop_index("ux_shop_plant_hr_id", table_name="shop")
    op.drop_column("shop", "hr_id")
    op.drop_index("ux_plant_hr_id", table_name="plant")
    op.drop_column("plant", "hr_id")
    op.execute("UPDATE employee_history SET kind = 'move' WHERE kind = 'id_change'")
    _history_check(HISTORY_KINDS)
