"""Approval tables (0001_initial): approval_request, approval_part, approval_step, approval_comment."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import TIMESTAMP, Boolean, Integer, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.approvals.shared import RowMixin


class ApprovalRequest(RowMixin, Base):
    __tablename__ = "approval_request"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(Text)  # DB spelling (pathwayDelete)
    title: Mapped[str] = mapped_column(Text)
    version_label: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(Text, default="")
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True))
    note: Mapped[str] = mapped_column(Text, default="")
    diff: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(Text, default="pending")
    inform_roles: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    withdrawn_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)


class ApprovalPart(RowMixin, Base):
    __tablename__ = "approval_part"

    request_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    seq: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(Text)
    doc_key: Mapped[str] = mapped_column(Text)  # the document uuid as text (W2-3 uses the id, not the business key)
    label: Mapped[str] = mapped_column(Text)
    version_label: Mapped[str] = mapped_column(Text, default="")
    change_kind: Mapped[str | None] = mapped_column(Text, nullable=True)
    payload: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)


class ApprovalStep(RowMixin, Base):
    __tablename__ = "approval_step"

    request_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    seq: Mapped[int] = mapped_column(Integer)
    role_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    action: Mapped[str] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(Text, nullable=True)
    people: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    sign_all: Mapped[bool] = mapped_column(Boolean, default=False)
    sign_n: Mapped[int | None] = mapped_column(Integer, nullable=True)
    skip_self: Mapped[bool] = mapped_column(Boolean, default=False)
    only_if: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    due: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    back_to: Mapped[str | None] = mapped_column(Text, nullable=True)
    with_roles: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB, nullable=True)
    status: Mapped[str] = mapped_column(Text, default="waiting")
    acted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    acted_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    signed: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    signed_roles: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    due_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    escalated: Mapped[bool] = mapped_column(Boolean, default=False)


class ApprovalComment(RowMixin, Base):
    __tablename__ = "approval_comment"

    request_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    body: Mapped[str] = mapped_column(Text)
