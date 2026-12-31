"""HR feed iot-smm-staff-details-temp (issues 31, 32): preset, review list, ID change, temporary IDs, admin CSV."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.jobs import hr_iot, hr_sync
from app.modules.inbox.models import Notice
from app.modules.people import hr_review
from app.modules.people.models import Employee, EmployeeHistory, HrReview
from tests.auth._db import World


@pytest.fixture
def w(db: Session) -> World:
    w = World(db)
    w.plant.hr_id = 11
    w.shop.hr_id = 21
    db.flush()
    return w


def _row(emp: str, **kw: Any) -> dict[str, Any]:
    r = {"emp_no": emp, "name": "Ravi K", "joined_on": "2026-12-01", "status": "Active", "category_code": "FTE",
         "dob": "1999-01-02", "plant_hr_id": "11", "shop_hr_id": "21"}  # fmt: skip
    return {**r, **kw}


def _live(db: Session, w: World, emp: str) -> Employee | None:
    return db.scalars(
        select(Employee).where(Employee.plant_id == w.plant.id, Employee.emp_no == emp, Employee.deleted_at.is_(None))
    ).first()


def _reviews(db: Session, w: World, kind: str) -> list[HrReview]:
    return list(db.scalars(select(HrReview).where(HrReview.plant_id == w.plant.id, HrReview.kind == kind)))


def test_preset_map_and_view_name() -> None:
    cmap = hr_sync.column_map(preset="iot_smm")
    assert cmap["emp_no"] == "staff_id" and cmap["status"] == "empl_status_hcv" and "updated_at" not in cmap
    assert hr_sync.VIEW_RE.match("iot-smm-staff-details-temp") and hr_sync.VIEW_RE.match(
        "hr.iot-smm-staff-details-temp"
    )
    assert not hr_sync.VIEW_RE.match("x; drop table y")
    assert hr_iot.state_of({"status": "Relieved"}, {}) == "left"
    assert hr_iot.state_of({"status": "Absconding"}, {}) is None
    assert hr_iot.state_of({"status": "Absconding"}, {"absconding": "left"}) == "left"
    assert hr_iot.state_of({"status": "Active", "left_on": "2026-12-30"}, {}) == "left"


def test_new_person_without_shift(db: Session, w: World) -> None:
    res = hr_iot.apply_iot_rows(db, w.plant.id, [_row("50801", manager="Suresh Pal")])
    e = _live(db, w, "50801")
    assert res.added == 1 and e is not None and e.shift is None and e.source == "HR" and e.shop_id == w.shop.id


def test_unknown_values_go_to_review(db: Session, w: World) -> None:
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50802")])
    res = hr_iot.apply_iot_rows(db, w.plant.id, [_row("50802", status="Absconding"), _row("50803", shop_hr_id="99"),
                                                 _row("50804", category_code="Zed")])  # fmt: skip
    assert _live(db, w, "50802") is not None  # not removed on an unknown status
    assert _live(db, w, "50803") is None and _live(db, w, "50804") is None
    assert [r.emp_no for r in _reviews(db, w, "status")] == ["50802"]
    assert [r.emp_no for r in _reviews(db, w, "shop")] == ["50803"]
    assert [r.emp_no for r in _reviews(db, w, "category")] == ["50804"]
    assert res.reviews == 3
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50803", shop_hr_id="99")])  # again: still one open row
    assert len(_reviews(db, w, "shop")) == 1
    assert db.scalars(select(Notice).where(Notice.plant_id == w.plant.id, Notice.title.like("HR sync:%"))).first()


def test_id_change_keeps_the_person(db: Session, w: World) -> None:
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50811")])
    eid = _live(db, w, "50811").id  # type: ignore[union-attr]
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50812", old_emp_no="50811")])
    assert _live(db, w, "50811") is None and _live(db, w, "50812").id == eid  # type: ignore[union-attr]
    hist = db.scalars(select(EmployeeHistory.title).where(EmployeeHistory.employee_id == eid)).all()
    assert any("Employee ID changed" in h for h in hist)


def test_temporary_id_match(db: Session, w: World) -> None:
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("T-1001", name="Asha Rani")])
    tid = _live(db, w, "T-1001").id  # type: ignore[union-attr]
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50821", name="Asha  rani")])
    e = _live(db, w, "50821")
    assert e is not None and e.id == tid and e.hr_temp_id == "T-1001"
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("T-1002", name="Mohan Lal")])
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50822", name="Mohan Lal", dob="1998-05-05")])
    assert _live(db, w, "50822") is None
    rv = _reviews(db, w, "match")
    assert [r.emp_no for r in rv] == ["50822"] and str(_live(db, w, "T-1002").id) in rv[0].candidate_ids  # type: ignore[union-attr]
    # Resolve: it is that person.
    hr_review.resolve(db, rv[0], {"action": "match", "employee_id": _live(db, w, "T-1002").id}, w.u_central.id)  # type: ignore[union-attr]
    assert _live(db, w, "50822") is not None and rv[0].status == "resolved"


def test_resolve_new_and_ignore(db: Session, w: World) -> None:
    hr_iot.apply_iot_rows(db, w.plant.id, [_row("50831", shop_hr_id="99"), _row("50832", shop_hr_id="98")])
    a, b = sorted(_reviews(db, w, "shop"), key=lambda r: r.emp_no)
    hr_review.resolve(db, a, {"action": "new", "shop_id": w.shop.id, "category_id": w.fte}, w.u_central.id)
    assert _live(db, w, "50831") is not None and a.status == "resolved"
    hr_review.resolve(db, b, {"action": "ignore"}, w.u_central.id)
    assert b.status == "ignored" and _live(db, w, "50832") is None
