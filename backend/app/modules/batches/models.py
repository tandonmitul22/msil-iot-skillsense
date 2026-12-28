"""ORM classes for the Batches tables (0001_initial, area Batches in docs/schema/entity-names.md).

Tables are made by Alembic only. attempt / attempt_answer / exam_session live in app.modules.exam.models.
Tables of other modules (training, employee, role, paper ...) are read with small Core queries in service.py.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import ARRAY, Boolean, Date, ForeignKey, Integer, Numeric, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.org.models import TSTZ, UUIDT, PlantScoped, SoftDelete


class Batch(PlantScoped, Base):
    __tablename__ = "batch"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    name: Mapped[str] = mapped_column(Text)
    training_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    kind: Mapped[str] = mapped_column(Text, default="new")
    start_on: Mapped[date] = mapped_column(Date)
    days: Mapped[int] = mapped_column(Integer, default=1)
    shift: Mapped[str] = mapped_column(Text, default="")
    venue: Mapped[str] = mapped_column(Text, default="")
    evaluator_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text, default="Planned")
    delivered: Mapped[list[str]] = mapped_column(JSONB, default=list)
    plan: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    day_offsets: Mapped[list[int] | None] = mapped_column(ARRAY(Integer))
    share_mode: Mapped[str | None] = mapped_column(Text)
    limit_min: Mapped[int | None] = mapped_column(Integer)
    focus: Mapped[list[str] | None] = mapped_column(JSONB)
    retest_scope: Mapped[str | None] = mapped_column(Text)
    retrain_round: Mapped[int | None] = mapped_column(Integer)
    hold_request_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    hold_status: Mapped[str | None] = mapped_column(Text)
    hold_note: Mapped[str | None] = mapped_column(Text)
    second_test: Mapped[bool] = mapped_column(Boolean, default=False)
    paper_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    final_by: Mapped[str] = mapped_column(Text, default="final")
    from_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class BatchCategory(PlantScoped, Base):
    __tablename__ = "batch_category"

    batch_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("batch.id", ondelete="CASCADE"))
    category_id: Mapped[uuid.UUID] = mapped_column(UUIDT)


class BatchMember(PlantScoped, SoftDelete, Base):
    __tablename__ = "batch_member"

    batch_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("batch.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    station_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    retest_topics: Mapped[list[str] | None] = mapped_column(JSONB)
    manual_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    manual_absent: Mapped[bool] = mapped_column(Boolean, default=False)
    manual_subs: Mapped[dict[str, float] | None] = mapped_column(JSONB)
    manual_pre_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    manual_pre_absent: Mapped[bool] = mapped_column(Boolean, default=False)
    checks: Mapped[dict[str, str] | None] = mapped_column(JSONB)
    pre_checks: Mapped[dict[str, str] | None] = mapped_column(JSONB)
    check_note: Mapped[str | None] = mapped_column(Text)
    score_edited: Mapped[bool] = mapped_column(Boolean, default=False)
    decision_choice: Mapped[str | None] = mapped_column(Text)
    decision_role_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    decision_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    decision_at: Mapped[datetime | None] = mapped_column(TSTZ)
    moved_to_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    moved_at: Mapped[datetime | None] = mapped_column(TSTZ)


class BatchTest(PlantScoped, Base):
    __tablename__ = "batch_test"

    batch_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("batch.id", ondelete="CASCADE"))
    test_key: Mapped[str] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(Text)
    topics: Mapped[list[str]] = mapped_column(JSONB, default=list)
    day_no: Mapped[int] = mapped_column(Integer, default=1)
    held_at: Mapped[datetime | None] = mapped_column(TSTZ)
    share_mode: Mapped[str | None] = mapped_column(Text)
    limit_min: Mapped[int | None] = mapped_column(Integer)


class BatchTestScore(PlantScoped, Base):
    __tablename__ = "batch_test_score"

    batch_test_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("batch_test.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal(0))
    subs: Mapped[dict[str, float]] = mapped_column(JSONB, default=dict)
    absent: Mapped[bool] = mapped_column(Boolean, default=False)
    edited: Mapped[bool] = mapped_column(Boolean, default=False)


class BatchEvent(PlantScoped, Base):
    __tablename__ = "batch_event"

    batch_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("batch.id", ondelete="CASCADE"))
    what: Mapped[str] = mapped_column(Text)


class ResultApprovalStep(PlantScoped, Base):
    __tablename__ = "result_approval_step"

    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("batch.id", ondelete="CASCADE"))
    run_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    seq: Mapped[int] = mapped_column(Integer)
    role_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text, default="waiting")
    acted_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    for_people: Mapped[list[str] | None] = mapped_column(JSONB)
    acted_at: Mapped[datetime | None] = mapped_column(TSTZ)
    note: Mapped[str | None] = mapped_column(Text)
    need: Mapped[int | None] = mapped_column(Integer)
    signed: Mapped[list[str] | None] = mapped_column(JSONB)
    with_roles: Mapped[list[str] | None] = mapped_column(JSONB)
    signed_roles: Mapped[list[str] | None] = mapped_column(JSONB)
    due: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    due_at: Mapped[datetime | None] = mapped_column(TSTZ)
    late: Mapped[bool] = mapped_column(Boolean, default=False)


class Result(PlantScoped, Base):
    __tablename__ = "result"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    training_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    result_on: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(Text, default="new")
    pct: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    passed: Mapped[bool] = mapped_column(Boolean)
    pre_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    subs: Mapped[dict[str, float]] = mapped_column(JSONB, default=dict)
    attempts: Mapped[int] = mapped_column(Integer, default=1)
    decision: Mapped[str | None] = mapped_column(Text)
    retrain: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class ResultReward(PlantScoped, Base):
    __tablename__ = "result_reward"

    result_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("result.id", ondelete="CASCADE"))
    outcome_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
