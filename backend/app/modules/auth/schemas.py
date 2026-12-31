"""Pydantic v2 bodies for /auth and /me (docs/api/openapi.yaml: LoginRequest, TokenPair, Me, ...)."""

from __future__ import annotations

import uuid
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class LoginRequest(In):
    login: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=200)


class EmployeeOtpRequest(In):
    plant_id: uuid.UUID | None = None  # default: the install's plant (one plant per install)
    emp_no: str = Field(min_length=1, max_length=32)


class EmployeeLoginRequest(In):
    plant_id: uuid.UUID | None = None  # default: the install's plant (one plant per install)
    emp_no: str = Field(min_length=1, max_length=32)
    otp: str | None = Field(default=None, pattern=r"^[0-9]{6}$")
    qr_token: str | None = Field(default=None, max_length=512)

    @model_validator(mode="after")
    def one_secret(self) -> Self:
        if (self.otp is None) == (self.qr_token is None):
            raise ValueError("send exactly one of otp or qr_token")
        return self


class RefreshRequest(In):
    refresh_token: str = Field(min_length=1, max_length=512)


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str | None = None  # sent in the httpOnly ss_refresh cookie, not in the body
    token_type: Literal["Bearer"] = "Bearer"  # noqa: S105 - the OAuth token type, not a secret
    expires_in: int


class AppUserOut(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    login: str
    name: str
    title: str = ""
    employee_id: uuid.UUID | None = None


class ShopAccess(BaseModel):
    shop_id: uuid.UUID
    role_codes: list[str]
    caps: list[str]


class Preferences(BaseModel):
    current_shop_id: uuid.UUID | None = None
    ai_enabled: bool = False


class Features(BaseModel):
    ai: bool = False


class StationCodes(BaseModel):
    """Training codes the Stations screens use in this plant (developer admin page; else the settings default)."""

    maru_code: str
    ojt_code: str


class Me(BaseModel):
    user: AppUserOut
    employee_id: uuid.UUID | None = None
    plant_ids: list[uuid.UUID]
    shops: list[ShopAccess]
    preferences: Preferences
    features: Features
    station_codes: StationCodes
    # Holds the one full-access role (code central, marked full access in the Admin portal).
    full_access: bool = False


class MePatch(In):
    current_shop_id: uuid.UUID | None = None
    ai_enabled: bool | None = None
