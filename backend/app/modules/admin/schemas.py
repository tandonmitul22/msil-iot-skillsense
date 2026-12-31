"""Pydantic v2 bodies for /admin (docs/api/openapi.yaml tag Admin)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Vertical = Literal["Production", "QA"]
Format = Literal["Classroom", "E-learning", "On the floor", "Practical", "Drill", "Workshop"]
CodeStr = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class Page[T](BaseModel):
    data: list[T]
    page: PageMeta


# ---------------------------------------------------------------- auth
class AdminLogin(In):
    login: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)


class AdminRefresh(In):
    refresh_token: str = Field(min_length=1, max_length=512)


class AdminTokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["Bearer"] = "Bearer"  # noqa: S105 - the OAuth token type, not a secret
    expires_in: int


class AdminMe(BaseModel):
    id: uuid.UUID
    login: str
    name: str


# ---------------------------------------------------------------- plants and shops
class StationSettings(BaseModel):
    """Stations training codes of one plant: what the rules use now, what is stored, and the settings default."""

    maru_code: str
    ojt_code: str
    maru_code_stored: str | None
    ojt_code_stored: str | None
    maru_code_default: str
    ojt_code_default: str


class StationSettingsInput(In):
    """null or "" = back to the settings default."""

    maru_code: CodeStr | Literal[""] | None = None
    ojt_code: CodeStr | Literal[""] | None = None


class PlantInput(In):
    code: CodeStr
    name: str = Field(min_length=1, max_length=120)
    location: str = Field(default="", max_length=120)


class PlantPatch(In):
    code: CodeStr | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    location: str | None = Field(default=None, max_length=120)
    hr_id: int | None = Field(default=None, ge=1, le=2_000_000_000)  # the HR system's number (HR sync)


class AdminPlant(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    name: str
    location: str
    hr_id: int | None = None
    created_at: datetime
    updated_at: datetime


class ShopInput(In):
    code: CodeStr
    name: str = Field(min_length=1, max_length=120)
    group_name: str = Field(min_length=1, max_length=80)
    vertical: Vertical
    short_name: str = Field(default="", max_length=20)
    hr_id: int | None = Field(default=None, ge=1, le=2_000_000_000)  # the HR system's number (HR sync)


class ShopPatch(In):
    code: CodeStr | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    group_name: str | None = Field(default=None, min_length=1, max_length=80)
    vertical: Vertical | None = None
    short_name: str | None = Field(default=None, max_length=20)
    hr_id: int | None = Field(default=None, ge=1, le=2_000_000_000)  # the HR system's number (HR sync)


class AdminShop(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    group_name: str
    vertical: Vertical
    short_name: str
    hr_id: int | None = None
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------- users and roles
class RoleGrant(In):
    role_id: uuid.UUID
    shop_id: uuid.UUID | None = None  # left out: a Plant or Enterprise role is held in the plant's first shop


class UserInput(In):
    login: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=120)
    title: str = Field(default="", max_length=120)
    employee_no: str | None = Field(default=None, min_length=1, max_length=32)
    password: str = Field(min_length=8, max_length=200)
    roles: list[RoleGrant] = Field(default_factory=list, max_length=50)


class UserPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    title: str | None = Field(default=None, max_length=120)
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=200)


class UserRoleOut(BaseModel):
    id: uuid.UUID
    role_id: uuid.UUID
    role_code: str
    role_name: str
    shop_id: uuid.UUID
    shop_code: str


class AdminUser(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    login: str
    name: str
    title: str
    employee_id: uuid.UUID | None
    employee_no: str | None
    is_active: bool
    has_password: bool
    last_login_at: datetime | None
    roles: list[UserRoleOut]
    created_at: datetime
    updated_at: datetime


class AdminRole(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    scope: str


RoleScope = Literal["Shop", "Plant", "Enterprise", "External"]


class RoleCreate(In):
    name: str = Field(min_length=1, max_length=80)
    scope: RoleScope = "Shop"
    parent_id: uuid.UUID | None = None


class RoleChange(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    scope: RoleScope | None = None
    parent_id: uuid.UUID | None = None


class RoleSwitches(In):
    switches: list[str] = Field(default_factory=list, max_length=200)


class RoleNode(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    scope: str
    parent_id: uuid.UUID | None
    switches: list[str]
    people: int
    full_access: bool


class SwitchFunction(BaseModel):
    key: str
    screen: str
    label: str


class SwitchScreen(BaseModel):
    key: str
    label: str


class RoleTree(BaseModel):
    roles: list[RoleNode]
    screens: list[SwitchScreen]
    functions: list[SwitchFunction]


# ---------------------------------------------------------------- imports
class ImportError_(BaseModel):  # noqa: N801 - "ImportError" is a builtin
    row: int
    message: str


class HrImportResult(BaseModel):
    created: int
    updated: int
    skipped: int
    left: int
    review: int = 0  # rows put on the HR check list (iot_smm layout)
    errors: list[ImportError_]


class StationWarning(BaseModel):
    check_key: str
    text: str


class StationPreview(BaseModel):
    import_id: uuid.UUID
    shop_id: uuid.UUID
    status: str
    stations: int
    seats: int
    files: list[str]
    warnings: list[StationWarning]


class StationApply(In):
    accept_check_keys: list[str] | None = Field(default=None, max_length=500)  # left out: accept every warning


class StationApplied(BaseModel):
    import_id: uuid.UUID
    status: str
    counts: dict[str, int]


# ---------------------------------------------------------------- catalogue
class CatalogueInput(In):
    code: CodeStr
    name: str = Field(min_length=1, max_length=200)
    format: Format
    hours: float = Field(ge=0, le=9999)
    subtopics: list[str] = Field(default_factory=list, max_length=200)


class CataloguePatch(In):
    code: CodeStr | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    format: Format | None = None
    hours: float | None = Field(default=None, ge=0, le=9999)
    subtopics: list[str] | None = Field(default=None, max_length=200)


class CatalogueEntry(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    code: str
    name: str
    format: str
    hours: float
    subtopics: list[str]
    created_at: datetime
    updated_at: datetime
