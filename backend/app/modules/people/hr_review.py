"""HR check list (issues 31, 32): rows the HR sync could not decide, and how a person resolves them.

resolve actions:
  ignore  close it, change nobody.
  match   the row is this existing person (employee_id): they get the row's employee ID (a temporary or old ID is
          replaced) and the HR name.
  new     add the person from the row; shop_id / category_id / shift fill what HR did not give or got wrong.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules.org.access import get_shop, not_found
from app.modules.people.models import Employee, EmployeeHistory, HrReview
from app.modules.people.service import category_exists

SHIFTS = ("A", "B", "C")


def review_out(r: HrReview) -> dict[str, Any]:
    return {
        "id": r.id,
        "plant_id": r.plant_id,
        "shop_id": r.shop_id,
        "kind": r.kind,
        "emp_no": r.emp_no,
        "employee_id": r.employee_id,
        "candidate_ids": [uuid.UUID(c) for c in (r.candidate_ids or [])],
        "row": r.row or {},
        "reason": r.reason,
        "status": r.status,
        "created_at": r.created_at,
        "resolved_at": r.resolved_at,
    }


def list_reviews(
    session: Session, plant_id: uuid.UUID, status: str | None, shop_id: uuid.UUID | None
) -> list[HrReview]:
    stmt = select(HrReview).where(HrReview.plant_id == plant_id)
    if status:
        stmt = stmt.where(HrReview.status == status)
    if shop_id is not None:
        stmt = stmt.where(HrReview.shop_id == shop_id)
    return list(session.scalars(stmt.order_by(HrReview.created_at.desc(), HrReview.id)))


def get_review(session: Session, plant_id: uuid.UUID, review_id: uuid.UUID) -> HrReview:
    r = session.get(HrReview, review_id)
    if r is None or r.plant_id != plant_id:
        raise not_found("HR check")
    return r


def _date(v: Any) -> date | None:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _bad(field: str, message: str) -> ProblemError:
    return ProblemError(422, "validation-failed", message, errors=[{"field": field, "message": message}])


def resolve(session: Session, r: HrReview, body: dict[str, Any], by: uuid.UUID) -> HrReview:
    if r.status != "open":
        raise ProblemError(409, "conflict", "This HR check is already closed")
    action = body["action"]
    now = datetime.now(UTC)
    if action == "match":
        eid = body.get("employee_id")
        e = session.get(Employee, eid) if eid else None
        if e is None or e.plant_id != r.plant_id or e.deleted_at is not None:
            raise _bad("employee_id", "Pick the person this row is")
        clash = session.scalars(
            select(Employee.id).where(
                Employee.plant_id == r.plant_id, Employee.emp_no == r.emp_no, Employee.deleted_at.is_(None)
            )
        ).first()
        if clash is not None and clash != e.id:
            raise ProblemError(409, "conflict", f"Employee {r.emp_no} already exists")
        if e.emp_no != r.emp_no:
            old = e.emp_no
            e.emp_no = r.emp_no
            session.add(EmployeeHistory(
                id=uuid.uuid4(), plant_id=e.plant_id, employee_id=e.id, happened_on=now.date(), kind="id_change",
                title=f"Employee ID changed from {old} to {r.emp_no} (HR check)",
            ))  # fmt: skip
        name = str((r.row or {}).get("name") or "").strip()
        if name:
            e.name = name
        r.employee_id = e.id
        r.status = "resolved"
    elif action == "new":
        row = r.row or {}
        shop_id = body.get("shop_id") or r.shop_id
        if shop_id is None:
            raise _bad("shop_id", "Pick the shop")
        get_shop(session, r.plant_id, shop_id)
        cat = body.get("category_id")
        if cat is None or not category_exists(session, r.plant_id, cat):
            raise _bad("category_id", "Pick the employee category")
        joined = _date(row.get("joined_on")) or now.date()
        shift = (body.get("shift") or str(row.get("shift") or "")).upper()
        if session.scalars(
            select(Employee.id).where(
                Employee.plant_id == r.plant_id, Employee.emp_no == r.emp_no, Employee.deleted_at.is_(None)
            )
        ).first():
            raise ProblemError(409, "conflict", f"Employee {r.emp_no} already exists")
        e = Employee(
            id=uuid.uuid4(), plant_id=r.plant_id, shop_id=shop_id, emp_no=r.emp_no,
            name=str(row.get("name") or r.emp_no).strip(), category_id=cat, shift=shift if shift in SHIFTS else None,
            source="HR", joined_at=datetime.combine(joined, time.min, tzinfo=UTC), created_by=by,
            hr_temp_id=r.emp_no if r.emp_no.startswith("T-") else None,
        )  # fmt: skip
        session.add(e)
        session.flush()
        session.add(EmployeeHistory(
            id=uuid.uuid4(), plant_id=e.plant_id, employee_id=e.id, happened_on=joined, kind="join", title="Joined",
        ))  # fmt: skip
        r.employee_id = e.id
        r.shop_id = shop_id
        r.status = "resolved"
    else:
        r.status = "ignored"
    r.resolved_by, r.resolved_at = by, now
    session.flush()
    return r
