"""Workflow, setup and refresher-flow endpoints against PostgreSQL (MP-01, WF-12, RF-08o). Rolled back per test."""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy.orm import Session

from app.modules.workflows import service
from app.modules.workflows.models import RefresherTask
from tests.approvals.dbutil import Api, set_single_workflow, step


def test_single_workflows_are_made_once_mp01(api: Api) -> None:
    api.as_("priya")
    r1 = api.put(f"/shops/{api.w.shop}/single-workflows/pathway")
    r2 = api.put(f"/shops/{api.w.shop}/single-workflows/pathway")
    assert (r1.status_code, r2.status_code) == (201, 200) and r1.json()["id"] == r2.json()["id"]
    assert [s["action"] for s in r1.json()["steps"]] == ["Make", "Approve"]
    assert "Pick who gives the final approval" in r1.json()["issues"]
    w = set_single_workflow(
        api, "configuration", [step("m", "Make", "sadmin"), step("r", "Review", "mgr"), step("a", "Approve", "tm")]
    )
    assert w["version"] == 2 and w["issues"] == [] and [h["kind"] for h in w["history"]] == ["direct", "direct"]
    listed = api.get("/workflows", params={"shop_id": str(api.w.shop), "use": "configuration"}).json()["data"]
    assert [x["id"] for x in listed] == [w["id"]]


def test_setup_off_means_no_approval(api: Api, db: Session) -> None:
    set_single_workflow(api, "configuration", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    assert service.flow_steps(db, api.w.plant, "configuration", api.w.shop) is not None
    api.as_("priya")
    r = api.put(f"/shops/{api.w.shop}/workflow-setup", json={"done": True, "on": {"configuration": False}})
    assert r.status_code == 200 and r.json()["on"]["configuration"] is False and r.json()["on"]["pathway"] is True
    assert service.flow_steps(db, api.w.plant, "configuration", api.w.shop) is None
    assert api.get(f"/shops/{api.w.shop}/workflow-setup").json()["done"] is True


def test_templates_crud(api: Api) -> None:
    body = {
        "shop_id": str(api.w.shop),
        "name": "Classroom test paper",
        "use": "paper",
        "steps": [step("m", "Make", "ct"), step("a", "Approve", "tm")],
        "default_for": {"methods": ["Assessment"]},
    }
    api.as_("priya")
    w = api.post("/workflows", json=body).json()
    assert w["use"] == "paper" and w["default_for"] == {"methods": ["Assessment"]}
    assert api.get(f"/workflows/{w['id']}").json()["name"] == "Classroom test paper"
    assert api.delete(f"/workflows/{w['id']}").status_code == 204
    assert api.get(f"/workflows/{w['id']}").status_code == 404
    assert api.as_("ravi").post("/workflows", json=body).status_code == 403


def test_refresher_flow_and_tasks(api: Api, db: Session) -> None:
    shop = api.w.shop
    assert api.get(f"/shops/{shop}/refresher-flow").status_code == 404
    flow = {
        "check": {"role_code": "sadmin", "before": {"n": 1, "unit": "months"}, "wait": {"n": 7, "unit": "days"}},
        "batch": {"role_code": "ct", "wait": {"n": 7, "unit": "days"}},
    }
    r = api.as_("priya").put(f"/shops/{shop}/refresher-flow", json=flow)
    assert r.status_code == 200 and r.json()["issues"] == [] and r.json()["check"]["role_code"] == "sadmin"
    task = RefresherTask(
        plant_id=api.w.plant,
        shop_id=shop,
        step="review",
        training_id=_any_training(api),
        group_key="g",
        name="Safety Refresher",
        due_on=date(2027, 2, 1),
        notified_on=date(2027, 1, 1),
        people=[str(api.w.users["anil"])],
    )
    db.add(task)
    db.flush()
    assert [t["id"] for t in api.as_("anil").get("/refresher-tasks", params={"mine": "true"}).json()["data"]] == [
        str(task.id)
    ]
    assert api.as_("ravi").post(f"/refresher-tasks/{task.id}/review", json={}).status_code == 403
    r = api.as_("anil").post(f"/refresher-tasks/{task.id}/review", json={})
    assert r.json()["status"] == "done" and r.json()["made"] == "No changes needed"
    assert api.as_("priya").delete(f"/shops/{shop}/refresher-flow").status_code == 204
    # RF-08o: a shop without this workflow: nothing happens by itself.
    assert service.run_refreshers(db, api.w.plant, shop, [], lambda g, t, d: "never") == []


def _any_training(api: Api) -> uuid.UUID:
    from tests.approvals.dbutil import training_body

    t = (
        api.as_("anil")
        .post("/trainings", json=training_body(api, content={"name": f"T {uuid.uuid4().hex[:4]}"}))
        .json()
    )
    return uuid.UUID(t["id"])
