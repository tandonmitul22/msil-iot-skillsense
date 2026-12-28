"""Pathway tables (0001_initial): groups, pathway (+ versions, items, stages), missing pathways, gate passes."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import TIMESTAMP, Boolean, Integer, Numeric, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.approvals.shared import DocHeaderMixin, DocVersionMixin, RowMixin, SoftDeleteMixin


class PathwayGroup(RowMixin, SoftDeleteMixin, Base):
    __tablename__ = "pathway_group"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(Text)
    color: Mapped[str] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer, default=0)


class Pathway(RowMixin, DocHeaderMixin, SoftDeleteMixin, Base):
    __tablename__ = "pathway"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    category_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    pathway_key: Mapped[str] = mapped_column(Text)
    vertical: Mapped[str] = mapped_column(Text)
    shop_group: Mapped[str] = mapped_column(Text)
    area: Mapped[str] = mapped_column(Text, default="Functional")
    unique_group: Mapped[str] = mapped_column(Text, default="Group 1")
    unique_name: Mapped[str] = mapped_column(Text, default="")
    pathway_group_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    delete_request_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class PathwayVersion(RowMixin, DocVersionMixin, Base):
    __tablename__ = "pathway_version"

    pathway_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    start_trigger_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    station_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    results_workflow_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class PathwayItem(RowMixin, Base):
    __tablename__ = "pathway_item"

    pathway_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    lane: Mapped[str] = mapped_column(Text)
    req: Mapped[str] = mapped_column(Text, default="Mandatory")
    condition_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    weightage: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    duration_unit: Mapped[str] = mapped_column(Text, default="Hours")
    days: Mapped[int] = mapped_column(Integer, default=1)
    start_day: Mapped[int] = mapped_column(Integer, default=1)
    seq: Mapped[int] = mapped_column(Integer, default=0)
    assignees: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)


class PathwayStage(RowMixin, Base):
    __tablename__ = "pathway_stage"

    pathway_version_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    stage_key: Mapped[str] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(Text)
    type: Mapped[str] = mapped_column(Text)
    conducted_by_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    decided_by_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    paper_by_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    sections: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    evaluators: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    min_days: Mapped[int] = mapped_column(Integer, default=0)
    attempts: Mapped[int] = mapped_column(Integer, default=3)
    on_fail: Mapped[str] = mapped_column(Text, default="Retest")
    escalate_to_role_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    decisions: Mapped[list[str]] = mapped_column(JSONB, default=list)
    needs_previous: Mapped[bool] = mapped_column(Boolean, default=True)
    in_order: Mapped[bool] = mapped_column(Boolean, default=False)
    retriggers: Mapped[list[str]] = mapped_column(JSONB, default=list)
    on_refresher_fail: Mapped[str] = mapped_column(Text, default="No change")
    batch_workflow_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class PathwayStageTraining(RowMixin, Base):
    __tablename__ = "pathway_stage_training"

    pathway_stage_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    training_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    seq: Mapped[int] = mapped_column(Integer, default=0)


class MissingPathway(RowMixin, Base):
    __tablename__ = "missing_pathway"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    pathway_key: Mapped[str] = mapped_column(Text)
    category_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(Text)
    in_training: Mapped[int] = mapped_column(Integer, default=0)


class MissingPathwayMember(RowMixin, Base):
    __tablename__ = "missing_pathway_member"

    missing_pathway_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    assigned_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)


class GatePass(RowMixin, Base):
    __tablename__ = "gate_pass"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    pathway_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    stage_key: Mapped[str] = mapped_column(Text)  # "<stage_key>" for a gate, "<stage_key>#move<n>" for a move step
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
