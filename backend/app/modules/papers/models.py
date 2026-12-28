"""ORM classes for the Papers tables (0001_initial, 0005_papers). Tables are made by Alembic only."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, SmallInteger, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

UUIDT = PG_UUID(as_uuid=True)
NJSONB = JSONB(none_as_null=True)  # Python None is SQL NULL, not JSON null
TSTZ = DateTime(timezone=True)


class Audit:
    """id, plant_id, created_at, updated_at, created_by."""

    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    plant_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    created_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now(), onupdate=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class DocHeader(Audit):
    """Versioned document header columns (D1 in docs/schema/domain-model.md)."""

    version: Mapped[int] = mapped_column(Integer, default=0)
    minor: Mapped[int] = mapped_column(Integer, default=0)
    draft: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    request_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    sent_back_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    sent_back_at: Mapped[datetime | None] = mapped_column(TSTZ)
    sent_back_note: Mapped[str | None] = mapped_column(Text)
    deleted_at: Mapped[datetime | None] = mapped_column(TSTZ)
    deleted_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class VersionRow(Audit):
    version: Mapped[int] = mapped_column(Integer)
    minor: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(Text)
    note: Mapped[str] = mapped_column(Text, default="")
    request_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class Paper(DocHeader, Base):
    __tablename__ = "paper"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    paper_key: Mapped[str] = mapped_column(Text)
    training_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    station_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    variant: Mapped[str] = mapped_column(Text, default="first")
    live_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("paper_version.id", use_alter=True))


class PaperVersion(VersionRow, Base):
    __tablename__ = "paper_version"

    paper_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("paper.id", ondelete="CASCADE"))
    overall_pass: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("70"))
    attempt_mode: Mapped[str] = mapped_column(Text, default="Written")
    shuffle: Mapped[bool] = mapped_column(Boolean, default=False)
    out_lang: Mapped[str] = mapped_column(Text, default="Hinglish")
    groups: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    checklist: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    copied_from: Mapped[str | None] = mapped_column(Text)
    draw: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    settings_extra: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)


class PaperQuestion(Audit, Base):
    __tablename__ = "paper_question"

    paper_version_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("paper_version.id", ondelete="CASCADE"))
    question_key: Mapped[str] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(Integer)
    q_type: Mapped[str] = mapped_column(Text)
    input_kind: Mapped[str] = mapped_column(Text, default="Text")
    question_text: Mapped[str] = mapped_column(Text)
    lang: Mapped[str] = mapped_column(Text, default="Hinglish")
    op_text: Mapped[str] = mapped_column(Text, default="")
    image_path: Mapped[str | None] = mapped_column(Text)
    audio_path: Mapped[str | None] = mapped_column(Text)
    options: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    correct: Mapped[list[int]] = mapped_column(ARRAY(SmallInteger), default=list)
    okng: Mapped[str] = mapped_column(Text, default="OK")
    answer_key: Mapped[str] = mapped_column(Text, default="")
    written: Mapped[bool] = mapped_column(Boolean, default=False)
    voice: Mapped[bool] = mapped_column(Boolean, default=False)
    voice_eval: Mapped[str] = mapped_column(Text, default="Marks")
    evidence: Mapped[str] = mapped_column(Text, default="None")
    marks: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("1"))
    mandatory: Mapped[bool] = mapped_column(Boolean, default=False)
    skill: Mapped[str | None] = mapped_column(Text)
    subtopic: Mapped[str | None] = mapped_column(Text)
    group_key: Mapped[str | None] = mapped_column(Text)
    ai_source: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    translations: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    extra: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)  # 0005: unknown question fields, kept as sent
