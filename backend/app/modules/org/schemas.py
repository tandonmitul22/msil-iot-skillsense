"""Pydantic v2 bodies for plants, shops, roles, users, user roles and jobs (docs/api/openapi.yaml)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

RoleCode = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{1,31}$")]
Scope = Literal["Enterprise", "Plant", "Shop", "External", "Trainee"]
Cap = Literal[
    "trainings",
    "sections",
    "pathway",
    "scope",
    "paper.classroom",
    "paper.ojt",
    "paper.l4",
    "paper.wis",
    "paper.refresher",
    "paper.msta",
    "workflows",
    "masters",
    "people",
]
JobName = Literal["hr-sync", "approval-deadlines", "batch-deadlines", "refresher-run", "level-sync"]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class Page[T](BaseModel):
    data: list[T]
    page: PageMeta


class Plant(Out):
    id: uuid.UUID
    code: str
    name: str
    location: str


class Shop(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    group_name: str
    vertical: Literal["Production", "QA"]
    short_name: str


class Role(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    scope: Scope
    caps: list[str]
    created_at: datetime
    updated_at: datetime
    created_by: uuid.UUID | None


class RoleInput(In):
    code: RoleCode | None = None
    name: str = Field(min_length=1, max_length=80)
    scope: Scope


class RolePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    scope: Scope | None = None


class RolePermissions(In):
    caps: list[Cap] = Field(max_length=20)


class AppUser(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    login: str
    name: str
    title: str
    employee_id: uuid.UUID | None


class UserRole(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    user_id: uuid.UUID
    role_id: uuid.UUID
    shop_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    created_by: uuid.UUID | None


class UserRoleInput(In):
    user_id: uuid.UUID
    role_id: uuid.UUID
    shop_id: uuid.UUID | None = None


class JobRunInput(In):
    shop_id: uuid.UUID | None = None


class JobRun(BaseModel):
    run_id: uuid.UUID
    job: JobName
    status: Literal["queued", "running", "done", "failed"]
    started_at: datetime | None
    finished_at: datetime | None
    summary: str | None


class JobStatus(BaseModel):
    job: JobName
    last_run_at: datetime | None
    last_result: str | None
    pending: int | None
    schedule: str
