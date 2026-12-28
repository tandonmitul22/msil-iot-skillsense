"""W2-8 cross-module wiring: approvals <-> batches start, approvals <-> people, pathway checks, gates, jobs."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules import wiring
from app.modules.approvals import service as approvals
from app.modules.batches import service as batches
from app.modules.org.jobs import job_spec, run_job
from app.modules.pathways import service as pathways
from app.modules.people import service as people
from app.modules.workflows import service as workflows
from app.modules.workflows.service import single_key
from tests.batches.dbkit import World, new_batch, seed


def _actor(db: Session, w: World, role: str) -> approvals.Actor:
    return approvals.actor_for(db, str(w.users[role]), {role})


def _flow(db: Session, w: World, use: str, role: str = "sup") -> None:
    steps = [{"step_key": "make", "action": "Make", "role_code": "ct"}, {"action": "Approve", "role_code": role}]
    body = {"shop_id": w.shop, "name": use, "use": use, "steps": steps}
    workflows.create_workflow(db, w.plant, _actor(db, w, "central"), body, single_key(use, w.shop))


def _bid(b: dict[str, Any]) -> uuid.UUID:
    return uuid.UUID(str(b["id"]))


# ---------------------------------------------------------------- forming a batch (WF-16)
def test_batch_start_without_workflow_is_done_at_once(db: Session) -> None:
    w = seed(db)
    b = new_batch(db, w, ("asha",))
    out = batches.request_start(db, w.staff("ct"), w.plant, _bid(b))
    assert out == {"status": "done", "approval_request_id": None, "resource_id": b["id"]}


def test_batch_start_goes_through_the_approvals_engine_wf16(db: Session) -> None:
    w = seed(db)
    _flow(db, w, "batch")
    bid = _bid(new_batch(db, w, ("asha", "bhanu")))
    out = batches.request_start(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "pending"
    rid = uuid.UUID(out["approval_request_id"])
    req = approvals.get_request(db, w.plant, rid)
    assert req.kind == "batch" and req.status == "pending"
    with pytest.raises(ProblemError) as err:
        batches.request_start(db, w.staff("ct"), w.plant, bid)
    assert err.value.code == "request-waiting"
    approvals.approve(db, w.plant, rid, _actor(db, w, "sup"), "ok")
    row = batches.get_batch_row(db, w.plant, bid)
    assert (row.hold_status, row.hold_request_id) == (None, None)


def test_batch_start_sent_back_keeps_it_held_then_withdraw_frees_it(db: Session) -> None:
    w = seed(db)
    _flow(db, w, "batch")
    bid = _bid(new_batch(db, w, ("asha",)))
    rid = uuid.UUID(batches.request_start(db, w.staff("ct"), w.plant, bid)["approval_request_id"])
    approvals.send_back(db, w.plant, rid, _actor(db, w, "sup"), "pick another room")
    row = batches.get_batch_row(db, w.plant, bid)
    assert (row.hold_status, row.hold_note) == ("returned", "pick another room")
    rid2 = uuid.UUID(batches.request_start(db, w.staff("ct"), w.plant, bid)["approval_request_id"])
    approvals.withdraw(db, w.plant, rid2, _actor(db, w, "ct"))
    assert batches.get_batch_row(db, w.plant, bid).hold_status is None


# ---------------------------------------------------------------- adding an employee (WF-17)
def test_new_people_wait_for_the_employee_workflow_wf17(db: Session) -> None:
    w = seed(db)
    cat = db.execute(sa.text("SELECT id FROM category WHERE plant_id = :p"), {"p": w.plant}).scalar_one()
    e0 = people.create_employee(
        db, w.plant, w.users["central"], emp_no="EMP-7001", name="No Flow", shop_id=w.shop, category_id=cat, shift="A"
    )
    assert e0.pending_request_id is None
    _flow(db, w, "employee", role="mgr")
    e = people.create_employee(
        db, w.plant, w.users["central"], emp_no="EMP-7002", name="Ravi", shop_id=w.shop, category_id=cat, shift="B"
    )
    assert e.pending_request_id is not None
    req = approvals.get_request(db, w.plant, e.pending_request_id)
    assert req.kind == "employee" and req.status == "pending"
    approvals.approve(db, w.plant, req.id, _actor(db, w, "mgr"), None)
    assert people.get_employee(db, w.plant, e.id).pending_request_id is None
    e2 = people.create_employee(
        db, w.plant, w.users["central"], emp_no="EMP-7003", name="Sent Back", shop_id=w.shop, category_id=cat, shift="A"
    )
    assert e2.pending_request_id is not None
    approvals.send_back(db, w.plant, e2.pending_request_id, _actor(db, w, "mgr"), "wrong shop")
    with pytest.raises(ProblemError):
        people.get_employee(db, w.plant, e2.id)
    acts = db.execute(
        sa.text("SELECT verb, what FROM activity WHERE plant_id = :p ORDER BY created_at"), {"p": w.plant}
    ).all()
    assert ("added", "Ravi (EMP-7002)") in [tuple(a) for a in acts]


def test_removing_people_writes_activity(db: Session) -> None:
    w = seed(db)
    emps = people.employees_for(db, w.plant, [w.people["asha"], w.people["bhanu"]])
    people.remove_employees(db, emps, w.users["central"])
    rows = db.execute(sa.text("SELECT by_name, verb, what FROM activity WHERE plant_id = :p"), {"p": w.plant}).all()
    assert [(r.by_name, r.verb) for r in rows] == [("CENTRAL", "removed")]
    assert "Asha (E1)" in rows[0].what and "Bhanu (E2)" in rows[0].what


# ---------------------------------------------------------------- pathway order in batches (MP-06, WF-19)
def _journey(**kw: Any) -> pathways.Journey:
    stages = [
        {"stage_key": "s1", "name": "Induction", "type": "Classroom", "training_ids": ["t1", "t0"], "in_order": True},
        {"stage_key": "g1", "name": "Area / line allocation", "type": "Allocation", "training_ids": []},
        {"stage_key": "s2", "name": "On the line", "type": "OJT", "training_ids": ["t2"]},
    ]
    items = {t: {"training_id": t, "req": "Mandatory"} for t in ("t0", "t1", "t2")}
    base: dict[str, Any] = {
        "pathway_id": uuid.uuid4(),
        "stages": stages,
        "items": items,
        "done": set(),
        "busy": set(),
        "passes": set(),
        "moves": [],
        "names": {"t0": "Safety basics", "t1": "Plant tour", "t2": "OJT"},
    }
    base.update(kw)
    return pathways.Journey(**base)


@pytest.mark.parametrize(
    ("journey", "training", "why"),
    [
        ({}, "tX", "Not in their pathway"),
        ({}, "t1", None),
        ({}, "t0", "Pass Plant tour first"),
        ({}, "t2", "Finish Induction first"),
        ({"done": {"t0", "t1"}}, "t2", "Waits for Area / line allocation approval"),
        ({"done": {"t0", "t1"}, "passes": {"g1"}}, "t2", None),
        ({"done": {"t0", "t1"}, "moves": ["mgr"]}, "t2", "Waits for approval to move on"),
        ({"done": {"t0", "t1"}, "busy": {"t1"}}, "t2", "Finish Induction first"),
    ],
)
def test_batch_block_follows_the_journey(
    monkeypatch: pytest.MonkeyPatch, journey: dict[str, Any], training: str, why: str | None
) -> None:
    j = _journey(**journey)
    monkeypatch.setattr(pathways, "journey_of", lambda *_a: j)
    assert pathways.batch_block(None, uuid.uuid4(), uuid.uuid4(), training) == why  # type: ignore[arg-type]


def test_no_live_pathway_is_not_checked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pathways, "journey_of", lambda *_a: None)
    assert pathways.batch_block(None, uuid.uuid4(), uuid.uuid4(), uuid.uuid4()) is None  # type: ignore[arg-type]


def test_eligibility_uses_the_pathway_check(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    w = seed(db)
    monkeypatch.setattr(pathways, "batch_block", lambda *_a: "Finish Induction first")
    with pytest.raises(ProblemError) as err:
        new_batch(db, w, ("asha",))
    assert (err.value.errors or [{}])[0]["message"] == "Finish Induction first"


def test_current_gate_feeds_the_stations_area_gate(monkeypatch: pytest.MonkeyPatch) -> None:
    j = _journey(done={"t0", "t1"})
    monkeypatch.setattr(pathways, "journey_of", lambda *_a: j)
    stage = wiring._area_gate(None, uuid.uuid4(), uuid.uuid4())  # type: ignore[arg-type]
    assert stage is not None and (stage.stage_key, stage.type, stage.is_gate) == ("g1", "Allocation", True)
    monkeypatch.setattr(pathways, "journey_of", lambda *_a: _journey())
    assert wiring._area_gate(None, uuid.uuid4(), uuid.uuid4()) is None  # type: ignore[arg-type]


# ---------------------------------------------------------------- jobs
def test_jobs_are_registered_for_the_api_and_the_cli() -> None:
    for name in ("hr-sync", "approval-deadlines", "batch-deadlines", "refresher-run", "level-sync"):
        assert job_spec(name).name == name


def test_deadline_and_refresher_jobs_run_through_the_registry(db: Session) -> None:
    w = seed(db)
    for name in ("approval-deadlines", "batch-deadlines", "refresher-run"):
        run = run_job(db, name, w.plant)
        assert run.status == "done", (name, run.error)


def test_refresher_groups_come_from_the_due_list(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    tid, e = uuid.uuid4(), uuid.uuid4()
    row = {
        "group_key": "b1",
        "training_id": tid,
        "name": "Fixing",
        "due_on": "2027-02-01",
        "start_on": "2026-02-01",
        "employee_ids": [e],
    }
    monkeypatch.setattr(batches, "refreshers_due", lambda *_a, **_k: [row])
    g = wiring.refresher_groups(db, uuid.uuid4(), uuid.uuid4())
    assert g == [workflows.DueGroup("b1", tid, "Fixing", date(2027, 2, 1), date(2026, 2, 1), [e])]
