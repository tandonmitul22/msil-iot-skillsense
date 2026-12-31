"""ORM classes for exam sessions and attempts (attempt / attempt_answer from 0001_initial, exam_session and the
added columns from 0006_exam). Tables are made by Alembic only."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import ARRAY, Boolean, ForeignKey, Integer, Numeric, SmallInteger, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.org.models import TSTZ, UUIDT, PlantScoped


class ExamSession(PlantScoped, Base):
    __tablename__ = "exam_session"

    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    run_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    batch_test_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    test_key: Mapped[str | None] = mapped_column(Text)
    test_index: Mapped[int | None] = mapped_column(Integer)
    phase: Mapped[str] = mapped_column(Text)  # pre | test | retest
    share_mode: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="open")
    limit_min: Mapped[int | None] = mapped_column(Integer)
    opened_at: Mapped[datetime] = mapped_column(TSTZ)
    closed_at: Mapped[datetime | None] = mapped_column(TSTZ)
    paper_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    started_at: Mapped[datetime | None] = mapped_column(TSTZ)  # 0015: the evaluator pressed Start test


class ExamCheckin(PlantScoped, Base):
    """0015: a person typed their ID (joined_at) and/or the evaluator marked them present (roll call)."""

    __tablename__ = "exam_checkin"

    session_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("exam_session.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    joined_at: Mapped[datetime | None] = mapped_column(TSTZ)
    present: Mapped[bool] = mapped_column(Boolean, default=False)
    marked_at: Mapped[datetime | None] = mapped_column(TSTZ)
    marked_by: Mapped[uuid.UUID | None] = mapped_column(UUIDT)


class Attempt(PlantScoped, Base):
    __tablename__ = "attempt"

    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    batch_test_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    sitting_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    session_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("exam_session.id", ondelete="CASCADE"))
    phase: Mapped[str] = mapped_column(Text, default="post")  # pre | post
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    status: Mapped[str] = mapped_column(Text, default="Answering")  # Answering | Submitted
    started_at: Mapped[datetime | None] = mapped_column(TSTZ)
    deadline_at: Mapped[datetime | None] = mapped_column(TSTZ)
    submitted_at: Mapped[datetime | None] = mapped_column(TSTZ)
    submit_reason: Mapped[str | None] = mapped_column(Text)
    superseded_at: Mapped[datetime | None] = mapped_column(TSTZ)
    seeded: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    question_keys: Mapped[list[str] | None] = mapped_column(JSONB)


class AttemptAnswer(PlantScoped, Base):
    __tablename__ = "attempt_answer"

    attempt_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("attempt.id", ondelete="CASCADE"))
    question_key: Mapped[str] = mapped_column(Text)
    choice: Mapped[list[int] | None] = mapped_column(ARRAY(SmallInteger))
    okng: Mapped[str | None] = mapped_column(Text)
    answer_text: Mapped[str | None] = mapped_column(Text)
    marks: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    override: Mapped[bool] = mapped_column(Boolean, default=False)
    client_seq: Mapped[int] = mapped_column(Integer, default=0)
    client_time: Mapped[datetime | None] = mapped_column(TSTZ)
