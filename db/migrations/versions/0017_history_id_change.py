"""employee_history.kind 'id_change' (HR sync: an employee ID changed, issue 31).

0016_hr_sync adds it too, but a database upgraded to an early copy of 0016 does not have it. This one sets the
check again (same list), so every database ends up the same.

Revision ID: 0017_history_id_change
Revises: 0016_hr_sync
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0017_history_id_change"
down_revision = "0016_hr_sync"
branch_labels = None
depends_on = None

KINDS = ["join", "move", "role", "cert", "award", "level", "leave", "id_change"]


def upgrade() -> None:
    vals = ", ".join(f"'{k}'" for k in KINDS)
    op.drop_constraint("ck_employee_history_kind", "employee_history", type_="check")
    op.create_check_constraint("ck_employee_history_kind", "employee_history", f"kind IN ({vals})")


def downgrade() -> None:
    pass  # 0016_hr_sync's downgrade removes 'id_change'
