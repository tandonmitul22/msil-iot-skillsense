"""Training endpoints against PostgreSQL (e2e-flow MP-03, WF-12; sim-retrain RF-14, RF-18). Rolled back per test."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from app.core.config import get_settings
from tests.approvals.dbutil import Api, heads, set_single_workflow, step, training_body


def create(api: Api, **over: Any) -> dict[str, Any]:
    r = api.as_("anil").post("/trainings", json=training_body(api, **over))
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


def submit(api: Api, *ids: str, reason: str | None = None) -> dict[str, Any]:
    r = api.as_("anil").post("/training-submissions", json={"training_ids": list(ids), "reason": reason})
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


def live_one(api: Api, **over: Any) -> dict[str, Any]:
    t = create(api, **over)
    assert submit(api, t["id"])["status"] == "done"
    return api.get(f"/trainings/{t['id']}").json()  # type: ignore[no-any-return]


def test_no_workflow_goes_live_at_once_wf12(api: Api) -> None:
    t = create(api)
    assert t["meta"]["state"] == "new" and t["code"] == "AS1-01" and t["draft"]["name"] == "Safety Orientation"
    res = submit(api, t["id"])
    assert res["status"] == "done"
    doc = api.get(f"/trainings/{t['id']}").json()
    assert doc["meta"]["state"] == "live" and doc["meta"]["request_id"] is None and doc["draft"] is None
    assert doc["meta"]["version"] == 1 and doc["live"]["subtopics"][0]["title"] == "PPE usage"
    req = api.get(f"/approval-requests/{res['approval_request_id']}").json()
    assert req["status"] == "approved" and req["steps"] == []
    log = [e["action"] for e in api.get(f"/trainings/{t['id']}/log-entries").json()["data"]]
    assert {"Add started", "Add requested", "Add live"} <= set(log)


def test_changed_back_leaves_no_draft_mp03b(api: Api) -> None:
    doc = live_one(api)
    body = {**doc["live"], "hours": 3}
    r = api.put(f"/trainings/{doc['id']}/draft", json=body, headers={"If-Match": doc["meta"]["etag"]})
    assert r.status_code == 200 and r.json()["meta"]["state"] == "draft"
    r = api.put(f"/trainings/{doc['id']}/draft", json=doc["live"], headers={"If-Match": r.headers["ETag"]})
    assert r.status_code == 200 and r.json()["draft"] is None and r.json()["meta"]["state"] == "live"


def test_stale_etag_is_412(api: Api) -> None:
    doc = live_one(api)
    r = api.put(f"/trainings/{doc['id']}/draft", json={**doc["live"], "hours": 3}, headers={"If-Match": '"old"'})
    assert r.status_code == 412 and r.json()["code"] == "etag-mismatch"


def test_send_with_named_steps_then_live_mp03(api: Api) -> None:
    set_single_workflow(
        api, "configuration", [step("m", "Make", "sadmin"), step("r", "Review", "mgr"), step("a", "Approve", "tm")]
    )
    t = create(api)
    res = submit(api, t["id"])  # no reason needed
    assert res["status"] == "pending"
    doc = api.get(f"/trainings/{t['id']}").json()
    assert doc["meta"]["state"] == "review"
    r = api.put(f"/trainings/{t['id']}/draft", json=doc["draft"], headers={"If-Match": doc["meta"]["etag"]})
    assert r.status_code == 409 and r.json()["code"] == "document-locked"
    req = api.as_("anil").get(f"/approval-requests/{res['approval_request_id']}").json()
    assert [(s["role_code"], s["action"], s["status"]) for s in req["steps"]] == [
        ("mgr", "Review", "pending"),
        ("tm", "Approve", "waiting"),
    ]
    assert not req["can_act"]
    assert api.as_("tara").post(f"/approval-requests/{req['id']}/approve", json={}).status_code == 403
    assert (
        api.as_("mahesh").post(f"/approval-requests/{req['id']}/approve", json={"note": "ok"}).json()["status"]
        == "pending"
    )
    mine = api.as_("tara").get("/approval-requests", params={"waiting_for_me": "true"}).json()["data"]
    assert [x["id"] for x in mine] == [req["id"]]
    assert api.as_("tara").post(f"/approval-requests/{req['id']}/approve", json={}).json()["status"] == "approved"
    doc = api.get(f"/trainings/{t['id']}").json()
    assert doc["meta"]["state"] == "live" and doc["meta"]["version"] == 1
    log = [e["action"] for e in api.get(f"/trainings/{t['id']}/log-entries").json()["data"]]
    assert "Reviewed · MGR" in log and "Approved · TM" in log


def test_send_back_then_withdraw(api: Api) -> None:
    set_single_workflow(api, "configuration", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    t = create(api)
    rid = submit(api, t["id"])["approval_request_id"]
    r = api.as_("mahesh").post(f"/approval-requests/{rid}/send-back", json={"note": "Name it like Shop 2"})
    assert r.json()["status"] == "sent-back"
    doc = api.get(f"/trainings/{t['id']}").json()
    assert doc["meta"]["state"] == "changes" and doc["meta"]["sent_back"]["note"] == "Name it like Shop 2"
    rid2 = submit(api, t["id"])["approval_request_id"]
    assert api.as_("suresh").post(f"/approval-requests/{rid2}/withdraw").status_code == 403
    assert api.as_("anil").post(f"/approval-requests/{rid2}/withdraw").json()["status"] == "withdrawn"
    assert api.get(f"/trainings/{t['id']}").json()["meta"]["state"] == "new"  # editable again, never live


def test_refresher_made_with_it_and_sent_together_rf18p(api: Api) -> None:
    body = training_body(api, with_refresher=True)
    body["content"]["rules"]["refresher"] = {"n": 1, "unit": "years"}
    t = api.as_("anil").post("/trainings", json=body).json()
    ref_id = t["draft"]["refresher_id"]
    assert ref_id
    ref = api.get(f"/trainings/{ref_id}").json()
    assert (
        ref["code"] == f"{t['code']}-R"
        and ref["draft"]["refresher_of_id"] == t["id"]
        and ref["draft"]["category_ids"] == []
    )
    res = submit(api, t["id"], ref_id)
    req = api.get(f"/approval-requests/{res['approval_request_id']}").json()
    assert len(req["parts"]) == 2 and req["status"] == "approved"
    assert api.get(f"/trainings/{ref_id}").json()["live"]["refresher_of_id"] == t["id"]
    # Same settings: nothing to update (RF-18j); POST /refresher returns the existing one (RF-14a).
    assert api.post(f"/trainings/{t['id']}/refresher/sync").headers["X-Overwritten"] == ""
    assert api.post(f"/trainings/{t['id']}/refresher").json()["id"] == ref_id


def test_close_refresher_writes_the_warning_rf18i(api: Api) -> None:
    body = training_body(api, with_refresher=True)
    body["content"]["rules"]["refresher"] = {"n": 1, "unit": "years"}
    t = api.as_("anil").post("/trainings", json=body).json()
    ref_id = t["draft"]["refresher_id"]
    submit(api, t["id"], ref_id)
    r = api.post(f"/trainings/{ref_id}/closure")
    assert r.status_code == 201 and r.json()["draft"]["closed"] is True and "Warning" in r.headers
    notes = [
        e["note"] for e in api.get(f"/trainings/{ref_id}/log-entries").json()["data"] if e["action"] == "Close started"
    ]
    assert notes and "as soon as possible" in notes[0]
    plain = live_one(api, content={"name": "5S Basics"})
    assert "Warning" not in api.post(f"/trainings/{plain['id']}/closure").headers  # RF-18h: only a refresher


def test_versions_restore_discard(api: Api) -> None:
    doc = live_one(api)
    r = api.put(
        f"/trainings/{doc['id']}/draft", json={**doc["live"], "hours": 5}, headers={"If-Match": doc["meta"]["etag"]}
    )
    assert submit(api, doc["id"])["status"] == "done"
    hist = api.get(f"/trainings/{doc['id']}/versions").json()["data"]
    assert [v["version"] for v in hist] == [2, 1]
    assert api.get(f"/trainings/{doc['id']}/versions/1").json()["hours"] == 2
    r = api.post(f"/trainings/{doc['id']}/draft/restore", json={"version": 1})
    assert r.status_code == 201 and r.json()["draft"]["hours"] == 2
    assert api.delete(f"/trainings/{doc['id']}/draft", headers={"If-Match": r.headers["ETag"]}).status_code == 204
    assert api.get(f"/trainings/{doc['id']}").json()["meta"]["state"] == "live"
    new = create(api, content={"name": "Throwaway"})
    assert api.delete(f"/trainings/{new['id']}/draft", headers={"If-Match": new["meta"]["etag"]}).status_code == 204
    assert api.get(f"/trainings/{new['id']}").status_code == 404  # a never-live training is removed


def test_category_toggle_and_filters(api: Api) -> None:
    doc = live_one(api)
    cat2 = str(api.w.cat2)
    r = api.put(f"/trainings/{doc['id']}/draft/categories/{cat2}", json={"applies": True})
    assert r.status_code == 200 and cat2 in r.json()["draft"]["category_ids"]
    listed = api.get("/trainings", params={"category_id": cat2}).json()["data"]
    assert [x["id"] for x in listed] == [doc["id"]]
    assert api.get("/trainings", params={"state": "draft"}).json()["data"][0]["id"] == doc["id"]


def test_bad_inputs(api: Api) -> None:
    body = training_body(api)
    body["content"]["main_head_id"] = heads(api, api.w.shop2)["common"]
    r = api.as_("anil").post("/trainings", json=body)
    assert r.status_code == 422 and r.json()["code"] == "validation-failed"
    assert api.as_("ravi").post("/trainings", json=training_body(api)).status_code == 403
    t = create(api, content={"category_ids": [], "name": "No category"})
    r = api.post("/training-submissions", json={"training_ids": [t["id"]]})
    assert r.status_code == 422 and "categories" in r.json()["detail"]


def test_main_heads(api: Api) -> None:
    h = heads(api)
    assert set(h) == {"common", "additional"}
    api.as_("priya")
    r = api.put(
        f"/shops/{api.w.shop}/main-heads",
        json={"heads": [{"id": h["common"], "name": "Common", "station_based": False}]},
    )
    assert r.status_code == 409
    r = api.put(
        f"/shops/{api.w.shop}/main-heads",
        json={
            "heads": [
                {"id": h["common"], "name": "Common", "station_based": False},
                {"id": h["additional"], "name": "Additional", "station_based": False},
                {"name": "Station", "station_based": True},
            ]
        },
    )
    assert r.status_code == 200 and [x["name"] for x in r.json()] == ["Common", "Additional", "Station"]


def test_suggestions_and_dismiss(api: Api) -> None:
    body = training_body(api, content={"name": "Torque Tool Handling"})
    body["shop_id"] = str(api.w.shop2)
    body["content"]["main_head_id"] = heads(api, api.w.shop2)["additional"]
    t = api.as_("priya").post("/trainings", json=body).json()
    api.post("/training-submissions", json={"training_ids": [t["id"]]})
    s = api.get(f"/shops/{api.w.shop}/training-suggestions").json()["data"]
    assert [x["title"] for x in s] == ["Torque Tool Handling"]
    assert (
        api.post(
            f"/shops/{api.w.shop}/dismissed-suggestions", json={"suggestion_id": s[0]["suggestion_id"]}
        ).status_code
        == 204
    )
    assert api.get(f"/shops/{api.w.shop}/training-suggestions").json()["data"] == []
    # Adopt: copy from the other shop as an Add draft.
    copy = training_body(api, copy_from_training_id=t["id"])
    r = api.as_("anil").post("/trainings", json=copy)
    assert (
        r.status_code == 201
        and r.json()["draft"]["name"] == "Torque Tool Handling"
        and r.json()["draft"]["source"] == "Similar shop"
    )


def test_slides_upload_and_download(api: Api, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SKILLSENSE_UPLOAD_DIR", str(tmp_path))
    get_settings.cache_clear()
    try:
        doc = live_one(api)
        files = {"file": ("Safety.pdf", b"%PDF-1.7 slides", "application/pdf")}
        r = api.as_("ravi").client.post(
            api.url(f"/trainings/{doc['id']}/materials"), files=files, data={"note": "First upload"}
        )
        assert r.status_code == 201, r.text
        assert (
            r.json()["material_version"] == 1
            and r.json()["file_name"] == "Safety.pdf"
            and r.json()["note"] == "First upload"
        )
        d = api.get(f"/trainings/{doc['id']}").json()
        assert d["draft"]["material_version"] == 1  # goes live with the training's next approval
        f = api.get(f"/trainings/{doc['id']}/materials/1/file")
        assert f.status_code == 200 and f.content == b"%PDF-1.7 slides"
        bad = {"file": ("evil.exe", b"MZ....", "application/octet-stream")}
        assert api.client.post(api.url(f"/trainings/{doc['id']}/materials"), files=bad).status_code == 422
    finally:
        get_settings.cache_clear()


def test_slides_cap_is_a_setting(api: Api, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SKILLSENSE_UPLOAD_DIR", str(tmp_path))
    monkeypatch.setenv("SKILLSENSE_MATERIAL_MAX_BYTES", str(1024 * 1024))
    get_settings.cache_clear()
    try:
        doc = live_one(api)
        big = {"file": ("Big.pdf", b"%PDF-1.7" + b"0" * (1024 * 1024), "application/pdf")}
        r = api.as_("ravi").client.post(api.url(f"/trainings/{doc['id']}/materials"), files=big)
        assert r.status_code == 422 and "larger than 1 MB" in r.text, r.text
    finally:
        get_settings.cache_clear()


def test_training_workflow_is_not_versioned(api: Api) -> None:
    doc = live_one(api)
    flow = {"conduct_role_code": "ct", "steps": [{"role_code": "sup", "action": "Approve"}], "second_test": False}
    r = api.as_("priya").put(f"/trainings/{doc['id']}/workflow", json={"flow": flow})
    assert r.status_code == 200 and r.json()["flow"]["conduct_role_code"] == "ct" and r.json()["draft"] is None


def test_result_flow_keeps_retest_steps_fail_rule_and_conditions_w28(api: Api) -> None:
    """W2-6 gap: retest steps, the fail rule and step conditions survive a reload."""
    doc = live_one(api)
    flow = {
        "conduct_role_code": "ct",
        "steps": [
            {"role_code": "sup", "action": "Approve", "when": "low", "low": 60},
            {"role_code": "mgr", "action": "Approve", "when": "any_fail"},
        ],
        "retest": [{"role_code": "mgr", "action": "Approve"}],
        "second_test": False,
        "on_fail": {"retrain": "all", "retest": "failed", "tries": 3, "after": "stop", "decide_role_code": "mgr"},
    }
    r = api.as_("priya").put(f"/trainings/{doc['id']}/workflow", json={"flow": flow})
    assert r.status_code == 200, r.text
    got = api.get(f"/trainings/{doc['id']}").json()["flow"]
    assert [(s["role_code"], s.get("when"), s.get("low")) for s in got["steps"]] == [
        ("sup", "low", 60),
        ("mgr", "any_fail", None),
    ]
    assert got["retest"][0]["role_code"] == "mgr" and got["on_fail"] == flow["on_fail"]


def test_enterprise_flag_is_stored_versioned_and_diffed(api: Api) -> None:
    # Only an Enterprise trainings holder (priya: central) may tick it (30 Dec); anil gets 403.
    assert api.as_("anil").post("/trainings", json=training_body(api, content={"enterprise": True})).status_code == 403
    r = api.as_("priya").post(
        "/trainings", json=training_body(api, content={"name": "Basic Safety", "enterprise": True})
    )
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["draft"]["enterprise"] is True
    r = api.as_("priya").post("/training-submissions", json={"training_ids": [t["id"]], "reason": None})
    assert r.status_code == 201 and r.json()["status"] == "done"
    doc = api.get(f"/trainings/{t['id']}").json()
    assert doc["live"]["enterprise"] is True and doc["draft"] is None
    assert create(api, content={"name": "Not Enterprise"})["draft"]["enterprise"] is False  # default off
    # Edit training: turning it off is a draft change (shown in the diff) and goes live as a new version.
    r = api.as_("priya").put(
        f"/trainings/{doc['id']}/draft",
        json={**doc["live"], "enterprise": False},
        headers={"If-Match": doc["meta"]["etag"]},
    )
    assert r.status_code == 200 and r.json()["draft"]["enterprise"] is False and r.json()["live"]["enterprise"] is True
    r = api.as_("priya").post("/training-submissions", json={"training_ids": [doc["id"]], "reason": None})
    assert r.status_code == 201 and r.json()["status"] == "done"
    assert api.get(f"/trainings/{doc['id']}").json()["live"]["enterprise"] is False
    assert api.get(f"/trainings/{doc['id']}/versions/1").json()["enterprise"] is True
    assert api.get(f"/trainings/{doc['id']}/versions/2").json()["enterprise"] is False


def test_enterprise_flag_in_the_change_diff() -> None:
    from app.modules.trainings.rules import Names, training_diff

    base = {"name": "Basic Safety", "main_head_id": "h", "hours": 1, "rules": {}, "enterprise": False}
    rows = training_diff(base, {**base, "enterprise": True}, Names(heads={}, categories={}, roles={}, outcomes={}))
    assert any(r["label"] == "Enterprise training" and r["after"] == "Yes (required for everyone)" for r in rows), rows
