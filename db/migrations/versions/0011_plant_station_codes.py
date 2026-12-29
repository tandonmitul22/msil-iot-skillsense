"""Station training codes per plant (wave 5b).

Revision ID: 0011_plant_station_codes
Revises: 0010_enterprise_training
Create Date: 2026-12-29

plant.station_maru_code / plant.station_ojt_code: the training codes the Stations rules look for (Maru A / AR
operator test, station OJT). Edited only on the developer admin page (per plant, logged in activity). NULL = the
backend settings default (SKILLSENSE_STATIONS_MARU_CODE / SKILLSENSE_STATIONS_OJT_CODE). The web client reads them
from GET /me, so the frontend build has no copy (VITE_STATION_* removed). Hand-written, same conventions as 0001.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0011_plant_station_codes"
down_revision = "0010_enterprise_training"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("plant", sa.Column("station_maru_code", sa.Text(), nullable=True))
    op.add_column("plant", sa.Column("station_ojt_code", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("plant", "station_ojt_code")
    op.drop_column("plant", "station_maru_code")
