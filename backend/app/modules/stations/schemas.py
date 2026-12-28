"""Pydantic v2 models for the Stations endpoints (match docs/api/openapi.yaml).

Fields not in the spec are additive (e.g. Seat.seat_key, StationGap.kinds, AllocationProposal.left) so the
screens get what the prototype showed without a second call.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.masters.schemas import PageMeta

GroupCode = Literal["A", "B"]


class Seat(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    group_code: GroupCode
    code: str
    kind: Literal["station", "cover"]
    label: str
    employee_id: uuid.UUID | None = None
    seat_key: str
    station_id: uuid.UUID | None = None


class SeatPage(BaseModel):
    data: list[Seat]
    page: PageMeta


class OccupantInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    employee_id: uuid.UUID
    how: Literal["allocated", "auto", "ojt"] = "allocated"


class SeatAllocationItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    seat_id: uuid.UUID
    employee_id: uuid.UUID


class SeatAllocationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[SeatAllocationItem] = Field(min_length=1, max_length=500)


class ProposalItem(BaseModel):
    seat_id: uuid.UUID
    employee_id: uuid.UUID
    rank: float
    why: str


class ProposalLeft(BaseModel):
    seat_id: uuid.UUID
    step: Literal["ojt", "maru", "nomentor"]
    employee_id: uuid.UUID | None = None
    station_code: str
    reason: str | None = None


class AllocationProposal(BaseModel):
    group_code: GroupCode
    items: list[ProposalItem]
    unfilled_seat_ids: list[uuid.UUID]
    left: list[ProposalLeft] = []


class SeatPlanConfirmation(BaseModel):
    shop_id: uuid.UUID
    confirmed_at: datetime
    confirmed_by: uuid.UUID | None = None


class EmployeeSkill(BaseModel):
    employee_id: uuid.UUID
    station_code: str
    level: int = Field(ge=0, le=4)
    source: str


class EmployeeSkillPage(BaseModel):
    data: list[EmployeeSkill]
    page: PageMeta


class LevelEvent(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    at: datetime
    by: str
    employee_id: uuid.UUID
    station_code: str
    from_level: int
    to_level: int
    source: Literal["import", "ojt", "l4-test", "manual", "expiry", "deskill"]
    ref: str | None = None
    note: str | None = None


class LevelEventPage(BaseModel):
    data: list[LevelEvent]
    page: PageMeta


class AllocEvent(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    at: datetime
    by: str
    employee_id: uuid.UUID
    seat_id: uuid.UUID
    station_code: str
    group_code: GroupCode
    how: Literal["allocated", "auto", "ojt", "freed"]


class AllocEventPage(BaseModel):
    data: list[AllocEvent]
    page: PageMeta


class Placement(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    employee_id: uuid.UUID
    station_code: str
    group_code: GroupCode
    mentor_id: uuid.UUID
    started_at: datetime
    batch_id: uuid.UUID | None = None
    status: Literal["ojt", "passed", "stopped"]
    ended_at: datetime | None = None
    note: str | None = None


class PlacementPage(BaseModel):
    data: list[Placement]
    page: PageMeta


class PlacementCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    seat_id: uuid.UUID
    employee_id: uuid.UUID
    station_code: str | None = Field(default=None, max_length=16)


class StopInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=500)


class LevelChangeRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    employee_id: uuid.UUID
    station_code: str = Field(min_length=1, max_length=16)
    to_level: int = Field(ge=0, le=4)
    reason: str = Field(min_length=1, max_length=500)


class StationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=16)
    name: str = Field(min_length=1, max_length=120)
    line: str = ""
    area: str = ""
    maru: Literal["", "A", "A/AR"] = ""
    four_m: str = ""


class StationChangeRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    shop_id: uuid.UUID
    title: str = Field(min_length=1, max_length=200)
    upsert: list[StationInput] = Field(default=[], max_length=500)
    retire_codes: list[str] = Field(default=[], max_length=500)


class ChangeResult(BaseModel):
    status: Literal["done", "pending"]
    approval_request_id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None


class ImportCheck(BaseModel):
    check_key: str
    level: Literal["ok", "warn", "bad"]
    text: str


class StationDiffRow(BaseModel):
    code: str
    name: str
    line: str = ""
    area: str = ""
    maru: str = ""
    four_m: str = ""


class StationImportDiff(BaseModel):
    added: list[StationDiffRow] = []
    changed: list[StationDiffRow] = []
    retired_codes: list[str] = []


class StationImport(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    status: Literal["parsed", "applied", "failed"]
    files: list[str]
    checks: list[ImportCheck]
    diff: StationImportDiff
    counts: dict[str, Any]
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class StationImportApply(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accept_check_keys: list[str] = []


class StationGap(BaseModel):
    station_code: str
    group_code: GroupCode
    skilled: int
    l4: int
    trainee: uuid.UUID | None = None
    cover_min: int | None = None
    issues: list[str]
    seat_id: uuid.UUID
    label: str
    kinds: list[str]
    steps: list[str]
    employee_id: uuid.UUID | None = None


class StationGapPage(BaseModel):
    data: list[StationGap]
    page: PageMeta


class StationLead(BaseModel):
    shop_id: uuid.UUID
    kind: Literal["line", "role", "offline"]
    code: str
    employee_id: uuid.UUID | None = None
    name: str
    group_code: str = ""
    staff_no: str | None = None


class StationLeadPage(BaseModel):
    data: list[StationLead]
    page: PageMeta
