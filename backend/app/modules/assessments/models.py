"""ORM classes for the Assessments tables (0001_initial, 0005_papers). Tables are made by Alembic only."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, Date, ForeignKey, Integer, Numeric, Text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.papers.models import NJSONB, TSTZ, UUIDT, Audit, DocHeader, VersionRow


class Assessment(DocHeader, Base):
    __tablename__ = "assessment"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    code: Mapped[str] = mapped_column(Text)
    live_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUIDT, ForeignKey("assessment_version.id", use_alter=True)
    )


class AssessmentVersion(VersionRow, Base):
    __tablename__ = "assessment_version"

    assessment_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("assessment.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(Text)
    mode: Mapped[str] = mapped_column(Text, default="marks")
    freq: Mapped[str] = mapped_column(Text, default="Monthly")
    test_count: Mapped[int] = mapped_column(Integer, default=1)
    basis: Mapped[str] = mapped_column(Text, default="overall")
    overall_pass: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("65"))
    subtopics: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    groups: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    points: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    evaluator_role_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    approver_role_codes: Mapped[list[str]] = mapped_column(JSONB, default=list)
    reward_codes: Mapped[list[str]] = mapped_column(JSONB, default=list)
    station_specific: Mapped[bool] = mapped_column(Boolean, default=False)
    station_codes: Mapped[list[str]] = mapped_column(JSONB, default=list)


class AssessmentVersionCategory(Audit, Base):
    __tablename__ = "assessment_version_category"

    assessment_version_id: Mapped[uuid.UUID] = mapped_column(
        UUIDT, ForeignKey("assessment_version.id", ondelete="CASCADE")
    )
    category_id: Mapped[uuid.UUID] = mapped_column(UUIDT)


class AssessmentRun(Audit, Base):
    __tablename__ = "assessment_run"

    shop_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    name: Mapped[str] = mapped_column(Text)
    assessment_version_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("assessment_version.id"))
    evaluator_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
    test_dates: Mapped[list[date]] = mapped_column(ARRAY(Date))
    closed_count: Mapped[int] = mapped_column(Integer, default=0)
    is_done: Mapped[bool] = mapped_column(Boolean, default=False)
    is_final: Mapped[bool] = mapped_column(Boolean, default=False)
    points: Mapped[list[Any] | None] = mapped_column(NJSONB)  # 0005: OK/NG sheet copied from the live paper


class AssessmentRunMember(Audit, Base):
    __tablename__ = "assessment_run_member"

    run_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("assessment_run.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)


class AssessmentScore(Audit, Base):
    __tablename__ = "assessment_score"

    run_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("assessment_run.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(UUIDT)
    test_index: Mapped[int] = mapped_column(Integer)
    subs: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    answers: Mapped[dict[str, Any] | None] = mapped_column(NJSONB)
    absent: Mapped[bool] = mapped_column(Boolean, default=False)


class AssessmentSitting(Audit, Base):
    __tablename__ = "assessment_sitting"

    run_id: Mapped[uuid.UUID] = mapped_column(UUIDT, ForeignKey("assessment_run.id", ondelete="CASCADE"))
    test_index: Mapped[int] = mapped_column(Integer)
    share_mode: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="open")
    limit_min: Mapped[int | None] = mapped_column(Integer)
    opened_at: Mapped[datetime] = mapped_column(TSTZ)
    paper_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDT)
