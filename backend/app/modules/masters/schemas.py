"""Pydantic v2 models for the Masters endpoints (match docs/api/openapi.yaml)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

OutcomeKind = Literal["Level", "Badge", "Certificate"]
TriggerSource = Literal["HR", "MES", "Deployment master", "WIS", "Quality", "Attendance", "Schedule", "Manual"]
WisKind = Literal["safety", "quality", "torque", "normal"]
Maru = Literal["", "A", "A/AR"]


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class _Row(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    plant_id: uuid.UUID
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class _Patch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def _not_empty(self) -> _Patch:
        if not self.model_fields_set:
            raise ValueError("give at least one field")
        return self


# ---------------------------------------------------------------- categories
class Category(_Row):
    code: str
    name: str
    note: str = ""
    headcount: int = 0
    color: str = ""


class CategoryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str | None = Field(default=None, min_length=1, max_length=16)
    name: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=500)


class CategoryPatch(_Patch):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    note: str | None = Field(default=None, max_length=500)


class CategoryPage(BaseModel):
    data: list[Category]
    page: PageMeta


# ---------------------------------------------------------------- outcomes
class Outcome(_Row):
    code: str
    name: str
    kind: OutcomeKind
    order: int = 0
    validity_months: int = 0


class OutcomeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str | None = Field(default=None, min_length=1, max_length=16)
    name: str = Field(min_length=1, max_length=80)
    kind: OutcomeKind
    order: int = 0
    validity_months: int = Field(default=0, ge=0, le=60)


class OutcomePatch(_Patch):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    kind: OutcomeKind | None = None
    order: int | None = None
    validity_months: int | None = Field(default=None, ge=0, le=60)


class OutcomePage(BaseModel):
    data: list[Outcome]
    page: PageMeta


# ---------------------------------------------------------------- trigger events
class TriggerEvent(_Row):
    code: str
    name: str
    source: TriggerSource


class TriggerEventInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str | None = Field(default=None, min_length=1, max_length=16)
    name: str = Field(min_length=1, max_length=80)
    source: TriggerSource


class TriggerEventPatch(_Patch):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    source: TriggerSource | None = None


class TriggerEventPage(BaseModel):
    data: list[TriggerEvent]
    page: PageMeta


# ---------------------------------------------------------------- stations
class WisStep(BaseModel):
    seq: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=1000)
    kind: WisKind


class Station(_Row):
    shop_id: uuid.UUID | None = None
    code: str
    name: str
    group_name: str = "Assembly"
    line: str = ""
    area: str = ""
    wis_rev: int = 1
    maru: str = ""
    four_m: str = ""
    wis_steps: list[WisStep] = []
    changed_steps: list[int] = []
    retired_at: datetime | None = None


class StationPage(BaseModel):
    data: list[Station]
    page: PageMeta


class WisStepsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    steps: list[WisStep] = Field(min_length=1, max_length=200)
    changed_steps: list[int] | None = None


class CatalogueTraining(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    code: str
    name: str
    format: str
    hours: float | None = None
    subtopics: list[str] = []


class CatalogueTrainingPage(BaseModel):
    data: list[CatalogueTraining]
    page: PageMeta
