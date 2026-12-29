"""ORM classes for the platform admin tables (0008_platform_admin). Tables are made by Alembic only."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.org.models import TSTZ, UUIDT


class _Stamps:
    id: Mapped[uuid.UUID] = mapped_column(UUIDT, primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TSTZ, server_default=func.now(), onupdate=func.now())


class PlatformAdmin(_Stamps, Base):
    """A developer account for /api/v1/admin. Not plant-scoped; never an app_user."""

    __tablename__ = "platform_admin"

    login: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    password_hash: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(TSTZ)


class AdminRefreshToken(_Stamps, Base):
    """Same rotation and reuse detection as refresh_token (0002_auth)."""

    __tablename__ = "platform_admin_refresh_token"

    admin_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("platform_admin.id", ondelete="CASCADE"))
    family_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    token_hash: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(TSTZ)
    used_at: Mapped[datetime | None] = mapped_column(TSTZ)
    revoked_at: Mapped[datetime | None] = mapped_column(TSTZ)
