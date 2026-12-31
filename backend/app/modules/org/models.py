"""ORM classes for the Org tables (0001_initial) and job_run (0002_auth). Tables are made by Alembic only."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

UUIDT = PG_UUID(as_uuid=True)
TSTZ = DateTime(timezone=True)


class Audit:
    """id, created_at, updated_at, created_by (every table)."""

    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now(), onupdate=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class PlantScoped(Audit):
    plant_id: Mapped[uuid.UUID] = mapped_column(UUIDT)


class SoftDelete:
    deleted_at: Mapped[datetime | None] = mapped_column(TSTZ)
    deleted_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class Plant(Audit, Base):
    __tablename__ = "plant"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    location: Mapped[str] = mapped_column(Text)
    # 0011: Stations training codes; NULL = the settings default (org.service.station_codes).
    station_maru_code: Mapped[str | None] = mapped_column(Text)
    station_ojt_code: Mapped[str | None] = mapped_column(Text)
    hr_id: Mapped[int | None] = mapped_column(Integer)  # the HR system's plant number (0016)


class Shop(PlantScoped, Base):
    __tablename__ = "shop"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    group_name: Mapped[str] = mapped_column(Text)
    vertical: Mapped[str] = mapped_column(Text)
    short_name: Mapped[str] = mapped_column(Text, default="")
    hr_id: Mapped[int | None] = mapped_column(Integer)  # the HR system's shop number (0016)


class Role(PlantScoped, SoftDelete, Base):
    __tablename__ = "role"

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    scope: Mapped[str] = mapped_column(Text)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("role.id", ondelete="SET NULL"))


class RolePermission(PlantScoped, Base):
    __tablename__ = "role_permission"

    role_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("role.id", ondelete="CASCADE"))
    cap: Mapped[str] = mapped_column(Text)


class AppUser(PlantScoped, SoftDelete, Base):
    __tablename__ = "app_user"

    login: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text, default="")
    employee_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    password_hash: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(TSTZ)
    preferences: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)


class UserRole(PlantScoped, SoftDelete, Base):
    __tablename__ = "user_role"

    user_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("app_user.id", ondelete="CASCADE"))
    role_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("role.id"))
    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("shop.id"))


class JobRun(PlantScoped, Base):
    __tablename__ = "job_run"

    job_name: Mapped[str] = mapped_column(Text)
    shop_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text, default="queued")
    started_at: Mapped[datetime | None] = mapped_column(TSTZ)
    finished_at: Mapped[datetime | None] = mapped_column(TSTZ)
    summary: Mapped[str | None] = mapped_column(Text)
    pending: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    mode: Mapped[str | None] = mapped_column(Text)  # 0007: HR sync full | delta
    watermark: Mapped[datetime | None] = mapped_column(TSTZ)  # 0007: HR sync max updated_at of a good run
