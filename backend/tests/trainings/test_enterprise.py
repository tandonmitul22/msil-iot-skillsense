"""Enterprise trainings as linked copies (30 Dec, E1-E6). Rolled back per test.

priya holds "central" (counts as the Enterprise trainings switch); anil (sadmin) does not.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import text

from tests.approvals.dbutil import Api, _ins, set_single_workflow, step, training_body


def _ent_body(api: Api, **content: Any) -> dict[str, Any]:
    return training_body(
        api, name="Basic Safety", content={"enterprise": True, "for_all": True, "category_ids": [], **content}
    )


def _send(api: Api, who: str, tid: str) -> dict[str, Any]:
    r = api.as_(who).post("/training-submissions", json={"training_ids": [tid], "reason": None})
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


def _copies(api: Api, src: str) -> list[dict[str, Any]]:
    r = api.as_("priya").get("/trainings", params={"shop_id": str(api.w.shop2)})
    assert r.status_code == 200, r.text
    return [d for d in r.json()["data"] if d.get("source_training_id") == src]


def _edit(api: Api, who: str, tid: str, **change: Any) -> Any:
    doc = api.as_(who).get(f"/trainings/{tid}").json()
    body = {**(doc["draft"] or doc["live"]), **change}
    return api.as_(who).put(f"/trainings/{tid}/draft", json=body, headers={"If-Match": doc["meta"]["etag"]})


def _live_source(api: Api, **content: Any) -> dict[str, Any]:
    set_single_workflow(api, "configuration", [step("m", "Make", "sadmin"), step("a", "Approve", "mgr")])
    r = api.as_("priya").post("/trainings", json=_ent_body(api, **content))
    assert r.status_code == 201, r.text
    t = r.json()
    assert _send(api, "priya", t["id"])["status"] == "done"  # holder: no workflow even though the shop has one
    return api.get(f"/trainings/{t['id']}").json()  # type: ignore[no-any-return]


def test_non_holder_cannot_tick_enterprise(api: Api) -> None:
    r = api.as_("anil").post("/trainings", json=_ent_body(api))
    assert r.status_code == 403, r.text
    r = api.as_("anil").post("/trainings", json=training_body(api))
    assert r.status_code == 201
    assert _edit(api, "anil", r.json()["id"], enterprise=True).status_code == 403


def test_holder_live_at_once_and_copy_in_every_other_shop(api: Api) -> None:
    src = _live_source(api)
    assert src["meta"]["state"] == "live" and src["live"]["enterprise"] is True
    [copy] = _copies(api, src["id"])
    assert copy["meta"]["state"] == "live" and copy["shop_id"] == str(api.w.shop2)
    lv = copy["live"]
    assert lv["name"] == "Basic Safety" and lv["source"] == "Enterprise" and lv["enterprise"] is False
    assert [s["title"] for s in lv["subtopics"]] == ["PPE usage"]
    section = {h["id"]: h["name"] for h in api.get(f"/shops/{api.w.shop2}/main-heads").json()["data"]}
    assert section[lv["main_head_id"]] == "Enterprise"
    # a non-holder cannot change the source
    assert _edit(api, "anil", src["id"], hours=9).status_code == 403


def test_source_edit_flows_and_shop_sub_topic_stays(api: Api) -> None:
    src = _live_source(api)
    [copy] = _copies(api, src["id"])
    own = {"subtopic_key": "own1", "title": "Shop 2 extra", "criterion": {"type": "Score", "score": 70}}
    r = _edit(api, "anil", copy["id"], subtopics=[*copy["live"]["subtopics"], own])
    assert r.status_code == 200, r.text
    assert _send(api, "anil", copy["id"])["status"] == "done"  # shop 2 has no workflow
    new = {"subtopic_key": "fire", "title": "Fire safety", "criterion": {"type": "Score", "score": 80}}
    assert _edit(api, "priya", src["id"], hours=5, subtopics=[*src["live"]["subtopics"], new]).status_code == 200
    assert _send(api, "priya", src["id"])["status"] == "done"
    [copy] = _copies(api, src["id"])
    assert copy["live"]["hours"] == 5
    assert [s["title"] for s in copy["live"]["subtopics"]] == ["PPE usage", "Fire safety", "Shop 2 extra"]


def test_no_corporate_lock(api: Api) -> None:
    # 30 Dec: the corporate lock is gone. A stray "locked" in the body is ignored and the copy stays editable.
    src = _live_source(api, locked=True)
    assert "locked" not in src["live"] or src["live"]["locked"] is False
    [copy] = _copies(api, src["id"])
    r = _edit(api, "anil", copy["id"], hours=7)
    assert r.status_code == 200, r.text
    assert api.post(f"/trainings/{src['id']}/edit-requests", json={}).status_code in (404, 405)


def test_flag_off_closes_copies_and_new_shop_gets_copy(api: Api) -> None:
    from app.modules.trainings import service

    src = _live_source(api)
    shop3 = _ins(
        api.db,
        "shop",
        plant_id=api.w.plant,
        code="PA-AS3",
        name="Assembly Shop 3",
        group_name="Assembly",
        vertical="Production",
    )
    api.db.flush()
    assert service.copy_to_new_shop(api.db, api.w.plant, uuid.UUID(str(shop3))) == 1
    n = api.db.execute(
        text("SELECT count(*) FROM training WHERE shop_id = :s AND source_training_id = :t"),
        {"s": shop3, "t": src["id"]},
    ).scalar()
    assert n == 1
    assert _edit(api, "priya", src["id"], enterprise=False).status_code == 200
    assert _send(api, "priya", src["id"])["status"] == "done"
    [copy] = _copies(api, src["id"])
    assert copy["live"]["closed"] is True


def test_enterprise_flag_puts_training_in_lane_a() -> None:
    from app.modules.pathways.rules import TrainingView, default_lane

    v = TrainingView(
        id="t",
        name="n",
        code="c",
        hours=1,
        closed=False,
        for_all=True,
        categories=[],
        source="Shop",
        has_stations=False,
        head_code="x",
        enterprise=True,
    )
    assert default_lane(v) == "A"
