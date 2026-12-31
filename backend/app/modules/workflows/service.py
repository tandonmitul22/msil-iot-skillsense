"""Approval workflows, per-shop setup and the refresher workflow (port of store/workflows.ts, store/refreshers.ts).

NO WORKFLOW = NO APPROVAL (23 Dec): a screen, training or paper without a workflow goes live when sent.
Workflows themselves are not sent for approval: a save is live at once and kept as a "direct" version.
"""

from __future__ import annotations

import calendar
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from sqlalchemy import Text, cast, select
from sqlalchemy.orm import Session

from app.modules.approvals import org
from app.modules.approvals.service import Actor, StepDef
from app.modules.approvals.shared import (
    conflict,
    kind_to_api,
    kind_to_db,
    not_found,
    page_list,
    page_query,
    plant_today,
    utcnow,
)
from app.modules.approvals.versioning import header_state
from app.modules.workflows.models import RefresherFlow, RefresherTask, Workflow, WorkflowSetup, WorkflowVersion

# ---------------------------------------------------------------- uses
FLOW_USES: dict[str, dict[str, Any]] = {
    "pathway": {"label": "Pathways", "single": True, "maker": "Who makes the change?"},
    "configuration": {"label": "Topics", "single": True, "maker": "Who makes the change?"},
    "content": {"label": "Content", "single": True, "maker": "Who uploads the slides?"},
    "paper": {"label": "Tests", "single": False, "maker": "Who writes the paper?"},
    "batch": {"label": "Forming a batch", "single": True, "maker": "Who forms the batch?"},
    "employee": {"label": "Adding an employee", "single": True, "maker": "Who adds the employee?"},
    "pathway_delete": {"label": "Deleting a pathway", "single": True, "maker": "Who asks to delete?"},
    "stage": {"label": "Moving to the next stage", "single": True, "maker": None},
}
ALL_ON = {u: True for u in FLOW_USES}
ACTION_LABEL = {"Make": "Creator", "Review": "Reviewer", "Approve": "Approver", "Inform": "Informed"}


def single_key(use: str, shop_id: uuid.UUID) -> str:
    return f"{kind_to_db(use)}@{shop_id}"


# ---------------------------------------------------------------- pure rules
def to_step_defs(w: dict[str, Any] | None) -> list[StepDef]:
    """workflows.ts toStepDefs: the approval steps after the creator; workflow-wide due / skip_self / back_to apply."""
    if not w:
        return []
    out: list[StepDef] = []
    for s in w.get("steps") or []:
        if s.get("action") == "Make" or not s.get("role_code"):
            continue
        action = {"Approve": "Approve", "Inform": "Inform"}.get(str(s.get("action")), "Review")
        sign = s.get("sign")
        with_roles = [x for x in s.get("with_roles") or [] if x.get("role_code")]
        out.append(
            StepDef(
                role_code=str(s["role_code"]),
                action=action,
                name=s.get("name"),
                people=[str(p) for p in s.get("people") or []] or None,
                sign_all=sign == "all",
                sign_n=int(s.get("n") or 1) if sign == "n" else None,
                skip_self=bool(s.get("skip_self") if s.get("skip_self") is not None else w.get("skip_self")),
                due=s.get("due") or w.get("due"),
                only_if=list(s.get("only_if") or []) or None,
                back_to=w.get("back_to") if w.get("back_to") in ("sender", "previous") else None,
                with_roles=with_roles or None,
            )
        )
    return out


def template_maker(w: dict[str, Any] | None) -> str | None:
    if not w:
        return None
    return next(
        (str(s.get("role_code")) for s in w.get("steps") or [] if s.get("action") == "Make" and s.get("role_code")),
        None,
    )


def sign_need(sign: str | None, n: int | None, people: int) -> int:
    """How many must sign a step (people = everyone who may sign it)."""
    if sign == "n":
        return max(1, min(people, n or 1))
    return people if sign == "all" else 1


def workflow_issues(w: dict[str, Any], nobody_left: Callable[[str, list[str]], bool] | None = None) -> list[str]:
    out: list[str] = []
    steps = w.get("steps") or []
    if not str(w.get("name") or "").strip():
        out.append("Give the workflow a name")
    use = w.get("use")
    if use != "stage" and not next((s.get("role_code") for s in steps if s.get("action") == "Make"), None):
        out.append(f'Answer "{FLOW_USES.get(str(use), {}).get("maker") or "Who makes the change?"}"')
    if not any(s.get("action") == "Approve" and s.get("role_code") for s in steps):
        out.append("Pick who gives the final approval")
    if any(s.get("action") != "Make" and not s.get("role_code") for s in steps):
        out.append("Every step needs a role")
    if any(not x.get("role_code") for s in steps for x in s.get("with_roles") or []):
        out.append("Pick who signs at the same time")
    if nobody_left and any(
        s.get("role_code") and s.get("people") and nobody_left(str(s["role_code"]), [str(p) for p in s["people"]])
        for s in steps
    ):
        out.append("A step has nobody left to sign")
    dues = [w.get("due"), *[s.get("due") for s in steps]]
    if any(d and d.get("then") == "escalate" and not d.get("to_role_code") for d in dues):
        out.append("Pick who a late step passes to")
    return out


def workflow_diff(
    a: dict[str, Any] | None, b: dict[str, Any] | None, role_names: dict[str, str]
) -> list[dict[str, Any]]:
    def describe(w: dict[str, Any]) -> list[tuple[str, str]]:
        steps = " → ".join(
            f"{ACTION_LABEL.get(str(s.get('action')), s.get('action'))}: "
            f"{role_names.get(str(s.get('role_code')), s.get('role_code') or '')}"
            for s in w.get("steps") or []
        )
        return [
            ("Name", str(w.get("name") or "")),
            ("Used for", FLOW_USES.get(str(w.get("use")), {}).get("label", "")),
            ("Steps", steps),
        ]

    if not b:
        return []
    if not a:
        return [
            {"kind": "added", "section": "Workflow", "label": label, "after": after} for label, after in describe(b)
        ]
    da = describe(a)
    return [
        {"kind": "changed", "section": "Workflow", "label": label, "before": da[i][1], "after": after}
        for i, (label, after) in enumerate(describe(b))
        if da[i][1] != after
    ]


# ---------------------------------------------------------------- workflow documents
def _content(v: WorkflowVersion) -> dict[str, Any]:
    return {
        "name": v.name,
        "use": kind_to_api(v.use),
        "steps": v.steps or [],
        "default_for": v.default_for,
        "back_to": v.back_to,
        "due": v.due,
        "skip_self": v.skip_self,
    }


def live_content(session: Session, w: Workflow) -> dict[str, Any] | None:
    if w.live_version_id is None:
        return w.draft
    v = session.get(WorkflowVersion, w.live_version_id)
    return _content(v) if v else w.draft


def get_workflow(session: Session, plant_id: uuid.UUID, workflow_id: uuid.UUID) -> Workflow:
    w = session.get(Workflow, workflow_id)
    if w is None or w.plant_id != plant_id or w.deleted_at is not None:
        raise not_found("workflow")
    return w


def _write_version(session: Session, w: Workflow, content: dict[str, Any], actor: Actor, note: str) -> WorkflowVersion:
    w.version += 1
    w.minor = 0
    v = WorkflowVersion(
        plant_id=w.plant_id,
        workflow_id=w.id,
        version=w.version,
        minor=0,
        kind="direct",
        note=note,
        name=str(content.get("name") or ""),
        use=kind_to_db(str(content.get("use"))),
        steps=list(content.get("steps") or []),
        default_for=content.get("default_for"),
        back_to=content.get("back_to") if content.get("back_to") in ("sender", "previous") else None,
        due=content.get("due"),
        skip_self=bool(content.get("skip_self")),
        created_by=actor.user_id,
    )
    session.add(v)
    session.flush()
    w.live_version_id = v.id
    w.use = v.use
    w.draft = None
    session.flush()
    return v


def create_workflow(
    session: Session, plant_id: uuid.UUID, actor: Actor, body: dict[str, Any], key: str | None = None
) -> Workflow:
    shop_id = body.get("shop_id")
    if shop_id is not None:
        org.shop_row(session, plant_id, shop_id)
    content = {k: v for k, v in body.items() if k != "shop_id"}
    w = Workflow(
        plant_id=plant_id,
        shop_id=shop_id,
        workflow_key=key or f"w-{uuid.uuid4().hex[:10]}",
        use=kind_to_db(str(body["use"])),
        created_by=actor.user_id,
    )
    session.add(w)
    session.flush()
    _write_version(session, w, content, actor, "First release")
    return w


def save_workflow(
    session: Session, plant_id: uuid.UUID, workflow_id: uuid.UUID, actor: Actor, body: dict[str, Any]
) -> Workflow:
    """Whole workflow, live at once, everywhere it is used (kept in history)."""
    w = get_workflow(session, plant_id, workflow_id)
    content = {k: v for k, v in body.items() if k != "shop_id"}
    _write_version(session, w, content, actor, "Workflow changed")
    return w


def delete_workflow(session: Session, plant_id: uuid.UUID, workflow_id: uuid.UUID, actor: Actor) -> None:
    from app.modules.pathways.models import Pathway, PathwayStage, PathwayVersion  # lazy, same reason
    from app.modules.trainings.models import Training  # lazy: trainings imports this module

    w = get_workflow(session, plant_id, workflow_id)
    used = session.scalar(
        select(Training.id).where(Training.paper_workflow_id == w.id, Training.deleted_at.is_(None)).limit(1)
    )
    if used is not None:
        raise conflict("A training still uses this test template; pick another one there first", "in-use")
    # Gap 9: results and batch workflows are set on the pathway (live version, or the draft being edited).
    live = (
        select(Pathway.id)
        .join(PathwayVersion, PathwayVersion.id == Pathway.live_version_id)
        .where(Pathway.plant_id == plant_id, Pathway.deleted_at.is_(None))
    )
    by_results = live.where(PathwayVersion.results_workflow_id == w.id)
    by_batch = live.join(PathwayStage, PathwayStage.pathway_version_id == PathwayVersion.id).where(
        PathwayStage.batch_workflow_id == w.id
    )
    by_draft = select(Pathway.id).where(
        Pathway.plant_id == plant_id,
        Pathway.deleted_at.is_(None),
        Pathway.draft.is_not(None),
        cast(Pathway.draft, Text).contains(str(w.id)),
    )
    ids = set(session.scalars(by_results)) | set(session.scalars(by_batch)) | set(session.scalars(by_draft))
    if ids:
        names = sorted(
            n or k
            for n, k in session.execute(select(Pathway.unique_name, Pathway.pathway_key).where(Pathway.id.in_(ids)))
        )
        raise conflict(
            f"Still used for results or batches in: {', '.join(names)}. Pick another workflow there first", "in-use"
        )
    w.deleted_at, w.deleted_by = utcnow(), actor.user_id
    session.flush()


def ensure_single(
    session: Session, plant_id: uuid.UUID, actor: Actor, use: str, shop_id: uuid.UUID
) -> tuple[Workflow, bool]:
    """The shop's own workflow for a use; created empty (Creator and Approver, no role) when missing."""
    org.shop_row(session, plant_id, shop_id)
    key = single_key(use, shop_id)
    w = session.scalar(
        select(Workflow).where(
            Workflow.plant_id == plant_id, Workflow.workflow_key == key, Workflow.deleted_at.is_(None)
        )
    )
    if w is not None:
        return w, False
    steps = [
        {"step_key": "make", "action": "Make", "role_code": ""},
        {"step_key": "approve", "action": "Approve", "role_code": ""},
    ]
    body = {"shop_id": shop_id, "name": FLOW_USES[use]["label"], "use": use, "steps": steps}
    return create_workflow(session, plant_id, actor, body, key), True


def single_flow(session: Session, plant_id: uuid.UUID, use: str, shop_id: uuid.UUID) -> dict[str, Any] | None:
    w = session.scalar(
        select(Workflow).where(
            Workflow.plant_id == plant_id,
            Workflow.workflow_key == single_key(use, shop_id),
            Workflow.deleted_at.is_(None),
        )
    )
    return live_content(session, w) if w else None


def template_content(session: Session, plant_id: uuid.UUID, workflow_id: uuid.UUID | None) -> dict[str, Any] | None:
    if workflow_id is None:
        return None
    w = session.get(Workflow, workflow_id)
    if w is None or w.plant_id != plant_id or w.deleted_at is not None:
        return None
    return live_content(session, w)


def templates_of(
    session: Session, plant_id: uuid.UUID, use: str, shop_id: uuid.UUID | None
) -> list[tuple[Workflow, dict[str, Any]]]:
    """Templates a shop can use: its own and the plant-wide ones (single workflows are not templates)."""
    rows = session.scalars(
        select(Workflow)
        .where(Workflow.plant_id == plant_id, Workflow.use == kind_to_db(use), Workflow.deleted_at.is_(None))
        .order_by(Workflow.created_at)
    )
    out = []
    for w in rows:
        if "@" in w.workflow_key or (shop_id and w.shop_id and w.shop_id != shop_id):
            continue
        c = live_content(session, w)
        if c:
            out.append((w, c))
    return out


def flow_steps(
    session: Session, plant_id: uuid.UUID, use: str, shop_id: uuid.UUID, template_id: uuid.UUID | None = None
) -> list[StepDef] | None:
    """Approval steps for a change on a screen, or None when the screen needs no approval in the shop."""
    if not setup_of(session, plant_id, shop_id)["on"].get(use, True):
        return None
    w = (
        template_content(session, plant_id, template_id)
        if use == "paper"
        else single_flow(session, plant_id, use, shop_id)
    )
    steps = to_step_defs(w)
    return steps or None


def workflow_out(session: Session, w: Workflow) -> dict[str, Any]:
    c = live_content(session, w) or {"name": "", "use": kind_to_api(w.use), "steps": []}
    versions = session.scalars(
        select(WorkflowVersion)
        .where(WorkflowVersion.workflow_id == w.id)
        .order_by(WorkflowVersion.version.desc(), WorkflowVersion.minor.desc())
    )
    vs = list(versions)
    names = org.user_names(session, [v.created_by for v in vs])

    def nobody_left(role: str, picked: list[str]) -> bool:
        return not org.step_people(session, w.plant_id, role, w.shop_id, picked)

    return {
        "id": w.id,
        "plant_id": w.plant_id,
        "workflow_key": w.workflow_key,
        "shop_id": w.shop_id,
        "name": c.get("name") or FLOW_USES.get(str(c.get("use")), {}).get("label", ""),
        "use": c.get("use"),
        "steps": c.get("steps") or [],
        "default_for": c.get("default_for"),
        "back_to": c.get("back_to"),
        "due": c.get("due"),
        "skip_self": bool(c.get("skip_self")),
        "version": w.version,
        "state": header_state(w),
        "history": [
            {
                "version": v.version,
                "minor": v.minor,
                "at": v.created_at,
                "by": names.get(v.created_by, "Skillsense") if v.created_by else "Skillsense",
                "note": v.note,
                "kind": v.kind,
                "request_id": v.request_id,
            }
            for v in vs
        ],
        "issues": workflow_issues(c, nobody_left),
        "created_at": w.created_at,
        "updated_at": w.updated_at,
        "created_by": w.created_by,
    }


def list_workflows(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, use: str | None, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Workflow).where(Workflow.plant_id == plant_id, Workflow.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where((Workflow.shop_id == shop_id) | Workflow.shop_id.is_(None))
    if use:
        stmt = stmt.where(Workflow.use == kind_to_db(use))
    rows, page = page_query(session, stmt.order_by(Workflow.created_at, Workflow.id), cursor, limit)
    return [workflow_out(session, w) for w in rows], page


# ---------------------------------------------------------------- setup per shop
def setup_of(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, Any]:
    s = session.scalar(
        select(WorkflowSetup).where(WorkflowSetup.plant_id == plant_id, WorkflowSetup.shop_id == shop_id)
    )
    if s is None:
        return {"shop_id": shop_id, "done": False, "on": dict(ALL_ON)}
    return {"shop_id": shop_id, "done": s.done, "on": {**ALL_ON, **(s.enabled or {})}}


def set_setup(
    session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, done: bool, on: dict[str, bool]
) -> dict[str, Any]:
    org.shop_row(session, plant_id, shop_id)
    s = session.scalar(
        select(WorkflowSetup).where(WorkflowSetup.plant_id == plant_id, WorkflowSetup.shop_id == shop_id)
    )
    enabled = {**ALL_ON, **{k: bool(v) for k, v in on.items() if k in FLOW_USES and v is not None}}
    if s is None:
        s = WorkflowSetup(plant_id=plant_id, shop_id=shop_id, created_by=actor.user_id)
        session.add(s)
    s.done, s.enabled = done, enabled
    session.flush()
    return setup_of(session, plant_id, shop_id)


# ---------------------------------------------------------------- refresher workflow
@dataclass(frozen=True)
class Lead:
    n: int
    unit: str  # days | weeks | months


def add_lead(d: date, lead: Lead, sign: int = 1) -> date:
    """refreshers.ts addLead. Months move by calendar month; a day past the month's end is clamped."""
    if lead.unit != "months":
        return d + timedelta(days=sign * lead.n * (7 if lead.unit == "weeks" else 1))
    m = d.month - 1 + sign * lead.n
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


@dataclass
class FlowCfg:
    check_role: str
    before: Lead
    check_wait: Lead | None
    batch_role: str
    batch_wait: Lead | None
    check_people: list[str] = field(default_factory=list)
    batch_people: list[str] = field(default_factory=list)


def flow_issues(check_role: str | None, batch_role: str | None) -> list[str]:
    out = []
    if not check_role:
        out.append("Pick who checks the refresher training for updates")
    if not batch_role:
        out.append("Pick who forms the refresher batch")
    return out


def norm_flow(raw: dict[str, Any]) -> dict[str, Any]:
    """Saved flows from before 25 Dec have a "make" step: it becomes the check (same person, lead and wait)."""
    if "check" in raw or "make" not in raw:
        return raw
    return {**{k: v for k, v in raw.items() if k != "make"}, "check": raw["make"]}


@dataclass
class DueGroup:
    """One group of people due for a refresher (W2-5 refreshers-due): `training_id` is the main training."""

    key: str
    training_id: uuid.UUID
    name: str
    due: date
    start: date
    employee_ids: list[uuid.UUID]


@dataclass
class MainInfo:
    has_refresher_rule: bool
    refresher_id: uuid.UUID | None  # a refresher training exists (draft, in review or live)
    refresher_live: bool
    refresher_name: str
    refresher_changing: bool  # it has a draft or an open request now


@dataclass
class TaskRow:
    step: str
    training_id: uuid.UUID
    group_key: str | None
    name: str
    due_on: date
    notified_on: date
    people: list[str]
    status: str = "open"
    auto_on: date | None = None
    closed_on: date | None = None
    made_ref: str | None = None
    ask_role: str | None = None
    id: uuid.UUID | None = None


def notify_on(g: DueGroup, f: FlowCfg) -> date:
    """The check notice goes out `before` the refresher date, never before the first day of their batch."""
    return max(add_lead(g.due, f.before, -1), g.start)


def plan_refreshers(
    f: FlowCfg,
    groups: list[DueGroup],
    mains: dict[uuid.UUID, MainInfo],
    tasks: list[TaskRow],
    now: date,
    form_batch: Callable[[DueGroup, uuid.UUID, date], str],
) -> list[str]:
    """runRefreshers: sends notices (tasks), closes the done ones and forms the batch when its time came.

    Mutates `tasks` (new rows appended, closed rows updated). Returns what it did.
    """
    if flow_issues(f.check_role, f.batch_role):
        return []
    did: list[str] = []

    def close(t: TaskRow, status: str, made: str | None = None) -> None:
        t.status, t.closed_on, t.made_ref = status, now, made

    # A round that has started (its people are in a batch now) closes its notices.
    for t in tasks:
        if t.status == "open" and not any(g.key == t.group_key and g.training_id == t.training_id for g in groups):
            close(t, "done", "Round started without a check" if t.step == "review" else None)
    for tid in dict.fromkeys(g.training_id for g in groups):
        info = mains.get(tid)
        if info is None or not info.has_refresher_rule:
            continue
        gs = [g for g in groups if g.training_id == tid and notify_on(g, f) <= now]
        miss = next((x for x in tasks if x.step == "missing" and x.training_id == tid and x.status == "open"), None)
        if miss and info.refresher_id:
            close(miss, "done", str(info.refresher_id))
        elif miss is None and info.refresher_id is None and gs:
            # No refresher training at all: nobody waits. Whoever forms the batch is told, and whom to ask.
            g0 = gs[0]
            tasks.append(
                TaskRow("missing", tid, g0.key, g0.name, g0.due, now, list(f.batch_people), ask_role=f.check_role)
            )
            did.append(f"Notified: {g0.name} has no refresher training")
        # One in the making (a draft or in review) is not usable yet.
        if not info.refresher_live:
            continue
        rv = next((x for x in tasks if x.step == "review" and x.training_id == tid and x.status == "open"), None)
        if rv and info.refresher_changing:
            close(rv, "done", "Changed")
        if gs and not any(x.step == "review" and x.training_id == tid and x.group_key == gs[0].key for x in tasks):
            g0 = gs[0]
            tasks.append(TaskRow("review", tid, g0.key, info.refresher_name, g0.due, now, list(f.check_people)))
            did.append(f"Notified: check {info.refresher_name} for updates")
        for g in gs:
            chk = next((x for x in tasks if x.step == "review" and x.training_id == tid and x.group_key == g.key), None)
            if chk and chk.status == "open" and f.check_wait and add_lead(chk.notified_on, f.check_wait) > now:
                continue
            open_b = next((x for x in tasks if x.step == "batch" and x.group_key == g.key and x.status == "open"), None)
            if open_b is None:
                auto = add_lead(now, f.batch_wait) if f.batch_wait else None
                tasks.append(TaskRow("batch", tid, g.key, g.name, g.due, now, list(f.batch_people), auto_on=auto))
                did.append(f"Notified: form the refresher batch for {g.name}")
            elif open_b.auto_on and open_b.auto_on <= now and info.refresher_id:
                bid = form_batch(g, info.refresher_id, g.due if g.due > now else now)
                close(open_b, "auto", bid)
                did.append(f"Formed automatically: {info.refresher_name} batch for {len(g.employee_ids)} people")
    return did


# ---------------------------------------------------------------- refresher flow storage
def _lead(n: int | None, unit: str | None) -> dict[str, Any] | None:
    return {"n": n, "unit": unit} if n is not None and unit else None


def active_flow(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> RefresherFlow | None:
    return session.scalar(
        select(RefresherFlow).where(
            RefresherFlow.plant_id == plant_id, RefresherFlow.shop_id == shop_id, RefresherFlow.deleted_at.is_(None)
        )
    )


def flow_out(session: Session, f: RefresherFlow) -> dict[str, Any]:
    codes = org.role_codes_by_id(session, [f.check_role_id, f.batch_role_id])
    check_role = codes.get(f.check_role_id, "") if f.check_role_id else ""
    batch_role = codes.get(f.batch_role_id, "") if f.batch_role_id else ""
    return {
        "shop_id": f.shop_id,
        "check": {
            "role_code": check_role,
            "people": f.check_people or [],
            "before": {"n": f.check_before_n, "unit": f.check_before_unit},
            "wait": _lead(f.check_wait_n, f.check_wait_unit),
        },
        "batch": {
            "role_code": batch_role,
            "people": f.batch_people or [],
            "wait": _lead(f.batch_wait_n, f.batch_wait_unit),
        },
        "issues": flow_issues(check_role, batch_role),
    }


def get_flow(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, Any]:
    org.shop_row(session, plant_id, shop_id)
    f = active_flow(session, plant_id, shop_id)
    if f is None:
        raise not_found("refresher workflow")
    return flow_out(session, f)


def set_flow(
    session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, body: dict[str, Any]
) -> dict[str, Any]:
    org.shop_row(session, plant_id, shop_id)
    body = norm_flow(body)
    check, batch = body["check"], body["batch"]
    ids = org.require_role_ids(session, plant_id, [check.get("role_code") or "", batch.get("role_code") or ""])
    f = active_flow(session, plant_id, shop_id)
    if f is None:
        f = RefresherFlow(plant_id=plant_id, shop_id=shop_id, created_by=actor.user_id)
        session.add(f)
    before = check.get("before") or {"n": 1, "unit": "months"}
    cw, bw = check.get("wait") or {}, batch.get("wait") or {}
    f.check_role_id = ids.get(check.get("role_code") or "")
    f.check_people = [str(p) for p in check.get("people") or []] or None
    f.check_before_n, f.check_before_unit = int(before["n"]), str(before["unit"])
    f.check_wait_n, f.check_wait_unit = cw.get("n"), cw.get("unit")
    f.batch_role_id = ids.get(batch.get("role_code") or "")
    f.batch_people = [str(p) for p in batch.get("people") or []] or None
    f.batch_wait_n, f.batch_wait_unit = bw.get("n"), bw.get("unit")
    session.flush()
    return flow_out(session, f)


def delete_flow(session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID) -> None:
    """Turn the refresher workflow off: open tasks are dropped."""
    org.shop_row(session, plant_id, shop_id)
    f = active_flow(session, plant_id, shop_id)
    if f is None:
        raise not_found("refresher workflow")
    f.deleted_at, f.deleted_by = utcnow(), actor.user_id
    for t in session.scalars(
        select(RefresherTask).where(RefresherTask.shop_id == shop_id, RefresherTask.status == "open")
    ):
        session.delete(t)
    session.flush()


def task_out(session: Session, t: RefresherTask, codes: dict[uuid.UUID, str] | None = None) -> dict[str, Any]:
    codes = codes if codes is not None else org.role_codes_by_id(session, [t.ask_role_id])
    return {
        "id": t.id,
        "plant_id": t.plant_id,
        "shop_id": t.shop_id,
        "step": t.step,
        "training_id": t.training_id,
        "group_key": t.group_key,
        "name": t.name,
        "due_on": t.due_on,
        "at": t.notified_on,
        "auto_on": t.auto_on,
        "people": t.people or [],
        "status": t.status,
        "closed_on": t.closed_on,
        "made": t.made_ref,
        "ask_role_code": codes.get(t.ask_role_id) if t.ask_role_id else None,
    }


def list_tasks(
    session: Session,
    plant_id: uuid.UUID,
    user_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    mine: bool,
    status: str | None,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(RefresherTask).where(RefresherTask.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(RefresherTask.shop_id == shop_id)
    if status:
        stmt = stmt.where(RefresherTask.status == status)
    rows = list(session.scalars(stmt.order_by(RefresherTask.notified_on.desc(), RefresherTask.id)))
    if mine:
        rows = [t for t in rows if str(user_id) in (t.people or [])]
    chunk, page = page_list(rows, cursor, limit)
    codes = org.role_codes_by_id(session, [t.ask_role_id for t in chunk])
    return [task_out(session, t, codes) for t in chunk], page


def review_task(
    session: Session, plant_id: uuid.UUID, actor: Actor, task_id: uuid.UUID, note: str | None
) -> dict[str, Any]:
    """The person checked the refresher training: "No changes needed" (or they changed it)."""
    t = session.get(RefresherTask, task_id)
    if t is None or t.plant_id != plant_id:
        raise not_found("refresher task")
    central = actor.is_central or (
        actor.user_id is not None and actor.user_id in org.people_for_role(session, plant_id, "central", None)
    )
    if str(actor.user_id) not in (t.people or []) and not central:
        from app.modules.approvals.shared import forbidden

        raise forbidden("Only a person named on the task, or the central team")
    if t.status != "open" or t.step != "review":
        raise conflict("This task is not an open check")
    t.status, t.closed_on, t.made_ref = "done", plant_today(), note or "No changes needed"
    session.flush()
    return task_out(session, t)


def run_refreshers(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    groups: list[DueGroup],
    form_batch: Callable[[DueGroup, uuid.UUID, date], str],
    today: date | None = None,
) -> list[str]:
    """Job `refresher-run` for one shop. `groups`: W2-5 refreshers-due; `form_batch`: W2-5 batch create."""
    from app.modules.trainings import service as trainings  # lazy: trainings imports this module

    f = active_flow(session, plant_id, shop_id)
    if f is None:
        return []  # a shop without this workflow: nothing happens by itself
    now = today or plant_today()
    codes = org.role_codes_by_id(session, [f.check_role_id, f.batch_role_id])
    check_role = codes.get(f.check_role_id, "") if f.check_role_id else ""
    batch_role = codes.get(f.batch_role_id, "") if f.batch_role_id else ""
    cfg = FlowCfg(
        check_role=check_role,
        before=Lead(f.check_before_n, f.check_before_unit),
        check_wait=Lead(f.check_wait_n, f.check_wait_unit)
        if f.check_wait_n is not None and f.check_wait_unit
        else None,
        batch_role=batch_role,
        batch_wait=Lead(f.batch_wait_n, f.batch_wait_unit)
        if f.batch_wait_n is not None and f.batch_wait_unit
        else None,
        check_people=[str(p) for p in org.step_people(session, plant_id, check_role, shop_id, f.check_people)],
        batch_people=[str(p) for p in org.step_people(session, plant_id, batch_role, shop_id, f.batch_people)],
    )
    mains = {tid: trainings.refresher_info(session, plant_id, tid) for tid in {g.training_id for g in groups}}
    rows = list(session.scalars(select(RefresherTask).where(RefresherTask.shop_id == shop_id)))
    tasks = [
        TaskRow(
            r.step,
            r.training_id,
            r.group_key,
            r.name,
            r.due_on,
            r.notified_on,
            list(r.people or []),
            r.status,
            r.auto_on,
            r.closed_on,
            r.made_ref,
            None,
            r.id,
        )
        for r in rows
    ]
    did = plan_refreshers(cfg, groups, mains, tasks, now, form_batch)
    by_id = {r.id: r for r in rows}
    ask = org.roles_by_code(session, plant_id, [cfg.check_role])
    for t in tasks:
        if t.id is None:
            session.add(
                RefresherTask(
                    plant_id=plant_id,
                    shop_id=shop_id,
                    step=t.step,
                    training_id=t.training_id,
                    group_key=t.group_key,
                    name=t.name,
                    due_on=t.due_on,
                    notified_on=t.notified_on,
                    auto_on=t.auto_on,
                    people=t.people,
                    status=t.status,
                    ask_role_id=ask.get(t.ask_role or ""),
                )
            )
        else:
            r = by_id[t.id]
            r.status, r.closed_on, r.made_ref = t.status, t.closed_on, t.made_ref
    session.flush()
    return did
