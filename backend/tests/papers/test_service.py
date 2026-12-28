"""Papers service rules on PostgreSQL (papers.ts): start, copy, edit, discard, restore, submit, approve, overview."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.modules.approvals import service as approvals
from app.modules.papers import service as svc
from app.modules.papers import versioning
from app.modules.papers.common import Actor, ServiceError
from app.modules.papers.models import Paper, PaperQuestion, PaperVersion
from app.modules.papers.schemas import PaperContent
from tests.papers.dbutil import World, _training, holder, link_template, use_steps


def author(w: World, *roles: str) -> Actor:
    return Actor(w.plant, w.user, frozenset(roles or ("central",)))


def question(key: str, sub: str | None = "Torque", **kw: Any) -> dict[str, Any]:
    q: dict[str, Any] = {
        "question_key": key,
        "type": "single",
        "text": f"{key}?",
        "options": ["90 Nm", "110 Nm"],
        "correct": [1],
        "marks": 2,
        "subtopic": sub,
    }
    q.update(kw)
    return q


def content(*qs: dict[str, Any], **kw: Any) -> PaperContent:
    return PaperContent.model_validate({"questions": list(qs), "overall_pass": 60, **kw})


def good() -> PaperContent:
    return content(
        question("q1"),
        question("q2", "Clamp"),
        question("q3", "Safety", custom_note="kept"),
        settings={"attempt": "Written", "shuffle": True, "out_lang": "Hinglish", "font": "big"},
    )


def start(db: Session, w: World, **kw: Any) -> Paper:
    return svc.start_paper(db, author(w), shop_id=w.shop, variant="first", training_id=w.training, **kw)


def refuses(code: str, fn: Any, *args: Any, **kw: Any) -> ServiceError:
    with pytest.raises(ServiceError) as err:
        fn(*args, **kw)
    assert err.value.code == code, err.value.detail
    return err.value


# ---------------------------------------------------------------- start
def test_blank_paper_for_a_training(db: Session, world: World) -> None:
    p = start(db, world)
    doc = svc.to_document(db, p, author(world))
    assert p.paper_key == "PA-AS1#TR-022##first"
    assert (doc["meta"]["state"], doc["live"], doc["draft"]["overall_pass"]) == ("new", None, 60.0)
    assert doc["draft"]["settings"]["attempt"] == "Written"


def test_station_checklist_for_ojt(db: Session, world: World) -> None:
    p = svc.start_paper(
        db, author(world), shop_id=world.shop, variant="first", training_id=world.ojt_training, station_code="24R"
    )
    assert p.paper_key == "PA-AS1#TR-031#24R#first" and p.station_id == world.station
    assert p.draft is not None
    assert (p.draft["checklist"], p.draft["overall_pass"], p.draft["settings"]["attempt"]) == (
        {"station_code": "24R", "wis_rev": 4, "steps": []},
        80.0,
        "Trainer",
    )


def test_refresher_variant_is_its_own_paper(db: Session, world: World) -> None:
    a = start(db, world)
    b = svc.start_paper(db, author(world), shop_id=world.shop, variant="refresher", training_id=world.training)
    assert a.id != b.id and b.paper_key.endswith("#refresher")


def test_start_checks_shop_and_station(db: Session, world: World) -> None:
    refuses(
        "validation-failed",
        svc.start_paper,
        db,
        author(world),
        shop_id=world.shop2,
        variant="first",
        training_id=world.training,
    )
    refuses("not-found", start, db, world, station_code="99X")


def test_copy_gets_fresh_keys(db: Session, world: World) -> None:
    src = start(db, world)
    db.refresh(src)
    svc.save_draft(db, author(world), src.id, good(), versioning.etag(src))
    svc.submit_papers(db, author(world), [src.id], "")
    other = svc.start_paper(
        db,
        author(world),
        shop_id=world.shop,
        variant="refresher",
        training_id=world.training,
        copy_from_paper_id=src.id,
    )
    assert other.draft is not None
    keys = [q["question_key"] for q in other.draft["questions"]]
    assert len(keys) == 3 and not {"q1", "q2", "q3"} & set(keys)
    assert other.draft["copied_from"] == src.paper_key


# ---------------------------------------------------------------- edit, etag, lock
def test_save_needs_the_current_etag(db: Session, world: World) -> None:
    p = start(db, world)
    tag = versioning.etag(p)
    svc.save_draft(db, author(world), p.id, good(), tag)
    refuses("etag-mismatch", svc.save_draft, db, author(world), p.id, good(), tag)


def test_edit_back_to_live_drops_the_draft(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    svc.submit_papers(db, author(world), [p.id], "first")
    changed = good().model_copy(update={"overall_pass": 70})
    svc.save_draft(db, author(world), p.id, changed, versioning.etag(p))
    assert versioning.doc_state(p) == "draft"
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    assert (p.draft, versioning.doc_state(p)) == (None, "live")


def test_discard_new_paper_removes_it(db: Session, world: World) -> None:
    p = start(db, world)
    svc.discard_draft(db, author(world), p.id, versioning.etag(p))
    refuses("not-found", svc.get_paper, db, world.plant, p.id)


def test_discard_keeps_live(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    svc.submit_papers(db, author(world), [p.id], "")
    svc.save_draft(db, author(world), p.id, content(question("q9")), versioning.etag(p))
    svc.discard_draft(db, author(world), p.id, versioning.etag(p))
    assert (p.draft, p.version) == (None, 1)


# ---------------------------------------------------------------- submit, versions, round trip
def test_blocking_issue_stops_submit(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, content(question("q1", None)), versioning.etag(p))
    err = refuses("validation-failed", svc.submit_papers, db, author(world), [p.id], "")
    assert "pick its sub-topic" in err.detail


def test_paper_going_live_closes_its_paper_request_rf16e(db: Session, world: World) -> None:
    """W2-8 (W2-3 hand-off): the inbox's open "write this paper" ask closes when the paper goes live."""
    from app.modules.inbox import service as inbox

    asked = inbox.request_paper(db, world.plant, world.user, world.shop, world.training, "first", None, None)
    assert asked["status"] == "open"
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    assert svc.submit_papers(db, author(world), [p.id], "First release")["status"] == "done"
    closed = db.execute(text("SELECT closed_at FROM notice WHERE id = :i"), {"i": asked["id"]}).scalar()
    assert closed is not None


def test_no_workflow_goes_live_at_once_and_round_trips(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    sent = svc.normalize(good())
    out = svc.submit_papers(db, author(world), [p.id], "First release")
    assert (out["status"], out["resource_id"]) == ("done", p.id)  # logged as an auto-approved request
    assert (p.version, p.draft, versioning.doc_state(p)) == (1, None, "live")
    assert svc.live_content(db, p) == sent  # extra question field and extra setting kept
    rows = db.scalars(select(PaperQuestion).join(PaperVersion).where(PaperVersion.paper_id == p.id)).all()
    assert [r.question_key for r in sorted(rows, key=lambda r: r.seq)] == ["q1", "q2", "q3"]
    versions, page = svc.list_versions(db, world.plant, p.id, None, 50)
    assert ([v["version"] for v in versions], versions[0]["by"], versions[0]["note"], page["has_more"]) == (
        [1],
        "Ravi Singh",
        "First release",
        False,
    )


def test_restore_an_old_version(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    svc.submit_papers(db, author(world), [p.id], "")
    svc.save_draft(db, author(world), p.id, content(question("q9")), versioning.etag(p))
    svc.submit_papers(db, author(world), [p.id], "")
    svc.restore_version(db, author(world), p.id, 1)
    assert p.draft == svc.normalize(good())
    refuses("not-found", svc.restore_version, db, author(world), p.id, 7)


def test_okng_paper_needs_no_marks(db: Session, world: World) -> None:
    p = svc.start_paper(db, author(world), shop_id=world.shop, variant="first", training_id=world.okng_training)
    sheet = content(question("p1", None, type="okng", marks=0, options=[], correct=[]))
    svc.save_draft(db, author(world), p.id, sheet, versioning.etag(p))
    assert svc.submit_papers(db, author(world), [p.id], "")["status"] == "done"


def test_papers_of_one_request_share_a_shop(db: Session, world: World) -> None:
    head = world.extra["head"]
    t2 = _training(db, {"plant": world.plant, "head": head}, world.shop2, "TR-022", subs=("Torque",))
    a = start(db, world)
    b = svc.start_paper(db, author(world), shop_id=world.shop2, variant="first", training_id=t2)
    refuses("validation-failed", svc.submit_papers, db, author(world), [a.id, b.id], "")


def test_workflow_makes_it_pending_and_locks_editing(
    db: Session, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    use_steps(monkeypatch, "paper", "tm")
    link_template(db, world, world.training)
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    out = svc.submit_papers(db, author(world), [p.id], "please")
    assert out["status"] == "pending" and p.request_id == out["approval_request_id"]
    req = db.execute(text("SELECT kind, status, note FROM approval_request WHERE id = :r"), {"r": p.request_id}).one()
    part = db.execute(text("SELECT doc_key, label FROM approval_part WHERE request_id = :r"), {"r": p.request_id}).one()
    roles = (
        db.execute(
            text("SELECT r.code FROM approval_step s JOIN role r ON r.id = s.role_id WHERE s.request_id = :r"),
            {"r": p.request_id},
        )
        .scalars()
        .all()
    )
    assert (req.kind, req.status, req.note, part.doc_key, part.label, roles) == (
        "paper",
        "pending",
        "please",
        str(p.id),
        "Paper · TR-022 name",
        ["tm"],
    )
    assert versioning.doc_state(p) == "review"
    refuses("document-locked", svc.save_draft, db, author(world), p.id, good(), versioning.etag(p))
    refuses("document-locked", start, db, world)
    tm = holder(db, world, "tm")
    approvals.approve(db, world.plant, p.request_id, approvals.Actor(tm, "TM user"), None)
    assert (p.version, versioning.doc_state(p)) == (1, "live")
    assert p.request_id is None


def test_send_back_and_withdraw(db: Session, world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    use_steps(monkeypatch, "paper", "tm")
    link_template(db, world, world.training)
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    rid = svc.submit_papers(db, author(world), [p.id], "")["approval_request_id"]
    tm = holder(db, world, "tm")
    approvals.send_back(db, world.plant, rid, approvals.Actor(tm, "TM user"), "fix Q2")
    assert (versioning.doc_state(p), p.sent_back_note, p.sent_back_by) == ("changes", "fix Q2", tm)
    rid2 = svc.submit_papers(db, author(world), [p.id], "")["approval_request_id"]
    assert p.sent_back_at is None and p.request_id == rid2
    approvals.withdraw(db, world.plant, rid2, approvals.Actor(world.user, "Ravi Singh"))
    assert versioning.doc_state(p) == "new"


def test_papers_ride_along_with_a_pathway_request(db: Session, world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    use_steps(monkeypatch, "paper", "tm")
    link_template(db, world, world.training)
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    provider = approvals.part_provider("paper")
    assert provider is not None
    parts, diff, chain = provider.bundle(db, world.plant, [p.id])
    assert ([x.document_id for x in parts], diff[0]["label"], [c.role_code for c in chain or []]) == (
        [p.id],
        "New paper",
        ["tm"],
    )
    view = approvals.preview(db, world.plant, approvals.Actor(world.user, "Ravi"), "paper", [], [p.id])
    assert (view["blocking_issues"], view["steps"]) == ([], [{"role_code": "tm", "action": "Approve"}])


def test_preview_lists_blocking_issues(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, content(question("q1", None)), versioning.etag(p))
    view = approvals.preview(db, world.plant, approvals.Actor(world.user, "Ravi"), "paper", [p.id], [])
    assert view["blocking_issues"] == ["PA-AS1#TR-022##first: Q1: pick its sub-topic"]


def test_paper_diff_rows() -> None:
    old = svc.normalize(content(question("q1"), question("q2", "Clamp")))
    new = svc.normalize(
        content(
            question("q1", text="Torque now?", marks=3), question("q3"), settings={"attempt": "Trainer"}
        ).model_copy(update={"overall_pass": 70})
    )
    rows = {(r["kind"], r["label"]) for r in svc.paper_diff(old, new)}
    assert rows == {
        ("changed", "Q1 text"),
        ("changed", "Q1 marks"),
        ("added", "Q2 · q3?"),
        ("removed", "Q1 · q2?"),
        ("changed", "Overall pass"),
        ("changed", "Answered by"),
    }
    assert svc.paper_diff(None, old)[0]["after"] == "2 questions"
    assert svc.paper_diff(old, None) == []


# ---------------------------------------------------------------- answer key and lists
def test_answer_key_hidden_from_trainee_roles(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, good(), versioning.etag(p))
    seen = svc.to_document(db, p, Actor(world.plant, None, frozenset({"self"})))["draft"]["questions"][0]
    assert "correct" not in seen and "okng" not in seen and "answer_key" not in seen
    assert svc.to_document(db, p, author(world, "ct"))["draft"]["questions"][0]["correct"] == [1]
    rows, _ = svc.list_papers(db, Actor(world.plant, None, frozenset({"self"})))
    assert "correct" not in rows[0]["draft"]["questions"][0]


def test_list_filters_and_mine(db: Session, world: World) -> None:
    a = start(db, world)
    svc.start_paper(
        db, author(world), shop_id=world.shop, variant="first", training_id=world.ojt_training, station_code="24R"
    )
    svc.save_draft(db, author(world), a.id, good(), versioning.etag(a))
    svc.submit_papers(db, author(world), [a.id], "")
    live, _ = svc.list_papers(db, author(world), state="live")
    assert [d["paper_key"] for d in live] == ["PA-AS1#TR-022##first"]
    by_station, _ = svc.list_papers(db, author(world), station_code="24R")
    assert [d["station_code"] for d in by_station] == ["24R"]
    mine, _ = svc.list_papers(db, author(world, "ct"), mine=True)
    assert [d["paper_key"] for d in mine] == ["PA-AS1#TR-022##first"]
    page1, meta = svc.list_papers(db, author(world), limit=1)
    page2, meta2 = svc.list_papers(db, author(world), limit=1, cursor=meta["next_cursor"])
    assert meta["has_more"] and not meta2["has_more"] and page1[0]["id"] != page2[0]["id"]


def test_bad_cursor(db: Session, world: World) -> None:
    refuses("bad-request", svc.list_papers, db, author(world), cursor="not-a-cursor!")


# ---------------------------------------------------------------- overview
def test_overview_lists_needed_papers(db: Session, world: World) -> None:
    rows, _ = svc.overview(db, author(world), shop_id=world.shop, mine=False, assessments=False, cursor=None, limit=50)
    got = {(r["paper_key"], r["status"], r["owner_cap"]) for r in rows}
    assert got == {
        ("PA-AS1#TR-022##first", "missing", "paper.classroom"),
        ("PA-AS1#TR-050##first", "missing", "paper.classroom"),
        ("PA-AS1#TR-031#24R#first", "missing", "paper.ojt"),
    }
    mine, _ = svc.overview(
        db, author(world, "ct"), shop_id=world.shop, mine=True, assessments=False, cursor=None, limit=50
    )
    assert {r["paper_key"] for r in mine} == {"PA-AS1#TR-022##first", "PA-AS1#TR-050##first"}


def test_overview_copy_ready_and_wis_changed(db: Session, world: World) -> None:
    t2 = _training(db, {"plant": world.plant, "head": world.extra["head"]}, world.shop2, "TR-022", subs=("Torque",))
    other = svc.start_paper(db, author(world), shop_id=world.shop2, variant="first", training_id=t2)
    svc.save_draft(db, author(world), other.id, content(question("x1")), versioning.etag(other))
    svc.submit_papers(db, author(world), [other.id], "")
    ojt = svc.start_paper(
        db, author(world), shop_id=world.shop, variant="first", training_id=world.ojt_training, station_code="24R"
    )
    sheet = content(checklist={"station_code": "24R", "wis_rev": 3, "steps": [{"step_key": "s1", "text": "Fit"}]})
    svc.save_draft(db, author(world), ojt.id, sheet, versioning.etag(ojt))
    svc.submit_papers(db, author(world), [ojt.id], "")
    rows, _ = svc.overview(db, author(world), shop_id=world.shop, mine=False, assessments=False, cursor=None, limit=50)
    by = {r["paper_key"]: r for r in rows}
    assert (by["PA-AS1#TR-022##first"]["status"], by["PA-AS1#TR-022##first"]["copy_from_paper_id"]) == (
        "copy",
        other.id,
    )
    assert (by["PA-AS1#TR-031#24R#first"]["status"], by["PA-AS1#TR-031#24R#first"]["questions"]) == ("wis", 1)


def test_overview_counts_blocking_issues(db: Session, world: World) -> None:
    p = start(db, world)
    svc.save_draft(db, author(world), p.id, content(question("q1", None)), versioning.etag(p))
    rows, _ = svc.overview(db, author(world), shop_id=world.shop, mine=False, assessments=False, cursor=None, limit=50)
    row = next(r for r in rows if r["paper_id"] == p.id)
    assert (row["status"], row["blocking"], row["questions"]) == ("draft", 1, 1)


def test_ids_are_plant_scoped(db: Session, world: World) -> None:
    p = start(db, world)
    refuses("not-found", svc.get_paper, db, uuid.uuid4(), p.id)
