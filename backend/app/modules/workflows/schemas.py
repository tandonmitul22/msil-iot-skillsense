"""Workflow bodies (openapi.yaml: Workflow, WorkflowInput, WorkflowSetup, RefresherFlow, RefresherTask)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.approvals.schemas import Due, PageMeta

Use = Literal["pathway", "configuration", "content", "paper", "batch", "employee", "pathway_delete", "stage"]
LeadUnit = Literal["days", "weeks", "months"]


class WithRole(BaseModel):
    role_code: str | None = None
    people: list[uuid.UUID] = []


class WorkflowStep(BaseModel):
    step_key: str
    action: Literal["Make", "Review", "Approve", "Inform"]
    role_code: str
    people: list[uuid.UUID] | None = None
    name: str | None = None
    sign: Literal["any", "all", "n"] | None = None
    n: int | None = None
    skip_self: bool | None = None
    due: Due | None = None
    only_if: list[str] | None = None
    with_roles: list[WithRole] | None = None


class DefaultFor(BaseModel):
    heads: list[uuid.UUID] | None = None
    methods: list[str] | None = None


class WorkflowInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shop_id: uuid.UUID | None = None  # None = plant-wide (open question 5 default)
    name: str = Field(max_length=120)
    use: Use
    steps: list[WorkflowStep]
    default_for: DefaultFor | None = None
    back_to: Literal["sender", "previous"] | None = None
    due: Due | None = None
    skip_self: bool | None = None


class VersionEntry(BaseModel):
    version: int
    minor: int | None = None
    at: datetime
    by: str
    note: str | None = None
    kind: Literal["approved", "sequence", "direct"]
    request_id: uuid.UUID | None = None


class Workflow(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    workflow_key: str | None = None
    shop_id: uuid.UUID | None
    name: str
    use: Use
    steps: list[WorkflowStep]
    default_for: dict[str, object] | None = None
    back_to: Literal["sender", "previous", "None"] | None = None
    due: Due | None = None
    skip_self: bool | None = None
    version: int | None = None
    history: list[VersionEntry] = []
    issues: list[str] = []
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class WorkflowPage(BaseModel):
    data: list[Workflow]
    page: PageMeta


class SetupOn(BaseModel):
    pathway: bool | None = None
    configuration: bool | None = None
    content: bool | None = None
    paper: bool | None = None
    batch: bool | None = None
    employee: bool | None = None
    pathway_delete: bool | None = None
    stage: bool | None = None


class WorkflowSetup(BaseModel):
    shop_id: uuid.UUID | None = None
    done: bool
    on: SetupOn


class Lead(BaseModel):
    n: int = Field(ge=0)
    unit: LeadUnit


class FlowCheck(BaseModel):
    role_code: str
    people: list[uuid.UUID] = []
    before: Lead
    wait: Lead | None = None


class FlowBatch(BaseModel):
    role_code: str
    people: list[uuid.UUID] = []
    wait: Lead | None = None


class RefresherFlow(BaseModel):
    shop_id: uuid.UUID | None = None
    check: FlowCheck
    batch: FlowBatch
    issues: list[str] = []


class RefresherTask(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID | None = None
    shop_id: uuid.UUID
    step: Literal["review", "batch", "missing"]
    training_id: uuid.UUID
    group_key: str | None = None
    name: str | None = None
    due_on: date | None = None
    at: date | None = None
    auto_on: date | None = None
    people: list[uuid.UUID] = []
    status: Literal["open", "done", "auto"]
    closed_on: date | None = None
    made: str | None = None
    ask_role_code: str | None = None


class RefresherTaskPage(BaseModel):
    data: list[RefresherTask]
    page: PageMeta
