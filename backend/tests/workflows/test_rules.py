"""Workflow and refresher-workflow rules (store/workflows.ts, store/refreshers.ts, sim-retrain RF-08, RF-14). Pure."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from app.modules.workflows.service import (
    DueGroup,
    FlowCfg,
    Lead,
    MainInfo,
    TaskRow,
    add_lead,
    flow_issues,
    norm_flow,
    notify_on,
    plan_refreshers,
    sign_need,
    template_maker,
    to_step_defs,
    workflow_diff,
    workflow_issues,
)

MAIN = uuid.uuid4()
REF = uuid.uuid4()
TODAY = date(2027, 1, 4)


def flow(**kw: object) -> FlowCfg:
    base = dict(
        check_role="sadmin",
        before=Lead(2, "months"),
        check_wait=Lead(7, "days"),
        batch_role="ct",
        batch_wait=Lead(7, "days"),
        check_people=["anil"],
        batch_people=["ravi"],
    )
    base.update(kw)
    return FlowCfg(**base)  # type: ignore[arg-type]


def group(start: date = TODAY - timedelta(days=10)) -> DueGroup:
    return DueGroup(
        "batch-1", MAIN, "Classroom Training", add_lead(start, Lead(1, "months")), start, [uuid.uuid4(), uuid.uuid4()]
    )


def info(**kw: object) -> MainInfo:
    base = dict(
        has_refresher_rule=True,
        refresher_id=REF,
        refresher_live=True,
        refresher_name="Classroom Training Refresher",
        refresher_changing=False,
    )
    base.update(kw)
    return MainInfo(**base)  # type: ignore[arg-type]


class Former:
    def __init__(self) -> None:
        self.calls: list[tuple[str, uuid.UUID, date]] = []

    def __call__(self, g: DueGroup, training_id: uuid.UUID, on: date) -> str:
        self.calls.append((g.key, training_id, on))
        return "batch-x"


# ---------------------------------------------------------------- workflows
def test_to_step_defs_drops_the_creator_and_applies_workflow_settings() -> None:
    w = {
        "use": "configuration",
        "skip_self": True,
        "back_to": "previous",
        "due": {"days": 2, "then": "remind"},
        "steps": [
            {"step_key": "m", "action": "Make", "role_code": "sadmin"},
            {"step_key": "r", "action": "Review", "role_code": "mgr", "sign": "all"},
            {
                "step_key": "a",
                "action": "Approve",
                "role_code": "tm",
                "skip_self": False,
                "with_roles": [{"role_code": "sup"}, {"role_code": ""}],
            },
            {"step_key": "i", "action": "Inform", "role_code": "hr"},
            {"step_key": "x", "action": "Review", "role_code": ""},
        ],
    }
    out = to_step_defs(w)
    assert [(s.role_code, s.action) for s in out] == [("mgr", "Review"), ("tm", "Approve"), ("hr", "Inform")]
    assert (
        out[0].sign_all
        and out[0].skip_self
        and out[0].back_to == "previous"
        and out[0].due == {"days": 2, "then": "remind"}
    )
    assert out[1].skip_self is False and out[1].with_roles == [{"role_code": "sup"}]
    assert template_maker(w) == "sadmin"
    assert to_step_defs(None) == []


def test_sign_need() -> None:
    assert sign_need("n", 3, 2) == 2 and sign_need("n", 0, 5) == 1
    assert sign_need("all", None, 4) == 4 and sign_need(None, None, 4) == 1


def test_workflow_issues() -> None:
    w = {
        "name": " ",
        "use": "paper",
        "steps": [{"action": "Make", "role_code": ""}, {"action": "Review", "role_code": ""}],
        "due": {"days": 1, "then": "escalate"},
    }
    issues = workflow_issues(w, lambda role, people: True)
    assert issues == [
        "Give the workflow a name",
        'Answer "Who writes the paper?"',
        "Pick who gives the final approval",
        "Every step needs a role",
        "Pick who a late step passes to",
    ]
    ok = {"name": "Tests", "use": "stage", "steps": [{"action": "Approve", "role_code": "mgr", "people": ["u1"]}]}
    assert workflow_issues(ok) == []
    assert workflow_issues(ok, lambda role, people: True) == ["A step has nobody left to sign"]


def test_workflow_diff() -> None:
    a = {"name": "Topics", "use": "configuration", "steps": [{"action": "Approve", "role_code": "tm"}]}
    b = {**a, "steps": [{"action": "Review", "role_code": "mgr"}, {"action": "Approve", "role_code": "tm"}]}
    rows = workflow_diff(a, b, {"mgr": "Manager", "tm": "TM"})
    assert rows == [
        {
            "kind": "changed",
            "section": "Workflow",
            "label": "Steps",
            "before": "Approver: TM",
            "after": "Reviewer: Manager → Approver: TM",
        }
    ]
    assert [r["label"] for r in workflow_diff(None, a, {})] == ["Name", "Used for", "Steps"]


# ---------------------------------------------------------------- refresher flow
def test_add_lead_and_notify_on() -> None:
    assert add_lead(date(2027, 1, 31), Lead(1, "months")) == date(2027, 2, 28)
    assert add_lead(date(2027, 1, 10), Lead(2, "weeks")) == date(2027, 1, 24)
    assert add_lead(date(2027, 3, 10), Lead(2, "months"), -1) == date(2027, 1, 10)
    g = group()
    # RF-08a: refresher every month, notify 2 months early: notified from the batch start (10 days ago).
    assert notify_on(g, flow()) == g.start


def test_flow_issues_and_old_make_step_rf08i() -> None:
    assert flow_issues("", "ct") == ["Pick who checks the refresher training for updates"]
    old = {"make": {"role_code": "sadmin", "before": {"n": 1, "unit": "months"}}, "batch": {"role_code": "ct"}}
    assert norm_flow(old)["check"]["role_code"] == "sadmin" and "make" not in norm_flow(old)


def test_no_refresher_training_rf08b_c() -> None:
    tasks: list[TaskRow] = []
    did = plan_refreshers(
        flow(), [group()], {MAIN: info(refresher_id=None, refresher_live=False)}, tasks, TODAY, Former()
    )
    assert did == ["Notified: Classroom Training has no refresher training"]
    assert [(t.step, t.people, t.ask_role) for t in tasks] == [("missing", ["ravi"], "sadmin")]
    later = TODAY + timedelta(days=90)
    f = Former()
    assert (
        plan_refreshers(flow(), [group()], {MAIN: info(refresher_id=None, refresher_live=False)}, tasks, later, f) == []
    )
    assert len(tasks) == 1 and not f.calls  # nothing is made by itself, however late


def test_refresher_draft_only_rf08d() -> None:
    tasks = [TaskRow("missing", MAIN, "batch-1", "x", TODAY, TODAY, ["ravi"])]
    did = plan_refreshers(flow(), [group()], {MAIN: info(refresher_live=False)}, tasks, TODAY, Former())
    assert did == [] and tasks[0].status == "done" and tasks[0].made_ref == str(REF)


def test_live_refresher_check_then_batch_then_auto_rf08e_h() -> None:
    tasks: list[TaskRow] = []
    g = group()
    f = Former()
    # RF-08e: the shop admin is told to check it; the batch is not notified yet.
    assert plan_refreshers(flow(), [g], {MAIN: info()}, tasks, TODAY, f) == [
        "Notified: check Classroom Training Refresher for updates"
    ]
    assert [(t.step, t.people) for t in tasks] == [("review", ["anil"])]
    # RF-08f: one day before the wait ends: still no batch notice. RF-14g: no second check notice.
    assert plan_refreshers(flow(), [g], {MAIN: info()}, tasks, TODAY + timedelta(days=6), f) == []
    # RF-08g: not checked, 7 days over: the classroom trainer is told to form the batch.
    day7 = TODAY + timedelta(days=7)
    assert plan_refreshers(flow(), [g], {MAIN: info()}, tasks, day7, f) == [
        "Notified: form the refresher batch for Classroom Training"
    ]
    batch = tasks[-1]
    assert (batch.step, batch.people, batch.auto_on) == ("batch", ["ravi"], day7 + timedelta(days=7))
    # RF-08h: no batch after 7 more days: formed by itself, of the refresher training.
    day14 = day7 + timedelta(days=7)
    assert plan_refreshers(flow(), [g], {MAIN: info()}, tasks, day14, f) == [
        "Formed automatically: Classroom Training Refresher batch for 2 people"
    ]
    assert (
        batch.status == "auto" and batch.made_ref == "batch-x" and f.calls == [("batch-1", REF, g.due)]
    )  # on the refresher date (still ahead)


def test_checked_means_batch_notice_at_once_rf14e() -> None:
    tasks = [TaskRow("review", MAIN, "batch-1", "x", TODAY, TODAY, ["anil"], status="done")]
    did = plan_refreshers(flow(), [group()], {MAIN: info()}, tasks, TODAY, Former())
    assert did == ["Notified: form the refresher batch for Classroom Training"]


def test_changed_refresher_closes_the_check() -> None:
    tasks = [TaskRow("review", MAIN, "batch-1", "x", TODAY, TODAY, ["anil"])]
    plan_refreshers(flow(), [group()], {MAIN: info(refresher_changing=True)}, tasks, TODAY, Former())
    assert tasks[0].status == "done" and tasks[0].made_ref == "Changed"


def test_round_started_closes_its_notices() -> None:
    tasks = [
        TaskRow("review", MAIN, "batch-1", "x", TODAY, TODAY, ["anil"]),
        TaskRow("batch", MAIN, "batch-1", "x", TODAY, TODAY, ["ravi"]),
    ]
    plan_refreshers(flow(), [], {}, tasks, TODAY, Former())
    assert [(t.status, t.made_ref) for t in tasks] == [("done", "Round started without a check"), ("done", None)]


def test_not_due_yet_and_no_rule_and_bad_flow() -> None:
    far = DueGroup("b2", MAIN, "x", TODAY + timedelta(days=200), TODAY - timedelta(days=10), [])
    assert plan_refreshers(flow(), [far], {MAIN: info()}, [], TODAY, Former()) == []
    assert plan_refreshers(flow(), [group()], {MAIN: info(has_refresher_rule=False)}, [], TODAY, Former()) == []
    assert plan_refreshers(flow(batch_role=""), [group()], {MAIN: info()}, [], TODAY, Former()) == []
