"""Assessments service rules on PostgreSQL (assessments.ts): set-up, publish, runs, scores, approvals, sittings."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.modules.approvals import service as approvals
from app.modules.assessments import service as svc
from app.modules.assessments.models import Assessment, AssessmentRun
from app.modules.assessments.schemas import AssessmentContent, Entry
from app.modules.papers import service as papers
from app.modules.papers.common import Actor, ServiceError
from app.modules.papers.schemas import PaperContent
from app.modules.papers.versioning import doc_state, etag
from tests.papers.dbutil import World, holder, use_steps


def central(w: World) -> Actor:
    return Actor(w.plant, w.user, frozenset({"central"}))


def refuses(code: str, fn: Any, *args: Any, **kw: Any) -> ServiceError:
    with pytest.raises(ServiceError) as err:
        fn(*args, **kw)
    assert err.value.code == code, err.value.detail
    return err.value


def setup(
    mode: str = "marks", count: int = 3, basis: str = "overall", approvers: tuple[str, ...] = ("tm",), **kw: Any
) -> AssessmentContent:
    """Two groups: A (Torque, Fitment) 60% pass 50; B (Safety) 40% pass 70; overall 65."""
    return AssessmentContent.model_validate(
        {
            "name": "Monthly skill",
            "mode": mode,
            "freq": "Monthly",
            "count": count,
            "basis": basis,
            "overall_pass": 65,
            "subtopics": [
                {"subtopic_key": "t", "title": "Torque"},
                {"subtopic_key": "f", "title": "Fitment"},
                {"subtopic_key": "s", "title": "Safety"},
            ],
            "groups": [
                {"group_key": "A", "name": "A", "weight": 60, "pass": 50, "subtopic_keys": ["t", "f"]},
                {"group_key": "B", "name": "B", "weight": 40, "pass": 70, "subtopic_keys": ["s"]},
            ],
            "approver_role_codes": list(approvers),
            **kw,
        }
    )


def live(db: Session, w: World, content: AssessmentContent | None = None) -> Assessment:
    a = svc.create(db, central(w), w.shop, content or setup())
    assert svc.publish(db, central(w), a.id, "go")["status"] == "done"
    return a


def run_of(db: Session, w: World, a: Assessment, **kw: Any) -> AssessmentRun:
    return svc.start_run(
        db, central(w), assessment_id=a.id, employee_ids=w.employees[:3], start_on=date(2026, 1, 31), **kw
    )


GOOD = {"t": 80.0, "f": 80.0, "s": 90.0}


# ---------------------------------------------------------------- set-up documents
def test_codes_count_up_per_shop(db: Session, world: World) -> None:
    a = svc.create(db, central(world), world.shop, None)
    b = svc.create(db, central(world), world.shop, None)
    c = svc.create(db, central(world), world.shop2, None)
    assert (a.code, b.code, c.code) == ("AS-001", "AS-002", "AS-001")
    assert a.draft is not None and a.draft["groups"][0]["pass"] == 50 and doc_state(a) == "new"


def test_blank_setup_cannot_be_sent(db: Session, world: World) -> None:
    a = svc.create(db, central(world), world.shop, None)
    err = refuses("validation-failed", svc.publish, db, central(world), a.id, "")
    assert "Name is empty" in err.detail and "A sub-topic has no name" in err.detail


def test_publish_without_workflow_is_live_and_round_trips(db: Session, world: World) -> None:
    content = setup(category_ids=[str(world.category)], evaluator_role_code="ct", station_codes=["24R"])
    a = svc.create(db, central(world), world.shop, content)
    sent = svc.normalize({**svc.normalize(content), "code": a.code})
    svc.publish(db, central(world), a.id, "")
    assert (a.version, a.draft, doc_state(a)) == (1, None, "live")
    assert svc.live_content(db, a) == sent


def test_unknown_roles_are_refused(db: Session, world: World) -> None:
    a = svc.create(db, central(world), world.shop, setup(approvers=("nobody",)))
    refuses("validation-failed", svc.publish, db, central(world), a.id, "")


def test_okng_point_must_name_a_subtopic(db: Session, world: World) -> None:
    bad = setup(mode="okng", points=[{"point_key": "p1", "subtopic_key": "zz", "title": "x", "marks": 1}])
    a = svc.create(db, central(world), world.shop, bad)
    refuses("validation-failed", svc.publish, db, central(world), a.id, "")


def test_configuration_workflow_makes_it_pending(db: Session, world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    use_steps(monkeypatch, "configuration", "tm")
    a = svc.create(db, central(world), world.shop, setup())
    out = svc.publish(db, central(world), a.id, "")
    assert (out["status"], doc_state(a), a.request_id) == ("pending", "review", out["approval_request_id"])
    refuses("document-locked", svc.save_draft, db, central(world), a.id, setup(), etag(a))
    approvals.approve(db, world.plant, out["approval_request_id"], approvals.Actor(holder(db, world, "tm"), "TM"), None)
    assert (a.version, doc_state(a)) == (1, "live")


def test_send_back_then_withdraw(db: Session, world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    use_steps(monkeypatch, "configuration", "tm")
    a = svc.create(db, central(world), world.shop, setup())
    rid = svc.publish(db, central(world), a.id, "")["approval_request_id"]
    approvals.send_back(db, world.plant, rid, approvals.Actor(holder(db, world, "tm"), "TM"), "weights")
    assert (doc_state(a), a.sent_back_note) == ("changes", "weights")
    rid2 = svc.publish(db, central(world), a.id, "")["approval_request_id"]
    approvals.withdraw(db, world.plant, rid2, approvals.Actor(world.user, "Ravi Singh"))
    assert doc_state(a) == "new"


def test_edit_and_discard(db: Session, world: World) -> None:
    a = live(db, world)
    svc.save_draft(db, central(world), a.id, setup(count=6), etag(a))
    assert doc_state(a) == "draft"
    refuses("etag-mismatch", svc.discard_draft, db, central(world), a.id, '"stale"')
    svc.discard_draft(db, central(world), a.id, etag(a))
    assert (doc_state(a), a.deleted_at) == ("live", None)
    fresh = svc.create(db, central(world), world.shop, None)
    svc.discard_draft(db, central(world), fresh.id, etag(fresh))
    refuses("not-found", svc.get_assessment, db, world.plant, fresh.id)


def test_list_by_state(db: Session, world: World) -> None:
    live(db, world)
    svc.create(db, central(world), world.shop, None)
    rows, _ = svc.list_assessments(db, central(world), state="live")
    assert [r["code"] for r in rows] == ["AS-001"]


# ---------------------------------------------------------------- runs
def test_run_needs_a_live_version_and_known_people(db: Session, world: World) -> None:
    a = svc.create(db, central(world), world.shop, setup())
    refuses("conflict", run_of, db, world, a)
    svc.publish(db, central(world), a.id, "")
    import uuid

    refuses(
        "validation-failed",
        svc.start_run,
        db,
        central(world),
        assessment_id=a.id,
        employee_ids=[uuid.uuid4()],
        start_on=date(2026, 1, 1),
    )


def test_run_pins_version_and_dates(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a, name=" ")
    svc.save_draft(db, central(world), a.id, setup(count=12), etag(a))
    svc.publish(db, central(world), a.id, "")
    view = svc.run_view(db, r)
    assert (view["name"], view["assessment_version"], view["dates"]) == (
        "Monthly skill",
        1,
        [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31)],
    )
    assert (view["current_test"], view["test_ready"], view["employee_ids"]) == (0, False, world.employees[:3])


def test_scores_finish_and_verdicts(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    e0, e1, e2 = world.employees[:3]
    me = central(world)
    svc.set_score(db, me, r.id, e0, 0, Entry(subs=GOOD))
    svc.set_score(db, me, r.id, e1, 0, Entry(subs={"t": 0, "f": 0, "s": 0}))
    assert svc.run_view(db, r)["test_ready"] is False
    svc.finish_test(db, me, r.id, [e2])  # e2 absent in test 1
    refuses("conflict", svc.set_score, db, me, r.id, e0, 0, Entry(subs=GOOD))  # finished test, already scored
    refuses("validation-failed", svc.set_score, db, me, r.id, e0, 1, Entry(subs={"zz": 1}))
    for i in (1, 2):
        for e in (e0, e1, e2):
            svc.set_score(db, me, r.id, e, i, Entry(subs=GOOD))
        svc.finish_test(db, me, r.id, [])
    view = svc.run_view(db, r)
    finals = {f["employee_id"]: f for f in view["finals"]}
    assert view["done"] and view["current_test"] is None
    assert finals[e0]["verdict"] == "pass"
    assert (finals[e1]["verdict"], finals[e1]["why"]) == ("fail", "Average: B below its mark")  # B averages 60
    assert (finals[e2]["verdict"], finals[e2]["held"]) == ("fail", 2)  # absent counts 0 on the average


def test_earlier_test_left_can_be_sat_later(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    e0, e1, e2 = world.employees[:3]
    me = central(world)
    svc.set_score(db, me, r.id, e0, 0, Entry(subs=GOOD))
    svc.set_score(db, me, r.id, e1, 0, Entry(absent=True))
    svc.finish_test(db, me, r.id, [])  # e2 has no result: "test left"
    view = svc.run_view(db, r)
    assert view["left"] == [{"employee_id": e2, "test_index": 0}]
    svc.set_score(db, me, r.id, e2, 0, Entry(subs=GOOD))
    svc.set_score(db, me, r.id, e1, 0, Entry(subs=GOOD))  # absent may be scored later too
    assert svc.run_view(db, r)["left"] == []
    refuses("validation-failed", svc.set_score, db, me, r.id, e0, 5, Entry(subs=GOOD))


def test_reopen_only_the_current_test(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    e0 = world.employees[0]
    me = central(world)
    svc.set_score(db, me, r.id, e0, 0, Entry(subs=GOOD))
    svc.reopen_score(db, me, r.id, e0, 0)
    assert svc.run_view(db, r)["scores"] == []
    svc.set_score(db, me, r.id, e0, 0, Entry(subs=GOOD))
    svc.finish_test(db, me, r.id, [])
    refuses("conflict", svc.reopen_score, db, me, r.id, e0, 0)


def complete(db: Session, w: World, r: AssessmentRun) -> None:
    for i in range(3):
        for e in w.employees[:3]:
            svc.set_score(db, central(w), r.id, e, i, Entry(subs=GOOD))
        svc.finish_test(db, central(w), r.id, [])


def test_results_go_to_approvers_in_order(db: Session, world: World) -> None:
    a = live(db, world, setup(approvers=("sup", "tm", "sup")))
    r = run_of(db, world, a)
    refuses("tests-remaining", svc.send_results, db, central(world), r.id)
    complete(db, world, r)
    svc.send_results(db, central(world), r.id)
    steps = svc.run_view(db, r)["approvals"]
    assert [(s["role_code"], s["status"]) for s in steps] == [("sup", "pending"), ("tm", "waiting")]
    refuses("conflict", svc.send_results, db, central(world), r.id)
    refuses("batch-not-editable", svc.set_score, db, central(world), r.id, world.employees[0], 0, Entry(subs=GOOD))
    tm = Actor(world.plant, world.user, frozenset({"tm"}))
    refuses("forbidden", svc.approve_results, db, tm, r.id, "")
    svc.approve_results(db, Actor(world.plant, world.user, frozenset({"sup"})), r.id, "ok")
    assert not r.is_final
    svc.approve_results(db, tm, r.id, "")
    assert r.is_final and [s["status"] for s in svc.run_view(db, r)["approvals"]] == ["approved", "approved"]
    refuses("conflict", svc.approve_results, db, tm, r.id, "")


def test_no_approvers_means_final_at_once(db: Session, world: World) -> None:
    a = live(db, world, setup(approvers=()))
    r = run_of(db, world, a)
    complete(db, world, r)
    svc.send_results(db, central(world), r.id)
    assert r.is_final


def test_someone_left_blocks_sending(db: Session, world: World) -> None:
    a = live(db, world, setup(count=1))
    r = run_of(db, world, a)
    svc.finish_test(db, central(world), r.id, [])
    refuses("tests-remaining", svc.send_results, db, central(world), r.id)


def test_named_evaluator_without_role(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a, evaluator_id=world.user)
    me = Actor(world.plant, world.user, frozenset({"self"}))
    svc.set_score(db, me, r.id, world.employees[0], 0, Entry(subs=GOOD))
    other = Actor(world.plant, None, frozenset({"self"}))
    refuses("forbidden", svc.set_score, db, other, r.id, world.employees[0], 0, Entry(subs=GOOD))
    refuses("not-found", svc.set_score, db, me, r.id, world.employees[3], 0, Entry(subs=GOOD))


# ---------------------------------------------------------------- OK/NG sheets and sittings
def assessment_paper(db: Session, w: World, a: Assessment, questions: list[dict[str, Any]]) -> None:
    p = papers.start_paper(db, central(w), shop_id=w.shop, variant="first", assessment_id=a.id)
    content = PaperContent.model_validate({"questions": questions, "overall_pass": 60})
    papers.save_draft(db, central(w), p.id, content, etag(p))
    assert papers.submit_papers(db, central(w), [p.id], "")["status"] == "done"


def test_okng_run_copies_the_sheet_and_scores_answers(db: Session, world: World) -> None:
    okng = setup(mode="okng", count=1, basis="each")
    a = svc.create(db, central(world), world.shop, okng)
    svc.publish(db, central(world), a.id, "")
    pts = [
        {"question_key": "p1", "type": "okng", "text": "Bolt marked", "marks": 3, "subtopic": "Torque"},
        {"question_key": "p2", "type": "okng", "text": "Torque value", "marks": 1, "subtopic": "Torque"},
        {"question_key": "p3", "type": "okng", "text": "Gap even", "marks": 2, "subtopic": "Fitment"},
        {"question_key": "p4", "type": "okng", "text": "PPE on", "marks": 2, "subtopic": "Safety"},
        {"question_key": "p5", "type": "okng", "text": "No marks", "marks": 0, "subtopic": "Safety"},
    ]
    assessment_paper(db, world, a, pts)
    r = run_of(db, world, a)
    assert [p["point_key"] for p in r.points or []] == ["p1", "p2", "p3", "p4"]
    e0 = world.employees[0]
    svc.set_score(db, central(world), r.id, e0, 0, Entry(answers={"p1": "OK", "p2": "NG", "p3": "OK", "p4": "OK"}))
    entry = svc.run_view(db, r)["scores"][0]["entry"]
    assert entry["subs"] == {"t": 75, "f": 100, "s": 100}
    refuses(
        "validation-failed", svc.set_score, db, central(world), r.id, world.employees[1], 0, Entry(answers={"zz": "OK"})
    )
    refuses("conflict", svc.open_sitting, db, central(world), r.id, "devices", 30)


def test_sitting_pins_paper_and_limits_time(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    refuses("paper-missing", svc.open_sitting, db, central(world), r.id, "devices", 30)
    assessment_paper(
        db,
        world,
        a,
        [
            {
                "question_key": "q1",
                "type": "single",
                "text": "Torque?",
                "options": ["a", "b"],
                "correct": [1],
                "marks": 2,
                "subtopic": "Torque",
            }
        ],
    )
    refuses("validation-failed", svc.open_sitting, db, central(world), r.id, "fax", 30)
    sit = svc.open_sitting(db, central(world), r.id, "devices", 999)
    paper = papers.assessment_paper(db, a.id)
    assert paper is not None and (sit.limit_min, sit.paper_version_id, sit.test_index) == (
        240,
        paper.live_version_id,
        0,
    )
    refuses("conflict", svc.open_sitting, db, central(world), r.id, "desk", None)
    subs = svc.sitting_subs(db, r, [("Torque", 2, 2), ("Fitment", 0, 2)])
    assert subs == {"t": 100, "f": 0, "s": 0}
    assert svc.submit_sitting(db, r.id, world.employees[0], 0, subs) is True
    assert svc.submit_sitting(db, r.id, world.employees[0], 0, GOOD) is False  # already has a result
    svc.finish_test(db, central(world), r.id, [])
    status = db.execute(text("SELECT status FROM assessment_sitting WHERE id = :s"), {"s": sit.id}).scalar()
    assert status == "closed"
    assert svc.submit_sitting(db, r.id, world.employees[1], 0, GOOD) is True  # test left: may still submit


def test_no_time_limit(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    assessment_paper(
        db,
        world,
        a,
        [
            {
                "question_key": "q1",
                "type": "single",
                "text": "T?",
                "options": ["a", "b"],
                "correct": [0],
                "marks": 1,
                "subtopic": "Torque",
            }
        ],
    )
    assert svc.open_sitting(db, central(world), r.id, "paper", 0).limit_min is None


def test_assessment_paper_rows_in_overview(db: Session, world: World) -> None:
    a = live(db, world)
    rows, _ = papers.overview(
        db, central(world), shop_id=world.shop, mine=False, assessments=True, cursor=None, limit=50
    )
    assert [(r["assessment_id"], r["status"], r["label"]) for r in rows] == [(a.id, "missing", "Monthly skill")]


def test_list_runs_filters(db: Session, world: World) -> None:
    a = live(db, world)
    r = run_of(db, world, a)
    rows, _ = svc.list_runs(db, central(world), employee_id=world.employees[0])
    assert [x["id"] for x in rows] == [r.id]
    assert svc.list_runs(db, central(world), employee_id=world.employees[3])[0] == []
    assert [x["id"] for x in svc.list_runs(db, central(world), assessment_id=a.id, open_only=True)[0]] == [r.id]
