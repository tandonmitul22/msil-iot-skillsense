"""Pathway endpoints against PostgreSQL (e2e-flow MP-02, MP-04, WF-18, WF-19). Rolled back per test."""

from __future__ import annotations

from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from tests.approvals.dbutil import Api, add_open_batch, add_result, set_single_workflow, step, training_body


def live_training(api: Api, name: str, **content: Any) -> str:
    body = training_body(api, content={"name": name, **content})
    t = api.as_("anil").post("/trainings", json=body).json()
    r = api.post("/training-submissions", json={"training_ids": [t["id"]]})
    assert r.json()["status"] == "done", r.text
    return str(t["id"])


def pathway_body(api: Api, stages: list[dict[str, Any]], category: Any = None) -> dict[str, Any]:
    return {
        "content": {
            "scope": {"shop_id": str(api.w.shop), "category_id": str(category or api.w.cat)},
            "items": [],
            "journey": {"start_trigger": "join", "stages": stages},
        }
    }


def make_live_pathway(api: Api, stages: list[dict[str, Any]]) -> dict[str, Any]:
    r = api.as_("anil").post("/pathways", json=pathway_body(api, stages))
    assert r.status_code == 201, r.text
    p = r.json()
    res = api.post(f"/pathways/{p['id']}/submissions", json={})
    assert res.status_code == 201 and res.json()["status"] == "done", res.text
    return api.get(f"/pathways/{p['id']}").json()  # type: ignore[no-any-return]


def test_new_category_gets_a_pathway_and_goes_live_mp02_mp04(api: Api) -> None:
    t1 = live_training(api, "Safety Orientation")
    t2 = live_training(api, "Classroom Training", hours=20)
    p = (
        api.as_("anil")
        .post(
            "/pathways",
            json=pathway_body(
                api,
                [
                    {
                        "stage_key": "s1",
                        "name": "Classroom",
                        "type": "Classroom",
                        "conducted_by": "ct",
                        "training_ids": [t1, t2],
                    }
                ],
            ),
        )
        .json()
    )
    assert p["meta"]["state"] == "new"
    items = {i["training_id"]: i for i in p["draft"]["items"]}
    assert set(items) == {t1, t2}  # every training that applies to the category
    assert api.as_("anil").post("/pathways", json=pathway_body(api, [])).status_code == 409  # one per category
    res = api.post(f"/pathways/{p['id']}/submissions", json={"note": "First release"})
    assert res.json()["status"] == "done"
    doc = api.get(f"/pathways/{p['id']}").json()
    assert (
        doc["meta"]["version"] == 1
        and doc["draft"] is None
        and doc["live"]["journey"]["stages"][0]["training_ids"] == [t1, t2]
    )
    # A day change is live at once as a minor version (v1.1), no approval.
    move = [{**items[t2], "start_day": 3}]
    r = api.post(
        f"/pathways/{p['id']}/sequence-changes",
        json={"items": move, "note": "Classroom to day 3"},
        headers={"If-Match": doc["meta"]["etag"]},
    )
    assert r.status_code == 200, r.text
    assert (r.json()["meta"]["version"], r.json()["meta"]["minor"]) == (1, 1)
    hist = api.get(f"/pathways/{p['id']}/versions").json()["data"]
    assert [(v["version"], v["minor"], v["kind"]) for v in hist] == [(1, 1, "sequence"), (1, 0, "approved")]
    summary = api.get("/pathway-summaries", params={"shop_id": str(api.w.shop)}).json()["data"][0]
    assert summary["trainings"] == 2 and summary["people"] == 3 and summary["state"] == "live"
    lib = api.get("/pathway-library").json()["data"]
    assert lib[0]["version"] == "v1.1" and lib[0]["name"] == "FTE"


def test_pathway_waits_with_its_new_trainings(api: Api) -> None:
    set_single_workflow(api, "pathway", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    t1 = live_training(api, "Safety Orientation")  # topics have no workflow: live at once
    new = api.as_("anil").post("/trainings", json=training_body(api, content={"name": "Line Walk"})).json()
    p = api.post(
        "/pathways",
        json=pathway_body(
            api,
            [
                {
                    "stage_key": "s1",
                    "name": "Classroom",
                    "type": "Classroom",
                    "conducted_by": "ct",
                    "training_ids": [t1, new["id"]],
                }
            ],
        ),
    ).json()
    prev = api.get("/submission-previews", params={"kind": "pathway", "document_id": p["id"]}).json()
    assert [x["kind"] for x in prev["parts"]] == ["pathway", "training"] and prev["steps"][0]["role_code"] == "mgr"
    res = api.post(f"/pathways/{p['id']}/submissions", json={})
    assert res.json()["status"] == "pending"
    assert api.get(f"/trainings/{new['id']}").json()["meta"]["state"] == "review"
    api.as_("mahesh").post(f"/approval-requests/{res.json()['approval_request_id']}/approve", json={})
    assert api.get(f"/pathways/{p['id']}").json()["meta"]["state"] == "live"
    assert api.get(f"/trainings/{new['id']}").json()["meta"]["state"] == "live"


def test_delete_waits_for_approval_then_people_need_a_pathway_wf18(api: Api) -> None:
    t1 = live_training(api, "Safety Orientation")
    p = make_live_pathway(
        api, [{"stage_key": "s1", "name": "Classroom", "type": "Classroom", "conducted_by": "ct", "training_ids": [t1]}]
    )
    set_single_workflow(api, "pathway_delete", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    r = api.as_("anil").delete(f"/pathways/{p['id']}")
    assert r.json()["status"] == "pending"
    assert api.get(f"/pathways/{p['id']}").json()["delete_request_id"] == r.json()["approval_request_id"]
    assert api.delete(f"/pathways/{p['id']}").json()["code"] == "request-waiting"
    api.as_("mahesh").post(f"/approval-requests/{r.json()['approval_request_id']}/approve", json={})
    assert api.get(f"/pathways/{p['id']}").status_code == 404
    missing = api.get("/missing-pathways").json()["data"]
    assert len(missing) == 1 and len(missing[0]["employee_ids"]) == 3 and missing[0]["name"] == "FTE"
    first = missing[0]["employee_ids"][0]
    r = api.as_("priya").post(
        f"/missing-pathways/{missing[0]['id']}/assignments",
        json={"employee_ids": [first], "category_id": str(api.w.cat2)},
    )
    assert r.status_code == 200 and first not in r.json()["employee_ids"] and len(r.json()["employee_ids"]) == 2


def test_delete_without_workflow_drops_an_unused_category(api: Api, db: Session) -> None:
    r = api.as_("anil").post("/pathways", json=pathway_body(api, [], api.w.cat2))
    assert api.delete(f"/pathways/{r.json()['id']}").json()["status"] == "done"
    deleted = db.execute(text("SELECT deleted_at FROM category WHERE id = :c"), {"c": api.w.cat2}).scalar()
    assert deleted is not None  # nobody and no pathway uses it any more


def test_groups_and_placement(api: Api) -> None:
    g = api.as_("anil").post("/pathway-groups", json={"shop_id": str(api.w.shop), "name": "Production"}).json()
    g2 = api.post("/pathway-groups", json={"shop_id": str(api.w.shop), "name": "Supervisory"}).json()
    assert g["color"] != g2["color"]
    p = api.post("/pathways", json=pathway_body(api, [])).json()
    assert (
        api.put(f"/pathways/{p['id']}/group", json={"pathway_group_id": g["id"]}).json()["pathway_group_id"] == g["id"]
    )
    assert api.patch(f"/pathway-groups/{g['id']}", json={"name": "Prod"}).json()["name"] == "Prod"
    assert api.delete(f"/pathway-groups/{g['id']}").status_code == 204
    assert api.get(f"/pathways/{p['id']}").json()["pathway_group_id"] is None


def test_rekey_only_never_live(api: Api) -> None:
    p = api.as_("anil").post("/pathways", json=pathway_body(api, [])).json()
    r = api.as_("priya").patch(
        f"/pathways/{p['id']}",
        json={"scope": {"shop_id": str(api.w.shop), "category_id": str(api.w.cat2)}},
        headers={"If-Match": p["meta"]["etag"]},
    )
    assert r.status_code == 200 and r.json()["category_id"] == str(api.w.cat2)


def test_copy_preview_and_copy(api: Api) -> None:
    t1 = live_training(api, "Safety Orientation")
    live_training(api, "Only Here")
    p = make_live_pathway(
        api, [{"stage_key": "s1", "name": "Classroom", "type": "Classroom", "conducted_by": "ct", "training_ids": [t1]}]
    )
    body = training_body(api, content={"name": "Safety Orientation"})
    body["content"]["category_ids"] = [str(api.w.cat2)]
    api.as_("anil").post("/trainings", json=body)  # a draft only: not matched
    prev = api.get(f"/pathways/{p['id']}/copy-preview", params={"shop_id": str(api.w.shop)}).json()
    assert sorted(prev["found"]) == ["Only Here", "Safety Orientation"]
    r = api.post(
        f"/pathways/{p['id']}/copies", json={"scope": {"shop_id": str(api.w.shop), "category_id": str(api.w.cat2)}}
    )
    assert r.status_code == 201 and r.json()["matched"] == 2 and r.json()["missing"] == []
    dst = api.get(f"/pathways/{r.json()['pathway_id']}").json()
    assert dst["draft"]["journey"]["stages"][0]["stage_key"] != "s1"
    assert str(api.w.cat2) in api.get(f"/trainings/{t1}").json()["draft"]["category_ids"]


def test_gate_queue_and_pass_wf19(api: Api, db: Session) -> None:
    t1 = live_training(api, "Safety Orientation")
    t3 = live_training(api, "OJT")
    stages = [
        {"stage_key": "s1", "name": "Classroom", "type": "Classroom", "conducted_by": "ct", "training_ids": [t1]},
        {"stage_key": "alloc", "name": "Shop allocation", "type": "Decision", "decided_by": "mgr", "training_ids": []},
        {"stage_key": "s3", "name": "OJT", "type": "OJT", "conducted_by": "ct", "training_ids": [t3]},
    ]
    p = make_live_pathway(api, stages)
    e1, e2, e3 = api.w.employees
    add_result(db, api.w, e1, t1, True)
    add_result(db, api.w, e2, t1, True)
    add_open_batch(db, api.w, e2, t1)  # still in an open batch of the stage: not listed
    add_result(db, api.w, e3, t1, False)
    db.flush()
    q = api.as_("mahesh").get("/gate-queue", params={"mine": "true"}).json()["data"]
    assert (
        len(q) == 1
        and q[0]["stage_key"] == "alloc"
        and q[0]["employee_ids"] == [str(e1)]
        and q[0]["decider_role_code"] == "mgr"
    )
    assert api.as_("ravi").get("/gate-queue", params={"mine": "true"}).json()["data"] == []
    body = {"pathway_id": p["id"], "stage_key": "alloc", "employee_ids": [str(e1)]}
    assert api.as_("ravi").post("/gate-passes", json=body).status_code == 403
    assert (
        api.as_("mahesh").post("/gate-passes", json={**body, "employee_ids": [str(e3)]}).status_code == 422
    )  # not at the gate
    r = api.post("/gate-passes", json=body)
    assert r.status_code == 201 and r.json()[0]["stage_key"] == "alloc"
    assert api.get("/gate-queue").json()["data"] == []  # nobody waits now
    assert len(api.get("/gate-passes", params={"pathway_id": p["id"]}).json()["data"]) == 1


def test_stage_editor_fields_round_trip_w28(api: Api) -> None:
    """W2-6 gap: every stage field the editor writes comes back after a reload (draft and live)."""
    t1 = live_training(api, "Safety Orientation")
    stage = {
        "stage_key": "s1",
        "name": "Classroom",
        "type": "Classroom",
        "conducted_by": "ct",
        "training_ids": [t1],
        "paper_by": "ct",
        "sections": [{"id": "sec1", "name": "Safety part", "roleId": "sadmin"}],
        "evaluators": [{"id": "ev1", "roleId": "ct", "mode": "Score"}],
        "min_days": 2,
        "attempts": {"max": 4},
        "on_fail": "Escalate",
        "escalate_to": "mgr",
        "decisions": ["Keep", "Move"],
        "in_order": True,
        "retriggers": ["line-change"],
        "on_refresher_fail": "Drop one level",
    }
    p = api.as_("anil").post("/pathways", json=pathway_body(api, [stage])).json()
    got = api.get(f"/pathways/{p['id']}").json()["draft"]["journey"]["stages"][0]
    for k, v in stage.items():
        assert got[k] == v, (k, got[k])
    assert api.post(f"/pathways/{p['id']}/submissions", json={}).json()["status"] == "done"
    live = api.get(f"/pathways/{p['id']}").json()["live"]["journey"]["stages"][0]
    assert {k: live[k] for k in stage} == stage


def test_non_uuid_workflow_id_reads_as_a_clear_message_w5(api: Api) -> None:
    """Wave 5: a browser-made id ("w-results") gets a readable 422, not pydantic's UUID text."""
    body = pathway_body(api, [])
    body["content"]["journey"]["results_workflow_id"] = "w-results"
    r = api.as_("anil").post("/pathways", json=body)
    assert r.status_code == 422, r.text
    p = r.json()
    assert p["detail"] == "Unknown record"
    assert p["errors"][0]["message"].startswith("The workflow 'w-results' is not a record on the server.")
    assert "valid UUID" not in r.text


def test_missing_workflow_and_trigger_are_refused_with_what_to_do_w5(api: Api) -> None:
    body = pathway_body(api, [])
    body["content"]["journey"]["results_workflow_id"] = "00000000-0000-4000-8000-000000000001"
    r = api.as_("anil").post("/pathways", json=body)
    assert r.status_code == 422 and "workflow that does not exist" in r.json()["detail"], r.text
    body = pathway_body(api, [])
    body["content"]["journey"]["start_trigger"] = "nope"
    r = api.as_("anil").post("/pathways", json=body)
    assert r.status_code == 422 and "Masters > Trigger events" in r.json()["detail"], r.text


def test_non_uuid_path_id_names_the_record_w5(api: Api) -> None:
    r = api.as_("anil").get("/pathways/SHOP:AS-001")
    assert r.status_code == 422, r.text
    assert r.json()["errors"][0]["message"].startswith("The pathway 'SHOP:AS-001' is not a record on the server.")


def test_one_training_and_no_stage_can_be_sent_w5b(api: Api) -> None:
    p = api.as_("anil").post("/pathways", json=pathway_body(api, [])).json()
    assert p["draft"]["items"] == [] and p["draft"]["journey"]["stages"] == []
    empty = api.post(f"/pathways/{p['id']}/submissions", json={})
    assert empty.status_code == 422 and "Add at least one training" in empty.text, empty.text
    assert "stage" not in empty.text.lower(), empty.text
    t1 = live_training(api, "Safety Orientation")  # applies to the category: the pathway picks it up
    doc = api.get(f"/pathways/{p['id']}").json()
    assert [i["training_id"] for i in doc["draft"]["items"]] == [t1] and doc["draft"]["journey"]["stages"] == []
    res = api.post(f"/pathways/{p['id']}/submissions", json={})
    assert res.status_code == 201 and res.json()["status"] == "done", res.text
