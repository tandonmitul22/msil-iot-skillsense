"""Approval engine (port of frontend/src/store/approvals.ts) and the part-handler registry.

One queue for every change. A request carries parts (documents); each document kind registers
a `Handler` that makes its part live, returns it, or unlocks it. Requests are only created by the
submit endpoints of the owning modules through `submit()`.

Rules kept from the prototype (each has a unit test):
- No workflow (or no step applies) = approved at once, still logged as a request (23 Dec).
- A step with `only_if` runs only when the change touches those parts (TOUCHES on the diff rows).
- `skip_self`: skipped when the sender holds the step's role in the shop.
- Inform steps never sign; their roles are told once the request is live.
- Several roles sign one step (`with_roles`): it stays open until each role signed.
- All sign / at least n sign: the step stays open until enough of its people signed.
- Nobody approves their own change, unless nobody else could act on the step.
- Send back goes to the sender, or one step back when the workflow says `previous`.
- Deadlines: past `due_at`, a step is approved by the system, escalated or reminded once.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.approvals import org
from app.modules.approvals.models import ApprovalComment, ApprovalPart, ApprovalRequest, ApprovalStep
from app.modules.approvals.shared import (
    conflict,
    forbidden,
    invalid,
    kind_to_api,
    kind_to_db,
    not_found,
    page_list,
    utcnow,
)
from app.modules.inbox import service as inbox

KIND_LABEL = {
    "assessment": "Assessment",
    "training": "Training",
    "pathway": "Pathway",
    "paper": "Question paper",
    "workflow": "Workflow",
    "batch": "New batch",
    "employee": "New employee",
    "pathwayDelete": "Delete pathway",
    "area": "Station change",
    "level": "Level change",
}


# ---------------------------------------------------------------- step definitions
@dataclass
class StepDef:
    """One step a request will have (approvals.ts StepDef). People are user ids as strings."""

    role_code: str
    action: str  # Review | Check | Approve | Inform
    name: str | None = None
    people: list[str] | None = None
    sign_all: bool = False
    sign_n: int | None = None
    skip_self: bool = False
    only_if: list[str] | None = None
    due: dict[str, Any] | None = None
    back_to: str | None = None
    with_roles: list[dict[str, Any]] | None = None

    def to_api(self) -> dict[str, Any]:
        out: dict[str, Any] = {"role_code": self.role_code, "action": self.action}
        if self.name:
            out["name"] = self.name
        if self.people:
            out["people"] = list(self.people)
        if self.sign_all:
            out["sign"] = "all"
        elif self.sign_n is not None:
            out["sign"], out["n"] = "n", self.sign_n
        if self.skip_self:
            out["skip_self"] = True
        if self.only_if:
            out["only_if"] = list(self.only_if)
        if self.due:
            out["due"] = dict(self.due)
        if self.back_to:
            out["back_to"] = self.back_to
        if self.with_roles:
            out["with_roles"] = [dict(w) for w in self.with_roles]
        return out

    @staticmethod
    def from_api(d: dict[str, Any]) -> StepDef:
        sign = d.get("sign")
        return StepDef(
            role_code=str(d.get("role_code") or ""),
            action=str(d.get("action") or "Review"),
            name=d.get("name"),
            people=[str(p) for p in d.get("people") or []] or None,
            sign_all=sign == "all",
            sign_n=int(d.get("n") or 1) if sign == "n" else None,
            skip_self=bool(d.get("skip_self")),
            only_if=list(d.get("only_if") or []) or None,
            due=d.get("due"),
            back_to=d.get("back_to"),
            with_roles=[w for w in d.get("with_roles") or [] if w.get("role_code")] or None,
        )


_RANK = {"Review": 0, "Check": 1, "Inform": 2, "Approve": 3}


def merge_chains(*chains: list[StepDef] | None) -> list[StepDef] | None:
    """Union of several chains, each role once, Review -> Check -> Approve.

    A `None` chain = that screen needs no approval. All None -> None. One real chain keeps its own order.
    """
    if chains and all(c is None for c in chains):
        return None
    real = [c for c in chains if c]
    if len(real) == 1:
        seen: set[str] = set()
        one: list[StepDef] = []
        for s in real[0]:
            if s.role_code not in seen:
                seen.add(s.role_code)
                one.append(StepDef(**vars(s)))
        return one
    out: list[StepDef] = []
    for c in chains:
        for s in c or []:
            prev = next((x for x in out if x.role_code == s.role_code), None)
            if prev is None:
                out.append(StepDef(**vars(s)))
            elif prev.people and s.people:
                prev.people = list(dict.fromkeys([*prev.people, *s.people]))
            else:
                prev.people = None
    return sorted(out, key=lambda s: _RANK.get(s.action, 0))


# Parts of a change a step can be limited to (workflows.ts TOUCHES), matched on the diff rows.
TOUCHES: dict[str, Callable[[dict[str, Any]], bool]] = {
    "basics": lambda r: bool(
        re.fullmatch(
            r"(Name|List section|Applies to|Duration|Stations|Station specific|For all)", str(r.get("label", "")), re.I
        )
    ),
    "subtopics": lambda r: bool(re.search(r"sub-topic", str(r.get("label", "")), re.I)),
    "rules": lambda r: bool(
        re.search(r"(pass|scored|test|repeat|refresher|expir|reward|pre-test)", str(r.get("label", "")), re.I)
    ),
    "slides": lambda r: bool(re.search(r"slide", str(r.get("label", "")), re.I)),
    "questions": lambda r: (
        bool(re.match(r"(Q\d|P\d|New paper|Checklist)", str(r.get("label", "")))) or r.get("section") == "Paper"
    ),
    "items": lambda r: (
        bool(re.search(r"(training|day|stage|head|calendar)", str(r.get("label", "")), re.I))
        and r.get("section") != "Paper"
    ),
}


def touches(step: StepDef, diff: list[dict[str, Any]]) -> bool:
    if not step.only_if:
        return True
    return any(TOUCHES[k](row) for row in diff for k in step.only_if if k in TOUCHES)


def applicable_steps(
    defs: list[StepDef] | None, diff: list[dict[str, Any]], held: set[str]
) -> tuple[list[StepDef], list[str]]:
    """Steps that apply to this change, and the roles its Inform steps tell. (signing chain, inform roles)"""
    apply = [s for s in defs or [] if touches(s, diff) and not (s.skip_self and s.role_code in held)]
    inform = list(dict.fromkeys(s.role_code for s in apply if s.action == "Inform"))
    return [s for s in apply if s.action != "Inform"], inform


def chain_text(steps: list[StepDef] | None, names: dict[str, str]) -> str:
    if not steps:
        return "No workflow: it goes live at once"
    return "Signed by " + " → ".join(s.name or names.get(s.role_code, s.role_code) for s in steps)


def approval_line(steps: list[StepDef] | None, names: dict[str, str]) -> str:
    """The send screen's approval line (28 Dec)."""
    signers = [s for s in steps or [] if s.action != "Inform"]
    if not signers:
        return "No approval needed: it goes live at once."
    verb = {"Approve": "approves", "Check": "checks"}
    who = ", then ".join(
        f"{s.name or names.get(s.role_code, s.role_code)} {verb.get(s.action, 'reviews')}" for s in signers
    )
    return (
        f"Approval: {who}. They check the change. It goes live after the last one approves. "
        "If it is returned, it comes back to you as a draft with their note."
    )


def due_from(due: dict[str, Any] | None, now: datetime) -> datetime | None:
    return now + timedelta(days=int(due["days"])) if due and due.get("days") else None


# ---------------------------------------------------------------- who may act
class Directory(Protocol):
    def holders(self, role_code: str) -> list[uuid.UUID]: ...
    def is_central(self, user_id: uuid.UUID) -> bool: ...
    def code(self, role_id: uuid.UUID) -> str: ...
    def role_id(self, code: str) -> uuid.UUID: ...


class DbDirectory:
    """Role holders of one shop, read once per request (central counts in every shop)."""

    def __init__(
        self, session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, token_central: Iterable[uuid.UUID] = ()
    ) -> None:
        self.session, self.plant_id, self.shop_id = session, plant_id, shop_id
        self._holders: dict[str, list[uuid.UUID]] = {}
        self._codes: dict[uuid.UUID, str] = {}
        self._ids: dict[str, uuid.UUID] = {}
        self._token_central = set(token_central)

    def holders(self, role_code: str) -> list[uuid.UUID]:
        if role_code not in self._holders:
            self._holders[role_code] = org.people_for_role(self.session, self.plant_id, role_code, self.shop_id)
        return self._holders[role_code]

    def is_central(self, user_id: uuid.UUID) -> bool:
        return user_id in self._token_central or user_id in self.holders("central")

    def code(self, role_id: uuid.UUID) -> str:
        if role_id not in self._codes:
            self._codes.update(org.role_codes_by_id(self.session, [role_id]))
        return self._codes.get(role_id, "")

    def role_id(self, code: str) -> uuid.UUID:
        if code not in self._ids:
            self._ids.update(org.require_role_ids(self.session, self.plant_id, [code]))
        return self._ids[code]


def current_index(steps: list[ApprovalStep]) -> int:
    return next((i for i, s in enumerate(steps) if s.status == "pending"), -1)


def step_roles(s: ApprovalStep, d: Directory) -> list[str]:
    return [r for r in [d.code(s.role_id), *[str(w.get("role_code") or "") for w in s.with_roles or []]] if r]


def open_role_for(s: ApprovalStep, user_id: uuid.UUID, d: Directory) -> str | None:
    """A role of an open multi-role step this person may still sign for."""
    left = [r for r in step_roles(s, d) if r not in (s.signed_roles or [])]
    if d.is_central(user_id):
        return left[0] if left else None
    main = d.code(s.role_id)
    for r in left:
        people = (
            s.people
            if r == main
            else next((w.get("people") for w in s.with_roles or [] if w.get("role_code") == r), None)
        )
        if user_id in d.holders(r) and (not people or str(user_id) in people):
            return r
    return None


def need_people(s: ApprovalStep, d: Directory) -> list[uuid.UUID]:
    holders = d.holders(d.code(s.role_id))
    return [h for h in holders if str(h) in s.people] if s.people else holders


def can_act(
    status: str, submitted_by: uuid.UUID | None, steps: list[ApprovalStep], user_id: uuid.UUID, d: Directory
) -> bool:
    idx = current_index(steps)
    if status != "pending" or idx < 0:
        return False
    s = steps[idx]
    signed = set(s.signed or [])
    if user_id == submitted_by:
        cands = list(dict.fromkeys([*d.holders(d.code(s.role_id)), *d.holders("central")]))
        others = [
            x
            for x in cands
            if x != user_id and str(x) not in signed and (not s.people or str(x) in s.people or d.is_central(x))
        ]
        if others:
            return False
    if s.with_roles:
        return open_role_for(s, user_id, d) is not None
    if d.is_central(user_id):
        return True
    if str(user_id) in signed:
        return False
    return user_id in d.holders(d.code(s.role_id)) and (not s.people or str(user_id) in s.people)


def sign(steps: list[ApprovalStep], user_id: uuid.UUID | None, note: str | None, now: datetime, d: Directory) -> str:
    """Signs the pending step. Returns "partial" (step still open), "advanced" or "done"."""
    idx = current_index(steps)
    if idx < 0:
        raise conflict("No step is waiting")
    cur = steps[idx]
    if cur.with_roles and user_id is not None:
        role = open_role_for(cur, user_id, d) or d.code(cur.role_id)
        signed_roles = list(dict.fromkeys([*(cur.signed_roles or []), role]))
        left = [r for r in step_roles(cur, d) if r not in signed_roles]
        if left:
            cur.signed_roles = signed_roles
            return "partial"
    if user_id is not None and (cur.sign_all or (cur.sign_n or 1) > 1):
        need = [str(x) for x in need_people(cur, d)]
        signed = list(dict.fromkeys([*(cur.signed or []), str(user_id)]))
        want = len(need) if cur.sign_all else min(len(need), cur.sign_n or 1)
        got = len([x for x in signed if x in need])
        if got < want:
            cur.signed = signed
            return "partial"
    cur.status, cur.acted_by, cur.acted_at, cur.note = "approved", user_id, now, note
    if idx + 1 < len(steps):
        nxt = steps[idx + 1]
        nxt.status, nxt.due_at = "pending", due_from(nxt.due, now)
        return "advanced"
    return "done"


def send_back_steps(steps: list[ApprovalStep], user_id: uuid.UUID, note: str, now: datetime) -> str:
    """Returns "previous" (one step back looks again) or "sender" (the request is sent back)."""
    idx = current_index(steps)
    if idx < 0:
        raise conflict("No step is waiting")
    cur = steps[idx]
    if cur.back_to == "previous" and idx > 0:
        prev = steps[idx - 1]
        cur.status, cur.signed = "waiting", None
        prev.status, prev.acted_by, prev.acted_at, prev.signed, prev.due_at = (
            "pending",
            None,
            None,
            None,
            due_from(prev.due, now),
        )
        return "previous"
    cur.status, cur.acted_by, cur.acted_at, cur.note = "sent-back", user_id, now, note
    return "sender"


def deadline_step(steps: list[ApprovalStep], now: datetime, d: Directory) -> str | None:
    """One late pending step: "auto-approved"/"done", "escalated" or "reminded"; None when not late."""
    idx = current_index(steps)
    if idx < 0:
        return None
    s = steps[idx]
    if not s.due or s.due_at is None or s.escalated or s.due_at >= now:
        return None
    then = s.due.get("then")
    if then == "auto":
        res = sign(steps, None, "Approved automatically: past the deadline", now, d)
        return "done" if res == "done" else "auto-approved"
    to = s.due.get("to_role_code") if then == "escalate" else None
    if to and to != d.code(s.role_id):
        s.role_id, s.people = d.role_id(str(to)), None
    s.escalated = True
    return "escalated" if then == "escalate" else "reminded"


# ---------------------------------------------------------------- handlers
@dataclass(frozen=True)
class Actor:
    user_id: uuid.UUID | None
    name: str
    is_central: bool = False


@dataclass
class Handler:
    on_approved: Callable[[Session, ApprovalRequest, list[uuid.UUID], Actor], None]
    on_sent_back: Callable[[Session, ApprovalRequest, list[uuid.UUID], Actor, str], None]
    on_withdrawn: Callable[[Session, ApprovalRequest, list[uuid.UUID], Actor], None]
    on_step: Callable[[Session, ApprovalRequest, list[uuid.UUID], str, str, str | None, Actor], None] | None = None


def actor_for(session: Session, user_id: str, roles: Iterable[str]) -> Actor:
    uid = uuid.UUID(user_id)
    return Actor(uid, org.user_name(session, uid), "central" in set(roles))


_HANDLERS: dict[str, Handler] = {}


def register_handler(kind: str, handler: Handler) -> None:
    """Registers what a part kind does on approve / send back / withdraw (kind in DB spelling)."""
    _HANDLERS[kind_to_db(kind)] = handler


def handler_for(kind: str) -> Handler | None:
    return _HANDLERS.get(kind_to_db(kind))


@dataclass
class PartIn:
    kind: str
    document_id: uuid.UUID
    label: str
    version: str
    change: str | None = None
    payload: dict[str, Any] | None = None


@dataclass
class PartProvider:
    """Lets a module put its documents inside another module's request (pathway + papers)."""

    bundle: Callable[
        [Session, uuid.UUID, list[uuid.UUID]], tuple[list[PartIn], list[dict[str, Any]], list[StepDef] | None]
    ]
    mark_submitted: Callable[[Session, uuid.UUID, list[uuid.UUID], ApprovalRequest], None]


_PROVIDERS: dict[str, PartProvider] = {}


def register_part_provider(kind: str, provider: PartProvider) -> None:
    _PROVIDERS[kind_to_db(kind)] = provider


def part_provider(kind: str) -> PartProvider | None:
    return _PROVIDERS.get(kind_to_db(kind))


PreviewFn = Callable[[Session, uuid.UUID, Actor, list[uuid.UUID], list[uuid.UUID]], dict[str, Any]]
_PREVIEWS: dict[str, PreviewFn] = {}


def register_preview(kind: str, fn: PreviewFn) -> None:
    """GET /submission-previews?kind=...: each owning module registers its own preview."""
    _PREVIEWS[kind_to_api(kind)] = fn


def preview(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    kind: str,
    document_ids: list[uuid.UUID],
    paper_ids: list[uuid.UUID],
) -> dict[str, Any]:
    fn = _PREVIEWS.get(kind)
    if fn is None:
        raise invalid(f"no preview for kind {kind} in this release")
    return fn(session, plant_id, actor, document_ids, paper_ids)


def _parts_by_kind(session: Session, req: ApprovalRequest) -> dict[str, list[uuid.UUID]]:
    out: dict[str, list[uuid.UUID]] = {}
    for p in session.scalars(select(ApprovalPart).where(ApprovalPart.request_id == req.id).order_by(ApprovalPart.seq)):
        out.setdefault(p.kind, []).append(uuid.UUID(p.doc_key))
    return out


def _each(session: Session, req: ApprovalRequest, fn: Callable[[Handler, list[uuid.UUID]], None]) -> None:
    for kind, ids in _parts_by_kind(session, req).items():
        h = _HANDLERS.get(kind)
        if h is not None:
            fn(h, ids)


# ---------------------------------------------------------------- DB operations
def _steps(session: Session, request_id: uuid.UUID) -> list[ApprovalStep]:
    return list(
        session.scalars(select(ApprovalStep).where(ApprovalStep.request_id == request_id).order_by(ApprovalStep.seq))
    )


def get_request(session: Session, plant_id: uuid.UUID, request_id: uuid.UUID) -> ApprovalRequest:
    r = session.get(ApprovalRequest, request_id)
    if r is None or r.plant_id != plant_id:
        raise not_found("approval request")
    return r


def _inform_live(session: Session, req: ApprovalRequest, submitter: str) -> None:
    if not req.inform_roles:
        return
    names = org.role_names(session, req.plant_id)
    inbox.log_activity(
        session,
        req.plant_id,
        req.shop_id,
        "Skillsense",
        "told",
        f"{', '.join(names.get(r, r) for r in req.inform_roles)} about {req.title} {req.version_label}",
        req.link,
    )
    inbox.notify_roles(
        session,
        req.plant_id,
        req.shop_id,
        list(req.inform_roles),
        f"{req.title} {req.version_label} is live",
        req.link,
        f"{KIND_LABEL.get(req.kind, req.kind)} · sent by {submitter}",
    )


def submit(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    shop_id: uuid.UUID,
    kind: str,
    parts: list[PartIn],
    title: str,
    version_label: str,
    link: str,
    diff: list[dict[str, Any]],
    note: str,
    steps: list[StepDef] | None,
) -> ApprovalRequest:
    """Creates a request. With no step left to sign it is approved at once and its parts go live."""
    now = utcnow()
    held = org.roles_held(session, actor.user_id, shop_id) if actor.user_id else set()
    chain, inform = applicable_steps(steps, diff, held)
    req = ApprovalRequest(
        plant_id=plant_id,
        shop_id=shop_id,
        kind=kind_to_db(kind),
        title=title,
        version_label=version_label,
        link=link,
        submitted_by=actor.user_id,
        submitted_at=now,
        note=note or "",
        diff=diff,
        status="pending" if chain else "approved",
        inform_roles=inform or None,
        decided_at=None if chain else now,
        created_by=actor.user_id,
    )
    session.add(req)
    session.flush()
    for i, p in enumerate(parts):
        session.add(
            ApprovalPart(
                plant_id=plant_id,
                request_id=req.id,
                seq=i,
                kind=kind_to_db(p.kind),
                doc_key=str(p.document_id),
                label=p.label,
                version_label=p.version,
                change_kind=p.change,
                payload=p.payload,
                created_by=actor.user_id,
            )
        )
    if not chain:
        session.flush()
        _each(session, req, lambda h, ids: h.on_approved(session, req, ids, actor))
        _inform_live(session, req, actor.name)
        inbox.log_activity(
            session,
            plant_id,
            shop_id,
            actor.name,
            "published",
            f"{title} {version_label} (auto-approved: no workflow)",
            link,
            actor.user_id,
        )
        session.flush()
        return req
    ids = org.require_role_ids(session, plant_id, [s.role_code for s in chain])
    for w in (w for s in chain for w in s.with_roles or []):
        org.require_role_ids(session, plant_id, [str(w.get("role_code"))])
    for i, s in enumerate(chain):
        session.add(
            ApprovalStep(
                plant_id=plant_id,
                request_id=req.id,
                seq=i,
                role_id=ids[s.role_code],
                action=s.action,
                name=s.name,
                people=s.people,
                sign_all=s.sign_all,
                sign_n=s.sign_n,
                skip_self=s.skip_self,
                only_if=s.only_if,
                due=s.due,
                back_to=s.back_to,
                with_roles=s.with_roles,
                status="pending" if i == 0 else "waiting",
                due_at=due_from(s.due, now) if i == 0 else None,
                created_by=actor.user_id,
            )
        )
    inbox.log_activity(
        session,
        plant_id,
        shop_id,
        actor.name,
        "submitted",
        f"{title} {version_label} for approval",
        f"/approvals/{req.id}",
        actor.user_id,
    )
    session.flush()
    return req


def _comment(session: Session, req: ApprovalRequest, actor: Actor, text: str) -> ApprovalComment:
    c = ApprovalComment(plant_id=req.plant_id, request_id=req.id, body=text, created_by=actor.user_id)
    session.add(c)
    return c


def _directory(session: Session, req: ApprovalRequest, actor: Actor) -> DbDirectory:
    return DbDirectory(
        session, req.plant_id, req.shop_id, [actor.user_id] if actor.is_central and actor.user_id else []
    )


def approve(
    session: Session, plant_id: uuid.UUID, request_id: uuid.UUID, actor: Actor, note: str | None
) -> ApprovalRequest:
    req = get_request(session, plant_id, request_id)
    steps = _steps(session, req.id)
    d = _directory(session, req, actor)
    if req.status != "pending":
        raise conflict("The request is not waiting for approval")
    if actor.user_id is None or not can_act(req.status, req.submitted_by, steps, actor.user_id, d):
        raise forbidden("You cannot act on this step")
    now = utcnow()
    idx = current_index(steps)
    res = sign(steps, actor.user_id, note, now, d)
    if note:
        _comment(session, req, actor, note)
    if res == "partial":
        session.flush()
        return req
    st = steps[idx]
    _each(
        session,
        req,
        lambda h, ids: h.on_step(session, req, ids, st.action, d.code(st.role_id), note, actor) if h.on_step else None,
    )
    if res == "done":
        req.status, req.decided_at = "approved", now
        session.flush()
        _each(session, req, lambda h, ids: h.on_approved(session, req, ids, actor))
        _inform_live(session, req, org.user_name(session, req.submitted_by))
        inbox.log_activity(
            session,
            plant_id,
            req.shop_id,
            actor.name,
            "approved",
            f"{req.title} {req.version_label}, now live",
            req.link,
            actor.user_id,
        )
    else:
        inbox.log_activity(
            session,
            plant_id,
            req.shop_id,
            actor.name,
            "reviewed",
            f"{req.title} {req.version_label}",
            f"/approvals/{req.id}",
            actor.user_id,
        )
    session.flush()
    return req


def send_back(session: Session, plant_id: uuid.UUID, request_id: uuid.UUID, actor: Actor, note: str) -> ApprovalRequest:
    req = get_request(session, plant_id, request_id)
    steps = _steps(session, req.id)
    d = _directory(session, req, actor)
    if req.status != "pending":
        raise conflict("The request is not waiting for approval")
    if actor.user_id is None or not can_act(req.status, req.submitted_by, steps, actor.user_id, d):
        raise forbidden("You cannot act on this step")
    now = utcnow()
    where = send_back_steps(steps, actor.user_id, note, now)
    _comment(session, req, actor, note)
    if where == "previous":
        inbox.log_activity(
            session,
            plant_id,
            req.shop_id,
            actor.name,
            "sent back",
            f"{req.title} {req.version_label} to the step before",
            f"/approvals/{req.id}",
            actor.user_id,
        )
        session.flush()
        return req
    req.status, req.decided_at = "sent-back", now
    session.flush()
    _each(session, req, lambda h, ids: h.on_sent_back(session, req, ids, actor, note))
    inbox.log_activity(
        session,
        plant_id,
        req.shop_id,
        actor.name,
        "sent back",
        f"{req.title} {req.version_label}",
        req.link,
        actor.user_id,
    )
    session.flush()
    return req


def withdraw(session: Session, plant_id: uuid.UUID, request_id: uuid.UUID, actor: Actor) -> ApprovalRequest:
    """Only the sender or central withdraws, and only while it waits."""
    req = get_request(session, plant_id, request_id)
    if req.status != "pending":
        raise conflict("Only a waiting request can be withdrawn")
    if actor.user_id != req.submitted_by and not (
        actor.is_central or (actor.user_id and _directory(session, req, actor).is_central(actor.user_id))
    ):
        raise forbidden("Only the sender or the central team can withdraw")
    req.status, req.withdrawn_at = "withdrawn", utcnow()
    session.flush()
    _each(session, req, lambda h, ids: h.on_withdrawn(session, req, ids, actor))
    session.flush()
    return req


def comment(session: Session, plant_id: uuid.UUID, request_id: uuid.UUID, actor: Actor, text: str) -> dict[str, Any]:
    req = get_request(session, plant_id, request_id)
    c = _comment(session, req, actor, text)
    session.flush()
    return {"id": c.id, "by": c.created_by, "at": c.created_at, "text": c.body}


def _approve_all(session: Session, req: ApprovalRequest, actor: Actor) -> None:
    _each(session, req, lambda h, ids: h.on_approved(session, req, ids, actor))


def check_deadlines(session: Session, plant_id: uuid.UUID, now: datetime | None = None) -> list[str]:
    """Job `approval-deadlines`: remind, escalate or auto-approve late steps. Returns what it did."""
    now = now or utcnow()
    did: list[str] = []
    system = Actor(None, "Skillsense")
    reqs = session.scalars(
        select(ApprovalRequest).where(ApprovalRequest.plant_id == plant_id, ApprovalRequest.status == "pending")
    )
    for req in list(reqs):
        steps = _steps(session, req.id)
        d = DbDirectory(session, plant_id, req.shop_id)
        res = deadline_step(steps, now, d)
        if res is None:
            continue
        if res == "done":
            req.status, req.decided_at = "approved", now
            session.flush()
            _approve_all(session, req, system)
            _inform_live(session, req, org.user_name(session, req.submitted_by))
        verb = "auto-approved" if res in ("done", "auto-approved") else res
        inbox.log_activity(
            session,
            plant_id,
            req.shop_id,
            "Skillsense",
            verb,
            f"{req.title} {req.version_label} (step past its deadline)",
            f"/approvals/{req.id}",
        )
        did.append(f"{verb}: {req.title}")
    session.flush()
    return did


# ---------------------------------------------------------------- reading
def request_out(
    session: Session,
    req: ApprovalRequest,
    viewer: uuid.UUID | None,
    d: Directory | None = None,
    steps: list[ApprovalStep] | None = None,
) -> dict[str, Any]:
    steps = steps if steps is not None else _steps(session, req.id)
    d = d or DbDirectory(session, req.plant_id, req.shop_id)
    parts = list(
        session.scalars(select(ApprovalPart).where(ApprovalPart.request_id == req.id).order_by(ApprovalPart.seq))
    )
    comments = list(
        session.scalars(
            select(ApprovalComment).where(ApprovalComment.request_id == req.id).order_by(ApprovalComment.created_at)
        )
    )
    return {
        "id": req.id,
        "plant_id": req.plant_id,
        "kind": kind_to_api(req.kind),
        "shop_id": req.shop_id,
        "parts": [
            {
                "kind": kind_to_api(p.kind),
                "document_id": p.doc_key,
                "label": p.label,
                "version": p.version_label,
                **({"change": p.change_kind} if p.change_kind else {}),
            }
            for p in parts
        ],
        "title": req.title,
        "version": req.version_label,
        "link": req.link,
        "submitted_by": req.submitted_by,
        "submitted_at": req.submitted_at,
        "note": req.note,
        "diff": req.diff or [],
        "steps": [
            {
                "seq": s.seq,
                "role_code": d.code(s.role_id),
                "action": s.action,
                "name": s.name,
                "status": s.status,
                "by_id": s.acted_by,
                "at": s.acted_at,
                "note": s.note,
                "people": s.people or [],
                "signed": s.signed or [],
                "signed_roles": s.signed_roles or [],
                "with_roles": [str(w.get("role_code")) for w in s.with_roles or []],
                "due_at": s.due_at,
                "escalated": s.escalated,
            }
            for s in steps
        ],
        "status": req.status,
        "comments": [{"id": c.id, "by": c.created_by, "at": c.created_at, "text": c.body} for c in comments],
        "inform_role_codes": req.inform_roles or [],
        "can_act": bool(viewer and can_act(req.status, req.submitted_by, steps, viewer, d)),
    }


def list_requests(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    shop_id: uuid.UUID | None,
    status: str | None,
    kind: str | None,
    waiting_for_me: bool,
    submitted_by_me: bool,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(ApprovalRequest).where(ApprovalRequest.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(ApprovalRequest.shop_id == shop_id)
    if status:
        stmt = stmt.where(ApprovalRequest.status == status)
    if kind:
        stmt = stmt.where(ApprovalRequest.kind == kind_to_db(kind))
    if submitted_by_me:
        stmt = stmt.where(ApprovalRequest.submitted_by == actor.user_id)
    if waiting_for_me:
        stmt = stmt.where(ApprovalRequest.status == "pending")
    reqs = list(session.scalars(stmt.order_by(ApprovalRequest.submitted_at.desc(), ApprovalRequest.id)))
    dirs: dict[uuid.UUID, DbDirectory] = {}
    out: list[ApprovalRequest] = []
    for r in reqs:
        d = dirs.setdefault(r.shop_id, _directory(session, r, actor))
        steps = _steps(session, r.id)
        if waiting_for_me and not (actor.user_id and can_act(r.status, r.submitted_by, steps, actor.user_id, d)):
            continue
        out.append(r)
    rows, page = page_list(out, cursor, limit)
    return [request_out(session, r, actor.user_id, dirs[r.shop_id]) for r in rows], page
