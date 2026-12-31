"""Pathway rules (store/pathways.ts, gates.ts, evaluation.ts gateQueue; e2e-flow MP-04, WF-19). Pure."""

from __future__ import annotations

from typing import Any

from app.modules.pathways.rules import (
    TrainingView,
    append_after,
    apply_sequence,
    default_lane,
    is_pending,
    new_item,
    normalize,
    order_clashes,
    pathway_diff,
    pathway_issues,
    pathway_key,
    place_item,
    sequence_diff,
    sync_items,
    waiting_at,
)

CAT = "cat-fte"
SCOPE = {
    "shop_id": "shop-1",
    "category_id": CAT,
    "vertical": "Production",
    "shop_group": "Assembly",
    "area": "Functional",
    "unique_group": "Group 1",
    "unique_name": "",
}


def tv(id_: str, hours: float = 2, **kw: Any) -> TrainingView:
    base: dict[str, Any] = dict(
        id=id_,
        name=id_.upper(),
        code=id_,
        hours=hours,
        closed=False,
        for_all=False,
        categories=[CAT],
        source="Shop",
        has_stations=False,
        head_code="common",
        live=True,
        live_categories=(CAT,),
    )
    base.update(kw)
    return TrainingView(**base)


def doc(items: list[dict[str, Any]], stages: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return normalize({"items": items, "journey": {"start_trigger": "join", "stages": stages or []}}, SCOPE)


def it(tid: str, day: int = 1, order: int = 0, unit: str = "Hours", dur: int = 1, **kw: Any) -> dict[str, Any]:
    return {
        "training_id": tid,
        "lane": "B",
        "req": "Mandatory",
        "start_day": day,
        "order": order,
        "duration_unit": unit,
        "duration": dur,
        **kw,
    }


def stage(key: str, tids: list[str], type_: str = "Classroom", **kw: Any) -> dict[str, Any]:
    return {"stage_key": key, "name": key.upper(), "type": type_, "training_ids": tids, **kw}


def test_pathway_key_and_lanes() -> None:
    assert pathway_key(SCOPE, "plant-1") == "cat-fte|Production|plant-1|Assembly|shop-1|Functional|Group 1"
    assert default_lane(tv("a", source="Enterprise")) == "A"
    assert default_lane(tv("a", has_stations=True)) == "D"
    assert default_lane(tv("a")) == "B" and default_lane(tv("a", head_code="additional")) == "C"
    assert new_item(tv("ojt", hours=24))["duration_unit"] == "Days" and new_item(tv("ojt", hours=24))["duration"] == 3


def test_sync_items_follows_the_categories() -> None:
    """A training that applies is added after the last day; one that no longer applies or is closed is dropped."""
    views = {
        "a": tv("a"),
        "b": tv("b"),
        "gone": tv("gone", categories=[]),
        "shut": tv("shut", closed=True),
        "all": tv("all", categories=[], for_all=True),
    }
    d = doc([it("a", 1), it("gone", 2), it("shut", 2), it("all", 3)], [stage("s1", ["a", "gone", "all"])])
    out = sync_items(d, views)
    assert [i["training_id"] for i in out["items"]] == ["a", "all", "b"]
    assert out["items"][-1]["start_day"] == 4  # new ones go on the days after the last one
    assert out["journey"]["stages"][0]["training_ids"] == ["a", "all"]
    assert sync_items(out, views) == out  # stable


def test_append_after_multi_day() -> None:
    keep = [it("a", 1, unit="Days", dur=3)]
    out = append_after(keep, [it("b"), it("c", unit="Days", dur=2), it("d")])
    assert [(i["training_id"], i["start_day"]) for i in out] == [("a", 1), ("b", 4), ("c", 5), ("d", 7)]


def test_sequence_change_moves_only_day_order_duration() -> None:
    d = doc([it("a", 1), it("b", 1, 1)])
    out = apply_sequence(d, [{**it("b", 3, 0), "lane": "D", "req": "Optional"}, it("unknown", 9)])
    b = next(i for i in out["items"] if i["training_id"] == "b")
    assert (b["start_day"], b["order"], b["lane"], b["req"]) == (3, 0, "B", "Mandatory")
    rows = sequence_diff(d, out, {"b": "B"})
    assert rows == [
        {"kind": "changed", "section": "Schedule", "label": "B", "before": "Day 1 · #2", "after": "Day 3 · #1"}
    ]


def test_place_item_and_stage_order_mp04() -> None:
    """MP-04: Day 1 / Day 3 placement, stage 2 needs stage 1, no stage-order clash."""
    items = doc([it("a", 1), it("b", 1, 1)])["items"]
    items = place_item(items, "b", 3)
    assert [(i["training_id"], i["start_day"], i["order"]) for i in items] == [("a", 1, 0), ("b", 3, 0)]
    stages = [stage("s1", ["a"]), stage("s2", ["b"])]
    assert order_clashes(items, stages, {"a": 2, "b": 2}) == []
    clash = place_item(place_item(items, "a", 3), "b", 3, 0)
    assert order_clashes(clash, stages, {"a": 2, "b": 2}) == [
        {"training_id": "b", "stage_index": 1, "before_stage_index": 0}
    ]
    same_day = place_item(place_item(items, "b", 1), "a", 1, 0)  # a first, then b on the same day: fine
    assert order_clashes(same_day, stages, {"a": 2, "b": 2}) == []


def test_pathway_issues() -> None:
    views = {
        "a": tv("a"),
        "c": tv("c", closed=True),
        "n": tv("n", live=False),
        "l1": tv("l1", reward_ids=("L3",)),
        "l2": tv("l2", reward_ids=("L2",)),
    }
    d = doc(
        [it("a", weightage=60), it("c"), it("n", req="Conditional"), it("x"), it("l1"), it("l2")],
        [
            stage("s1", ["a", "l1"]),
            stage("g", [], "Decision"),
            stage("s3", ["l2"], on_fail="Escalate"),
            stage("blank", []),
        ],
    )
    d["journey"]["stages"][3]["name"] = " "
    msgs = {(i["msg"], i["block"]) for i in pathway_issues(d, views, {"L3": 3, "L2": 2})}
    assert ("x no longer exists in Trainings", True) in msgs
    assert ("C was closed in Trainings. Remove it.", True) in msgs
    assert not any("say when it applies" in m for m, _ in msgs)  # no Conditional any more (issue 16)
    assert ("N is new: it goes for approval with this pathway", False) in msgs
    assert ("Weightage adds up to 60%, not 100%", False) in msgs
    assert ("Stage 2: pick who decides", True) in msgs
    assert ("Stage 3: who decides after the last attempt", True) in msgs
    assert ("Stage 3: add the decision choices", True) in msgs
    assert ("Stage 3: its level is not higher than an earlier stage's", False) in msgs
    assert ("Stage 4: name missing", True) in msgs
    assert ("N is not in any stage", False) in msgs
    assert {i["msg"] for i in pathway_issues(doc([]), {}, {})} == {"Add at least one training"}
    # W5b: one training (in any stage, or none yet) is enough to send; no stage is needed.
    one = pathway_issues(doc([it("a")]), {"a": tv("a")}, {})
    assert not [i for i in one if i["block"]], one
    assert ("A is not in any stage", False) in {(i["msg"], i["block"]) for i in one}


def test_is_pending() -> None:
    assert is_pending(tv("a", live=False), CAT)
    assert is_pending(tv("a", live_categories=()), CAT)
    assert not is_pending(tv("a", live_for_all=True, live_categories=()), CAT)
    assert not is_pending(tv("a"), CAT)


def test_pathway_diff() -> None:
    a = doc([it("a"), it("b")], [stage("s1", ["a"]), stage("s2", ["b"])])
    b = doc([it("a", weightage=40), it("c")], [stage("s2", ["c"]), stage("s1", ["a"])])
    names = {"trainings": {"a": "A", "b": "B", "c": "C"}, "roles": {}, "triggers": {}}
    rows = pathway_diff(a, b, names)
    got = {(r["kind"], r.get("section"), r["label"]) for r in rows}
    assert ("changed", "A", "Weightage") in got
    assert ("added", "Trainings", "C") in got
    assert ("removed", "Trainings", "B") in got
    assert ("changed", "Journey", "Stage order") in got
    assert pathway_diff(None, b, names)[0] == {
        "kind": "added",
        "section": "Pathway",
        "label": "New pathway",
        "after": "2 trainings · 2 stages",
    }


def test_waiting_at_gates_wf19() -> None:
    """WF-19: people at a Decision gate wait for its decider; someone still in an open batch is not listed;
    after the approval nobody waits (the last stage needs no move)."""
    stages = normalize(
        {
            "items": [],
            "journey": {
                "stages": [stage("s1", ["t1"]), stage("gate", [], "Decision", decided_by="mgr"), stage("s3", ["t3"])]
            },
        },
        SCOPE,
    )["journey"]["stages"]
    must = {"t1", "t3"}
    done = {("e1", "t1"), ("e2", "t1")}
    w = waiting_at("e1", stages, must, done, set(), set(), [])
    assert w is not None and (w.pass_key, w.decider, w.move) == ("gate", "mgr", False)
    assert waiting_at("e2", stages, must, done, {("e2", "t1")}, set(), []) is None  # still in an open batch
    assert waiting_at("e3", stages, must, done, set(), set(), []) is None  # stage 1 not done
    assert waiting_at("e1", stages, must, done, set(), {("e1", "gate")}, []) is None  # past the gate, in training
    assert waiting_at("e1", stages, must, done | {("e1", "t3")}, set(), {("e1", "gate")}, []) is None  # journey done


def test_waiting_at_move_steps() -> None:
    """With a "Moving to the next stage" workflow a finished stage waits for each move step in order."""
    stages = normalize({"items": [], "journey": {"stages": [stage("s1", ["t1"]), stage("s2", ["t2"])]}}, SCOPE)[
        "journey"
    ]["stages"]
    w = waiting_at("e1", stages, {"t1", "t2"}, {("e1", "t1")}, set(), set(), ["sup", "mgr"])
    assert w is not None and (w.pass_key, w.decider, w.move) == ("s1#move0", "sup", True)
    w = waiting_at("e1", stages, {"t1", "t2"}, {("e1", "t1")}, set(), {("e1", "s1#move0")}, ["sup", "mgr"])
    assert w is not None and w.pass_key == "s1#move1" and w.decider == "mgr"  # noqa: S105
    assert (
        waiting_at(
            "e1", stages, {"t1"}, {("e1", "t1")}, set(), {("e1", "s1#move0"), ("e1", "s1#move1")}, ["sup", "mgr"]
        )
        is None
    )


def test_normalize_stage_defaults_and_attempts() -> None:
    s = normalize(
        {"items": [], "journey": {"stages": [{"stage_key": "k", "name": "n", "type": "OJT", "attempts": 4}]}}, SCOPE
    )["journey"]["stages"][0]
    assert (
        s["attempts"] == {"max": 4}
        and s["on_fail"] == "Retest"
        and s["needs_previous"] is True
        and s["on_refresher_fail"] == "No change"
    )
    assert normalize(
        {"items": [], "journey": {"stages": [{"stage_key": "k", "name": "n", "type": "OJT", "attempts": {"max": 2}}]}},
        SCOPE,
    )["journey"]["stages"][0]["attempts"] == {"max": 2}
