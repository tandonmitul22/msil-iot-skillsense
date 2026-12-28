"""Stations additions (W2-2).

Revision ID: 0003_stations
Revises: 0002_auth
Create Date: 2026-12-28

- seat_plan_confirmation: one row each time a shop confirms its seat plan
  (POST /plants/{plant_id}/shops/{shop_id}/seat-plan-confirmations).
- station_import: status, parsed result, station diff, row counts and applied_at, so an upload can be
  parsed first (POST /station-imports), read back (GET) and loaded later (POST .../apply).
- station.seq, seat.seq: the file order the screens list them in.
`dismissed_suggestion` is not added: 0001 already has training_suggestion_dismissal (W2-3).
Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0003_stations"
down_revision = "0002_auth"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)
IMPORT_STATUSES = ["parsed", "applied", "failed"]


def upgrade() -> None:
    op.create_table(
        "seat_plan_confirmation",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
        sa.Column("shop_id", UUID(as_uuid=True), sa.ForeignKey("shop.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("confirmed_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("confirmed_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_seat_plan_confirmation_plant_id", "seat_plan_confirmation", ["plant_id"])
    op.create_index(
        "ix_seat_plan_confirmation_shop_id_confirmed_at", "seat_plan_confirmation", ["shop_id", "confirmed_at"]
    )
    op.execute(
        "CREATE TRIGGER trg_seat_plan_confirmation_updated_at BEFORE UPDATE ON seat_plan_confirmation "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
    )

    op.add_column("station_import", sa.Column("status", sa.Text, nullable=False, server_default="parsed"))
    op.add_column("station_import", sa.Column("parsed", JSONB, nullable=True))
    op.add_column("station_import", sa.Column("diff", JSONB, nullable=True))
    op.add_column("station_import", sa.Column("counts", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")))
    op.add_column("station_import", sa.Column("applied_at", TSTZ, nullable=True))
    vals = ", ".join(f"'{v}'" for v in IMPORT_STATUSES)
    op.create_check_constraint("ck_station_import_status", "station_import", f"status IN ({vals})")

    # Screen order of stations and seats (file order of the area master). created_at cannot give it:
    # every row of one import has the same now().
    op.add_column("station", sa.Column("seq", sa.Integer, nullable=False, server_default="0"))
    op.add_column("seat", sa.Column("seq", sa.Integer, nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("seat", "seq")
    op.drop_column("station", "seq")
    op.drop_constraint("ck_station_import_status", "station_import", type_="check")
    for col in ("applied_at", "counts", "diff", "parsed", "status"):
        op.drop_column("station_import", col)
    op.execute("DROP TRIGGER IF EXISTS trg_seat_plan_confirmation_updated_at ON seat_plan_confirmation")
    op.drop_table("seat_plan_confirmation")
