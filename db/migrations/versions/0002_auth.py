"""Auth and job tables (W2-1).

Revision ID: 0002_auth
Revises: 0001_initial
Create Date: 2026-12-28

Adds refresh_token (rotation + reuse detection), employee_otp (tablet sign-in codes), idempotency_key
(stored replies for Idempotency-Key, 24 h), job_run (background job history) and app_user.preferences
(GET/PATCH /me). Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0002_auth"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)
TABLES = ["refresh_token", "employee_otp", "idempotency_key", "job_run"]
JOB_NAMES = ["hr-sync", "approval-deadlines", "batch-deadlines", "refresher-run", "level-sync"]
JOB_STATUSES = ["queued", "running", "done", "failed"]


def base() -> list[sa.Column]:
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
    ]


def enum_check(table: str, col: str, values: list[str]) -> sa.CheckConstraint:
    vals = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{col} IN ({vals})", name=f"ck_{table}_{col}")


def upgrade() -> None:
    op.add_column("app_user", sa.Column("preferences", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")))

    op.create_table(
        "refresh_token",
        *base(),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="CASCADE"), nullable=True),
        sa.Column("employee_id", UUID(as_uuid=True), sa.ForeignKey("employee.id", ondelete="CASCADE"), nullable=True),
        sa.Column("family_id", UUID(as_uuid=True), nullable=False),
        sa.Column("token_hash", sa.Text, nullable=False),
        sa.Column("expires_at", TSTZ, nullable=False),
        sa.Column("used_at", TSTZ, nullable=True),
        sa.Column("revoked_at", TSTZ, nullable=True),
        sa.CheckConstraint("num_nonnulls(user_id, employee_id) = 1", name="ck_refresh_token_subject"),
    )
    op.create_index("uq_refresh_token_token_hash", "refresh_token", ["token_hash"], unique=True)
    op.create_index("ix_refresh_token_family_id", "refresh_token", ["family_id"])
    op.create_index("ix_refresh_token_user_id", "refresh_token", ["user_id"])
    op.create_index("ix_refresh_token_employee_id", "refresh_token", ["employee_id"])
    op.create_index("ix_refresh_token_expires_at", "refresh_token", ["expires_at"])

    op.create_table(
        "employee_otp",
        *base(),
        sa.Column("employee_id", UUID(as_uuid=True), sa.ForeignKey("employee.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code_hash", sa.Text, nullable=False),
        sa.Column("expires_at", TSTZ, nullable=False),
        sa.Column("attempts", sa.Integer, nullable=False, server_default="0"),
        sa.Column("used_at", TSTZ, nullable=True),
    )
    op.create_index("ix_employee_otp_employee_id_created_at", "employee_otp", ["employee_id", "created_at"])

    op.create_table(
        "idempotency_key",
        *base(),
        # Caller id from the token `sub`: an app_user id, or an employee id for trainee tokens (no FK).
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("key", UUID(as_uuid=True), nullable=False),
        sa.Column("request_hash", sa.Text, nullable=False),
        sa.Column("status_code", sa.Integer, nullable=True),
        sa.Column("response", JSONB, nullable=True),
        sa.Column("expires_at", TSTZ, nullable=False),
    )
    op.create_index("uq_idempotency_key_plant_user_key", "idempotency_key", ["plant_id", "user_id", "key"], unique=True)
    op.create_index("ix_idempotency_key_expires_at", "idempotency_key", ["expires_at"])

    op.create_table(
        "job_run",
        *base(),
        sa.Column("job_name", sa.Text, nullable=False),
        sa.Column("shop_id", UUID(as_uuid=True), sa.ForeignKey("shop.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.Text, nullable=False, server_default="queued"),
        sa.Column("started_at", TSTZ, nullable=True),
        sa.Column("finished_at", TSTZ, nullable=True),
        sa.Column("summary", sa.Text, nullable=True),
        sa.Column("pending", sa.Integer, nullable=True),
        sa.Column("error", sa.Text, nullable=True),
        enum_check("job_run", "job_name", JOB_NAMES),
        enum_check("job_run", "status", JOB_STATUSES),
    )
    op.create_index("ix_job_run_plant_id_job_name_created_at", "job_run", ["plant_id", "job_name", "created_at"])
    op.create_index("ix_job_run_shop_id", "job_run", ["shop_id"])
    # One queued or running run per job and plant: a second trigger gets 409.
    op.create_index(
        "uq_job_run_active",
        "job_run",
        ["plant_id", "job_name"],
        unique=True,
        postgresql_where=sa.text("status IN ('queued', 'running')"),
    )

    for t in TABLES:
        op.create_index(f"ix_{t}_plant_id", t, ["plant_id"])
        op.execute(
            f"CREATE TRIGGER trg_{t}_updated_at BEFORE UPDATE ON {t} FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
        )


def downgrade() -> None:
    for t in reversed(TABLES):
        op.drop_table(t)
    op.drop_column("app_user", "preferences")
