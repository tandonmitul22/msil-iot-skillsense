"""Platform admins (wave 4, developer admin page).

Revision ID: 0008_platform_admin
Revises: 0007_integration
Create Date: 2026-12-29

- platform_admin: developer accounts for /api/v1/admin. Not plant-scoped and separate from app_user.
- platform_admin_refresh_token: refresh rotation with reuse detection, same pattern as refresh_token (0002_auth).
- activity: admin writes are logged here too. activity.admin_id says which admin; such rows have no plant and no
  shop (plant_id and shop_id become nullable), so they never show in a plant's activity feed and never block a
  plant or shop delete. Staff rows keep both ids (ck_activity_owner).
Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0008_platform_admin"
down_revision = "0007_integration"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)


def _stamps() -> list[sa.Column]:
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
    ]


def upgrade() -> None:
    op.create_table(
        "platform_admin",
        *_stamps(),
        sa.Column("login", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("password_hash", sa.Text, nullable=False),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column("last_login_at", TSTZ, nullable=True),
    )
    op.create_index("uq_platform_admin_login", "platform_admin", [sa.text("lower(login)")], unique=True)

    op.create_table(
        "platform_admin_refresh_token",
        *_stamps(),
        sa.Column(
            "admin_id", UUID(as_uuid=True), sa.ForeignKey("platform_admin.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("family_id", UUID(as_uuid=True), nullable=False),
        sa.Column("token_hash", sa.Text, nullable=False),
        sa.Column("expires_at", TSTZ, nullable=False),
        sa.Column("used_at", TSTZ, nullable=True),
        sa.Column("revoked_at", TSTZ, nullable=True),
    )
    op.create_index(
        "uq_platform_admin_refresh_token_token_hash", "platform_admin_refresh_token", ["token_hash"], unique=True
    )
    op.create_index("ix_platform_admin_refresh_token_family_id", "platform_admin_refresh_token", ["family_id"])
    op.create_index("ix_platform_admin_refresh_token_admin_id", "platform_admin_refresh_token", ["admin_id"])
    op.create_index("ix_platform_admin_refresh_token_expires_at", "platform_admin_refresh_token", ["expires_at"])

    for t in ("platform_admin", "platform_admin_refresh_token"):
        op.execute(
            f"CREATE TRIGGER trg_{t}_updated_at BEFORE UPDATE ON {t} FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
        )

    op.add_column(
        "activity",
        sa.Column(
            "admin_id", UUID(as_uuid=True), sa.ForeignKey("platform_admin.id", ondelete="SET NULL"), nullable=True
        ),
    )
    op.create_index("ix_activity_admin_id_created_at", "activity", ["admin_id", "created_at"])
    op.alter_column("activity", "plant_id", nullable=True)
    op.alter_column("activity", "shop_id", nullable=True)
    # Admin rows: no plant, no shop (by_name keeps the admin's name if the admin row is ever removed).
    op.create_check_constraint(
        "ck_activity_owner",
        "activity",
        "(plant_id IS NOT NULL AND shop_id IS NOT NULL) OR (plant_id IS NULL AND shop_id IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint("ck_activity_owner", "activity", type_="check")
    op.execute("DELETE FROM activity WHERE plant_id IS NULL OR shop_id IS NULL")
    op.alter_column("activity", "shop_id", nullable=False)
    op.alter_column("activity", "plant_id", nullable=False)
    op.drop_index("ix_activity_admin_id_created_at", table_name="activity")
    op.drop_column("activity", "admin_id")
    op.drop_table("platform_admin_refresh_token")
    op.drop_table("platform_admin")
