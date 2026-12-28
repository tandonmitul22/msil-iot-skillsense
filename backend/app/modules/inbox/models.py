"""Inbox tables (0001_initial): activity, notice, notice_recipient."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import TIMESTAMP, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.approvals.shared import RowMixin


class Activity(RowMixin, Base):
    __tablename__ = "activity"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    by_name: Mapped[str] = mapped_column(Text)
    verb: Mapped[str] = mapped_column(Text)
    what: Mapped[str] = mapped_column(Text)
    link_to: Mapped[str | None] = mapped_column(Text, nullable=True)


class Notice(RowMixin, Base):
    __tablename__ = "notice"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(Text)  # info | paper
    title: Mapped[str] = mapped_column(Text)
    sub: Mapped[str | None] = mapped_column(Text, nullable=True)
    link_to: Mapped[str] = mapped_column(Text, default="")
    sent_by: Mapped[str | None] = mapped_column(Text, nullable=True)  # paper requests: "Asha, Bhanu"
    paper_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
    # Added by 0004_content: what a paper request is for.
    training_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class NoticeRecipient(RowMixin, Base):
    __tablename__ = "notice_recipient"

    notice_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    read_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
