"""Training bodies (openapi.yaml: TrainingContent, TrainingDocument, MainHead, MaterialVersion, ...)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.approvals.schemas import PageMeta, StepDef

Format = Literal["Classroom", "E-learning", "On the floor", "Practical", "Drill", "Workshop"]
DocState = Literal["new", "live", "draft", "review", "changes"]


class Criterion(BaseModel):
    type: Literal["Score", "OkNg", "None"]
    score: int | None = Field(default=None, ge=0, le=100)


class SubTopic(BaseModel):
    subtopic_key: str = Field(min_length=1, max_length=64)
    title: str
    criterion: Criterion


class TrainingRules(BaseModel):
    model_config = ConfigDict(extra="allow")
    method: str
    test_plan: Literal["post", "prepost"] | None = None
    criterion: Criterion
    reward_ids: list[uuid.UUID] | None = None
    freq: Literal["One time", "Monthly", "Quarterly", "Half-yearly", "Yearly"] | None = None
    count: int | None = Field(default=None, ge=1)
    result_basis: str | None = None
    refresher: dict[str, Any] | None = None
    expiry: dict[str, Any] | None = None
    expiry_plan: dict[str, Any] | None = None
    retrigger: dict[str, Any] | None = None
    api: dict[str, Any] | None = None


class TrainingContent(BaseModel):
    model_config = ConfigDict(extra="ignore")
    code: str | None = None
    name: str = Field(max_length=200)
    main_head_id: uuid.UUID
    format: Format
    hours: float | None = Field(default=None, ge=0)
    min_days: int | None = Field(default=None, ge=1)
    subtopics: list[SubTopic]
    category_ids: list[uuid.UUID] | None = None
    for_all: bool | None = None
    enterprise: bool | None = None
    station_codes: list[str] | None = None
    station_specific: bool | None = None
    paper_type: str | None = None
    rules: TrainingRules
    evaluator_role_code: str | None = None
    approver_role_codes: list[str] | None = None
    templates: dict[str, Any] | None = None
    material_version: int | None = None
    source: str | None = None
    source_detail: str | None = None
    closed: bool | None = None
    refresher_of_id: uuid.UUID | None = None
    refresher_id: uuid.UUID | None = None


class TrainingCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shop_id: uuid.UUID
    content: TrainingContent
    note: str | None = None
    copy_from_training_id: uuid.UUID | None = None
    with_refresher: bool | None = None


class SentBack(BaseModel):
    by: str | None = None
    at: datetime | None = None
    note: str | None = None


class VersionMeta(BaseModel):
    version: int
    minor: int
    state: DocState
    request_id: uuid.UUID | None = None
    sent_back: SentBack | None = None
    etag: str
    updated_at: datetime | None = None


class FailRule(BaseModel):
    """When a trainee does not pass: re-train / retest the failed sub-topics or all, rounds, what comes after."""

    model_config = ConfigDict(extra="allow")
    retrain: Literal["failed", "all"] = "failed"
    retest: Literal["failed", "all"] = "failed"
    tries: int = Field(default=2, ge=0, le=10)
    after: Literal["decide", "whole", "stop"] = "decide"
    decide_role_code: str | None = None


class ResultFlow(BaseModel):
    model_config = ConfigDict(extra="allow")
    conduct_role_code: str | None = None
    conduct_people: list[uuid.UUID] | None = None
    steps: list[StepDef] | None = None
    second_test: bool | None = None
    due: dict[str, Any] | None = None
    retest: list[StepDef] | None = None  # W2-8: steps after a second test (prototype ResultFlow.retest)
    on_fail: FailRule | None = None


class TrainingSummary(BaseModel):
    badge: str | None = None
    issues: list[str] = []
    batches_open: int | None = None


class TrainingDocument(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    code: str
    meta: VersionMeta
    live: TrainingContent | None
    draft: TrainingContent | None
    flow: ResultFlow | None = None
    summary: TrainingSummary | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None
    # A shop's linked copy of an Enterprise training: the source training (0018). Null for every other training.
    source_training_id: uuid.UUID | None = None


class TrainingPage(BaseModel):
    data: list[TrainingDocument]
    page: PageMeta


class RestoreInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1)
    minor: int | None = Field(default=None, ge=0)


class TrainingWorkflowInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    flow: ResultFlow | None = None
    templates: dict[str, Any] | None = None


class CategoryToggleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    applies: bool


class TrainingSubmissionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    training_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    reason: str | None = Field(default=None, max_length=2000)


class ChangeResult(BaseModel):
    status: Literal["done", "pending"]
    approval_request_id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None


class VersionEntry(BaseModel):
    version: int
    minor: int | None = None
    at: datetime
    by: str
    note: str | None = None
    kind: Literal["approved", "sequence", "direct"]
    request_id: uuid.UUID | None = None


class VersionPage(BaseModel):
    data: list[VersionEntry]
    page: PageMeta


class LogEntry(BaseModel):
    at: datetime
    by: str
    action: str
    note: str | None = None


class LogPage(BaseModel):
    data: list[LogEntry]
    page: PageMeta


class Slide(BaseModel):
    n: int
    title: str | None = None
    image_url: str | None = None


class MaterialVersion(BaseModel):
    material_version: int
    file_name: str
    file_url: str | None = None
    slides: list[Slide] = []
    at: datetime
    by: str
    note: str | None = None


class MaterialPage(BaseModel):
    data: list[MaterialVersion]
    page: PageMeta


class MainHead(BaseModel):
    id: uuid.UUID
    code: str | None = None
    name: str
    station_based: bool
    system: bool
    note: str | None = None


class MainHeadPage(BaseModel):
    data: list[MainHead]
    page: PageMeta


class MainHeadIn(BaseModel):
    id: uuid.UUID | None = None
    code: str | None = None
    name: str = Field(min_length=1)
    station_based: bool
    note: str | None = None


class MainHeadsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    heads: list[MainHeadIn]


class MainHeadRemoveInput(BaseModel):
    """Remove one list section. Its open trainings either move (training id -> section id) or are removed too."""

    model_config = ConfigDict(extra="forbid")
    move: dict[uuid.UUID, uuid.UUID] = Field(default_factory=dict)
    remove_trainings: bool = False


class MainHeadRemoveResult(BaseModel):
    moved: int
    deleted: int  # drafts that were never live: deleted
    closing: list[uuid.UUID]  # live trainings: Close started; the app sends them for approval


class TrainingSuggestion(BaseModel):
    suggestion_id: str
    kind: str | None = None
    title: str
    source_training_id: uuid.UUID | None = None
    station_code: str | None = None


class SuggestionPage(BaseModel):
    data: list[TrainingSuggestion]
    page: PageMeta


class DismissInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    suggestion_id: str = Field(min_length=1, max_length=200)
