"""Training rules (store/trainings.ts, sim-retrain RF-14, RF-18, e2e-flow MP-03). Pure: no database."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import pytest

from app.modules.trainings import service, upload
from app.modules.trainings.rules import (
    GroupName,
    Names,
    badge,
    change_kind,
    close_warning,
    default_rules,
    expiry_on,
    expiry_plan_of,
    fmt_hours,
    meets_mark,
    min_days_of,
    name_key,
    name_problems,
    next_code,
    paper_type_for_maker,
    period_label,
    refresher_draft,
    refresher_overwrites,
    refresher_updated,
    training_days,
    training_diff,
    training_issues,
)

HEAD = str(uuid.uuid4())
CAT = str(uuid.uuid4())
MAIN_ID = uuid.uuid4()


def content(**over: Any) -> dict[str, Any]:
    c = {
        "name": "Classroom Training",
        "main_head_id": HEAD,
        "format": "Classroom",
        "hours": 4,
        "subtopics": [
            {"subtopic_key": "t", "title": "Torquing", "criterion": {"type": "Score", "score": 80}},
            {"subtopic_key": "c", "title": "Clamping", "criterion": {"type": "Score", "score": 80}},
            {"subtopic_key": "s", "title": "Safety", "criterion": {"type": "Score", "score": 90}},
        ],
        "category_ids": [CAT],
        "rules": {
            "method": "Assessment",
            "criterion": {"type": "Score", "score": 60},
            "refresher": {"n": 1, "unit": "years"},
        },
        "evaluator_role_code": "ct",
        "approver_role_codes": ["sup"],
    }
    c.update(over)
    return service.normalize(c)


def test_practical_defaults_to_okng_mp03() -> None:
    assert default_rules("Practical")["method"] == "OkNg"
    assert default_rules("Practical")["criterion"] == {"type": "Score", "score": 100}
    assert default_rules("Classroom")["method"] == "Assessment"
    assert (
        service.normalize(
            {"name": "x", "main_head_id": HEAD, "format": "Drill", "subtopics": [], "rules": {"method": ""}}
        )["rules"]["method"]
        == "OkNg"
    )


def test_zero_hour_training_counts_as_one_day_rf18e() -> None:
    assert training_days(0) == 1 and training_days(8) == 1 and training_days(9) == 2
    assert min_days_of(0, None) == 1 and min_days_of(20, 1) == 1 and min_days_of(20, None) == 3
    c = content(hours=0, rules={"method": "Assessment", "criterion": {"type": "Score", "score": 0}})
    assert c["hours"] == 0.0 and c["rules"]["criterion"] == {"type": "Score", "score": 0}


def test_zero_percent_pass_needs_the_test_sat_rf18f_g() -> None:
    assert meets_mark(0, 0, sat=True)
    assert not meets_mark(0, 0, sat=False)
    assert meets_mark(70, 70) and not meets_mark(69.9, 70)


def test_expiry_only_with_a_reward_and_no_refresher_ui12() -> None:
    r = {"expiry": {"n": 12, "unit": "months"}, "reward_ids": ["l3"]}
    assert expiry_on(r)
    assert not expiry_on({**r, "reward_ids": []})
    assert not expiry_on({**r, "refresher": {"n": 1, "unit": "years"}})
    assert expiry_plan_of(r) == {"action": "retest", "deskill": {"when": "both"}}
    assert expiry_plan_of({**r, "reward_ids": []}) is None


def test_normalize_is_stable_and_okng_becomes_score() -> None:
    c = content()
    assert service.normalize(c) == c
    ok = content(rules={"method": "OkNg", "criterion": {"type": "OkNg"}})
    assert ok["rules"]["criterion"] == {"type": "Score", "score": 100}
    none = content(rules={"method": "Assessment", "criterion": {"type": "None"}})
    assert none["rules"]["criterion"] == {"type": "None", "score": 0}
    assert set(content(rules={"method": "API", "criterion": {"type": "Score"}, "junk": 1})["rules"]) == set(
        service.RULE_KEYS
    )


def test_name_rules() -> None:
    assert name_key("5 S") == name_key("5-s") == "5s"
    group = [GroupName("Torque Tool Handling", "Assembly Shop 2"), GroupName("Quality Fundamentals", "Assembly Shop 2")]
    assert name_problems(" ", [], group) == (["Give it a name"], [])
    blocking, _ = name_problems("torque tool handling", ["5S"], group)
    assert blocking == ['Use the shop-group name "Torque Tool Handling" (Assembly Shop 2)']
    blocking, _ = name_problems("5 s", ["5S"], [])
    assert blocking == ['"5S" already exists in this shop']
    _, warnings = name_problems("Quality", [], group)
    assert warnings and "Similar to" in warnings[0]


def test_training_issues() -> None:
    c = content(
        category_ids=[],
        rules={"method": "API", "criterion": {"type": "Score"}, "api": {"endpoint": " "}},
        evaluator_role_code=None,
    )
    c["subtopics"].append({"subtopic_key": "x", "title": "", "criterion": {"type": "Score", "score": 70}})
    assert training_issues(c, set(), [], []) == [
        "Choose the employee categories it applies to, or For all",
        "Choose a list section",
        "Add the API address",
        "A sub-topic has no name",
    ]
    # 30 Dec (user decision): who runs and evaluates comes from the Evaluator workflow, so a training with no
    # evaluator role is not an issue on the training form.
    assert "Choose who evaluates" not in training_issues(content(evaluator_role_code=None), set(), [], [])
    assert training_issues(content(), {HEAD}, [], []) == []
    assert training_issues(content(category_ids=[], refresher_of_id=str(MAIN_ID)), {HEAD}, [], []) == []
    assert training_issues(content(closed=True), set(), [], []) == []


def test_change_kind_and_badge() -> None:
    live = content()
    assert change_kind(None, live) == "Add"
    assert change_kind(live, {**live, "closed": True}) == "Close"
    assert change_kind(live, {**live, "hours": 5}) == "Edit"
    assert badge("review", live, {**live, "hours": 5}, 2, 0) == "Edit · in review"
    assert badge("live", live, None, 2, 1) == "v2.1"
    assert badge("live", {**live, "closed": True}, None, 2, 0) == "Closed"
    assert badge("new", None, None, 0, 0) == "Not created"


def test_training_diff_rows() -> None:
    names = Names(heads={HEAD: "Common Mandatory"}, categories={CAT: "FTE"}, roles={"ct": "Classroom trainer"})
    live = content()
    assert training_diff(None, live, names) == [
        {"kind": "added", "section": "Classroom Training", "label": "Add", "after": "4 h · 3 sub-topics · for FTE"}
    ]
    assert training_diff(live, {**live, "closed": True}, names)[0]["label"] == "Close"
    changed = {**live, "rules": {**live["rules"], "criterion": {"type": "Score", "score": 75}}}
    rows = training_diff(live, changed, names)
    assert [(r["label"], r["before"], r["after"]) for r in rows] == [("Passing criteria", "Score ≥ 60%", "Score ≥ 75%")]
    assert training_diff(live, live, names) == []


def test_labels() -> None:
    assert fmt_hours(0) == "0 h" and fmt_hours(0.5) == "30 min" and fmt_hours(1.5) == "1.5 h"
    assert period_label({"n": 1, "unit": "years"}) == "Every 1 year" and period_label(None) == "None"


def test_refresher_draft_rf14a_b() -> None:
    m = content(
        rules={
            "method": "Assessment",
            "criterion": {"type": "Score", "score": 60},
            "refresher": {"n": 1, "unit": "years"},
            "expiry": {"n": 1, "unit": "years"},
        }
    )
    r = service.normalize(refresher_draft(m, MAIN_ID, "TR-022"))
    assert (r["name"], r["refresher_of_id"], r["category_ids"]) == ("Classroom Training Refresher", str(MAIN_ID), [])
    assert r["rules"]["refresher"] is None and r["rules"]["expiry"] is None
    assert [s["title"] for s in r["subtopics"]] == ["Torquing", "Clamping", "Safety"]
    assert {s["subtopic_key"] for s in r["subtopics"]}.isdisjoint({"t", "c", "s"})


def test_refresher_sync_rf18j_k_l() -> None:
    m = content()
    r = service.normalize(refresher_draft(m, MAIN_ID, "TR-022"))
    assert refresher_overwrites(m, MAIN_ID, "TR-022", r) == []  # RF-18j: same settings, nothing to update
    m2 = {**m, "hours": 6, "rules": {**m["rules"], "criterion": {"type": "Score", "score": 90}}}
    assert refresher_overwrites(m2, MAIN_ID, "TR-022", r) == ["Duration", "Rules"]  # RF-18k
    r2 = {**r, "name": "My refresher"}
    up = service.normalize(refresher_updated(m2, MAIN_ID, "TR-022", r2))
    assert up["hours"] == 6 and up["name"] == "My refresher" and up["refresher_of_id"] == str(MAIN_ID)  # RF-18l
    assert [s["subtopic_key"] for s in up["subtopics"]] == [s["subtopic_key"] for s in r["subtopics"]]
    assert refresher_overwrites(m2, MAIN_ID, "TR-022", up) == []


def test_close_warning_only_for_a_refresher_rf18h_i() -> None:
    main = content()
    ref = {**content(name="Classroom Training Refresher"), "refresher_of_id": str(MAIN_ID)}
    assert close_warning(main, None) is None
    w = close_warning(ref, main)
    assert w and "Add a new refresher training as soon as possible" in w
    assert close_warning(ref, {**main, "rules": {**main["rules"], "refresher": None}}) is None


def test_next_code() -> None:
    assert next_code("Assembly", "Assembly Shop 1", "common", False, ["AS1-01", "AS1-02", "TR-014"]) == "AS1-03"
    assert next_code("Assembly", "Assembly Shop 1", "additional", False, ["AS1-21"]) == "AS1-22"
    assert next_code("Weld", "Weld Shop", "x", True, []) == "WE1-11"


def test_paper_type_follows_the_template_maker() -> None:
    assert paper_type_for_maker("qic") == "l4" and paper_type_for_maker("mgr") is None


def test_material_checks() -> None:
    assert service.material_kind_ok("a.PDF", b"%PDF-1.7")
    assert service.material_kind_ok("a.pptx", b"PK\x03\x04xx")
    assert service.material_kind_ok("a.ppt", b"\xd0\xcf\x11\xe0")
    assert not service.material_kind_ok("a.pdf", b"PK\x03\x04")
    assert not service.material_kind_ok("a.exe", b"MZ")
    assert service.safe_name("..\\..\\evil name?.pptx") == "evil_name_.pptx"


def test_multipart_split(tmp_path: Path) -> None:
    body = (
        b'--XyZ\r\nContent-Disposition: form-data; name="note"\r\n\r\nNew slides\r\n'
        b'--XyZ\r\nContent-Disposition: form-data; name="file"; filename="s.pdf"\r\n'
        b"Content-Type: application/pdf\r\n\r\n%PDF-1.7 data\r\n"
        b"--XyZ--\r\n"
    )
    src = tmp_path / "in.part"
    src.write_bytes(body)
    parts = upload.split_multipart(src, upload.boundary_of('multipart/form-data; boundary="XyZ"'))
    assert [(p.name, p.filename) for p in parts] == [("note", None), ("file", "s.pdf")]
    dst = tmp_path / "out" / "s.pdf"
    upload.copy_part(src, parts[1], dst)
    assert dst.read_bytes() == b"%PDF-1.7 data"
    assert upload.read_part(src, parts[0]) == b"New slides"
    with pytest.raises(Exception, match="multipart"):
        upload.boundary_of("application/json")
