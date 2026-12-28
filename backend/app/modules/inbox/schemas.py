"""Inbox request/response bodies (openapi.yaml: Notice, ReadReceiptInput, Activity, PaperRequest)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class Notice(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID | None = None
    shop_id: uuid.UUID
    kind: Literal["info", "paper"]
    title: str
    sub: str | None = None
    link: str
    at: datetime
    by: str | None = None
    paper_key: str | None = None
    read: bool


class NoticePage(BaseModel):
    data: list[Notice]
    page: PageMeta


class ReadReceiptInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    notice_ids: list[uuid.UUID] = Field(max_length=500)


class Activity(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID | None = None
    shop_id: uuid.UUID
    at: datetime
    by: str
    verb: str
    what: str
    link: str | None = None


class ActivityPage(BaseModel):
    data: list[Activity]
    page: PageMeta


class PaperRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shop_id: uuid.UUID
    training_id: uuid.UUID
    variant: Literal["first", "refresher"]
    station_code: str | None = None
    batch_id: uuid.UUID | None = None


class PaperRequest(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID | None = None
    paper_key: str
    shop_id: uuid.UUID | None = None
    training_id: uuid.UUID | None = None
    asked_by: list[str] = []
    owner_user_ids: list[uuid.UUID] = []
    batch_id: uuid.UUID | None = None
    status: Literal["open", "closed"]
    at: datetime | None = None


class PaperRequestPage(BaseModel):
    data: list[PaperRequest]
    page: PageMeta
