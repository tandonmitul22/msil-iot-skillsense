"""People rules (store/people.ts, store/profile.ts, screens/people ImportDialog). No FastAPI imports.

Adding an employee workflow: the approvals module (W2-3) owns approval requests. It plugs in with
`set_employee_submitter(fn)`; fn returns the approval request id when the shop has an "employee" workflow, or None
(no workflow: the people are in at once). Its approval handler calls `employee_request_approved` or
`employee_request_dropped` (sent back or withdrawn: the new people are not added). HR sync never asks.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Select, func, or_, select, text
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules.org.access import get_shop, not_found
from app.modules.org.models import AppUser
from app.modules.people.models import (
    PROFILE_FIELDS,
    Employee,
    EmployeeHistory,
    EmployeeOverride,
    EmployeeProfile,
    EmployeeRetrain,
    IntakeBatch,
)

SHIFTS = ("A", "B", "C")
EMP_NO_RE = re.compile(r"^\d{5,8}$")  # MSIL employee IDs: 5 to 8 digits
IMPORT_COLUMNS = ("Employee ID", "Name", "Category", "Shift")
# The web client sends the parsed rows back with EmployeeInput names (W2-6); its extra columns are ignored.
IMPORT_ALIASES = {"emp id": "Employee ID", "employee name": "Name", "emp_no": "Employee ID"}
IMPORT_IGNORED = frozenset({"source"})
IMPORT_BATCH = "intake_batch_id"  # optional column: the intake batch uuid (the app's own upload sends it)


def _now() -> datetime:
    return datetime.now(UTC)


def normalise_emp_no(emp_no: str) -> str:
    return emp_no.strip().upper()


# ---------------------------------------------------------------- approval hook (W2-3 plugs in)
@dataclass(frozen=True)
class NewEmployee:
    id: uuid.UUID
    emp_no: str
    name: str
    category_id: uuid.UUID
    shift: str


@dataclass(frozen=True)
class EmployeeSubmission:
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    submitted_by: uuid.UUID
    employees: tuple[NewEmployee, ...]


EmployeeSubmitter = Callable[[Session, EmployeeSubmission], uuid.UUID | None]
_submitter: EmployeeSubmitter | None = None


def set_employee_submitter(fn: EmployeeSubmitter | None) -> None:
    """Swap the 'employee' request maker (tests use a fake). None restores the default: the approvals engine
    (people.approvals_port.engine_submit)."""
    global _submitter  # one process-wide hook
    _submitter = fn


def _ask_to_add(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, by: uuid.UUID, emps: Sequence[Employee]
) -> uuid.UUID | None:
    if not emps:
        return None
    submit = _submitter
    if submit is None:
        from app.modules.people.approvals_port import engine_submit  # late import: it imports this module

        submit = engine_submit
    sub = EmployeeSubmission(
        plant_id,
        shop_id,
        by,
        tuple(NewEmployee(e.id, e.emp_no, e.name, e.category_id, e.shift or "") for e in emps),
    )
    request_id = submit(session, sub)
    if request_id is not None:
        for e in emps:
            e.pending_request_id = request_id
        session.flush()
    return request_id


def employee_request_approved(session: Session, plant_id: uuid.UUID, employee_ids: Iterable[uuid.UUID]) -> None:
    """Approved: the people are in (can join batches)."""
    for e in _by_ids(session, plant_id, employee_ids):
        e.pending_request_id = None
    session.flush()


def employee_request_dropped(session: Session, plant_id: uuid.UUID, employee_ids: Iterable[uuid.UUID]) -> None:
    """Sent back or withdrawn: the new people are not added (soft delete)."""
    now = _now()
    for e in _by_ids(session, plant_id, employee_ids):
        if e.pending_request_id is not None:
            e.deleted_at = now
    session.flush()


def _log(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, by: uuid.UUID | None, verb: str, what: str, link: str
) -> None:
    """An activity row (Inbox module) for people added, removed or imported."""
    from app.modules.inbox import service as inbox  # late import: inbox reads people through approvals.org

    who = session.scalar(select(AppUser.name).where(AppUser.id == by)) if by is not None else None
    inbox.log_activity(session, plant_id, shop_id, who or "Skillsense", verb, what, link, by)
    session.flush()


# ---------------------------------------------------------------- lookups in other modules (read by id)
def category_exists(session: Session, plant_id: uuid.UUID, category_id: uuid.UUID) -> bool:
    row = session.execute(
        text("SELECT 1 FROM category WHERE id = :id AND plant_id = :p AND deleted_at IS NULL"),
        {"id": category_id, "p": plant_id},
    ).first()
    return row is not None


def categories_by_key(session: Session, plant_id: uuid.UUID) -> dict[str, uuid.UUID]:
    """Lower-case code and name -> category id (import accepts either, as the prototype does)."""
    rows = session.execute(
        text("SELECT id, code, name FROM category WHERE plant_id = :p AND deleted_at IS NULL"), {"p": plant_id}
    ).all()
    out: dict[str, uuid.UUID] = {}
    for cid, code, name in rows:
        out[str(name).lower()] = cid
        out[str(code).lower()] = cid
    return out


def missing_trainings(session: Session, plant_id: uuid.UUID, training_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    ids = set(training_ids)
    if not ids:
        return set()
    rows = session.execute(
        text("SELECT id FROM training WHERE plant_id = :p AND deleted_at IS NULL AND id = ANY(:ids)"),
        {"p": plant_id, "ids": list(ids)},
    ).all()
    return ids - {r[0] for r in rows}


# ---------------------------------------------------------------- employees
def _by_ids(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> list[Employee]:
    wanted = set(ids)
    if not wanted:
        return []
    return list(
        session.scalars(
            select(Employee).where(
                Employee.plant_id == plant_id, Employee.id.in_(wanted), Employee.deleted_at.is_(None)
            )
        ).all()
    )


def employees_for(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> list[Employee]:
    """All of `ids` in this plant, or 404 naming none of them (bulk endpoints)."""
    wanted = set(ids)
    found = _by_ids(session, plant_id, wanted)
    if len(found) != len(wanted):
        raise not_found("employee")
    return found


def get_employee(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID) -> Employee:
    e = session.get(Employee, employee_id)
    if e is None or e.plant_id != plant_id or e.deleted_at is not None:
        raise not_found("employee")
    return e


def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def employees_query(
    plant_id: uuid.UUID,
    *,
    shop_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    intake_batch_id: uuid.UUID | None = None,
    emp_no: str | None = None,
    q: str | None = None,
    pending: bool | None = None,
) -> Select[Employee]:
    stmt = select(Employee).where(Employee.plant_id == plant_id, Employee.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where(Employee.shop_id == shop_id)
    if category_id is not None:
        stmt = stmt.where(Employee.category_id == category_id)
    if intake_batch_id is not None:
        stmt = stmt.where(Employee.intake_batch_id == intake_batch_id)
    if emp_no:
        stmt = stmt.where(Employee.emp_no == normalise_emp_no(emp_no))
    if q:
        pat = _like(q.lower())
        stmt = stmt.where(
            or_(func.lower(Employee.name).like(pat, escape="\\"), func.lower(Employee.emp_no).like(pat, escape="\\"))
        )
    if pending is True:
        stmt = stmt.where(Employee.pending_request_id.is_not(None))
    elif pending is False:
        stmt = stmt.where(Employee.pending_request_id.is_(None))
    return stmt


def _names(session: Session, user_ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    ids = {u for u in user_ids if u is not None}
    if not ids:
        return {}
    return dict(session.execute(select(AppUser.id, AppUser.name).where(AppUser.id.in_(ids))).tuples().all())


def employees_out(session: Session, emps: Sequence[Employee]) -> list[dict[str, Any]]:
    """Employee bodies with overrides and retrains, two queries for the whole page."""
    ids = [e.id for e in emps]
    overrides: dict[uuid.UUID, list[EmployeeOverride]] = {i: [] for i in ids}
    retrains: dict[uuid.UUID, list[EmployeeRetrain]] = {i: [] for i in ids}
    if ids:
        for o in session.scalars(
            select(EmployeeOverride).where(EmployeeOverride.employee_id.in_(ids), EmployeeOverride.deleted_at.is_(None))
        ):
            overrides[o.employee_id].append(o)
        for r in session.scalars(select(EmployeeRetrain).where(EmployeeRetrain.employee_id.in_(ids))):
            retrains[r.employee_id].append(r)
    names = _names(
        session,
        [o.created_by for v in overrides.values() for o in v] + [r.created_by for v in retrains.values() for r in v],
    )
    out = []
    for e in emps:
        out.append(
            {
                "id": e.id,
                "plant_id": e.plant_id,
                "emp_no": e.emp_no,
                "name": e.name,
                "shop_id": e.shop_id,
                "category_id": e.category_id,
                "shift": e.shift,
                "intake_batch_id": e.intake_batch_id,
                "source": e.source,
                "joined_at": e.joined_at,
                "overrides": [
                    {
                        "training_id": o.training_id,
                        "status": o.status,
                        "reason": o.reason,
                        "by": names.get(o.created_by, "") if o.created_by else "",
                        "at": o.updated_at,
                    }
                    for o in overrides[e.id]
                ],
                "retrains": [
                    {
                        "training_id": r.training_id,
                        "reason": r.reason,
                        "at": r.updated_at,
                        "by": names.get(r.created_by, "") if r.created_by else "",
                    }
                    for r in retrains[e.id]
                ],
                "pathway_hold": (
                    {"from_name": e.pathway_hold_from, "at": e.pathway_hold_at} if e.pathway_hold_from else None
                ),
                "pending_request_id": e.pending_request_id,
                "deleted_at": e.deleted_at,
                "created_at": e.created_at,
                "updated_at": e.updated_at,
                "created_by": e.created_by,
            }
        )
    return out


def _check_refs(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    category_id: uuid.UUID | None,
    intake_batch_id: uuid.UUID | None,
) -> None:
    errors = []
    if category_id is not None and not category_exists(session, plant_id, category_id):
        errors.append({"field": "category_id", "message": "no such category in this plant"})
    if intake_batch_id is not None:
        b = session.get(IntakeBatch, intake_batch_id)
        if b is None or b.plant_id != plant_id or b.shop_id != shop_id:
            errors.append({"field": "intake_batch_id", "message": "no such intake batch in this shop"})
    if errors:
        raise ProblemError(422, "validation-failed", "Unknown reference", errors=errors)


def create_employee(
    session: Session,
    plant_id: uuid.UUID,
    by: uuid.UUID,
    *,
    emp_no: str,
    name: str,
    shop_id: uuid.UUID,
    category_id: uuid.UUID,
    shift: str,
    intake_batch_id: uuid.UUID | None = None,
    source: str = "Manual",
) -> Employee:
    """Add one person (people.ts add). With an 'employee' workflow they wait for approval."""
    get_shop(session, plant_id, shop_id)
    emp_no = normalise_emp_no(emp_no)
    if not EMP_NO_RE.match(emp_no):
        raise ProblemError(
            422,
            "validation-failed",
            "Employee ID must be 5 to 8 digits",
            errors=[{"field": "emp_no", "message": "must be 5 to 8 digits"}],
        )
    _check_refs(session, plant_id, shop_id, category_id, intake_batch_id)
    if session.scalar(
        select(func.count())
        .select_from(Employee)
        .where(Employee.plant_id == plant_id, Employee.emp_no == emp_no, Employee.deleted_at.is_(None))
    ):
        raise ProblemError(409, "conflict", f"Employee {emp_no} already exists")
    e = Employee(
        id=uuid.uuid4(),
        plant_id=plant_id,
        shop_id=shop_id,
        emp_no=emp_no,
        name=name.strip(),
        category_id=category_id,
        shift=shift,
        intake_batch_id=intake_batch_id,
        source=source,
        joined_at=_now(),
        created_by=by,
    )
    session.add(e)
    session.flush()
    _ask_to_add(session, plant_id, shop_id, by, [e])
    _log(session, plant_id, shop_id, by, "added", f"{e.name} ({e.emp_no})", f"/people/{e.id}")
    return e


def update_employee(session: Session, plant_id: uuid.UUID, e: Employee, fields: dict[str, Any]) -> Employee:
    """PATCH: name, category_id, shift, intake_batch_id (only the fields sent)."""
    _check_refs(
        session,
        plant_id,
        e.shop_id,
        fields.get("category_id"),
        fields.get("intake_batch_id"),
    )
    for k in ("name", "category_id", "shift", "intake_batch_id"):
        if k in fields:
            if k in ("name", "category_id", "shift") and fields[k] is None:
                raise ProblemError(
                    422, "validation-failed", f"{k} cannot be null", errors=[{"field": k, "message": "null"}]
                )
            setattr(e, k, fields[k])
    session.flush()
    return e


def remove_employees(session: Session, emps: Sequence[Employee], by: uuid.UUID) -> None:
    """Soft delete (people.ts remove)."""
    now = _now()
    for e in emps:
        e.deleted_at, e.deleted_by = now, by
    session.flush()
    by_shop: dict[uuid.UUID, list[Employee]] = {}
    for e in emps:
        by_shop.setdefault(e.shop_id, []).append(e)
    for shop_id, group in by_shop.items():
        names = ", ".join(f"{e.name} ({e.emp_no})" for e in group)
        _log(session, group[0].plant_id, shop_id, by, "removed", names, "/people")


def move_employees(
    session: Session, plant_id: uuid.UUID, emps: Sequence[Employee], intake_batch_id: uuid.UUID | None
) -> None:
    """Into an intake batch of their own shop, or out of any (None)."""
    if intake_batch_id is not None:
        b = session.get(IntakeBatch, intake_batch_id)
        if b is None or b.plant_id != plant_id:
            raise not_found("intake batch")
        if any(e.shop_id != b.shop_id for e in emps):
            raise ProblemError(
                422,
                "validation-failed",
                "People can join only an intake batch of their own shop",
                errors=[{"field": "intake_batch_id", "message": "other shop"}],
            )
    for e in emps:
        e.intake_batch_id = intake_batch_id
    session.flush()


def set_overrides(
    session: Session,
    plant_id: uuid.UUID,
    emps: Sequence[Employee],
    training_ids: Sequence[uuid.UUID],
    override: dict[str, str] | None,
    by: uuid.UUID,
) -> None:
    """Mark trainings done elsewhere / skipped per person, or clear them (override None)."""
    missing = missing_trainings(session, plant_id, training_ids)
    if missing:
        raise ProblemError(
            422,
            "validation-failed",
            "Unknown training",
            errors=[{"field": "training_ids", "message": f"not in this plant: {sorted(map(str, missing))[0]}"}],
        )
    now = _now()
    ids = [e.id for e in emps]
    current = {
        (o.employee_id, o.training_id): o
        for o in session.scalars(
            select(EmployeeOverride).where(
                EmployeeOverride.employee_id.in_(ids),
                EmployeeOverride.training_id.in_(list(training_ids)),
                EmployeeOverride.deleted_at.is_(None),
            )
        )
    }
    for e in emps:
        for t in dict.fromkeys(training_ids):
            row = current.get((e.id, t))
            if override is None:
                if row is not None:
                    row.deleted_at, row.deleted_by = now, by
            elif row is not None:
                row.status, row.reason, row.created_by, row.updated_at = override["status"], override["reason"], by, now
            else:
                session.add(
                    EmployeeOverride(
                        id=uuid.uuid4(),
                        plant_id=plant_id,
                        employee_id=e.id,
                        training_id=t,
                        status=override["status"],
                        reason=override["reason"],
                        created_by=by,
                    )
                )
    session.flush()


def mark_retrain(
    session: Session, plant_id: uuid.UUID, e: Employee, training_ids: Sequence[uuid.UUID], reason: str, by: uuid.UUID
) -> None:
    """Re-train trigger: the person must pass these trainings again after now (people.ts markRetrain)."""
    missing = missing_trainings(session, plant_id, training_ids)
    if missing:
        raise ProblemError(
            422,
            "validation-failed",
            "Unknown training",
            errors=[{"field": "training_ids", "message": "not in this plant"}],
        )
    now = _now()
    current = {
        r.training_id: r
        for r in session.scalars(
            select(EmployeeRetrain).where(
                EmployeeRetrain.employee_id == e.id, EmployeeRetrain.training_id.in_(list(training_ids))
            )
        )
    }
    for t in dict.fromkeys(training_ids):
        row = current.get(t)
        if row is not None:
            row.reason, row.created_by, row.updated_at = reason, by, now
        else:
            session.add(
                EmployeeRetrain(
                    id=uuid.uuid4(), plant_id=plant_id, employee_id=e.id, training_id=t, reason=reason, created_by=by
                )
            )
    session.flush()


# ---------------------------------------------------------------- profile and photo
def _plain(v: Any) -> Any:
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, date):
        return v.isoformat()
    return v


def profile(session: Session, e: Employee, photo_url: str | None) -> dict[str, Any]:
    """HR details (only fields that are set) and history, newest first."""
    row = session.scalars(select(EmployeeProfile).where(EmployeeProfile.employee_id == e.id)).first()
    details: dict[str, Any] = {}
    if row is not None:
        details = {f: _plain(getattr(row, f)) for f in PROFILE_FIELDS if getattr(row, f) is not None}
        edu = details.get("education")
        if edu is not None and not isinstance(edu, str):
            ok = isinstance(edu, list) and all(isinstance(x, dict) for x in edu)
            details["education"] = edu if ok else json.dumps(edu, ensure_ascii=False)
    history = session.scalars(
        select(EmployeeHistory)
        .where(EmployeeHistory.employee_id == e.id)
        .order_by(EmployeeHistory.happened_on.desc(), EmployeeHistory.created_at.desc())
    ).all()
    return {
        "employee_id": e.id,
        "details": details,
        "history": [
            {"kind": h.kind, "happened_on": h.happened_on, "text": h.title + (f" · {h.place}" if h.place else "")}
            for h in history
        ],
        "photo_url": photo_url if e.photo_path else None,
    }


def photo_rel_path(e: Employee, ext: str) -> str:
    return f"photos/{e.plant_id}/{e.id}.{ext}"


# ---------------------------------------------------------------- intake batches
def intake_batches_query(plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> Select[IntakeBatch]:
    stmt = select(IntakeBatch).where(IntakeBatch.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(IntakeBatch.shop_id == shop_id)
    return stmt


def next_batch_code(start_on: date, taken: set[str]) -> str:
    """B-MMDD from the start date (B-1207 starts 7 Dec), with -2, -3 ... when the shop has one already."""
    base = f"B-{start_on:%m%d}"
    code, n = base, 2
    while code in taken:
        code = f"{base}-{n}"
        n += 1
    return code


def create_intake_batch(
    session: Session,
    plant_id: uuid.UUID,
    by: uuid.UUID,
    *,
    shop_id: uuid.UUID,
    name: str,
    category_id: uuid.UUID,
    start_on: date,
    shift: str,
) -> IntakeBatch:
    get_shop(session, plant_id, shop_id)
    _check_refs(session, plant_id, shop_id, category_id, None)
    taken = set(session.scalars(select(IntakeBatch.code).where(IntakeBatch.shop_id == shop_id)).all())
    code = next_batch_code(start_on, taken)
    b = IntakeBatch(
        id=uuid.uuid4(),
        plant_id=plant_id,
        shop_id=shop_id,
        code=code,
        name=f"{code} · {name.strip()}",
        category_id=category_id,
        start_on=start_on,
        shift=shift,
        created_by=by,
    )
    session.add(b)
    session.flush()
    return b


# ---------------------------------------------------------------- bulk import
@dataclass(frozen=True)
class ImportRow:
    row: int
    emp_no: str
    name: str
    category_id: uuid.UUID
    shift: str
    intake_batch: str = ""


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip().lower())


def check_import(
    rows: list[list[str]], categories: dict[str, uuid.UUID]
) -> tuple[list[ImportRow], list[dict[str, Any]]]:
    """ImportDialog.parse: template columns, every row needs an ID, a name, a known category and shift A/B/C,
    no ID twice. Rows starting with '#' are examples. Any problem: nothing is imported."""
    errors: list[dict[str, Any]] = []
    h = next((i for i, r in enumerate(rows) if any(r)), None)
    if h is None:
        return [], [{"row": 1, "message": "The file is empty."}]
    index: dict[str, int] = {}
    known = {_norm(c): c for c in IMPORT_COLUMNS}
    for i, cell in enumerate(rows[h]):
        if not cell.strip() or _norm(cell) in IMPORT_IGNORED:
            continue
        if _norm(cell) == IMPORT_BATCH:
            index[IMPORT_BATCH] = i
            continue
        name = known.get(_norm(cell)) or IMPORT_ALIASES.get(_norm(cell))
        if name is None:
            errors.append(
                {"row": h + 1, "field": cell.strip(), "message": f'Column "{cell.strip()}" is not in the template'}
            )
        elif name in index:
            errors.append({"row": h + 1, "field": name, "message": f'Column "{name}" is in the file twice'})
        else:
            index[name] = i
    for col in IMPORT_COLUMNS:
        if col not in index:
            errors.append({"row": h + 1, "field": col, "message": f'Column "{col}" is missing. Use the template.'})
    if errors:
        return [], errors
    out: list[ImportRow] = []
    seen: set[str] = set()
    for k, r in enumerate(rows[h + 1 :]):
        line = h + k + 2
        if not any(r) or (r and r[0].startswith("#")):
            continue

        def v(col: str, r: list[str] = r) -> str:
            i = index.get(col, len(r))
            return r[i].strip() if i < len(r) else ""

        emp_no, name, category, shift = v("Employee ID"), v("Name"), v("Category"), v("Shift").upper()
        cat = categories.get(category.lower())
        before = len(errors)
        if not emp_no:
            errors.append({"row": line, "field": "Employee ID", "message": "empty"})
        elif emp_no.lower() in seen:
            errors.append({"row": line, "field": "Employee ID", "message": f"{emp_no} is in the file twice"})
        elif not EMP_NO_RE.match(emp_no):
            errors.append(
                {
                    "row": line,
                    "field": "Employee ID",
                    "message": f'"{emp_no}" must be 5 to 8 digits',
                }
            )
        seen.add(emp_no.lower())
        if not name:
            errors.append({"row": line, "field": "Name", "message": "empty"})
        if not category:
            errors.append({"row": line, "field": "Category", "message": "empty"})
        elif cat is None:
            errors.append({"row": line, "field": "Category", "message": f'"{category}" is not an employee category'})
        if shift not in SHIFTS:
            errors.append({"row": line, "field": "Shift", "message": f'"{v("Shift")}" must be A, B or C'})
        if len(errors) == before and cat is not None:
            out.append(ImportRow(line, normalise_emp_no(emp_no), name, cat, shift, v(IMPORT_BATCH)))
    if not errors and not out:
        errors.append({"row": h + 1, "message": "No employee rows in the file"})
    return (out if not errors else []), errors


def _import_batches(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, good: list[ImportRow], errors: list[dict[str, Any]]
) -> dict[str, uuid.UUID]:
    """The intake batch column: each value must be an intake batch of this shop.
    Adds row errors; returns value -> id."""
    out: dict[str, uuid.UUID] = {}
    for r in good:
        if not r.intake_batch or r.intake_batch in out:
            continue
        try:
            bid = uuid.UUID(r.intake_batch)
        except ValueError:
            bid = None
        b = session.get(IntakeBatch, bid) if bid else None
        if b is None or b.plant_id != plant_id or b.shop_id != shop_id:
            errors.append({"row": r.row, "field": IMPORT_BATCH, "message": "no such intake batch in this shop"})
            continue
        out[r.intake_batch] = b.id
    return out


def import_employees(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, by: uuid.UUID, rows: list[list[str]]
) -> dict[str, Any]:
    """POST employee-imports. Existing IDs are updated in place; new people wait for approval with a workflow."""
    get_shop(session, plant_id, shop_id)
    good, errors = check_import(rows, categories_by_key(session, plant_id))
    total = sum(1 for r in rows[1:] if any(r) and not r[0].startswith("#")) if rows else 0
    batches = _import_batches(session, plant_id, shop_id, good, errors)
    if errors:
        return {"rows_total": total, "rows_added": 0, "rows_replaced": 0, "errors": errors, "change": None}
    existing = {
        e.emp_no: e
        for e in session.scalars(
            select(Employee).where(
                Employee.plant_id == plant_id,
                Employee.emp_no.in_([r.emp_no for r in good]),
                Employee.deleted_at.is_(None),
            )
        )
    }
    added: list[Employee] = []
    replaced = 0
    now = _now()
    for r in good:
        e = existing.get(r.emp_no)
        if e is not None:
            e.name, e.category_id, e.shift, e.shop_id, e.source = r.name, r.category_id, r.shift, shop_id, "Upload"
            if r.intake_batch:
                e.intake_batch_id = batches[r.intake_batch]
            replaced += 1
            continue
        e = Employee(
            id=uuid.uuid4(),
            plant_id=plant_id,
            shop_id=shop_id,
            emp_no=r.emp_no,
            name=r.name,
            category_id=r.category_id,
            shift=r.shift,
            intake_batch_id=batches.get(r.intake_batch),
            source="Upload",
            joined_at=now,
            created_by=by,
        )
        session.add(e)
        added.append(e)
    session.flush()
    request_id = _ask_to_add(session, plant_id, shop_id, by, added)
    _log(
        session,
        plant_id,
        shop_id,
        by,
        "imported",
        f"{len(added)} new and {replaced} updated people from a file",
        "/people",
    )
    change = {
        "status": "pending" if request_id else "done",
        "approval_request_id": request_id,
        "resource_id": None,
    }
    return {
        "rows_total": len(good),
        "rows_added": len(added),
        "rows_replaced": replaced,
        "errors": [],
        "change": change,
    }
