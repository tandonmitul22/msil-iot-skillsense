"""Pydantic v2 bodies for People (docs/api/openapi.yaml: Employee, IntakeBatch, OverrideBulkInput, ...)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Shift = Literal["A", "B", "C"]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Override(BaseModel):
    training_id: uuid.UUID
    status: Literal["done", "skip"]
    reason: str
    by: str | None = None
    at: datetime | None = None


class Retrain(BaseModel):
    training_id: uuid.UUID
    reason: str
    at: datetime
    by: str | None = None


class PathwayHold(BaseModel):
    from_name: str
    at: datetime | None = None


class Employee(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    emp_no: str
    name: str
    shop_id: uuid.UUID
    category_id: uuid.UUID
    shift: Shift | None  # None: not set yet (HR has no shift)
    intake_batch_id: uuid.UUID | None
    source: Literal["HR", "Upload", "Manual"]
    joined_at: datetime
    overrides: list[Override]
    retrains: list[Retrain]
    pathway_hold: PathwayHold | None
    pending_request_id: uuid.UUID | None
    deleted_at: datetime | None
    created_at: datetime
    updated_at: datetime
    created_by: uuid.UUID | None


class EmployeeInput(In):
    emp_no: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    shop_id: uuid.UUID
    category_id: uuid.UUID
    shift: Shift
    intake_batch_id: uuid.UUID | None = None
    source: Literal["Upload", "Manual"] = "Manual"


class EmployeePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category_id: uuid.UUID | None = None
    shift: Shift | None = None
    intake_batch_id: uuid.UUID | None = None


class EmployeeRemovalInput(In):
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    reason: str | None = Field(default=None, max_length=500)


class EmployeeMoveInput(In):
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    intake_batch_id: uuid.UUID | None


class OverrideInput(In):
    status: Literal["done", "skip"]
    reason: str = Field(min_length=1, max_length=500)


class OverrideBulkInput(In):
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    training_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    override: OverrideInput | None


class RetrainInput(In):
    training_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    reason: str = Field(min_length=1, max_length=500)


class HistoryItem(BaseModel):
    kind: str
    happened_on: date
    text: str | None = None


class EmployeeDetails(BaseModel):
    """HR profile fields (employee_profile, docs/hr-feed.md). null = not recorded."""

    dob: date | None = None
    gender: Literal["Male", "Female"] | None = None
    blood_group: str | None = None
    mobile: str | None = None
    emergency_contact: str | None = None
    home_address: str | None = None
    languages: list[str] | None = None
    designation: str | None = None
    supervisor_name: str | None = None
    supervisor_emp_no: str | None = None
    line: str | None = None
    station_text: str | None = None
    contract: str | None = None
    skill_level_text: str | None = None
    attendance_pct: float | None = None
    kaizens: int | None = None
    safety_days: int | None = None
    education: list[dict[str, Any]] | str | None = None


class EmployeeProfile(BaseModel):
    employee_id: uuid.UUID
    details: EmployeeDetails
    history: list[HistoryItem]
    photo_url: str | None


class IntakeBatch(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    code: str
    name: str
    category_id: uuid.UUID
    start_on: date
    shift: Shift
    created_at: datetime
    updated_at: datetime
    created_by: uuid.UUID | None


class IntakeBatchInput(In):
    shop_id: uuid.UUID
    name: str = Field(min_length=1, max_length=120)
    category_id: uuid.UUID
    start_on: date
    shift: Shift


class ImportRowError(BaseModel):
    row: int
    field: str | None = None
    message: str


class ChangeResult(BaseModel):
    status: Literal["done", "pending"]
    approval_request_id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None


class EmployeeImportResult(BaseModel):
    rows_total: int
    rows_added: int
    rows_replaced: int
    errors: list[ImportRowError]
    change: ChangeResult | None = None


# ---------------------------------------------------------------- HR check list (issues 31, 32)
class HrReview(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID | None = None
    kind: Literal["status", "shop", "category", "match", "id_change"]
    emp_no: str
    employee_id: uuid.UUID | None = None
    candidate_ids: list[uuid.UUID] = []
    row: dict[str, Any] = {}
    reason: str
    status: Literal["open", "resolved", "ignored"]
    created_at: datetime | None = None
    resolved_at: datetime | None = None


class HrReviewPage(BaseModel):
    data: list[HrReview]


class HrReviewResolve(In):
    action: Literal["match", "new", "ignore"]
    employee_id: uuid.UUID | None = None
    shop_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    shift: Shift | None = None
