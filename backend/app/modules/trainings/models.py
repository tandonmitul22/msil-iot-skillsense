"""Training tables (0001_initial): main_head, training (+ versions and child rows), materials, log, dismissals."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, Integer, Numeric, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.approvals.shared import DocHeaderMixin, DocVersionMixin, RowMixin, SoftDeleteMixin


class MainHead(RowMixin, SoftDeleteMixin, Base):
    __tablename__ = "main_head"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    station_based: Mapped[bool] = mapped_column(Boolean, default=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    seq: Mapped[int] = mapped_column(Integer, default=0)


class Training(RowMixin, DocHeaderMixin, SoftDeleteMixin, Base):
    __tablename__ = "training"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    code: Mapped[str] = mapped_column(Text)
    # Not versioned (domain-model D4): applied at once to live and draft.
    result_flow: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    paper_workflow_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    # 0018: a shop's linked copy of an Enterprise training points at its source training.
    source_training_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class TrainingMaterial(RowMixin, Base):
    __tablename__ = "training_material"

    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    material_version: Mapped[int] = mapped_column(Integer)
    file_path: Mapped[str] = mapped_column(Text)
    slides: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class TrainingVersion(RowMixin, DocVersionMixin, Base):
    __tablename__ = "training_version"

    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(Text)
    head_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    format: Mapped[str] = mapped_column(Text)
    hours: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    paper_type: Mapped[str] = mapped_column(Text, default="classroom")
    source: Mapped[str] = mapped_column(Text, default="Shop")
    source_detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    locked: Mapped[bool] = mapped_column(Boolean, default=False)
    closed: Mapped[bool] = mapped_column(Boolean, default=False)
    spacing: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    min_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    station_specific: Mapped[bool] = mapped_column(Boolean, default=False)
    for_all: Mapped[bool] = mapped_column(Boolean, default=False)
    enterprise: Mapped[bool] = mapped_column(Boolean, default=False)  # 0010: required for everyone
    refresher_for_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    material_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    evaluator_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    approver_role_codes: Mapped[list[str]] = mapped_column(JSONB, default=list)
    eval_method: Mapped[str] = mapped_column(Text)
    api_config: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    test_plan: Mapped[str] = mapped_column(Text, default="post")
    criterion_type: Mapped[str] = mapped_column(Text, default="Score")
    criterion_score: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal(70))
    freq: Mapped[str] = mapped_column(Text, default="One time")
    repeat_count: Mapped[int] = mapped_column(Integer, default=1)
    result_basis: Mapped[str] = mapped_column(Text, default="average")
    refresher_n: Mapped[int | None] = mapped_column(Integer, nullable=True)
    refresher_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    refresher_paper: Mapped[bool] = mapped_column(Boolean, default=False)
    expiry_n: Mapped[int | None] = mapped_column(Integer, nullable=True)
    expiry_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    expiry_plan: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    retrigger: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)


class TrainingSubtopic(RowMixin, Base):
    __tablename__ = "training_subtopic"

    training_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    subtopic_key: Mapped[str] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(Text)
    criterion_type: Mapped[str] = mapped_column(Text, default="Score")
    criterion_score: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal(70))


class TrainingVersionCategory(RowMixin, Base):
    __tablename__ = "training_version_category"

    training_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    category_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))


class TrainingVersionStation(RowMixin, Base):
    __tablename__ = "training_version_station"

    training_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    station_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))


class TrainingVersionReward(RowMixin, Base):
    __tablename__ = "training_version_reward"

    training_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    outcome_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))


class TrainingLog(RowMixin, Base):
    __tablename__ = "training_log"

    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    action: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class TrainingSuggestionDismissal(RowMixin, Base):
    __tablename__ = "training_suggestion_dismissal"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    suggestion_key: Mapped[str] = mapped_column(Text)
