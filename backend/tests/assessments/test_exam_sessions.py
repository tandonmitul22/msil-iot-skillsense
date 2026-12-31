"""W2-8: an assessment run test held in the app through the exam engine (openAssessmentSession).

The assessments module opens its sitting (current test, live paper pinned); the exam engine runs the attempts;
a submitted attempt becomes the person's sub-topic score for that test.
"""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser
from app.core.errors import ProblemError
from app.modules.assessments import service as svc
from app.modules.exam import service as exam
from tests.assessments.test_service import assessment_paper, central, live, run_of
from tests.papers.dbutil import World

QUESTIONS = [
    {"question_key": "q1", "type": "single", "text": "Torque?", "options": ["a", "b"], "correct": [1], "marks": 2,
     "subtopic": "Torque"},
    {"question_key": "q2", "type": "single", "text": "Gap?", "options": ["a", "b"], "correct": [0], "marks": 2,
     "subtopic": "Fitment"},
    {"question_key": "q3", "type": "text", "text": "Why PPE?", "answer_key": "Eyes", "marks": 2, "subtopic": "Safety"},
]  # fmt: skip


def staff(w: World) -> CurrentUser:
    return CurrentUser(str(w.user), str(w.plant), frozenset({"central"}), frozenset({str(w.shop)}))


def trainee(w: World, emp: uuid.UUID) -> CurrentUser:
    return CurrentUser(str(emp), str(w.plant), frozenset({"self"}))


def _open(db: Session, w: World) -> tuple[object, dict[str, object]]:
    a = live(db, w)
    assessment_paper(db, w, a, QUESTIONS)
    r = run_of(db, w, a)
    es = exam.open_run_session(db, staff(w), w.plant, r.id, "devices", 20)
    # Issue 42: the evaluator marks everyone present and starts the test.
    sid = uuid.UUID(str(es["id"]))
    exam.set_attendance(db, staff(w), w.plant, sid, svc.members(db, svc.get_run(db, w.plant, r.id)))  # type: ignore[attr-defined]
    exam.start_session(db, staff(w), w.plant, sid)
    return r, es


def _answer(db: Session, w: World, sid: uuid.UUID, at: str, emp: uuid.UUID, key: str, body: dict[str, object]) -> None:
    exam.save_answer(
        db, trainee(w, emp), w.plant, sid, uuid.UUID(at), key, {"client_seq": 1, **body}, str(uuid.uuid4()), "/x"
    )


def test_run_session_opens_the_sitting_and_scores_on_submit(db: Session, world: World) -> None:
    r, es = _open(db, world)
    assert es["context"] == {
        "kind": "assessment_run",
        "batch_id": None,
        "run_id": str(r.id),  # type: ignore[attr-defined]
        "test_key": None,
        "test_index": 0,
        "phase": "test",
    }
    assert es["paper"] is not None and es["status"] == "open"
    run = svc.get_run(db, world.plant, r.id)  # type: ignore[attr-defined]
    assert svc.run_view(db, run)["open_session_id"] == uuid.UUID(str(es["id"]))
    sid = uuid.UUID(str(es["id"]))
    e0 = world.employees[0]
    started = exam.start_attempt(db, trainee(world, e0), world.plant, sid, None)
    assert started.created and [q["question_key"] for q in started.body["questions"]] == ["q1", "q2", "q3"]
    assert all("correct" not in q for q in started.body["questions"])
    at = str(started.body["id"])
    _answer(db, world, sid, at, e0, "q1", {"choice": [1]})
    _answer(db, world, sid, at, e0, "q2", {"choice": [1]})
    _answer(db, world, sid, at, e0, "q3", {"text": "eyes and hands"})
    exam.submit_attempt(db, trainee(world, e0), world.plant, sid, uuid.UUID(at), None, str(uuid.uuid4()), "/s")
    # A written answer waits for marks: no score yet.
    assert (e0, 0) not in svc.scores(db, run)
    res = exam.set_marks(db, staff(world), world.plant, sid, uuid.UUID(at), "q3", 1)
    assert res["pending_marks"] == 0 and res["pct"] == 50
    assert svc.scores(db, run)[(e0, 0)].subs == {"t": 100, "f": 0, "s": 50}
    # A second change of marks follows into the score until the results are sent.
    exam.set_marks(db, staff(world), world.plant, sid, uuid.UUID(at), "q3", 2)
    assert svc.scores(db, run)[(e0, 0)].subs == {"t": 100, "f": 0, "s": 100}
    again = exam.start_attempt(db, trainee(world, e0), world.plant, sid, None)  # resume, not a second attempt
    assert not again.created and again.body["id"] == at and again.body["status"] == "submitted"


def test_closing_and_the_sweeper_store_scores_and_trainees_wait_for_final(db: Session, world: World) -> None:
    r, es = _open(db, world)
    sid = uuid.UUID(str(es["id"]))
    run = svc.get_run(db, world.plant, r.id)  # type: ignore[attr-defined]
    e1, e2 = world.employees[1], world.employees[2]
    a1 = exam.start_attempt(db, trainee(world, e1), world.plant, sid, None).body
    _answer(db, world, sid, str(a1["id"]), e1, "q1", {"choice": [1]})
    a2 = exam.start_attempt(db, trainee(world, e2), world.plant, sid, None).body
    # The sweeper submits an attempt past its deadline; with a written answer blank (0 marks) it is scored.
    late = exam.utcnow() + timedelta(minutes=25)
    assert exam.sweep_deadlines(db, now=late, plant_id=world.plant) == 2
    assert svc.scores(db, run)[(e1, 0)].subs == {"t": 100, "f": 0, "s": 0}
    assert svc.scores(db, run)[(e2, 0)].subs == {"t": 0, "f": 0, "s": 0}
    with pytest.raises(ProblemError) as err:
        exam.attempt_result(db, trainee(world, e2), world.plant, sid, uuid.UUID(str(a2["id"])))
    assert err.value.status == 403
    closed = exam.close_session(db, staff(world), world.plant, sid)
    assert closed["status"] == "closed"
    assert svc.run_view(db, run)["open_session_id"] is None
    assert svc.sitting(db, run, 0).status == "closed"  # type: ignore[union-attr]


def test_only_evaluators_open_and_members_join(db: Session, world: World) -> None:
    a = live(db, world)
    assessment_paper(db, world, a, QUESTIONS)
    r = run_of(db, world, a)
    nobody = CurrentUser(str(uuid.uuid4()), str(world.plant), frozenset({"tm"}))
    with pytest.raises(ProblemError) as err:
        exam.open_run_session(db, nobody, world.plant, r.id, "devices", 20)
    assert err.value.status == 403
    es = exam.open_run_session(db, staff(world), world.plant, r.id, "devices", 20)
    with pytest.raises(ProblemError) as err:
        exam.open_run_session(db, staff(world), world.plant, r.id, "devices", 20)
    assert err.value.status == 409
    outsider = world.employees[-1]
    assert outsider not in world.employees[:3]
    with pytest.raises(ProblemError) as err:
        exam.start_attempt(db, trainee(world, outsider), world.plant, uuid.UUID(str(es["id"])), None)
    assert err.value.status == 403
    assert central(world).roles == frozenset({"central"})


def test_trainer_monitor_gives_sign_in_codes(db: Session, world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    """W2-8 default: the OTP is shown on the trainer's Test monitor (no SMS in the plant)."""
    from app.core.config import get_settings

    monkeypatch.setenv("JWT_SECRET", "test-only-secret-for-sign-in-codes-0123456789")
    get_settings.cache_clear()
    try:
        _r, es = _open(db, world)
        sid = uuid.UUID(str(es["id"]))
        out = exam.sign_in_codes(db, staff(world), world.plant, sid, None)
        assert sorted(c["employee_id"] for c in out["data"]) == sorted(world.employees[:3])
        assert all(len(c["code"]) == 6 and c["code"].isdigit() for c in out["data"])
        one = exam.sign_in_codes(db, staff(world), world.plant, sid, [world.employees[0]])
        assert [c["employee_id"] for c in one["data"]] == [world.employees[0]]
        with pytest.raises(ProblemError) as err:
            exam.sign_in_codes(db, staff(world), world.plant, sid, [world.employees[-1]])  # not in the run
        assert err.value.status == 422
        with pytest.raises(ProblemError) as err:
            exam.sign_in_codes(db, trainee(world, world.employees[0]), world.plant, sid, None)
        assert err.value.status == 403
        exam.close_session(db, staff(world), world.plant, sid)
        with pytest.raises(ProblemError) as err:
            exam.sign_in_codes(db, staff(world), world.plant, sid, None)
        assert err.value.code == "session-closed"
    finally:
        get_settings.cache_clear()
