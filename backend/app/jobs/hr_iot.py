"""HR feed iot-smm-staff-details-temp (issues 31, 32): column preset and the apply rules for that table.

The table has no shift, no updated_at and no plant code: plants and shops are HR numbers (plant.hr_id, shop.hr_id),
an ID can change (old_staff_id), and new joiners may first come with a temporary ID "T-<digits>". No sample rows
exist, so every value the rules do not know goes to the HR check list (hr_review) instead of changing anyone:

  status       SKILLSENSE_HR_STATUS_MAP, else a safe default list; relieving_date set = left; other -> review status.
  shop         shop_id -> shop.hr_id of this plant; unknown -> review shop (only matters for a new person).
  category     SKILLSENSE_HR_CATEGORY_MAP, else category code or name; unknown -> review category (new person only).
  shift        optional; blank = NULL ("Not set" in the app, the shop sets it).
  manager      5 to 8 digits -> supervisor_emp_no, else supervisor_name.
  old_staff_id X, staff_id Y: X live and Y unknown -> X becomes Y (history line); both live -> review id_change.
  T- IDs       a real ID that is unknown: live T- people of the plant are compared on name + dob + joining date +
               shop. All four equal -> the T- person gets the real ID; three -> review match (nobody created).

Every review row is kept once per (kind, emp_no) while open, and each run tells the people who may edit employees
(switch employees.edit) in that shop with one notice.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable, Mapping
from datetime import UTC, date, datetime, time
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.modules.org.models import Shop
from app.modules.people.models import PROFILE_FIELDS, Employee, EmployeeHistory, EmployeeProfile, HrReview
from app.modules.people.service import categories_by_key, normalise_emp_no

PRESET_IOT: dict[str, str] = {
    "emp_no": "staff_id",
    "name": "name",
    "joined_on": "joining_date",
    "left_on": "relieving_date",
    "status": "empl_status_hcv",
    "category_code": "sub_category",
    "category_type": "type",
    "designation": "level",
    "supervisor": "manager",
    "dob": "dob",
    "old_emp_no": "old_staff_id",
    "plant_hr_id": "plant_id",
    "shop_hr_id": "shop_id",
    "shop_name": "shop_name",
    "line": "line",
    "station_text": "station_name",
}
# Logical names only this feed has (hr_sync.LOGICAL_COLUMNS adds them).
IOT_COLUMNS = ("category_type", "supervisor", "old_emp_no", "plant_hr_id", "shop_hr_id", "shop_name")
EMP_NO_RE = re.compile(r"^\d{5,8}$")
TEMP_RE = re.compile(r"^T-\d{1,10}$")
STATUS_DEFAULTS = {
    "active": "active", "a": "active", "working": "active", "1": "active", "yes": "active", "y": "active",
    "left": "left", "resigned": "left", "relieved": "left", "separated": "left", "terminated": "left", "exit": "left",
    "inactive": "inactive", "0": "inactive", "suspended": "inactive",
}  # fmt: skip
SHIFTS = ("A", "B", "C")


def is_iot_header(names: Iterable[str]) -> bool:
    low = {str(n).strip().lower() for n in names}
    return "staff_id" in low and "empl_status_hcv" in low


def _s(v: Any) -> str:
    return "" if v is None else str(v).strip()


def _date(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = _s(v)
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def _int(v: Any) -> int | None:
    s = _s(v)
    try:
        return int(float(s)) if s else None
    except ValueError:
        return None


def _name(v: Any) -> str:
    return re.sub(r"\s+", " ", _s(v).lower())


def state_of(r: Mapping[str, Any], status_map: Mapping[str, str]) -> str | None:
    """active | inactive | left, or None = a value the rules do not know (review)."""
    if _s(r.get("left_on")):
        return "left" if _date(r.get("left_on")) is not None else None
    raw = _s(r.get("status")).lower()
    mapped = {k.strip().lower(): v for k, v in status_map.items()}.get(raw) or STATUS_DEFAULTS.get(raw)
    return mapped if mapped in ("active", "inactive", "left") else None


def _json_row(r: Mapping[str, Any]) -> dict[str, Any]:
    return {k: (v.isoformat() if isinstance(v, date | datetime) else v) for k, v in r.items() if v not in (None, "")}


class Reviews:
    """Open HR check rows of one plant; one per (kind, emp_no)."""

    def __init__(self, session: Session, plant_id: uuid.UUID) -> None:
        self.session, self.plant_id = session, plant_id
        self.open = {
            (x.kind, x.emp_no): x
            for x in session.scalars(select(HrReview).where(HrReview.plant_id == plant_id, HrReview.status == "open"))
        }
        self.new_by_shop: dict[uuid.UUID | None, int] = {}

    def add(
        self,
        kind: str,
        emp_no: str,
        reason: str,
        row: Mapping[str, Any],
        *,
        shop_id: uuid.UUID | None = None,
        employee_id: uuid.UUID | None = None,
        candidates: Iterable[uuid.UUID] = (),
    ) -> None:
        cur = self.open.get((kind, emp_no))
        if cur is not None:
            cur.reason, cur.row, cur.shop_id = reason, _json_row(row), shop_id or cur.shop_id
            cur.candidate_ids = [str(c) for c in candidates] or cur.candidate_ids
            return
        x = HrReview(
            id=uuid.uuid4(),
            plant_id=self.plant_id,
            shop_id=shop_id,
            kind=kind,
            emp_no=emp_no,
            employee_id=employee_id,
            candidate_ids=[str(c) for c in candidates],
            row=_json_row(row),
            reason=reason,
            status="open",
        )
        self.session.add(x)
        self.open[(kind, emp_no)] = x
        self.new_by_shop[shop_id] = self.new_by_shop.get(shop_id, 0) + 1

    @property
    def added(self) -> int:
        return sum(self.new_by_shop.values())


def editors(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> list[uuid.UUID]:
    """People whose role has the employees.edit switch in this shop (any shop when None), and the central team."""
    rows = session.execute(
        text(
            """
            SELECT DISTINCT ur.user_id FROM user_role ur
            JOIN role r ON r.id = ur.role_id AND r.deleted_at IS NULL
            JOIN app_user u ON u.id = ur.user_id AND u.deleted_at IS NULL AND u.is_active
            WHERE ur.plant_id = :p AND ur.deleted_at IS NULL
              AND (CAST(:s AS uuid) IS NULL OR ur.shop_id = CAST(:s AS uuid)
                   OR r.scope IN ('Plant', 'Enterprise') OR r.code = 'central')
              AND (r.code = 'central' OR EXISTS (SELECT 1 FROM role_permission rp
                   WHERE rp.role_id = r.id AND rp.cap = 'fn:employees.edit'))
            """
        ),
        {"p": plant_id, "s": shop_id},
    ).scalars()
    return list(rows)


def notify(session: Session, plant_id: uuid.UUID, reviews: Reviews) -> None:
    from app.modules.inbox.service import notify_users

    for shop_id, n in reviews.new_by_shop.items():
        sid = shop_id or session.scalars(select(Shop.id).where(Shop.plant_id == plant_id).order_by(Shop.code)).first()
        if sid is None:
            continue
        people = "1 person needs" if n == 1 else f"{n} people need"
        notify_users(
            session, plant_id, sid, editors(session, plant_id, shop_id), f"HR sync: {people} a check",
            "/training/people?hr=1", sub="Open Employees, HR check",
        )  # fmt: skip


def _history(session: Session, e: Employee, title: str, on: date | None = None, kind: str = "id_change") -> None:
    session.add(
        EmployeeHistory(
            id=uuid.uuid4(), plant_id=e.plant_id, employee_id=e.id, happened_on=on or datetime.now(UTC).date(),
            kind=kind, title=title,
        )
    )  # fmt: skip


def _profile_fields(r: Mapping[str, Any]) -> dict[str, Any]:
    from app.jobs.hr_sync import _profile_value

    out = {f: _profile_value(f, r[f]) for f in PROFILE_FIELDS if f in r}
    sup = _s(r.get("supervisor"))
    if sup:
        if EMP_NO_RE.match(sup):
            out["supervisor_emp_no"] = sup
        else:
            out["supervisor_name"] = sup
    return {k: v for k, v in out.items() if k in PROFILE_FIELDS}


def apply_iot_rows(session: Session, plant_id: uuid.UUID, rows: Iterable[Mapping[str, Any]]) -> Any:
    """Upsert iot_smm rows (logical names) of one plant. Returns hr_sync.ApplyResult (reviews counted). No commit."""
    from app.jobs.hr_sync import ApplyResult

    s = get_settings()
    rows = list(rows)
    res = ApplyResult()
    reviews = Reviews(session, plant_id)
    shops = {
        sh.hr_id: sh.id for sh in session.scalars(select(Shop).where(Shop.plant_id == plant_id)) if sh.hr_id is not None
    }
    cats = categories_by_key(session, plant_id)
    cat_map = {k.strip().lower(): v.strip().lower() for k, v in s.hr_category_map.items()}
    every = list(session.scalars(select(Employee).where(Employee.plant_id == plant_id)))
    live = {e.emp_no: e for e in every if e.deleted_at is None}
    gone = {e.emp_no for e in every if e.deleted_at is not None} - live.keys()
    profiles = {
        p.employee_id: p for p in session.scalars(select(EmployeeProfile).where(EmployeeProfile.plant_id == plant_id))
    }
    now = datetime.now(UTC)
    seen: set[str] = set()

    def set_profile(e: Employee, fields: Mapping[str, Any]) -> bool:
        if not fields:
            return False
        p = profiles.get(e.id)
        changed = False
        if p is None:
            p = EmployeeProfile(id=uuid.uuid4(), plant_id=plant_id, employee_id=e.id)
            session.add(p)
            profiles[e.id] = p
            changed = True
        for f, v in fields.items():
            if getattr(p, f) != v:
                setattr(p, f, v)
                changed = True
        return changed

    def rekey(e: Employee, new_no: str, why: str) -> None:
        old = e.emp_no
        live.pop(old, None)
        e.emp_no = new_no
        live[new_no] = e
        _history(session, e, f"Employee ID changed from {old} to {new_no}{why}")

    for i, r in enumerate(rows):
        emp_no = normalise_emp_no(_s(r.get("emp_no")))
        if not (EMP_NO_RE.match(emp_no) or TEMP_RE.match(emp_no)):
            res.errors.append((i, f"staff_id {emp_no or '(blank)'} must be 5 to 8 digits or T-<digits>"))
            continue
        if emp_no in seen:
            res.errors.append((i, f"staff_id {emp_no} is repeated"))
            continue
        seen.add(emp_no)
        shop_hr = _int(r.get("shop_hr_id"))
        shop_id = shops.get(shop_hr) if shop_hr is not None else None
        state = state_of(r, s.hr_status_map)
        if state is None:
            e0 = live.get(emp_no)
            reviews.add(
                "status", emp_no, f'HR status "{_s(r.get("status")) or "(blank)"}" is not known',
                r, shop_id=e0.shop_id if e0 else shop_id, employee_id=e0.id if e0 else None,
            )  # fmt: skip
            continue
        old_no = normalise_emp_no(_s(r.get("old_emp_no")))
        e = live.get(emp_no)
        if e is None and old_no and old_no != emp_no and old_no in live:
            rekey(live[old_no], emp_no, " (HR)")
            e = live[emp_no]
        elif e is not None and old_no and old_no != emp_no and old_no in live:
            reviews.add(
                "id_change", emp_no, f"HR moved {old_no} to {emp_no}, but both are in the app",
                r, shop_id=e.shop_id, employee_id=e.id, candidates=[live[old_no].id],
            )  # fmt: skip
        if state == "left":
            if e is None:
                res.skipped += 1
                continue
            e.deleted_at, e.deleted_by = now, None
            _history(session, e, "Left", _date(r.get("left_on")) or now.date(), kind="leave")
            del live[emp_no]
            res.removed += 1
            continue
        if state == "inactive" or (e is None and emp_no in gone):
            res.skipped += 1
            continue
        name = _s(r.get("name"))
        if not name:
            res.errors.append((i, "name is missing"))
            continue
        joined = _date(r.get("joined_on"))
        if e is None and EMP_NO_RE.match(emp_no):
            # A real ID nobody has: is it a person who came in with a temporary ID?
            dob = _date(r.get("dob"))
            best: list[tuple[int, Employee]] = []
            for t in [x for no, x in live.items() if TEMP_RE.match(no)]:
                prof = profiles.get(t.id)
                score = sum(
                    (
                        _name(t.name) == _name(name),
                        dob is not None and prof is not None and prof.dob == dob,
                        joined is not None and t.joined_at.date() == joined,
                        shop_id is not None and t.shop_id == shop_id,
                    )
                )
                if score >= 3:
                    best.append((score, t))
            sure = [t for sc, t in best if sc == 4]
            if len(sure) == 1:
                rekey(sure[0], emp_no, " (temporary ID)")
                e = sure[0]
            elif best:
                reviews.add(
                    "match", emp_no, "Looks like a person who came in with a temporary ID; not sure",
                    r, shop_id=shop_id, candidates=[t.id for _, t in best],
                )  # fmt: skip
                continue
        changed = is_new = False
        if e is None:
            if shop_id is None:
                reviews.add("shop", emp_no, f"HR shop {_s(r.get('shop_hr_id')) or '(blank)'} is not a shop here", r)
                continue
            raw_cat = _s(r.get("category_code")) or _s(r.get("category_type"))
            cat_id = cats.get(cat_map.get(raw_cat.lower(), raw_cat.lower())) if raw_cat else None
            if cat_id is None:
                reviews.add(
                    "category", emp_no, f'HR category "{raw_cat or "(blank)"}" is not a category', r, shop_id=shop_id
                )
                continue
            if joined is None:
                res.errors.append((i, "joining_date is missing or not a date"))
                continue
            shift = _s(r.get("shift")).upper()
            e = Employee(
                id=uuid.uuid4(),
                plant_id=plant_id,
                shop_id=shop_id,
                emp_no=emp_no,
                name=name,
                category_id=cat_id,
                shift=shift if shift in SHIFTS else None,
                source="HR",
                joined_at=datetime.combine(joined, time.min, tzinfo=UTC),
                hr_temp_id=emp_no if TEMP_RE.match(emp_no) else None,
            )
            session.add(e)
            session.flush()
            _history(session, e, "Joined", joined, kind="join")
            live[emp_no] = e
            res.added += 1
            is_new = True
        elif e.name != name:
            e.name = name
            changed = True
        changed = set_profile(e, _profile_fields(r)) or changed
        if changed and not is_new:
            res.updated += 1
    session.flush()
    notify(session, plant_id, reviews)
    session.flush()
    res.reviews = reviews.added
    return res
