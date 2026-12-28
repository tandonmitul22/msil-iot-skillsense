"""Pathway bodies (openapi.yaml: PathwayContent, PathwayDocument, PathwayGroup, MissingPathway, GatePass, ...)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.approvals.schemas import PageMeta
from app.modules.trainings.schemas import ChangeResult, RestoreInput, VersionEntry, VersionMeta, VersionPage

__all__ = ["ChangeResult", "RestoreInput", "VersionPage"]


class PathwayScope(BaseModel):
    model_config = ConfigDict(extra="ignore")
    shop_id: uuid.UUID
    category_id: uuid.UUID
    vertical: str | None = None
    shop_group: str | None = None
    area: str | None = None
    unique_group: str | None = None
    unique_name: str | None = None


class PathwayItem(BaseModel):
    model_config = ConfigDict(extra="allow")
    training_id: uuid.UUID
    lane: Literal["A", "B", "C", "D"]
    req: Literal["Mandatory", "Optional", "Conditional"]
    condition: str | None = None
    weightage: float | None = Field(default=None, ge=0, le=100)
    duration_unit: Literal["Hours", "Days"] | None = None
    duration: float | None = None
    start_day: int | None = None
    order: int | None = None
    assignees: list[str] | None = None  # chosen person per evaluator / approver step


class PathwayStage(BaseModel):
    model_config = ConfigDict(extra="allow")
    stage_key: str
    name: str
    type: Literal["Classroom", "Test", "OJT", "Practical", "Allocation", "Decision"]
    conducted_by: str | None = None
    decided_by: str | None = None
    training_ids: list[uuid.UUID] | None = None
    needs_previous: bool | None = None
    eval_mode: Literal["Pass / Fail", "Score", "Record only"] | None = None
    attempts: dict[str, Any] | int | None = None
    # W2-8: the editor's other stage fields, stored on pathway_stage and returned as sent.
    paper_by: str | None = None
    sections: list[dict[str, Any]] | None = None
    evaluators: list[dict[str, Any]] | None = None
    min_days: int | None = Field(default=None, ge=0)
    on_fail: Literal["Retest", "Escalate"] | None = None
    escalate_to: str | None = None
    decisions: list[str] | None = None
    in_order: bool | None = None
    retriggers: list[str] | None = None
    on_refresher_fail: Literal["Drop one level", "Remove qualification", "No change"] | None = None
    batch_workflow_id: uuid.UUID | None = None


class Journey(BaseModel):
    model_config = ConfigDict(extra="ignore")
    start_trigger: str | None = None
    station_type: str | None = None
    results_workflow_id: uuid.UUID | None = None
    stages: list[PathwayStage]


class PathwayContent(BaseModel):
    model_config = ConfigDict(extra="ignore")
    scope: PathwayScope
    items: list[PathwayItem]
    journey: Journey


class PathwayCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: PathwayContent


class PathwayPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: PathwayScope


class PathwayDocument(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    category_id: uuid.UUID
    pathway_key: str | None = None
    pathway_group_id: uuid.UUID | None = None
    delete_request_id: uuid.UUID | None = None
    meta: VersionMeta
    live: PathwayContent | None
    draft: PathwayContent | None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class PathwayPage(BaseModel):
    data: list[PathwayDocument]
    page: PageMeta


class SequenceChangeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[PathwayItem]
    note: str = Field(min_length=1, max_length=500)


class PathwaySubmissionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=2000)
    paper_ids: list[uuid.UUID] | None = None


class PathwayGroupPlacement(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pathway_group_id: uuid.UUID | None


class CopyPreview(BaseModel):
    found: list[str]
    missing: list[str]


class PathwayCopyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: PathwayScope


class PathwayCopyResult(BaseModel):
    pathway_id: uuid.UUID
    matched: int
    missing: list[str]


class PathwaySummary(BaseModel):
    pathway_id: uuid.UUID
    category_id: uuid.UUID | None = None
    state: Literal["new", "live", "draft", "review", "changes"]
    trainings: int | None = None
    people: int | None = None
    issues: list[str] = []


class PathwaySummaryPage(BaseModel):
    data: list[PathwaySummary]
    page: PageMeta


class LibraryEntry(BaseModel):
    pathway_id: uuid.UUID
    shop_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    name: str
    trainings: int | None = None
    version: str | None = None


class LibraryPage(BaseModel):
    data: list[LibraryEntry]
    page: PageMeta


class PathwayGroup(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    name: str
    color: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class PathwayGroupPage(BaseModel):
    data: list[PathwayGroup]
    page: PageMeta


class PathwayGroupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shop_id: uuid.UUID
    name: str = Field(min_length=1, max_length=80)


class PathwayGroupPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)


class MissingPathway(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    pathway_key: str | None = None
    shop_id: uuid.UUID
    category_id: uuid.UUID | None = None
    name: str
    at: datetime | None = None
    by: str | None = None
    employee_ids: list[uuid.UUID]
    in_training: int | None = None


class MissingPathwayPage(BaseModel):
    data: list[MissingPathway]
    page: PageMeta


class MissingAssignmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    category_id: uuid.UUID


class GateQueueGroup(BaseModel):
    group_key: str
    pathway_id: uuid.UUID
    shop_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    stage_key: str
    stage_name: str | None = None
    decider_role_code: str | None = None
    employee_ids: list[uuid.UUID]


class GateQueuePage(BaseModel):
    data: list[GateQueueGroup]
    page: PageMeta


class GatePass(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID | None = None
    employee_id: uuid.UUID
    pathway_id: uuid.UUID
    stage_key: str
    by: uuid.UUID | None = None
    at: datetime
    note: str | None = None


class GatePassPage(BaseModel):
    data: list[GatePass]
    page: PageMeta


class GatePassInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pathway_id: uuid.UUID
    stage_key: str
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    note: str | None = Field(default=None, max_length=500)


VersionEntryOut = VersionEntry
