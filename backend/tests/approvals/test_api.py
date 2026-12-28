"""Approval endpoints against PostgreSQL (e2e-flow WF-13, sim-retrain RF-17). Rolled back per test."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.modules.approvals import service
from tests.approvals.dbutil import Api, set_single_workflow, step, training_body


def send(api: Api) -> str:
    t = api.as_("anil").post("/trainings", json=training_body(api)).json()
    r = api.post("/training-submissions", json={"training_ids": [t["id"]]})
    assert r.status_code == 201, r.text
    return str(r.json()["approval_request_id"])


def test_two_roles_sign_one_step_wf13(api: Api) -> None:
    set_single_workflow(
        api,
        "configuration",
        [step("m", "Make", "sadmin"), step("a", "Approve", "mgr", with_roles=[{"role_code": "sup"}])],
    )
    rid = send(api)
    r = api.as_("mahesh").post(f"/approval-requests/{rid}/approve", json={"note": "fine by me"})
    assert r.json()["status"] == "pending" and r.json()["steps"][0]["signed_roles"] == ["mgr"]
    assert r.json()["comments"][0]["text"] == "fine by me"
    r = api.as_("suresh").post(f"/approval-requests/{rid}/approve", json={})
    assert r.json()["status"] == "approved"


def test_inform_step_tells_once_live_rf17(api: Api) -> None:
    set_single_workflow(
        api, "configuration", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr"), step("i", "Inform", "sup")]
    )
    rid = send(api)
    assert api.as_("suresh").get("/notices").json()["data"] == []  # RF-17a: nobody is told while it waits
    api.as_("mahesh").post(f"/approval-requests/{rid}/approve", json={})
    notes = api.as_("suresh").get("/notices", params={"unread": "true"}).json()["data"]
    assert len(notes) == 1 and notes[0]["title"].endswith("is live") and not notes[0]["read"]  # RF-17b
    assert api.post("/notice-read-receipts", json={"notice_ids": [notes[0]["id"]]}).status_code == 204
    assert api.get("/notices", params={"unread": "true"}).json()["data"] == []  # RF-17c: moved to History
    acts = [a["verb"] for a in api.get("/activity", params={"shop_id": str(api.w.shop)}).json()["data"]]
    assert {"submitted", "approved", "told"} <= set(acts)


def test_skip_self_and_comments(api: Api) -> None:
    set_single_workflow(
        api,
        "configuration",
        [step("m", "Make", "sadmin"), step("r", "Review", "sadmin", skip_self=True), step("a", "Approve", "mgr")],
    )
    rid = send(api)
    req = api.get(f"/approval-requests/{rid}").json()
    assert [s["role_code"] for s in req["steps"]] == ["mgr"]  # anil holds sadmin: skipped
    c = api.as_("ravi").post(f"/approval-requests/{rid}/comments", json={"text": "Slides next week"})
    assert c.status_code == 201 and c.json()["text"] == "Slides next week"
    mine = (
        api.as_("anil").get("/approval-requests", params={"submitted_by_me": "true", "kind": "training"}).json()["data"]
    )
    assert [x["id"] for x in mine] == [rid]


def test_send_back_to_the_step_before(api: Api) -> None:
    w = set_single_workflow(
        api, "configuration", [step("m", "Make", "sadmin"), step("r", "Review", "mgr"), step("a", "Approve", "tm")]
    )
    body = {
        "shop_id": str(api.w.shop),
        "name": w["name"],
        "use": "configuration",
        "steps": w["steps"],
        "back_to": "previous",
    }
    assert api.as_("priya").put(f"/workflows/{w['id']}", json=body).status_code == 200
    rid = send(api)
    api.as_("mahesh").post(f"/approval-requests/{rid}/approve", json={})
    r = api.as_("tara").post(f"/approval-requests/{rid}/send-back", json={"note": "Look again"})
    assert r.json()["status"] == "pending" and [s["status"] for s in r.json()["steps"]] == ["pending", "waiting"]


def test_deadline_job_auto_approves(api: Api, db: Session) -> None:
    set_single_workflow(
        api,
        "configuration",
        [step("m", "Make", "sadmin"), step("a", "Approve", "mgr", due={"days": 1, "then": "auto"})],
    )
    rid = send(api)
    db.execute(
        text("UPDATE approval_step SET due_at = :t WHERE request_id = :r"),
        {"t": datetime.now(UTC) - timedelta(days=2), "r": rid},
    )
    did = service.check_deadlines(db, api.w.plant)
    assert did and did[0].startswith("auto-approved")
    assert api.get(f"/approval-requests/{rid}").json()["status"] == "approved"


def test_preview_and_unknown_request(api: Api) -> None:
    set_single_workflow(api, "configuration", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    t = api.as_("anil").post("/trainings", json=training_body(api)).json()
    prev = api.get("/submission-previews", params={"kind": "training", "document_id": t["id"]}).json()
    assert (
        prev["steps"][0]["role_code"] == "mgr" and prev["parts"][0]["change"] == "Add" and prev["blocking_issues"] == []
    )
    assert prev["approval_line"].startswith("Approval: MGR approves")
    assert api.get("/approval-requests/00000000-0000-0000-0000-000000000000").status_code == 404
