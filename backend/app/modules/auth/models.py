"""ORM classes for the auth tables added by 0002_auth."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.org.models import TSTZ, UUIDT, PlantScoped


class RefreshToken(PlantScoped, Base):
    """One refresh token. Rotation: each use marks it used and adds a new row in the same family.
    A used or revoked token shown again = reuse: the whole family is revoked."""

    __tablename__ = "refresh_token"

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("app_user.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    family_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    token_hash: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(TSTZ)
    used_at: Mapped[datetime | None] = mapped_column(TSTZ)
    revoked_at: Mapped[datetime | None] = mapped_column(TSTZ)


class EmployeeOtp(PlantScoped, Base):
    __tablename__ = "employee_otp"

    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("employee.id", ondelete="CASCADE"))
    code_hash: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(TSTZ)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used_at: Mapped[datetime | None] = mapped_column(TSTZ)


class LoginFailure(Base):
    """One failed sign-in (0007). Shared by every backend replica, so the limit holds with N replicas."""

    __tablename__ = "login_failure"

    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    key: Mapped[str] = mapped_column(Text)
    failed_at: Mapped[datetime] = mapped_column(TSTZ)
