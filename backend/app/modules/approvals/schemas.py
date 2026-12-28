"""Approval bodies (openapi.yaml: ApprovalRequest, RequestStep, Comment, SubmissionPreview, ...)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ApiKind = Literal[
    "training", "pathway", "paper", "workflow", "batch", "employee", "pathway_delete", "assessment", "area", "level"
]
StepAction = Literal["Review", "Check", "Approve", "Inform"]


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class DiffRow(BaseModel):
    model_config = ConfigDict(extra="allow")
    kind: Literal["added", "removed", "changed"]
    section: str | None = None
    label: str
    before: str | None = None
    after: str | None = None


class ApprovalPart(BaseModel):
    kind: ApiKind
    document_id: uuid.UUID
    label: str
    version: str
    change: Literal["Add", "Edit", "Close"] | None = None


class Comment(BaseModel):
    id: uuid.UUID
    by: uuid.UUID | None
    at: datetime
    text: str


class RequestStep(BaseModel):
    seq: int
    role_code: str
    action: StepAction
    name: str | None = None
    status: Literal["waiting", "pending", "approved", "sent-back"]
    by_id: uuid.UUID | None = None
    at: datetime | None = None
    note: str | None = None
    people: list[uuid.UUID] = []
    signed: list[uuid.UUID] = []
    signed_roles: list[str] = []
    with_roles: list[str] = []
    due_at: datetime | None = None
    escalated: bool = False


class ApprovalRequest(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    kind: ApiKind
    shop_id: uuid.UUID
    parts: list[ApprovalPart]
    title: str
    version: str | None = None
    link: str | None = None
    submitted_by: uuid.UUID | None
    submitted_at: datetime
    note: str | None = None
    diff: list[DiffRow] = []
    steps: list[RequestStep]
    status: Literal["pending", "approved", "sent-back", "withdrawn"]
    comments: list[Comment] = []
    inform_role_codes: list[str] = []
    can_act: bool = False


class ApprovalRequestPage(BaseModel):
    data: list[ApprovalRequest]
    page: PageMeta


class ApproveInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=2000)


class NoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str = Field(min_length=1, max_length=2000)


class CommentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=2000)


class WithRole(BaseModel):
    role_code: str | None = None
    people: list[uuid.UUID] = []


class Due(BaseModel):
    days: int = Field(ge=1)
    then: Literal["remind", "escalate", "auto"]
    to_role_code: str | None = None


class StepDef(BaseModel):
    model_config = ConfigDict(extra="allow")
    role_code: str
    action: StepAction
    name: str | None = None
    people: list[uuid.UUID] | None = None
    sign: Literal["any", "all", "n"] | None = None
    n: int | None = None
    skip_self: bool | None = None
    only_if: list[str] | None = None
    due: Due | None = None
    back_to: Literal["sender", "previous"] | None = None
    with_roles: list[WithRole] | None = None
    # Result workflows only (W2-8): when the step applies, and the score below which "low" applies.
    when: Literal["always", "any_fail", "all_pass", "low"] | None = None
    low: float | None = Field(default=None, ge=0, le=100)


class SubmissionPreview(BaseModel):
    parts: list[ApprovalPart]
    diff: list[DiffRow]
    steps: list[StepDef] | None
    approval_line: str | None = None
    blocking_issues: list[str] = []
