"""Pydantic v2 schemas for assessments (docs/api/openapi.yaml: AssessmentContent, AssessmentRun, Entry, ...)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.modules.papers.schemas import PageMeta, VersionMeta

Freq = Literal["One time", "Monthly", "Quarterly", "Half-yearly", "Yearly"]
Basis = Literal["each", "overall", "both"]
RoleCode = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{1,31}$")]
KEY = Field(min_length=1, max_length=64)


class ASubIn(BaseModel):
    subtopic_key: str = KEY
    title: str = Field(default="", max_length=200)
    marks: float | None = Field(default=None, ge=0)


class AGroupIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    group_key: str = KEY
    name: str = Field(default="", max_length=200)
    weight: float = Field(default=0, ge=0, le=100)
    pass_mark: float = Field(default=0, ge=0, le=100, alias="pass")
    subtopic_keys: list[str] = Field(default_factory=list, max_length=200)


class PointIn(BaseModel):
    point_key: str = KEY
    subtopic_key: str = KEY
    title: str = Field(default="", max_length=2000)
    marks: float = Field(default=1, ge=0)


class AssessmentContent(BaseModel):
    """The whole assessment set-up. A draft may be incomplete; `issues_of` decides when it can be sent."""

    model_config = ConfigDict(populate_by_name=True)

    code: str | None = None
    name: str = Field(default="", max_length=200)
    category_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    mode: Literal["marks", "okng"] = "marks"
    freq: Freq = "Monthly"
    count: int = Field(default=12, ge=1, le=366)
    subtopics: list[ASubIn] = Field(default_factory=list, max_length=200)
    groups: list[AGroupIn] = Field(default_factory=list, max_length=50)
    overall_pass: float = Field(default=65, ge=0, le=100)
    basis: Basis = "overall"
    points: list[PointIn] = Field(default_factory=list, max_length=1000)
    evaluator_role_code: RoleCode | None = None
    approver_role_codes: list[RoleCode] = Field(default_factory=list, max_length=20)
    reward_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    station_specific: bool = False
    station_codes: list[str] = Field(default_factory=list, max_length=200)


class AssessmentCreate(BaseModel):
    shop_id: uuid.UUID
    content: AssessmentContent | None = None


class AssessmentDocument(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    code: str
    meta: VersionMeta
    live: dict[str, Any] | None
    draft: dict[str, Any] | None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class SubmissionInput(BaseModel):
    note: str = Field(default="", max_length=2000)


class AssessmentPage(BaseModel):
    data: list[AssessmentDocument]
    page: PageMeta


class Entry(BaseModel):
    """One person's result in one test. `subs` null = absent (counts 0, never a pass)."""

    subs: dict[str, float] | None = None
    answers: dict[str, Literal["OK", "NG"]] | None = None
    absent: bool = False


class AssessmentRunCreate(BaseModel):
    assessment_id: uuid.UUID
    name: str = Field(default="", max_length=200)
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    start_on: date
    evaluator_id: uuid.UUID | None = None


class FinishTestInput(BaseModel):
    absent_employee_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)


class ApproveInput(BaseModel):
    note: str = Field(default="", max_length=2000)


class ScoreRow(BaseModel):
    employee_id: uuid.UUID
    test_index: int
    entry: Entry


class RunStep(BaseModel):
    role_code: str
    status: Literal["waiting", "pending", "approved"]
    by_id: uuid.UUID | None = None
    at: datetime | None = None


class FinalRow(BaseModel):
    """Derived per person (prototype `finalFor`): verdict pass / fail / running and the average so far."""

    employee_id: uuid.UUID
    verdict: Literal["pass", "fail", "running"]
    avg: float | None
    held: int
    why: str = ""


class LeftRow(BaseModel):
    employee_id: uuid.UUID
    test_index: int


class AssessmentRun(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    assessment_id: uuid.UUID
    assessment_version: int
    shop_id: uuid.UUID
    name: str
    employee_ids: list[uuid.UUID]
    evaluator_id: uuid.UUID | None = None
    dates: list[date]
    closed: int
    scores: list[ScoreRow]
    open_session_id: uuid.UUID | None = None
    done: bool
    approvals: list[RunStep]
    final: bool
    current_test: int | None = None
    test_ready: bool = False
    left: list[LeftRow] = Field(default_factory=list)
    finals: list[FinalRow] = Field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class RunPage(BaseModel):
    data: list[AssessmentRun]
    page: PageMeta
