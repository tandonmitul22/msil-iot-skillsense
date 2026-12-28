"""ORM classes for the Stations tables (0001_initial + 0003_stations, W2-2). Tables are made by Alembic only.

Foreign keys are declared only to W2-2 tables (station, seat); employee, shop, batch and app_user ids are
plain uuid columns because those classes belong to other modules.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Boolean, ForeignKey, Integer, SmallInteger, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.masters.models import TSTZ, UUIDT, Audit


def _clock() -> datetime:
    """Wall clock, so events written in one transaction still sort in the order they happened (now() would not)."""
    return datetime.now(UTC)


class Seat(Audit, Base):
    __tablename__ = "seat"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    seat_key: Mapped[str] = mapped_column(Text)
    group_code: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    code: Mapped[str] = mapped_column(Text)
    station_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("station.id", ondelete="RESTRICT"))
    employee_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    import_staff_no: Mapped[str | None] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer, default=0)  # 0003_stations


class EmployeeSkill(Audit, Base):
    __tablename__ = "employee_skill"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    station_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("station.id", ondelete="RESTRICT"))
    level: Mapped[int] = mapped_column(SmallInteger)
    source: Mapped[str] = mapped_column(Text, default="import")


class AllocEvent(Audit, Base):
    __tablename__ = "alloc_event"

    created_at: Mapped[datetime] = mapped_column(TSTZ, default=_clock, server_default=func.now())

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    seat_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("seat.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    code: Mapped[str] = mapped_column(Text)
    group_code: Mapped[str] = mapped_column(Text)
    how: Mapped[str] = mapped_column(Text)


class LevelEvent(Audit, Base):
    __tablename__ = "level_event"

    created_at: Mapped[datetime] = mapped_column(TSTZ, default=_clock, server_default=func.now())

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    station_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("station.id", ondelete="RESTRICT"))
    from_level: Mapped[int] = mapped_column(SmallInteger)
    to_level: Mapped[int] = mapped_column(SmallInteger)
    source: Mapped[str] = mapped_column(Text)
    ref: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)


class Placement(Audit, Base):
    __tablename__ = "placement"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    station_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("station.id", ondelete="RESTRICT"))
    group_code: Mapped[str] = mapped_column(Text)
    mentor_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    started_at: Mapped[datetime] = mapped_column(TSTZ)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text, default="ojt")
    ended_at: Mapped[datetime | None] = mapped_column(TSTZ)
    note: Mapped[str | None] = mapped_column(Text)


class StationLead(Audit, Base):
    __tablename__ = "station_lead"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    group_code: Mapped[str] = mapped_column(Text, default="")
    role: Mapped[str] = mapped_column(Text)
    staff_no: Mapped[str] = mapped_column(Text)
    origin: Mapped[str] = mapped_column(Text)
    employee_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class StationOfflineStaff(Audit, Base):
    __tablename__ = "station_offline_staff"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    label: Mapped[str] = mapped_column(Text)
    staff_no: Mapped[str | None] = mapped_column(Text)


class StationImport(Audit, Base):
    __tablename__ = "station_import"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    files: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    checks: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(TSTZ)
    # 0003_stations
    status: Mapped[str] = mapped_column(Text, default="parsed")
    parsed: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    diff: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    counts: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    applied_at: Mapped[datetime | None] = mapped_column(TSTZ)


class SeatPlanConfirmation(Audit, Base):
    """0003_stations."""

    __tablename__ = "seat_plan_confirmation"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    confirmed_at: Mapped[datetime] = mapped_column(TSTZ)
    confirmed_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
