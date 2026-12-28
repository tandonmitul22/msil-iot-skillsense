"""Workflow tables (0001_initial): workflow, workflow_version, workflow_setup, refresher_flow, refresher_task."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from sqlalchemy import Boolean, Date, Integer, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.approvals.shared import DocHeaderMixin, DocVersionMixin, RowMixin, SoftDeleteMixin


class Workflow(RowMixin, DocHeaderMixin, SoftDeleteMixin, Base):
    __tablename__ = "workflow"

    shop_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)  # None = plant-wide
    workflow_key: Mapped[str] = mapped_column(Text)
    use: Mapped[str] = mapped_column(Text)  # DB spelling (pathwayDelete)


class WorkflowVersion(RowMixin, DocVersionMixin, Base):
    __tablename__ = "workflow_version"

    workflow_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(Text)
    use: Mapped[str] = mapped_column(Text)
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    default_for: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    back_to: Mapped[str | None] = mapped_column(Text, nullable=True)
    due: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    skip_self: Mapped[bool] = mapped_column(Boolean, default=False)


class WorkflowSetup(RowMixin, Base):
    __tablename__ = "workflow_setup"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[dict[str, bool]] = mapped_column(JSONB, default=dict)  # API spelling of the uses


class RefresherFlow(RowMixin, SoftDeleteMixin, Base):
    __tablename__ = "refresher_flow"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    check_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    check_people: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    check_before_n: Mapped[int] = mapped_column(Integer, default=1)
    check_before_unit: Mapped[str] = mapped_column(Text, default="months")
    check_wait_n: Mapped[int | None] = mapped_column(Integer, nullable=True)
    check_wait_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    batch_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    batch_people: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    batch_wait_n: Mapped[int | None] = mapped_column(Integer, nullable=True)
    batch_wait_unit: Mapped[str | None] = mapped_column(Text, nullable=True)


class RefresherTask(RowMixin, Base):
    __tablename__ = "refresher_task"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    step: Mapped[str] = mapped_column(Text)  # review | batch | missing
    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    group_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    name: Mapped[str] = mapped_column(Text)
    due_on: Mapped[date] = mapped_column(Date)
    notified_on: Mapped[date] = mapped_column(Date)
    auto_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    people: Mapped[list[str]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(Text, default="open")  # open | done | auto
    closed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    made_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    ask_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
