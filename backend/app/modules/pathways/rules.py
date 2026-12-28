"""Pure pathway rules (port of frontend/src/store/pathways.ts, gates.ts and evaluation.ts gateQueue).

Content dicts use the API shape (openapi PathwayContent). service.py re-exports these names.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from typing import Any

HOURS_PER_DAY = 8
LANE_LABEL = {"A": "Enterprise", "B": "Manpower type", "C": "Function / department", "D": "Station"}
GATE_TYPES = {"Allocation", "Decision"}
GROUP_COLORS = [
    "var(--primary)",
    "var(--lane-c)",
    "var(--lane-d)",
    "var(--accent)",
    "var(--ai)",
    "var(--ok)",
    "var(--lane-a)",
]


def is_gate(stage: dict[str, Any]) -> bool:
    """A gate stage holds no trainings; a person moves past it only when its "Decision by" role approves."""
    return stage.get("type") in GATE_TYPES


def pathway_key(scope: dict[str, Any], plant_id: uuid.UUID | str) -> str:
    """category + vertical + plant + shop group + shop + area + unique group (v4 key; the location is the plant's)."""
    return (
        "|".join(str(scope.get(k) or "") for k in ("category_id", "vertical"))
        + f"|{plant_id}|"
        + "|".join(str(scope.get(k) or "") for k in ("shop_group", "shop_id", "area", "unique_group"))
    )


def new_stage_key() -> str:
    return f"st-{uuid.uuid4().hex[:10]}"


def _attempts(v: Any) -> int:
    if isinstance(v, dict):
        v = v.get("max", v.get("n", v.get("count")))
    return int(v) if v not in (None, "") else 3


def normalize_stage(s: dict[str, Any]) -> dict[str, Any]:
    """Every stage field present with blankStage defaults (eval_mode is per evaluator, not stored per stage)."""
    return {
        "stage_key": str(s.get("stage_key") or new_stage_key()),
        "name": str(s.get("name") or ""),
        "type": str(s.get("type") or "Classroom"),
        "conducted_by": s.get("conducted_by") or None,
        "decided_by": s.get("decided_by") or None,
        "paper_by": s.get("paper_by") or None,
        "training_ids": list(dict.fromkeys(str(x) for x in s.get("training_ids") or [])),
        "sections": list(s.get("sections") or []),
        "evaluators": list(s.get("evaluators") or []),
        "min_days": int(s.get("min_days") or 0),
        "attempts": {"max": _attempts(s.get("attempts"))},
        "on_fail": s.get("on_fail") if s.get("on_fail") in ("Retest", "Escalate") else "Retest",
        "escalate_to": s.get("escalate_to") or None,
        "decisions": [str(x) for x in s.get("decisions") or []],
        "needs_previous": bool(s.get("needs_previous", True)),
        "in_order": bool(s.get("in_order")),
        "retriggers": [str(x) for x in s.get("retriggers") or []],
        "on_refresher_fail": s.get("on_refresher_fail")
        if s.get("on_refresher_fail") in ("Drop one level", "Remove qualification")
        else "No change",
        "batch_workflow_id": str(s["batch_workflow_id"]) if s.get("batch_workflow_id") else None,
    }


def normalize_item(i: dict[str, Any]) -> dict[str, Any]:
    unit = "Days" if i.get("duration_unit") == "Days" else "Hours"
    w = i.get("weightage")
    return {
        "training_id": str(i["training_id"]),
        "lane": i.get("lane") if i.get("lane") in LANE_LABEL else "C",
        "req": i.get("req") if i.get("req") in ("Mandatory", "Optional", "Conditional") else "Mandatory",
        "condition": i.get("condition") or None,
        "weightage": float(w) if w is not None else None,
        "duration_unit": unit,
        "duration": max(1, math.ceil(float(i.get("duration") or 1))),
        "start_day": max(1, int(i.get("start_day") or 1)),
        "order": max(0, int(i.get("order") or 0)),
        "assignees": [str(x) for x in i["assignees"]] if i.get("assignees") else None,
    }


def normalize(c: dict[str, Any], scope: dict[str, Any]) -> dict[str, Any]:
    """The stored form of PathwayContent. The scope always comes from the header."""
    j = c.get("journey") or {}
    items: dict[str, dict[str, Any]] = {}
    for i in c.get("items") or []:
        n = normalize_item(i)
        items.setdefault(n["training_id"], n)
    return {
        "scope": dict(scope),
        "items": list(items.values()),
        "journey": {
            "start_trigger": j.get("start_trigger") or None,
            "station_type": j.get("station_type") or None,
            "results_workflow_id": str(j["results_workflow_id"]) if j.get("results_workflow_id") else None,
            "stages": [normalize_stage(s) for s in j.get("stages") or []],
        },
    }


# ---------------------------------------------------------------- which trainings a pathway has
@dataclass
class TrainingView:
    """What a pathway needs to know of one training (its working copy and its live copy)."""

    id: str
    name: str
    code: str
    hours: float
    closed: bool
    for_all: bool
    categories: list[str]
    source: str
    has_stations: bool
    head_code: str
    live: bool = False
    live_closed: bool = False
    live_for_all: bool = False
    live_categories: tuple[str, ...] = ()
    reward_ids: tuple[str, ...] = ()


def default_lane(t: TrainingView) -> str:
    """A Enterprise · D Station · B for the Common head · C otherwise."""
    if t.source == "Enterprise":
        return "A"
    if t.has_stations:
        return "D"
    return "B" if t.head_code == "common" else "C"


def new_item(t: TrainingView, lane: str | None = None, req: str = "Mandatory") -> dict[str, Any]:
    return normalize_item(
        {
            "training_id": t.id,
            "lane": lane or default_lane(t),
            "req": req,
            "duration_unit": "Days" if t.hours > HOURS_PER_DAY else "Hours",
            "duration": max(1, math.ceil(t.hours / HOURS_PER_DAY)),
            "start_day": 1,
            "order": 0,
        }
    )


def span(i: dict[str, Any]) -> int:
    return max(1, int(i.get("duration") or 1)) if i.get("duration_unit") == "Days" else 1


def append_after(keep: list[dict[str, Any]], added: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Items keep the day they were dragged to; new ones go on the days after the last one."""
    last = max((i["start_day"] + span(i) - 1 for i in keep), default=0)
    out = list(keep)
    for a in added:
        last += 1
        out.append({**a, "start_day": last, "order": 0})
        last += span(a) - 1
    return out


def sync_items(doc: dict[str, Any], trainings: dict[str, TrainingView]) -> dict[str, Any]:
    """syncItems: a default item for every training that applies to the category; drop the ones that no longer do.

    "For all" trainings stay once a pathway has added them (they are not added by themselves).
    """
    cat = str(doc["scope"]["category_id"])
    keep = [
        i
        for i in doc["items"]
        if (t := trainings.get(i["training_id"])) and not t.closed and (t.for_all or cat in t.categories)
    ]
    have = {i["training_id"] for i in keep}
    want = [t for t in trainings.values() if not t.closed and cat in t.categories and t.id not in have]
    added = [new_item(t) for t in sorted(want, key=lambda t: t.code)]
    items = append_after(keep, added)
    ids = {i["training_id"] for i in items}
    stages = [{**s, "training_ids": [x for x in s["training_ids"] if x in ids]} for s in doc["journey"]["stages"]]
    return {**doc, "items": items, "journey": {**doc["journey"], "stages": stages}}


def is_pending(t: TrainingView, cat: str) -> bool:
    """The training (or its use for this category) is not approved yet; it goes with this pathway."""
    return not t.live or not (t.live_for_all or cat in t.live_categories)


def apply_sequence(doc: dict[str, Any], changes: list[dict[str, Any]]) -> dict[str, Any]:
    """Only day, order and duration change (the rest needs approval); unknown trainings are ignored."""
    by = {str(c["training_id"]): normalize_item(c) for c in changes}
    items = []
    for i in doc["items"]:
        c = by.get(i["training_id"])
        items.append({**i, **{k: c[k] for k in ("start_day", "order", "duration_unit", "duration")}} if c else i)
    return {**doc, "items": items}


def place_item(
    items: list[dict[str, Any]], training_id: str, day: int, index: int | None = None
) -> list[dict[str, Any]]:
    """Moves one item to a day (and a position among that day's single-day items)."""
    it = next((i for i in items if i["training_id"] == training_id), None)
    if it is None:
        return items
    if span(it) > 1:
        return [{**i, "start_day": day, "order": 0} if i["training_id"] == training_id else i for i in items]
    same_day = sorted(
        (i for i in items if i["training_id"] != training_id and i["start_day"] == day and span(i) <= 1),
        key=lambda i: i["order"],
    )
    at = len(same_day) if index is None else max(0, min(len(same_day), index))
    same_day.insert(at, {**it, "start_day": day})
    order = {x["training_id"]: k for k, x in enumerate(same_day)}
    return [
        {**i, "start_day": day, "order": order[i["training_id"]]} if i["training_id"] in order else i for i in items
    ]


def hour_slots(items: list[dict[str, Any]], hours: dict[str, float]) -> dict[str, tuple[float, float]]:
    """Where each course sits in pathway hours (day 1 = hours 0..8)."""

    def h(i: dict[str, Any]) -> float:
        return HOURS_PER_DAY * span(i) if i["duration_unit"] == "Days" else hours.get(i["training_id"], 1.0)

    def singles(d: int) -> list[dict[str, Any]]:
        return sorted((i for i in items if span(i) <= 1 and i["start_day"] == d), key=lambda i: i["order"])

    out: dict[str, tuple[float, float]] = {}
    for i in items:
        day0 = (i["start_day"] - 1) * HOURS_PER_DAY
        if span(i) > 1:
            used = min(HOURS_PER_DAY, sum(min(HOURS_PER_DAY, h(x)) for x in singles(i["start_day"])))
            out[i["training_id"]] = (day0 + used, (i["start_day"] + span(i) - 1) * HOURS_PER_DAY)
            continue
        at = 0.0
        for x in singles(i["start_day"]):
            if x["training_id"] == i["training_id"]:
                break
            at += min(HOURS_PER_DAY, h(x))
        start = day0 + min(HOURS_PER_DAY, at)
        out[i["training_id"]] = (start, min(day0 + HOURS_PER_DAY, start + min(HOURS_PER_DAY, h(i))))
    return out


def order_clashes(
    items: list[dict[str, Any]], stages: list[dict[str, Any]], hours: dict[str, float]
) -> list[dict[str, Any]]:
    """A course that starts before an earlier stage has finished (checked by the hour, not the day)."""
    slot = hour_slots(items, hours)
    finish: list[tuple[int, float]] = []
    for k, s in enumerate(stages):
        ends = [slot[t][1] for t in s["training_ids"] if t in slot]
        if ends:
            finish.append((k, max(ends)))
    out = []
    for k, s in enumerate(stages):
        for t in s["training_ids"]:
            if t not in slot:
                continue
            start = slot[t][0]
            prev = [(i, f) for i, f in finish if i < k and f > start + 1e-6]
            if prev:
                before = max(prev, key=lambda x: x[1])[0]
                out.append({"training_id": t, "stage_index": k, "before_stage_index": before})
    return out


# ---------------------------------------------------------------- checks and diff
def pathway_issues(
    doc: dict[str, Any], trainings: dict[str, TrainingView], level_order: dict[str, int]
) -> list[dict[str, Any]]:
    """pathways.ts pathwayIssues: blocking issues stop sending; the others are shown as warnings."""
    out: list[dict[str, Any]] = []
    cat = str(doc["scope"]["category_id"])
    items = doc["items"]
    if not items:
        out.append({"msg": "Add at least one training", "block": True})
    for i in items:
        t = trainings.get(i["training_id"])
        if t is None:
            out.append(
                {
                    "training_id": i["training_id"],
                    "msg": f"{i['training_id']} no longer exists in Trainings",
                    "block": True,
                }
            )
            continue
        if t.closed:
            out.append({"training_id": t.id, "msg": f"{t.name} was closed in Trainings. Remove it.", "block": True})
        if i["req"] == "Conditional" and not str(i.get("condition") or "").strip():
            out.append({"training_id": t.id, "msg": f"{t.name}: say when it applies", "block": True})
        if is_pending(t, cat):
            out.append(
                {"training_id": t.id, "msg": f"{t.name} is new: it goes for approval with this pathway", "block": False}
            )
    weighted = [i for i in items if i.get("weightage") is not None]
    if weighted:
        total = sum(float(i["weightage"]) for i in weighted)
        if abs(total - 100) > 1e-9:
            out.append({"msg": f"Weightage adds up to {total:g}%, not 100%", "block": False})
    stages = doc["journey"]["stages"]
    if not stages:
        out.append({"msg": "Add at least one stage", "block": True})
    last_level = -1
    for k, s in enumerate(stages):
        tag = f"Stage {k + 1}"
        if not s["name"].strip():
            out.append({"stage_key": s["stage_key"], "msg": f"{tag}: name missing", "block": True})
        if is_gate(s) and not s.get("decided_by"):
            out.append({"stage_key": s["stage_key"], "msg": f"{tag}: pick who decides", "block": True})
        if s["on_fail"] == "Escalate" and not s.get("escalate_to"):
            out.append(
                {"stage_key": s["stage_key"], "msg": f"{tag}: who decides after the last attempt", "block": True}
            )
        if s["on_fail"] == "Escalate" and not s.get("decisions"):
            out.append({"stage_key": s["stage_key"], "msg": f"{tag}: add the decision choices", "block": True})
        levels = [
            level_order[r]
            for tid in s["training_ids"]
            if (t := trainings.get(tid))
            for r in t.reward_ids
            if r in level_order
        ]
        if levels:
            top = max(levels)
            if top <= last_level:
                out.append(
                    {
                        "stage_key": s["stage_key"],
                        "msg": f"{tag}: its level is not higher than an earlier stage's",
                        "block": False,
                    }
                )
            last_level = top
    in_stage = {x for s in stages for x in s["training_ids"]}
    for i in items:
        t = trainings.get(i["training_id"])
        if t and i["training_id"] not in in_stage:
            out.append({"training_id": t.id, "msg": f"{t.name} is not in any stage", "block": False})
    return out


def _item_desc(i: dict[str, Any]) -> list[tuple[str, str]]:
    req = (
        f"Conditional: {i.get('condition') or ''}"
        if i["req"] == "Conditional"
        else "Compulsory"
        if i["req"] == "Mandatory"
        else i["req"]
    )
    w = "None" if i.get("weightage") is None else f"{float(i['weightage']):g}%"
    return [("Lane", f"{i['lane']} · {LANE_LABEL[i['lane']]}"), ("Requirement", req), ("Weightage", w)]


def _stage_desc(s: dict[str, Any], role: Any, tname: Any, trig: Any) -> list[tuple[str, str]]:
    on_fail = (
        f"{role(s.get('escalate_to'))} decides: {', '.join(s['decisions'])}" if s["on_fail"] == "Escalate" else "Retest"
    )
    return [
        ("Type", s["type"]),
        ("Conducted by", role(s.get("conducted_by"))),
        ("Paper by", role(s["paper_by"]) if s.get("paper_by") else "None"),
        (
            "Paper sections",
            ", ".join(f"{x.get('name')} · {role(x.get('role_code') or x.get('roleId'))}" for x in s["sections"])
            or "None",
        ),
        (
            "Evaluators",
            " → ".join(
                f"{role(e.get('role_code') or e.get('roleId'))} ({e.get('mode', 'Score')})" for e in s["evaluators"]
            )
            or "None",
        ),
        ("Trainings", ", ".join(tname(x) for x in s["training_ids"]) or "None"),
        ("Min days", str(s["min_days"])),
        ("Attempts", str(s["attempts"]["max"])),
        ("On fail", on_fail),
        ("Needs previous", "Yes" if s["needs_previous"] else "No"),
        ("Re-train when", ", ".join(trig(r) for r in s["retriggers"]) or "None"),
        ("Refresher fail", s["on_refresher_fail"]),
    ]


def pathway_diff(
    a: dict[str, Any] | None, b: dict[str, Any] | None, names: dict[str, dict[str, str]]
) -> list[dict[str, Any]]:
    """Only what the pathway owns; rule changes are the training's own."""
    if not b:
        return []
    tn, rn, gn = names.get("trainings", {}), names.get("roles", {}), names.get("triggers", {})

    def role(c: Any) -> str:
        return rn.get(str(c), str(c)) if c else "None"

    def tname(x: str) -> str:
        return tn.get(x, x)

    def trig(x: Any) -> str:
        return gn.get(str(x), str(x)) if x else "None"

    rows: list[dict[str, Any]] = []
    if not a:
        rows.append(
            {
                "kind": "added",
                "section": "Pathway",
                "label": "New pathway",
                "after": f"{len(b['items'])} trainings · {len(b['journey']['stages'])} stages",
            }
        )
    for i in b["items"]:
        o = next((x for x in (a or {}).get("items", []) if x["training_id"] == i["training_id"]), None)
        if o is None:
            if a:
                rows.append(
                    {
                        "kind": "added",
                        "section": "Trainings",
                        "label": tname(i["training_id"]),
                        "after": f"{i['lane']} · {i['req']}",
                    }
                )
            continue
        da = _item_desc(o)
        for k, (label, v) in enumerate(_item_desc(i)):
            if v != da[k][1]:
                rows.append(
                    {
                        "kind": "changed",
                        "section": tname(i["training_id"]),
                        "label": label,
                        "before": da[k][1],
                        "after": v,
                    }
                )
    if a:
        for o in a["items"]:
            if not any(i["training_id"] == o["training_id"] for i in b["items"]):
                rows.append({"kind": "removed", "section": "Trainings", "label": tname(o["training_id"])})
        ja, jb = a["journey"], b["journey"]
        if ja["start_trigger"] != jb["start_trigger"]:
            rows.append(
                {
                    "kind": "changed",
                    "section": "Journey",
                    "label": "Starts when",
                    "before": trig(ja["start_trigger"]),
                    "after": trig(jb["start_trigger"]),
                }
            )
        if (ja["station_type"] or "") != (jb["station_type"] or ""):
            rows.append(
                {
                    "kind": "changed",
                    "section": "Journey",
                    "label": "Station type",
                    "before": ja["station_type"] or "Any",
                    "after": jb["station_type"] or "Any",
                }
            )
        if (ja["results_workflow_id"] or "") != (jb["results_workflow_id"] or ""):
            rows.append(
                {
                    "kind": "changed",
                    "section": "Journey",
                    "label": "Results workflow",
                    "before": ja["results_workflow_id"] or "None",
                    "after": jb["results_workflow_id"] or "None",
                }
            )
    for k, s in enumerate(b["journey"]["stages"]):
        o = next((x for x in (a or {}).get("journey", {}).get("stages", []) if x["stage_key"] == s["stage_key"]), None)
        if o is None:
            if a:
                rows.append(
                    {
                        "kind": "added",
                        "section": "Journey",
                        "label": f"{k + 1}. {s['name']}",
                        "after": f"{s['type']} · {role(s.get('conducted_by'))}",
                    }
                )
            continue
        sec = f"Stage · {s['name']}"
        if o["name"] != s["name"]:
            rows.append({"kind": "changed", "section": sec, "label": "Name", "before": o["name"], "after": s["name"]})
        da = _stage_desc(o, role, tname, trig)
        for n, (label, v) in enumerate(_stage_desc(s, role, tname, trig)):
            if v != da[n][1]:
                rows.append({"kind": "changed", "section": sec, "label": label, "before": da[n][1], "after": v})
    if a:
        sa, sb = a["journey"]["stages"], b["journey"]["stages"]
        for o in sa:
            if not any(s["stage_key"] == o["stage_key"] for s in sb):
                rows.append({"kind": "removed", "section": "Journey", "label": o["name"], "before": o["type"]})
        if len(sa) == len(sb) and [s["stage_key"] for s in sa] != [s["stage_key"] for s in sb]:
            rows.append(
                {
                    "kind": "changed",
                    "section": "Journey",
                    "label": "Stage order",
                    "before": " → ".join(s["name"] for s in sa),
                    "after": " → ".join(s["name"] for s in sb),
                }
            )
    return rows


def sequence_diff(a: dict[str, Any] | None, b: dict[str, Any] | None, tnames: dict[str, str]) -> list[dict[str, Any]]:
    if not a or not b:
        return []

    def dl(x: dict[str, Any]) -> str:
        return f"Day {x['start_day']} · #{x['order'] + 1}" + (
            f" · {x['duration']} days" if x["duration_unit"] == "Days" else ""
        )

    rows = []
    for i in b["items"]:
        o = next((x for x in a["items"] if x["training_id"] == i["training_id"]), None)
        if o is not None and dl(o) != dl(i):
            rows.append(
                {
                    "kind": "changed",
                    "section": "Schedule",
                    "label": tnames.get(i["training_id"], i["training_id"]),
                    "before": dl(o),
                    "after": dl(i),
                }
            )
    return rows


# ---------------------------------------------------------------- gates
@dataclass
class Waiting:
    """Where one person waits: the pass to give (`pass_key`) and the role that gives it."""

    stage_index: int
    pass_key: str
    title: str
    decider: str
    move: bool


def stage_trainings_done(
    e: str, stage: dict[str, Any], mandatory: set[str], done: set[tuple[str, str]], in_batch: set[tuple[str, str]]
) -> bool:
    """Every compulsory training of the stage is passed; someone still in an open batch of it is not done (WF-19)."""
    return all((e, t) in done and (e, t) not in in_batch for t in stage["training_ids"] if t in mandatory)


def move_key(stage_key: str, step: int) -> str:
    return f"{stage_key}#move{step}"


def waiting_at(
    e: str,
    stages: list[dict[str, Any]],
    mandatory: set[str],
    done: set[tuple[str, str]],
    in_batch: set[tuple[str, str]],
    passes: set[tuple[str, str]],
    move_roles: list[str],
) -> Waiting | None:
    """The gate (or move-on step) a person waits at now, or None (in training, or the journey is complete)."""
    for k, s in enumerate(stages):
        last = k == len(stages) - 1
        if is_gate(s):
            if (e, s["stage_key"]) in passes:
                continue
            return Waiting(k, s["stage_key"], s["name"], str(s.get("decided_by") or ""), False)
        if not stage_trainings_done(e, s, mandatory, done, in_batch):
            return None
        if last:
            return None  # the journey's last stage needs no move approval
        left = next((n for n in range(len(move_roles)) if (e, move_key(s["stage_key"], n)) not in passes), -1)
        if left < 0:
            continue
        return Waiting(k, move_key(s["stage_key"], left), f"{s['name']} done · move on", move_roles[left], True)
    return None
