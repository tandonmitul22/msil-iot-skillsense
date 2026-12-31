"""Exam session flow against PostgreSQL (docs/api/exam-flow.md), service level and one HTTP pass."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.batches import service as bsvc
from app.modules.exam import service as esvc
from app.modules.exam.models import Attempt
from tests.batches.dbkit import TEST_SECRET, World, new_batch, seed, token


def _open(
    db: Session, w: World, names: tuple[str, ...] = ("asha", "bhanu"), mode: str = "devices", limit: int | None = 30
) -> tuple[uuid.UUID, dict[str, Any]]:
    bid = uuid.UUID(new_batch(db, w, names)["id"])
    bsvc.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    es = esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, mode, limit)
    if mode in ("devices", "desk"):
        _ready(db, w, uuid.UUID(es["id"]), names)
    return bid, es


def _ready(db: Session, w: World, sid: uuid.UUID, names: tuple[str, ...]) -> None:
    """Issue 42: the evaluator marks `names` present and starts the test."""
    esvc.set_attendance(db, w.staff("ct"), w.plant, sid, [w.people[n] for n in names])
    esvc.start_session(db, w.staff("ct"), w.plant, sid)


def _save(
    db: Session,
    w: World,
    name: str,
    sid: uuid.UUID,
    aid: uuid.UUID,
    q: str,
    body: dict[str, Any],
    key: str | None = None,
    **kw: Any,
) -> tuple[int, dict[str, Any], bool]:
    path = f"/api/v1/plants/{w.plant}/exam-sessions/{sid}/attempts/{aid}/answers/{q}"
    return esvc.save_answer(db, w.trainee(name), w.plant, sid, aid, q, body, key or str(uuid.uuid4()), path, **kw)


def test_open_pins_paper_and_status(db: Session) -> None:
    w = seed(db)
    bid, es = _open(db, w)
    assert es["status"] == "open" and es["context"]["phase"] == "test" and es["limit_min"] == 30
    assert es["paper"]["version"] == 3 and es["join_url"]
    b = bsvc.get_batch(db, w.staff("ct"), w.plant, bid)
    assert b["status"] == "test_open" and b["paper"]["version"] == 3 and b["open_session_id"] == es["id"]
    with pytest.raises(ProblemError) as e:
        esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", 30)
    assert e.value.status == 409


def test_rf16_paper_missing_and_topics_not_taught(db: Session) -> None:
    w = seed(db, with_paper=False)
    bid = uuid.UUID(new_batch(db, w, ("asha",))["id"])
    with pytest.raises(ProblemError) as e:
        esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", 10)
    assert e.value.code == "paper-missing"
    w2 = seed(db)
    bid2 = uuid.UUID(new_batch(db, w2, ("asha",))["id"])
    with pytest.raises(ProblemError) as e:
        esvc.open_batch_session(db, w2.staff("ct"), w2.plant, bid2, "devices", 10)
    assert e.value.code == "topics-not-taught"


def test_start_resume_no_answer_key_and_members_only(db: Session) -> None:
    w = seed(db)
    _, es = _open(db, w)
    sid = uuid.UUID(es["id"])
    first = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    assert first.created and first.body["status"] == "answering"
    assert len(first.body["questions"]) == 6 and all(
        "correct" not in q and "okng" not in q for q in first.body["questions"]
    )
    assert first.body["remaining_seconds"] == 30 * 60
    again = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    assert not again.created and again.body["id"] == first.body["id"]
    with pytest.raises(ProblemError) as e:
        esvc.start_attempt(db, w.trainee("chetan"), w.plant, sid, None)  # not in the batch
    assert e.value.status == 403
    with pytest.raises(ProblemError):
        esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, w.people["bhanu"])  # someone else's attempt


def test_one_open_attempt_per_person_is_a_database_rule(db: Session) -> None:
    w = seed(db)
    _, es = _open(db, w)
    sid = uuid.UUID(es["id"])
    a = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    row = db.get(Attempt, uuid.UUID(a.body["id"]))
    assert row is not None
    with pytest.raises(IntegrityError), db.begin_nested():
        db.add(
            Attempt(
                id=uuid.uuid4(),
                plant_id=w.plant,
                batch_id=row.batch_id,
                session_id=sid,
                phase="post",
                employee_id=row.employee_id,
                status="Answering",
            )
        )
        db.flush()


def test_save_idempotent_and_client_seq_order(db: Session) -> None:
    w = seed(db)
    _, es = _open(db, w)
    sid = uuid.UUID(es["id"])
    aid = uuid.UUID(esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None).body["id"])
    key = str(uuid.uuid4())
    code, out, replayed = _save(db, w, "asha", sid, aid, "t1", {"choice": [1], "client_seq": 2}, key)
    assert code == 200 and out["applied"] and not replayed
    code2, out2, replayed2 = _save(db, w, "asha", sid, aid, "t1", {"choice": [1], "client_seq": 2}, key)
    assert replayed2 and out2 == out
    with pytest.raises(ProblemError) as e:
        _save(db, w, "asha", sid, aid, "t1", {"choice": [0], "client_seq": 3}, key)
    assert e.value.code == "idempotency-key-reuse"
    _, old, _ = _save(db, w, "asha", sid, aid, "t1", {"choice": [0], "client_seq": 1})
    assert old["applied"] is False
    att = esvc.get_attempt(db, w.trainee("asha"), w.plant, sid, aid)
    assert [(a["question_key"], a["choice"], a["client_seq"]) for a in att["answers"]] == [("t1", [1], 2)]
    with pytest.raises(ProblemError) as e:
        _save(db, w, "asha", sid, aid, "t1", {"okng": "OK", "client_seq": 9})
    assert e.value.status == 422
    with pytest.raises(ProblemError) as e:
        _save(db, w, "asha", sid, aid, "nope", {"choice": [0], "client_seq": 9})
    assert e.value.status == 404
    with pytest.raises(ProblemError) as e:
        esvc.save_answer(db, w.trainee("asha"), w.plant, sid, aid, "t1", {"client_seq": 1}, None, "/x")
    assert e.value.code == "idempotency-key-missing"


def test_server_clock_grace_then_time_up_and_sweeper(db: Session) -> None:
    w = seed(db)
    _, es = _open(db, w, limit=1)
    sid = uuid.UUID(es["id"])
    a = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    aid = uuid.UUID(a.body["id"])
    row = db.get(Attempt, aid)
    assert row is not None and row.deadline_at is not None
    dl = row.deadline_at
    _, ok, _ = _save(db, w, "asha", sid, aid, "t1", {"choice": [1], "client_seq": 1}, now=dl + timedelta(seconds=20))
    assert ok["applied"] and ok["remaining_seconds"] == 0
    with pytest.raises(ProblemError) as e:
        _save(db, w, "asha", sid, aid, "c1", {"choice": [0], "client_seq": 2}, now=dl + timedelta(seconds=31))
    assert e.value.code == "attempt-time-up"
    assert esvc.sweep_deadlines(db, now=dl + timedelta(seconds=29)) == 0
    assert esvc.sweep_deadlines(db, now=dl + timedelta(seconds=31)) == 1
    db.refresh(row)
    assert row.status == "Submitted" and row.submit_reason == "time_up"


def test_submit_scores_close_and_marks(db: Session) -> None:
    w = seed(db)
    bid, es = _open(db, w)
    sid = uuid.UUID(es["id"])
    aid = uuid.UUID(esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None).body["id"])
    bhanu = uuid.UUID(esvc.start_attempt(db, w.staff("ct"), w.plant, sid, w.people["bhanu"]).body["id"])  # desk start
    answers: dict[str, dict[str, Any]] = {
        "t1": {"choice": [1]},
        "t2": {"okng": "NG"},
        "c1": {"choice": [0]},
        "c2": {"choice": [0, 2]},
        "s1": {"choice": [2]},
        "s2": {"text": "Wear gloves"},
    }
    for i, (q, body) in enumerate(answers.items()):
        _save(db, w, "asha", sid, aid, q, {**body, "client_seq": i})
    path = f"/api/v1/plants/{w.plant}/exam-sessions/{sid}/attempts/{aid}/submit"
    key = str(uuid.uuid4())
    _, rec, _ = esvc.submit_attempt(db, w.trainee("asha"), w.plant, sid, aid, "time_up", key, path)
    assert rec["submit_reason"] == "user" and rec["answered"] == 6 and rec["total"] == 6  # server clock says not yet
    _, rec2, rep = esvc.submit_attempt(db, w.trainee("asha"), w.plant, sid, aid, "time_up", key, path)
    assert rep and rec2 == rec
    with pytest.raises(ProblemError) as e:
        _save(db, w, "asha", sid, aid, "t1", {"choice": [0], "client_seq": 99})
    assert e.value.code == "attempt-submitted"
    with pytest.raises(ProblemError) as e:
        esvc.attempt_result(db, w.trainee("asha"), w.plant, sid, aid)  # not final yet for the trainee
    assert e.value.status == 403
    res = esvc.attempt_result(db, w.staff("ct"), w.plant, sid, aid)
    assert res["pending_marks"] == 1 and res["pass"] is None
    closed = esvc.close_session(db, w.staff("ct"), w.plant, sid)
    assert closed["status"] == "closed"
    b_row = db.get(Attempt, bhanu)
    assert b_row is not None and b_row.submit_reason == "session_closed"
    assert bsvc.get_batch(db, w.staff("ct"), w.plant, bid)["status"] == "scoring"
    res = esvc.set_marks(db, w.staff("ct"), w.plant, sid, aid, "s2", 2)
    assert res["pending_marks"] == 0 and res["pct"] == 100 and res["pass"] is True
    res = esvc.set_marks(db, w.staff("ct"), w.plant, sid, aid, "t1", 0)  # override an objective answer
    assert res["pct"] == 86  # 6 of 7 marks
    member = next(
        m
        for m in bsvc.get_batch(db, w.staff("ct"), w.plant, bid)["members"]
        if m["employee_id"] == str(w.people["asha"])
    )
    assert member["edited"] is True
    res = esvc.set_marks(db, w.staff("ct"), w.plant, sid, aid, "t1", None)  # back to the app's marks
    assert res["pct"] == 100
    out = bsvc.send_results(db, w.staff("ct"), w.plant, bid)
    assert out["status"] == "done"
    attend = {s["employee_id"]: s["absent"] for s in out["taken"][0]["scores"]}
    assert attend[str(w.people["asha"])] is False and attend[str(w.people["bhanu"])] is False


def test_pre_test_objective_only_and_attendance_columns(db: Session) -> None:
    w = seed(db, test_plan="prepost")
    bid = uuid.UUID(new_batch(db, w, ("asha", "bhanu"))["id"])
    es = esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", 10)  # no teaching needed before it
    assert es["context"]["phase"] == "pre"
    sid = uuid.UUID(es["id"])
    _ready(db, w, sid, ("asha",))
    a = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    assert [q["type"] for q in a.body["questions"]].count("subjective") == 0 and len(a.body["questions"]) == 5
    esvc.close_session(db, w.staff("ct"), w.plant, sid)
    b = bsvc.get_batch(db, w.staff("ct"), w.plant, bid)
    assert b["status"] == "training"
    # Post-test: Bhanu missed the pre-test but sits the test (no conflict); Asha's pre attempt does not block hers.
    bsvc.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    es2 = esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", 10)
    sid2 = uuid.UUID(es2["id"])
    assert es2["context"]["phase"] == "test"
    _ready(db, w, sid2, ("asha", "bhanu"))
    for n in ("asha", "bhanu"):
        assert esvc.start_attempt(db, w.trainee(n), w.plant, sid2, None).created
    esvc.close_session(db, w.staff("ct"), w.plant, sid2)
    ld = bsvc.load(db, bsvc.get_batch_row(db, w.plant, bid))
    from app.modules.batches import rules as rl

    cols = rl.attendance_of(ld.state, ld.t)
    assert [c.name for c in cols] == ["Pre-test", "Final test"]
    assert cols[0].present == {str(w.people["asha"])}
    assert cols[1].present == {str(w.people["asha"]), str(w.people["bhanu"])}


# ---------------------------------------------------------------- HTTP
@pytest.fixture()
def client(db: Session, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    from app.main import app

    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    get_settings.cache_clear()

    def _session() -> Iterator[Session]:
        yield db

    app.dependency_overrides[get_session] = _session
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()
        get_settings.cache_clear()


def test_http_answer_save_replay_header_and_problem_json(db: Session, client: TestClient) -> None:
    w = seed(db)
    _, es = _open(db, w)
    base = f"/api/v1/plants/{w.plant}/exam-sessions/{es['id']}/attempts"
    h = {"Authorization": f"Bearer {token(w.trainee('asha'))}"}
    r = client.post(base, headers=h, json={})
    assert r.status_code == 201, r.text
    assert "correct" not in r.text
    aid = r.json()["id"]
    assert client.post(base, headers=h, json={}).status_code == 200  # resume
    key = {"Idempotency-Key": str(uuid.uuid4())}
    url = f"{base}/{aid}/answers/t1"
    r1 = client.put(url, headers=h | key, json={"choice": [1], "client_seq": 1})
    assert r1.status_code == 200 and r1.json()["applied"] is True and "Idempotent-Replayed" not in r1.headers
    r2 = client.put(url, headers=h | key, json={"choice": [1], "client_seq": 1})
    assert r2.status_code == 200 and r2.headers["Idempotent-Replayed"] == "true" and r2.json() == r1.json()
    r3 = client.put(url, headers=h, json={"choice": [1], "client_seq": 2})
    assert r3.status_code == 400 and r3.headers["content-type"].startswith("application/problem+json")
    assert r3.json()["code"] == "idempotency-key-missing"
    other = {"Authorization": f"Bearer {token(w.trainee('bhanu'))}"}
    r4 = client.get(f"{base}/{aid}", headers=other)
    assert r4.status_code == 403
    staff = {"Authorization": f"Bearer {token(w.staff('ct'))}"}
    rows = client.get(base, headers=staff).json()["data"]
    assert rows[0]["answered"] == 1 and rows[0]["total"] == 6
    jc = client.get(f"/api/v1/plants/{w.plant}/exam-sessions/{es['id']}/join-code", headers=staff)
    assert jc.status_code == 200, jc.text
    from app.modules.auth.service import verify_join_token

    assert verify_join_token(jc.json()["qr_token"], w.plant) == uuid.UUID(es["id"])
    assert client.get(f"/api/v1/plants/{w.plant}/exam-sessions/{es['id']}/join-code", headers=h).status_code == 403


# ---------------------------------------------------------------- issue 42: check-in, roll call, start, auto close
def test_checkin_roll_call_start_gate_and_auto_close(db: Session) -> None:
    w = seed(db)
    bid = uuid.UUID(new_batch(db, w, ("asha", "bhanu"))["id"])
    bsvc.set_delivered(db, w.staff("ct"), w.plant, bid, list(w.subs))
    es = esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", None)
    sid = uuid.UUID(es["id"])
    assert es["started_at"] is None and len(es["code"]) == 4
    ci = esvc.check_in(db, w.trainee("asha"), w.plant, es["code"], None, None)
    assert ci["state"] == "waiting" and ci["joined_at"]
    with pytest.raises(ProblemError) as e:
        esvc.check_in(db, w.trainee("chetan"), w.plant, es["code"], None, None)
    assert e.value.status == 403
    with pytest.raises(ProblemError) as e:
        esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    assert e.value.code == "not-present"
    with pytest.raises(ProblemError) as e:
        esvc.start_session(db, w.staff("ct"), w.plant, sid)
    assert e.value.code == "nobody-present"
    ro = esvc.set_attendance(db, w.staff("ct"), w.plant, sid, [w.people["asha"]])
    assert {r["emp_no"]: r["state"] for r in ro["rows"]}.values() and ro["counts"]["present"] == 1
    with pytest.raises(ProblemError) as e:
        esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    assert e.value.code == "not-started"
    assert esvc.start_session(db, w.staff("ct"), w.plant, sid)["started_at"]
    a = esvc.start_attempt(db, w.trainee("asha"), w.plant, sid, None)
    with pytest.raises(ProblemError) as e:
        esvc.set_attendance(db, w.staff("ct"), w.plant, sid, [])
    assert e.value.code == "has-started"
    aid = uuid.UUID(a.body["id"])
    path = f"/api/v1/plants/{w.plant}/exam-sessions/{sid}/attempts/{aid}/submit"
    _, rec, _ = esvc.submit_attempt(db, w.trainee("asha"), w.plant, sid, aid, "user", str(uuid.uuid4()), path)
    assert rec["session_closed"] is True
    b = bsvc.get_batch(db, w.staff("ct"), w.plant, bid)
    assert b["status"] == "scoring"
    m = {x["employee_id"]: x for x in b["members"]}
    asha, bhanu = m[str(w.people["asha"])], m[str(w.people["bhanu"])]
    assert asha["attempt_status"] == "submitted" and asha["test_state"] in ("scored", "to_mark")
    assert asha["auto_score"] is not None and bhanu["test_state"] == "absent"
    with pytest.raises(ProblemError) as e:
        bsvc.set_manual_score(db, w.staff("ct"), w.plant, bid, w.people["asha"], "test", -1)
    assert e.value.code == "attempt-submitted"


def test_no_evaluation_training_has_no_test(db: Session) -> None:
    w = seed(db, crit="None", with_paper=False)
    bid = uuid.UUID(new_batch(db, w, ("asha",))["id"])
    with pytest.raises(ProblemError) as e:
        esvc.open_batch_session(db, w.staff("ct"), w.plant, bid, "devices", None)
    assert e.value.code == "no-evaluation"
