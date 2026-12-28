"""Integration (W2-8).

Revision ID: 0007_integration
Revises: 0006_exam
Create Date: 2026-12-28

- job_run.mode (full | delta) and job_run.watermark: the HR sync keeps its delta watermark per plant on the
  last good run (docs/hr-feed.md section 2).
- employee_history.kind gets 'leave': the HR sync writes a 'Left' line when it soft-removes a leaver.
- login_failure: sign-in failures in a shared table, so the rate limit holds with N backend replicas. It has no
  plant_id: the keys (a login, or plant + employee number) are checked before anyone is signed in to a plant.
Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0007_integration"
down_revision = "0006_exam"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)
HISTORY_KINDS = ["join", "move", "role", "cert", "award", "level"]


def _history_check(kinds: list[str]) -> None:
    vals = ", ".join(f"'{k}'" for k in kinds)
    op.drop_constraint("ck_employee_history_kind", "employee_history", type_="check")
    op.create_check_constraint("ck_employee_history_kind", "employee_history", f"kind IN ({vals})")


def upgrade() -> None:
    _history_check([*HISTORY_KINDS, "leave"])
    op.add_column("job_run", sa.Column("mode", sa.Text, nullable=True))
    op.add_column("job_run", sa.Column("watermark", TSTZ, nullable=True))
    op.create_check_constraint("ck_job_run_mode", "job_run", "mode IS NULL OR mode IN ('full', 'delta')")
    op.create_index(
        "ix_job_run_watermark",
        "job_run",
        ["plant_id", "job_name", "finished_at"],
        postgresql_where=sa.text("status = 'done' AND watermark IS NOT NULL"),
    )

    op.create_table(
        "login_failure",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("key", sa.Text, nullable=False),
        sa.Column("failed_at", TSTZ, nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_login_failure_key_failed_at", "login_failure", ["key", "failed_at"])
    op.create_index("ix_login_failure_failed_at", "login_failure", ["failed_at"])


def downgrade() -> None:
    op.execute("DELETE FROM employee_history WHERE kind = 'leave'")
    _history_check(HISTORY_KINDS)
    op.drop_table("login_failure")
    op.drop_index("ix_job_run_watermark", table_name="job_run")
    op.drop_constraint("ck_job_run_mode", "job_run", type_="check")
    op.drop_column("job_run", "watermark")
    op.drop_column("job_run", "mode")
