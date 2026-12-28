"""Approval engine rules (store/approvals.ts, workflows.ts TOUCHES). Pure: no database."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.modules.approvals.models import ApprovalStep
from app.modules.approvals.service import (
    StepDef,
    applicable_steps,
    approval_line,
    can_act,
    chain_text,
    deadline_step,
    merge_chains,
    open_role_for,
    send_back_steps,
    sign,
    touches,
)
from app.modules.approvals.shared import ProblemError

NOW = datetime(2026, 12, 28, 10, 0, tzinfo=UTC)
U = {n: uuid.uuid4() for n in ("anil", "mahesh", "mohan", "suresh", "tara", "priya", "ravi")}


class Dir:
    """Fake role directory: role code -> holders in the shop."""

    def __init__(self, holders: dict[str, list[str]]) -> None:
        self.h = {r: [U[p] for p in ps] for r, ps in holders.items()}
        self.ids = {r: uuid.uuid5(uuid.NAMESPACE_DNS, r) for r in ["mgr", "sup", "tm", "ct", "central", "hr", "qic"]}
        self.codes = {v: k for k, v in self.ids.items()}

    def holders(self, role_code: str) -> list[uuid.UUID]:
        return self.h.get(role_code, [])

    def is_central(self, user_id: uuid.UUID) -> bool:
        return user_id in self.h.get("central", [])

    def code(self, role_id: uuid.UUID) -> str:
        return self.codes[role_id]

    def role_id(self, code: str) -> uuid.UUID:
        return self.ids[code]


D = Dir({"mgr": ["mahesh", "mohan"], "sup": ["suresh"], "tm": ["tara"], "ct": ["ravi"], "central": ["priya"]})


def mk(role: str, status: str = "waiting", action: str = "Review", **kw: object) -> ApprovalStep:
    kw.setdefault("sign_all", False)
    kw.setdefault("escalated", False)
    return ApprovalStep(role_id=D.role_id(role), action=action, status=status, seq=0, **kw)


# ---------------------------------------------------------------- chains
def test_merge_chains_all_none_is_none() -> None:
    assert merge_chains(None, None) is None


def test_merge_chains_one_real_chain_keeps_its_order() -> None:
    a = [StepDef("tm", "Approve"), StepDef("mgr", "Review")]
    assert [s.role_code for s in merge_chains(a, None) or []] == ["tm", "mgr"]


def test_merge_chains_union_each_role_once_review_check_approve() -> None:
    a = [StepDef("mgr", "Review"), StepDef("tm", "Approve")]
    b = [StepDef("qic", "Check"), StepDef("tm", "Approve"), StepDef("mgr", "Review")]
    out = merge_chains(a, b) or []
    assert [(s.role_code, s.action) for s in out] == [("mgr", "Review"), ("qic", "Check"), ("tm", "Approve")]


def test_merge_chains_people_union_or_everyone() -> None:
    a = [StepDef("mgr", "Review", people=["1"])]
    b = [StepDef("mgr", "Review", people=["2"]), StepDef("tm", "Approve")]
    assert (merge_chains(a, b) or [])[0].people == ["1", "2"]
    c = [StepDef("mgr", "Review"), StepDef("tm", "Approve")]
    assert (merge_chains(a, c) or [])[0].people is None


def test_only_if_runs_when_the_diff_touches_the_part() -> None:
    s = StepDef("qic", "Check", only_if=["rules"])
    assert touches(s, [{"kind": "changed", "label": "Passing criteria"}])
    assert not touches(s, [{"kind": "changed", "label": "Name"}])
    assert touches(StepDef("mgr", "Review"), [])


def test_touches_questions_and_items() -> None:
    assert touches(StepDef("qic", "Check", only_if=["questions"]), [{"label": "Q3", "kind": "changed"}])
    assert touches(
        StepDef("qic", "Check", only_if=["items"]), [{"label": "Stage order", "section": "Journey", "kind": "changed"}]
    )
    assert not touches(
        StepDef("qic", "Check", only_if=["items"]), [{"label": "Stage", "section": "Paper", "kind": "changed"}]
    )


def test_skip_self_and_inform_steps() -> None:
    defs = [StepDef("mgr", "Review", skip_self=True), StepDef("hr", "Inform"), StepDef("tm", "Approve")]
    chain, inform = applicable_steps(defs, [], held={"mgr"})
    assert [s.role_code for s in chain] == ["tm"]
    assert inform == ["hr"]


def test_no_steps_means_no_chain() -> None:
    assert applicable_steps(None, [], set()) == ([], [])


def test_chain_text_and_approval_line() -> None:
    names = {"mgr": "Shop manager", "tm": "Training manager"}
    assert chain_text(None, names) == "No workflow: it goes live at once"
    assert (
        chain_text([StepDef("mgr", "Review"), StepDef("tm", "Approve")], names)
        == "Signed by Shop manager → Training manager"
    )
    assert approval_line([StepDef("hr", "Inform")], names) == "No approval needed: it goes live at once."
    assert approval_line([StepDef("mgr", "Review"), StepDef("tm", "Approve")], names).startswith(
        "Approval: Shop manager reviews, then Training manager approves."
    )


def test_stepdef_api_round_trip() -> None:
    d = {
        "role_code": "mgr",
        "action": "Review",
        "sign": "n",
        "n": 2,
        "skip_self": True,
        "only_if": ["rules"],
        "due": {"days": 2, "then": "auto"},
    }
    s = StepDef.from_api(d)
    assert (s.sign_n, s.sign_all, s.skip_self) == (2, False, True)
    assert StepDef.from_api(s.to_api()) == s


# ---------------------------------------------------------------- who may act
def test_role_holder_can_act_others_cannot() -> None:
    steps = [mk("mgr", "pending")]
    assert can_act("pending", U["anil"], steps, U["mahesh"], D)
    assert not can_act("pending", U["anil"], steps, U["suresh"], D)
    assert not can_act("approved", U["anil"], steps, U["mahesh"], D)


def test_central_can_act_on_any_step() -> None:
    assert can_act("pending", U["anil"], [mk("tm", "pending")], U["priya"], D)


def test_nobody_approves_their_own_change_unless_nobody_else_can() -> None:
    steps = [mk("mgr", "pending")]
    assert not can_act("pending", U["mahesh"], steps, U["mahesh"], D)  # mohan or central can act
    alone = Dir({"tm": ["tara"]})
    s = ApprovalStep(role_id=alone.role_id("tm"), action="Approve", status="pending", seq=0)
    assert can_act("pending", U["tara"], [s], U["tara"], alone)  # else the request would be stuck


def test_picked_people_only() -> None:
    steps = [mk("mgr", "pending", people=[str(U["mohan"])])]
    assert can_act("pending", U["anil"], steps, U["mohan"], D)
    assert not can_act("pending", U["anil"], steps, U["mahesh"], D)


def test_two_roles_sign_one_step_wf13() -> None:
    """WF-13: Manager alone leaves the step pending; both signed = approved."""
    s = mk("mgr", "pending", action="Approve", with_roles=[{"role_code": "sup"}])
    steps = [s]
    assert open_role_for(s, U["mahesh"], D) == "mgr"
    assert sign(steps, U["mahesh"], None, NOW, D) == "partial"
    assert s.status == "pending" and s.signed_roles == ["mgr"]
    assert not can_act("pending", U["anil"], steps, U["mohan"], D)  # mgr already signed
    assert can_act("pending", U["anil"], steps, U["suresh"], D)
    assert sign(steps, U["suresh"], None, NOW, D) == "done"
    assert s.status == "approved"


def test_all_must_sign() -> None:
    s = mk("mgr", "pending", sign_all=True)
    assert sign([s], U["mahesh"], None, NOW, D) == "partial"
    assert s.signed == [str(U["mahesh"])]
    assert not can_act("pending", U["anil"], [s], U["mahesh"], D)
    assert sign([s], U["mohan"], None, NOW, D) == "done"


def test_at_least_n_sign() -> None:
    s = mk("mgr", "pending", sign_n=2)
    assert sign([s], U["mohan"], None, NOW, D) == "partial"
    assert sign([s], U["mahesh"], None, NOW, D) == "done"


def test_sign_advances_and_sets_the_next_deadline() -> None:
    a, b = mk("mgr", "pending"), mk("tm", "waiting", due={"days": 3, "then": "remind"})
    assert sign([a, b], U["mahesh"], "ok", NOW, D) == "advanced"
    assert (a.status, a.acted_by, a.note) == ("approved", U["mahesh"], "ok")
    assert b.status == "pending" and b.due_at == NOW + timedelta(days=3)


def test_sign_without_a_pending_step_is_a_conflict() -> None:
    with pytest.raises(ProblemError):
        sign([mk("mgr", "approved")], U["mahesh"], None, NOW, D)


def test_send_back_to_sender_or_one_step_back() -> None:
    a, b = mk("mgr", "approved"), mk("tm", "pending", back_to="previous")
    assert send_back_steps([a, b], U["tara"], "fix", NOW) == "previous"
    assert (a.status, b.status) == ("pending", "waiting")
    c = mk("mgr", "pending")
    assert send_back_steps([c], U["mahesh"], "no", NOW) == "sender"
    assert (c.status, c.note) == ("sent-back", "no")
    first = mk("mgr", "pending", back_to="previous")
    assert send_back_steps([first], U["mahesh"], "no", NOW) == "sender"  # nothing before it


def test_deadline_auto_approves_as_system() -> None:
    s = mk("mgr", "pending", due={"days": 1, "then": "auto"}, due_at=NOW - timedelta(hours=1))
    assert deadline_step([s], NOW, D) == "done"
    assert s.status == "approved" and s.acted_by is None and "automatically" in (s.note or "")


def test_deadline_escalates_once_to_another_role() -> None:
    s = mk(
        "mgr",
        "pending",
        due={"days": 1, "then": "escalate", "to_role_code": "tm"},
        due_at=NOW - timedelta(hours=1),
        people=["x"],
    )
    assert deadline_step([s], NOW, D) == "escalated"
    assert D.code(s.role_id) == "tm" and s.people is None and s.escalated
    assert deadline_step([s], NOW, D) is None  # once


def test_deadline_reminds_and_waits_when_not_late() -> None:
    s = mk("mgr", "pending", due={"days": 1, "then": "remind"}, due_at=NOW + timedelta(hours=1))
    assert deadline_step([s], NOW, D) is None
    s.due_at = NOW - timedelta(minutes=1)
    assert deadline_step([s], NOW, D) == "reminded"
