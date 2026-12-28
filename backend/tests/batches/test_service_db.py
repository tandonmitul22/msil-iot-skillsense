"""Batch service against PostgreSQL: forming, eligibility, schedule, scores, attendance, approvals, results."""

from __future__ import annotations

import uuid
from datetime import date

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules.batches import service
from tests.batches.dbkit import World, new_batch, seed


def _pid(b: dict[str, object]) -> uuid.UUID:
    return uuid.UUID(str(b["id"]))


def _type_all(db: Session, w: World, bid: uuid.UUID, scores: dict[str, float]) -> None:
    for name, pct in scores.items():
        service.set_manual_score(db, w.staff("ct"), w.plant, bid, w.people[name], "test", pct)


def test_form_batch_defaults_and_eligibility(db: Session) -> None:
    w = seed(db)
    b = new_batch(db, w, ("asha", "bhanu"))
    assert b["status"] == "planned" and b["name"] == "Fixing" and len(b["members"]) == 2
    assert b["tests"] == [{"test_key": "t1", "name": "Final test", "topics": [], "day": 1}]
    assert b["final_by"] == "final" and b["evaluator_id"] == str(w.users["ct"])
    with pytest.raises(ProblemError) as e:
        new_batch(db, w, ("asha",))
    assert e.value.status == 422 and "Already in" in (e.value.errors or [{}])[0]["message"]


def test_wf17_pending_employee_cannot_join(db: Session) -> None:
    w = seed(db)
    req = uuid.uuid4()
    db.execute(
        sa.text(
            "INSERT INTO approval_request (id, plant_id, shop_id, kind, title) VALUES (:i, :p, :s, 'employee', 'x')"
        ),
        {"i": req, "p": w.plant, "s": w.shop},
    )
    db.execute(sa.text("UPDATE employee SET pending_request_id = :r WHERE id = :e"), {"r": req, "e": w.people["divya"]})
    with pytest.raises(ProblemError) as e:
        new_batch(db, w, ("divya",))
    assert "Waits for approval" in (e.value.errors or [{}])[0]["message"]


def test_other_roles_cannot_form(db: Session) -> None:
    w = seed(db)
    with pytest.raises(ProblemError) as e:
        service.create_batch(
            db,
            w.staff("hr"),
            w.plant,
            {
                "shop_id": str(w.shop),
                "training_id": str(w.training),
                "kind": "new",
                "employee_ids": [str(w.people["asha"])],
                "start_on": "2027-01-04",
                "shift": "A",
                "venue": "R",
            },
        )
    assert e.value.status == 403


def test_typed_marks_no_workflow_auto_approved_with_results(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 100, "bhanu": 40, "chetan": -1})
    out = service.send_results(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "done" and out["approvals"] == []
    assert any("Auto-approved" in h["what"] for h in out["history"])
    rows = service.list_results(db, w.staff("ct"), w.plant, {"batch_id": bid}, None, 50)["data"]
    got = {r["employee_id"]: (r["pct"], r["pass"]) for r in rows}
    assert got == {str(w.people["asha"]): (100.0, True), str(w.people["bhanu"]): (40.0, False)}
    taken = out["taken"][0]["scores"]
    assert {s["employee_id"]: s["absent"] for s in taken}[str(w.people["chetan"])] is True


def test_mp09_wf15_result_workflow_waits_for_signers(db: Session) -> None:
    flow = {
        "conduct_role_code": "ct",
        "steps": [
            {"role_code": "sup", "action": "Approve", "with_roles": [{"role_code": "mgr"}]},
            {"role_code": "hr", "action": "Inform"},
        ],
    }
    w = seed(db, flow=flow)
    bid = _pid(new_batch(db, w, ("asha", "bhanu")))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 90, "bhanu": 80})
    out = service.send_results(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "approval" and out["approvals"][0]["role_code"] == "sup"
    with pytest.raises(ProblemError):
        service.approve_results(db, w.staff("ct"), w.plant, bid, None)
    out = service.approve_results(db, w.staff("sup"), w.plant, bid, None)
    assert out["status"] == "approval" and out["approvals"][0]["signed_roles"] == ["sup"]
    out = service.approve_results(db, w.staff("mgr"), w.plant, bid, "fine")
    assert out["status"] == "done"
    assert any("Told hr" in h["what"] for h in out["history"])
    # W2-8: the informed role gets a notice, not only a history line.
    told = (
        db.execute(
            sa.text("SELECT n.title FROM notice n JOIN notice_recipient r ON r.notice_id = n.id WHERE r.user_id = :u"),
            {"u": w.users["hr"]},
        )
        .scalars()
        .all()
    )
    assert told == ["Fixing: results are final"]


def test_wf15_deadline_job_approves_as_system(db: Session) -> None:
    flow = {"steps": [{"role_code": "sup", "action": "Approve", "due": {"days": 1, "then": "auto"}}]}
    w = seed(db, flow=flow)
    bid = _pid(new_batch(db, w, ("asha",)))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 90})
    service.send_results(db, w.staff("ct"), w.plant, bid)
    later = service.utcnow().replace(year=2099)
    assert service.run_result_deadlines(db, w.plant, now=later) == 1
    assert service.get_batch(db, w.staff("ct"), w.plant, bid)["status"] == "done"


def test_tests_remaining_and_multi_test_average(db: Session) -> None:
    w = seed(db)
    tests = [
        {"test_key": "a", "name": "Test 1", "topics": ["Torque"], "day": 1},
        {"test_key": "b", "name": "Final", "topics": [], "day": 1},
    ]
    bid = _pid(new_batch(db, w, ("asha", "bhanu"), tests=tests, final_by="average"))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, ["Torque"])
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 100, "bhanu": -1})
    out = service.save_test(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "training" and len(out["taken"]) == 1
    with pytest.raises(ProblemError) as e:
        service.change_status(db, w.staff("ct"), w.plant, bid, "test_open", None)
    assert e.value.code == "topics-not-taught"
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 80, "bhanu": 80})
    out = service.send_results(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "done"
    res = {
        r["employee_id"]: r
        for r in service.list_results(db, w.staff("ct"), w.plant, {"batch_id": bid}, None, 50)["data"]
    }
    assert res[str(w.people["asha"])]["pct"] == 90 and res[str(w.people["bhanu"])]["pct"] == 40


def test_rt07_rt12_schedule_and_test_dates(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha",)))
    with pytest.raises(ProblemError) as e:
        service.set_plan(db, w.staff("ct"), w.plant, bid, {"days": 3, "plan": {"Torque": [1]}, "offsets": [0, 14, 30]})
    assert e.value.status == 422
    plan = {"Torque": [1, 2], "Clamp": [2], "Safety": [3]}
    out = service.set_plan(db, w.staff("ct"), w.plant, bid, {"days": 3, "plan": plan, "offsets": [0, 14, 30]})
    assert out["days"] == 3 and out["offsets"] == [0, 14, 30]
    with pytest.raises(ProblemError) as e:
        service.set_tests(
            db,
            w.staff("ct"),
            w.plant,
            bid,
            {"tests": [{"test_key": "x", "name": "Test 1", "topics": ["Torque"], "day": 1}], "final_by": "final"},
        )
    assert "2027-01-18 or later" in (e.value.errors or [{}])[0]["message"]
    out = service.set_tests(
        db,
        w.staff("ct"),
        w.plant,
        bid,
        {
            "tests": [
                {"test_key": "x", "name": "Test 1", "topics": ["Torque"], "day": 2},
                {"test_key": "y", "name": "Final", "topics": [], "day": 3},
            ],
            "final_by": "average",
        },
    )
    assert [t["test_key"] for t in out["tests"]] == ["x", "y"]


def test_absentees_move_to_a_new_batch(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha", "bhanu")))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 100})
    nb = service.move_absentees(db, w.staff("ct"), w.plant, bid, date(2027, 2, 1))
    assert [m["employee_id"] for m in nb["members"]] == [str(w.people["bhanu"])] and nb["from_batch_id"] == str(bid)
    old = service.get_batch(db, w.staff("ct"), w.plant, bid)
    assert [m["employee_id"] for m in old["members"]] == [str(w.people["asha"])]
    assert old["moved"][0]["to_batch_id"] == nb["id"]


def test_rt01_rt02_retrain_due_and_retrain_batch(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha", "bhanu")))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    service.set_manual_score(db, w.staff("ct"), w.plant, bid, w.people["asha"], "test", 100)
    for s, pct in (("Torque", 100), ("Clamp", 0), ("Safety", 100)):
        service.set_manual_subtopic(db, w.staff("ct"), w.plant, bid, w.people["bhanu"], s, pct)
    service.send_results(db, w.staff("ct"), w.plant, bid)
    due = service.retrain_due(db, w.staff("ct"), w.plant, w.shop)
    assert [(d.employee_id, d.focus) for d in due] == [(str(w.people["bhanu"]), ["Clamp"])]
    rb = service.form_retrain(
        db,
        w.staff("ct"),
        w.plant,
        {
            "shop_id": str(w.shop),
            "training_id": str(w.training),
            "employee_ids": [str(w.people["bhanu"])],
            "start_on": "2027-02-01",
        },
    )
    assert rb["focus"] == ["Clamp"] and rb["days"] == 1 and rb["retrain_round"] == 1
    assert rb["members"][0]["retest_only"] == ["Clamp"]
    assert service.retrain_due(db, w.staff("ct"), w.plant, w.shop) == []  # in an open batch now


def test_waiting_list_reasons(db: Session) -> None:
    w = seed(db)
    new_batch(db, w, ("asha",))
    wl = service.waiting_lists(db, w.staff("ct"), w.plant, w.shop, w.training)[0]
    assert str(w.people["asha"]) not in wl["employee_ids"] and len(wl["employee_ids"]) == 3
    assert wl["not_eligible"][0]["reason"].startswith("Already in")


def test_second_test_not_held_and_trainee_sees_own_results_only(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha", "bhanu")))
    with pytest.raises(ProblemError) as e:
        service.order_second_test(db, w.staff("central"), w.plant, bid)
    assert e.value.status == 409
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 100, "bhanu": 100})
    service.send_results(db, w.staff("ct"), w.plant, bid)
    mine = service.list_results(db, w.trainee("asha"), w.plant, {"employee_id": w.people["bhanu"]}, None, 50)["data"]
    assert [r["employee_id"] for r in mine] == [str(w.people["asha"])]


def test_score_import_checks_then_applies(db: Session) -> None:
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha", "bhanu")))
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    bad = [["Employee ID", "Employee name", "Score (%)"], ["E1", "A", "abc"], ["E3", "C", "50"]]
    out = service.import_scores(db, w.staff("ct"), w.plant, bid, bad, "test")
    assert out["applied"] == 0 and len(out["errors"]) == 2
    good = [["Employee ID", "Employee name", "Score (%)"], ["# example", "", "10"], ["E1", "A", "75"], ["E2", "B", ""]]
    out = service.import_scores(db, w.staff("ct"), w.plant, bid, good, "test")
    assert out["applied"] == 2 and not out["errors"]
    m = {x["employee_id"]: x["manual_pct"] for x in out["batch"]["members"]}
    assert m == {str(w.people["asha"]): 75.0, str(w.people["bhanu"]): -1}


def test_standing_after_results_w28(db: Session) -> None:
    """getEmployeeStanding: passed / failed / pending / in_batch per training, and the trainee reads only their own."""
    w = seed(db)
    bid = _pid(new_batch(db, w, ("asha", "bhanu", "chetan")))
    before = service.standing(db, w.staff("ct"), w.plant, w.people["asha"])
    assert before["trainings"] == []  # no live pathway and no result yet: nothing to show
    service.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    service.change_status(db, w.staff("ct"), w.plant, bid, "scoring", None)
    _type_all(db, w, bid, {"asha": 100, "bhanu": 40, "chetan": -1})
    assert service.send_results(db, w.staff("ct"), w.plant, bid)["status"] == "done"

    def state(name: str) -> str | None:
        rows = service.standing(db, w.staff("ct"), w.plant, w.people[name])["trainings"]
        return next((r["state"] for r in rows if r["training_id"] == str(w.training)), None)

    assert (state("asha"), state("bhanu"), state("divya")) == ("passed", "failed", None)
    own = service.standing(db, w.trainee("asha"), w.plant, w.people["asha"])
    assert own["trainings"][0]["last_result_id"] is not None
    with pytest.raises(ProblemError) as err:
        service.standing(db, w.trainee("asha"), w.plant, w.people["bhanu"])
    assert err.value.status == 403
    with pytest.raises(ProblemError) as err:
        service.standing(db, w.staff("ct"), w.plant, uuid.uuid4())
    assert err.value.status == 404
