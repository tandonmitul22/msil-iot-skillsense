"""ORM classes for the People tables (0001_initial). Tables are made by Alembic only.

category, training and approval_request belong to other modules: their ids are plain columns here (no FK object),
so this module never needs their mapped classes.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Date, ForeignKey, Integer, Numeric, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.org.models import TSTZ, UUIDT, PlantScoped, SoftDelete


class IntakeBatch(PlantScoped, Base):
    __tablename__ = "intake_batch"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("shop.id"))
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    category_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    start_on: Mapped[date] = mapped_column(Date)
    shift: Mapped[str] = mapped_column(Text)


class Employee(PlantScoped, SoftDelete, Base):
    __tablename__ = "employee"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("shop.id"))
    emp_no: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    category_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    shift: Mapped[str | None] = mapped_column(Text)  # NULL = not set yet (HR has no shift, 0016)
    intake_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("intake_batch.id"))
    source: Mapped[str] = mapped_column(Text)
    joined_at: Mapped[datetime] = mapped_column(TSTZ)
    pathway_hold_from: Mapped[str | None] = mapped_column(Text)
    pathway_hold_at: Mapped[datetime | None] = mapped_column(TSTZ)
    pending_request_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    photo_path: Mapped[str | None] = mapped_column(Text)
    hr_temp_id: Mapped[str | None] = mapped_column(Text)  # temporary HR ID (T-...) the person came in with


class EmployeeOverride(PlantScoped, SoftDelete, Base):
    __tablename__ = "employee_override"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    training_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text)
    reason: Mapped[str] = mapped_column(Text)


class EmployeeRetrain(PlantScoped, Base):
    __tablename__ = "employee_retrain"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    training_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    reason: Mapped[str] = mapped_column(Text)


class EmployeeProfile(PlantScoped, Base):
    __tablename__ = "employee_profile"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    dob: Mapped[date | None] = mapped_column(Date)
    gender: Mapped[str | None] = mapped_column(Text)
    blood_group: Mapped[str | None] = mapped_column(Text)
    mobile: Mapped[str | None] = mapped_column(Text)
    emergency_contact: Mapped[str | None] = mapped_column(Text)
    home_address: Mapped[str | None] = mapped_column(Text)
    languages: Mapped[list[str] | None] = mapped_column(ARRAY(Text))
    supervisor_name: Mapped[str | None] = mapped_column(Text)
    line: Mapped[str | None] = mapped_column(Text)
    station_text: Mapped[str | None] = mapped_column(Text)
    contract: Mapped[str | None] = mapped_column(Text)
    skill_level_text: Mapped[str | None] = mapped_column(Text)
    attendance_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    kaizens: Mapped[int | None] = mapped_column(Integer)
    safety_days: Mapped[int | None] = mapped_column(Integer)
    education: Mapped[Any | None] = mapped_column(JSONB)
    designation: Mapped[str | None] = mapped_column(Text)  # 0009
    supervisor_emp_no: Mapped[str | None] = mapped_column(Text)  # 0009


PROFILE_FIELDS = (
    "dob",
    "gender",
    "blood_group",
    "mobile",
    "emergency_contact",
    "home_address",
    "languages",
    "supervisor_name",
    "line",
    "station_text",
    "contract",
    "skill_level_text",
    "attendance_pct",
    "kaizens",
    "safety_days",
    "education",
    "designation",
    "supervisor_emp_no",
)


class EmployeeHistory(PlantScoped, Base):
    __tablename__ = "employee_history"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    happened_on: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    place: Mapped[str | None] = mapped_column(Text)


class HrReview(Base):
    """A row the HR sync could not decide (0016): unknown status, shop or category, an unsure match, an ID clash."""

    __tablename__ = "hr_review"

    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    plant_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    shop_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    kind: Mapped[str] = mapped_column(Text)  # status | shop | category | match | id_change
    emp_no: Mapped[str] = mapped_column(Text)
    employee_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    candidate_ids: Mapped[list[str]] = mapped_column(JSONB, default=list)
    row: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="open")  # open | resolved | ignored
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    resolved_at: Mapped[datetime | None] = mapped_column(TSTZ)
    created_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now(), onupdate=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
