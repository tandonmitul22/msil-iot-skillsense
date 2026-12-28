"""ORM classes for the Masters tables of 0001_initial (W2-2). Tables are made by Alembic only.

Foreign keys are declared only between W2-2 tables (so flush order is right); keys to other modules'
tables (plant, shop, app_user) are plain uuid columns, because those classes live in other modules.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import ARRAY, DateTime, ForeignKey, Integer, Numeric, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

UUIDT = PG_UUID(as_uuid=True)
TSTZ = DateTime(timezone=True)


class Audit:
    """id, plant_id, created_at, updated_at, created_by (every W2-2 table)."""

    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    plant_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    created_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now(), onupdate=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class SoftDelete:
    deleted_at: Mapped[datetime | None] = mapped_column(TSTZ)
    deleted_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class Category(Audit, SoftDelete, Base):
    __tablename__ = "category"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    note: Mapped[str] = mapped_column(Text, default="")
    headcount: Mapped[int] = mapped_column(Integer, default=0)
    color: Mapped[str] = mapped_column(Text, default="#2563eb")


class Outcome(Audit, SoftDelete, Base):
    __tablename__ = "outcome"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    validity_months: Mapped[int] = mapped_column(Integer, default=0)


class TriggerEvent(Audit, SoftDelete, Base):
    __tablename__ = "trigger_event"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text)


class Station(Audit, SoftDelete, Base):
    """Area master row. Soft delete = retired."""

    __tablename__ = "station"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    group_name: Mapped[str] = mapped_column(Text, default="Assembly")
    line: Mapped[str] = mapped_column(Text, default="")
    area: Mapped[str] = mapped_column(Text, default="")
    wis_rev: Mapped[int] = mapped_column(Integer, default=1)
    changed_steps: Mapped[list[int] | None] = mapped_column(ARRAY(Integer))
    maru: Mapped[str] = mapped_column(Text, default="")
    four_m: Mapped[str] = mapped_column(Text, default="")
    seq: Mapped[int] = mapped_column(Integer, default=0)  # 0003_stations


class StationWisStep(Audit, Base):
    __tablename__ = "station_wis_step"

    station_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("station.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(Integer)
    step_text: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)


class CatalogueTraining(Audit, Base):
    __tablename__ = "catalogue_training"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    format: Mapped[str] = mapped_column(Text)
    hours: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    subtopics: Mapped[list[Any]] = mapped_column(JSONB, default=list)
