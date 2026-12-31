"""Pathways: versioned pathway documents, groups, deleted-pathway records and stage gates.

Port of frontend/src/store/pathways.ts, pathwayGroups.ts, pathwayDelete.ts, gates.ts and
evaluation.ts gateQueue. Pure rules live in rules.py and are re-exported here.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, cast

from sqlalchemy import bindparam, func, select, text
from sqlalchemy.orm import Session

from app.modules.approvals import org
from app.modules.approvals import service as approvals
from app.modules.approvals.models import ApprovalRequest
from app.modules.approvals.service import Actor, PartIn, StepDef, merge_chains
from app.modules.approvals.shared import conflict, forbidden, invalid, locked, not_found, page_list, utcnow
from app.modules.approvals.versioning import (
    apply_edit,
    check_if_match,
    discard,
    etag,
    header_state,
    mark_sent_back,
    mark_submitted,
    mark_withdrawn,
    meta,
    same,
    version_label,
)
from app.modules.inbox import service as inbox
from app.modules.pathways.models import (
    GatePass,
    MissingPathway,
    MissingPathwayMember,
    Pathway,
    PathwayGroup,
    PathwayItem,
    PathwayStage,
    PathwayStageTraining,
    PathwayVersion,
)
from app.modules.pathways.rules import (
    GROUP_COLORS,
    TrainingView,
    apply_sequence,
    is_gate,
    move_key,
    new_stage_key,
    normalize,
    order_clashes,
    pathway_diff,
    pathway_issues,
    pathway_key,
    place_item,
    sequence_diff,
    sync_items,
    waiting_at,
)
from app.modules.trainings import service as trainings
from app.modules.trainings.models import MainHead
from app.modules.workflows import service as workflows

__all__ = ["apply_sequence", "order_clashes", "pathway_diff", "pathway_issues", "place_item", "sync_items"]


# ---------------------------------------------------------------- loading
def get_header(session: Session, plant_id: uuid.UUID, pathway_id: uuid.UUID) -> Pathway:
    p = session.get(Pathway, pathway_id)
    if p is None or p.plant_id != plant_id or p.deleted_at is not None:
        raise not_found("pathway")
    return p


def scope_of(p: Pathway) -> dict[str, Any]:
    return {
        "shop_id": str(p.shop_id),
        "category_id": str(p.category_id),
        "vertical": p.vertical,
        "shop_group": p.shop_group,
        "area": p.area,
        "unique_group": p.unique_group,
        "unique_name": p.unique_name,
    }


def _load_versions(session: Session, p: Pathway, ids: list[uuid.UUID | None]) -> dict[uuid.UUID, dict[str, Any]]:
    vids = {i for i in ids if i is not None}
    if not vids:
        return {}
    vs = list(session.scalars(select(PathwayVersion).where(PathwayVersion.id.in_(vids))))
    items: dict[uuid.UUID, list[PathwayItem]] = {}
    for i in session.scalars(
        select(PathwayItem)
        .where(PathwayItem.pathway_version_id.in_(vids))
        .order_by(PathwayItem.start_day, PathwayItem.seq, PathwayItem.created_at)
    ):
        items.setdefault(i.pathway_version_id, []).append(i)
    stages: dict[uuid.UUID, list[PathwayStage]] = {}
    for s in session.scalars(
        select(PathwayStage).where(PathwayStage.pathway_version_id.in_(vids)).order_by(PathwayStage.seq)
    ):
        stages.setdefault(s.pathway_version_id, []).append(s)
    sids = [s.id for ss in stages.values() for s in ss]
    st_tr: dict[uuid.UUID, list[str]] = {}
    if sids:
        for x in session.scalars(
            select(PathwayStageTraining)
            .where(PathwayStageTraining.pathway_stage_id.in_(sids))
            .order_by(PathwayStageTraining.seq)
        ):
            st_tr.setdefault(x.pathway_stage_id, []).append(str(x.training_id))
    role_ids = [
        r
        for ss in stages.values()
        for s in ss
        for r in (s.conducted_by_role_id, s.decided_by_role_id, s.paper_by_role_id, s.escalate_to_role_id)
    ]
    codes = org.role_codes_by_id(session, role_ids)
    trig = {v: k for k, v in org.trigger_ids_by_code(session, p.plant_id).items()}

    def rc(x: uuid.UUID | None) -> str | None:
        return codes.get(x) if x else None

    out: dict[uuid.UUID, dict[str, Any]] = {}
    for v in vs:
        content = {
            "items": [
                {
                    "training_id": i.training_id,
                    "lane": i.lane,
                    "req": i.req,
                    "condition": i.condition_text,
                    "weightage": float(i.weightage) if i.weightage is not None else None,
                    "duration_unit": i.duration_unit,
                    "duration": i.days,
                    "start_day": i.start_day,
                    "order": i.seq,
                    "assignees": i.assignees,
                }
                for i in items.get(v.id, [])
            ],
            "journey": {
                "start_trigger": trig.get(v.start_trigger_id) if v.start_trigger_id else None,
                "station_type": v.station_type,
                "results_workflow_id": v.results_workflow_id,
                "stages": [
                    {
                        "stage_key": s.stage_key,
                        "name": s.name,
                        "type": s.type,
                        "conducted_by": rc(s.conducted_by_role_id),
                        "decided_by": rc(s.decided_by_role_id),
                        "paper_by": rc(s.paper_by_role_id),
                        "training_ids": st_tr.get(s.id, []),
                        "sections": s.sections,
                        "evaluators": s.evaluators,
                        "min_days": s.min_days,
                        "attempts": s.attempts,
                        "on_fail": s.on_fail,
                        "escalate_to": rc(s.escalate_to_role_id),
                        "decisions": s.decisions,
                        "needs_previous": s.needs_previous,
                        "in_order": s.in_order,
                        "retriggers": s.retriggers,
                        "on_refresher_fail": s.on_refresher_fail,
                        "batch_workflow_id": s.batch_workflow_id,
                    }
                    for s in stages.get(v.id, [])
                ],
            },
        }
        out[v.id] = normalize(content, scope_of(p))
    return out


def live_content(session: Session, p: Pathway) -> dict[str, Any] | None:
    if p.live_version_id is None:
        return None
    return _load_versions(session, p, [p.live_version_id]).get(p.live_version_id)


def working(session: Session, p: Pathway) -> dict[str, Any] | None:
    return p.draft if p.draft is not None else live_content(session, p)


def training_views(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> dict[str, TrainingView]:
    """The shop's trainings as a pathway sees them (working copy and live copy)."""
    heads = {str(h.id): h.code for h in session.scalars(select(MainHead).where(MainHead.shop_id == shop_id))}
    out: dict[str, TrainingView] = {}
    for x in trainings.shop_trainings(session, plant_id, shop_id):
        w = x.working
        if w is None:
            continue
        lv = x.live or {}
        out[str(x.t.id)] = TrainingView(
            id=str(x.t.id),
            name=str(w["name"]),
            code=x.t.code,
            hours=float(w["hours"]),
            closed=bool(w["closed"]),
            for_all=bool(w["for_all"]),
            categories=list(w["category_ids"]),
            source=str(w["source"]),
            has_stations=bool(w["station_codes"]),
            head_code=heads.get(str(w["main_head_id"]), ""),
            live=x.live is not None,
            live_closed=bool(lv.get("closed")),
            live_for_all=bool(lv.get("for_all")),
            live_categories=tuple(lv.get("category_ids") or ()),
            reward_ids=tuple(w["rules"]["reward_ids"]),
            enterprise=bool(w.get("enterprise")),
        )
    return out


def level_order(session: Session, plant_id: uuid.UUID) -> dict[str, int]:
    return {
        str(k): int(str(v["sort_order"] or 0))
        for k, v in org.outcomes(session, plant_id).items()
        if v["kind"] == "Level"
    }


# ---------------------------------------------------------------- output
def _names(session: Session, plant_id: uuid.UUID, views: dict[str, TrainingView]) -> dict[str, dict[str, str]]:
    return {
        "trainings": {k: v.name for k, v in views.items()},
        "roles": org.role_names(session, plant_id),
        "triggers": {k: k for k in org.trigger_ids_by_code(session, plant_id)},
    }


def document_out(session: Session, p: Pathway, live: dict[str, Any] | None = None) -> dict[str, Any]:
    live = live if live is not None else live_content(session, p)
    sent_back = org.user_name(session, p.sent_back_by) if p.sent_back_by else None
    return {
        "id": p.id,
        "plant_id": p.plant_id,
        "shop_id": p.shop_id,
        "category_id": p.category_id,
        "pathway_key": p.pathway_key,
        "pathway_group_id": p.pathway_group_id,
        "delete_request_id": p.delete_request_id,
        "meta": meta(p, sent_back, p.updated_at),
        "live": live,
        "draft": p.draft,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
        "created_by": p.created_by,
    }


def list_pathways(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    category_id: uuid.UUID | None,
    state: str | None,
    group_id: uuid.UUID | None,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Pathway).where(Pathway.plant_id == plant_id, Pathway.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where(Pathway.shop_id == shop_id)
    if category_id is not None:
        stmt = stmt.where(Pathway.category_id == category_id)
    if group_id is not None:
        stmt = stmt.where(Pathway.pathway_group_id == group_id)
    rows = [
        p
        for p in session.scalars(stmt.order_by(Pathway.created_at, Pathway.id))
        if not state or header_state(p) == state
    ]
    chunk, page = page_list(rows, cursor, limit)
    return [document_out(session, p) for p in chunk], page


# ---------------------------------------------------------------- versions
def write_version(
    session: Session,
    p: Pathway,
    c: dict[str, Any],
    kind: str,
    note: str,
    request_id: uuid.UUID | None,
    actor: Actor,
    minor: int = 0,
) -> PathwayVersion:
    """Makes `c` live as an immutable version row with items, stages and stage trainings."""
    j = c["journey"]
    stages = j["stages"]
    codes = [r for s in stages for r in (s["conducted_by"], s["decided_by"], s["paper_by"], s["escalate_to"]) if r]
    roles = org.require_role_ids(session, p.plant_id, codes)
    trig = org.trigger_ids_by_code(session, p.plant_id)
    version = p.version if minor else p.version + 1
    v = PathwayVersion(
        plant_id=p.plant_id,
        pathway_id=p.id,
        version=version,
        minor=minor,
        kind=kind,
        note=note,
        request_id=request_id,
        start_trigger_id=trig.get(j["start_trigger"] or ""),
        station_type=j["station_type"],
        results_workflow_id=uuid.UUID(j["results_workflow_id"]) if j["results_workflow_id"] else None,
        created_by=actor.user_id,
    )
    session.add(v)
    session.flush()
    for i in c["items"]:
        session.add(
            PathwayItem(
                plant_id=p.plant_id,
                pathway_version_id=v.id,
                training_id=uuid.UUID(i["training_id"]),
                lane=i["lane"],
                req=i["req"],
                condition_text=i["condition"],
                weightage=Decimal(str(i["weightage"])) if i["weightage"] is not None else None,
                duration_unit=i["duration_unit"],
                days=i["duration"],
                start_day=i["start_day"],
                seq=i["order"],
                assignees=i["assignees"],
            )
        )
    for k, s in enumerate(stages):
        row = PathwayStage(
            plant_id=p.plant_id,
            pathway_version_id=v.id,
            stage_key=s["stage_key"],
            seq=k,
            name=s["name"],
            type=s["type"],
            conducted_by_role_id=roles.get(s["conducted_by"] or ""),
            decided_by_role_id=roles.get(s["decided_by"] or ""),
            paper_by_role_id=roles.get(s["paper_by"] or ""),
            sections=s["sections"],
            evaluators=s["evaluators"],
            min_days=s["min_days"],
            attempts=s["attempts"]["max"],
            on_fail=s["on_fail"],
            escalate_to_role_id=roles.get(s["escalate_to"] or ""),
            decisions=s["decisions"],
            needs_previous=s["needs_previous"],
            in_order=s["in_order"],
            retriggers=s["retriggers"],
            on_refresher_fail=s["on_refresher_fail"],
            batch_workflow_id=uuid.UUID(s["batch_workflow_id"]) if s["batch_workflow_id"] else None,
        )
        session.add(row)
        session.flush()
        for n, tid in enumerate(s["training_ids"]):
            session.add(
                PathwayStageTraining(plant_id=p.plant_id, pathway_stage_id=row.id, training_id=uuid.UUID(tid), seq=n)
            )
    p.version, p.minor, p.live_version_id = version, minor, v.id
    session.flush()
    return v


def list_versions(
    session: Session, plant_id: uuid.UUID, pathway_id: uuid.UUID, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    get_header(session, plant_id, pathway_id)
    rows = list(
        session.scalars(
            select(PathwayVersion)
            .where(PathwayVersion.pathway_id == pathway_id)
            .order_by(PathwayVersion.version.desc(), PathwayVersion.minor.desc())
        )
    )
    names = org.user_names(session, [v.created_by for v in rows])
    out = [
        {
            "version": v.version,
            "minor": v.minor,
            "at": v.created_at,
            "by": names.get(v.created_by, "Skillsense") if v.created_by else "Skillsense",
            "note": v.note,
            "kind": v.kind,
            "request_id": v.request_id,
        }
        for v in rows
    ]
    return page_list(out, cursor, limit)


def version_content(
    session: Session, plant_id: uuid.UUID, pathway_id: uuid.UUID, version: int, minor: int | None = None
) -> dict[str, Any]:
    p = get_header(session, plant_id, pathway_id)
    stmt = select(PathwayVersion).where(PathwayVersion.pathway_id == p.id, PathwayVersion.version == version)
    stmt = (
        stmt.where(PathwayVersion.minor == minor) if minor is not None else stmt.order_by(PathwayVersion.minor.desc())
    )
    v = session.scalars(stmt.limit(1)).first()
    if v is None:
        raise not_found("pathway version")
    return _load_versions(session, p, [v.id])[v.id]


# ---------------------------------------------------------------- validation
def _validate(session: Session, plant_id: uuid.UUID, c: dict[str, Any], views: dict[str, TrainingView]) -> None:
    unknown = [i["training_id"] for i in c["items"] if i["training_id"] not in views]
    if unknown:
        raise invalid(f"training(s) not in this shop: {', '.join(unknown)}")
    keys = [s["stage_key"] for s in c["journey"]["stages"]]
    if len(keys) != len(set(keys)):
        raise invalid("stage keys must be unique")
    for s in c["journey"]["stages"]:
        stray = [t for t in s["training_ids"] if t not in {i["training_id"] for i in c["items"]}]
        if stray:
            raise invalid(f"stage {s['name']} names trainings that are not items of the pathway")
    roles = [
        r
        for s in c["journey"]["stages"]
        for r in (s["conducted_by"], s["decided_by"], s["paper_by"], s["escalate_to"])
        if r
    ]
    org.require_role_ids(session, plant_id, roles)
    start = c["journey"]["start_trigger"]
    if start and start not in org.trigger_ids_by_code(session, plant_id):
        raise invalid(
            f"The start trigger '{start}' does not exist. Add it in Masters > Trigger events, or pick another one."
        )
    _require_workflows(session, plant_id, c)


def _require_workflows(session: Session, plant_id: uuid.UUID, c: dict[str, Any]) -> None:
    """The results workflow and each stage's batch workflow must be workflows of this plant (not deleted)."""
    j = c["journey"]
    named = [j.get("results_workflow_id"), *(s.get("batch_workflow_id") for s in j["stages"])]
    ids = {uuid.UUID(str(x)) for x in named if x}
    if not ids:
        return
    stmt = text("SELECT id FROM workflow WHERE plant_id = :p AND id IN :i AND deleted_at IS NULL").bindparams(
        bindparam("i", expanding=True)
    )
    have = {r.id for r in session.execute(stmt, {"p": plant_id, "i": list(ids)})}
    if ids - have:
        raise invalid(
            "The pathway names a workflow that does not exist. Pick another workflow on the Journey step, or none."
        )


def _check_scope(p: Pathway, c: dict[str, Any]) -> None:
    sc = c.get("scope") or {}
    if str(sc.get("shop_id")) != str(p.shop_id) or str(sc.get("category_id")) != str(p.category_id):
        raise invalid("scope cannot change here; use PATCH (only for a pathway that was never live)")


# ---------------------------------------------------------------- writes
def _scope(shop: dict[str, Any], given: dict[str, Any]) -> dict[str, Any]:
    return {
        "shop_id": str(given["shop_id"]),
        "category_id": str(given["category_id"]),
        "vertical": given.get("vertical") or shop["vertical"],
        "shop_group": given.get("shop_group") or shop["group_name"],
        "area": given.get("area") or "Functional",
        "unique_group": given.get("unique_group") or "Group 1",
        "unique_name": given.get("unique_name") or "",
    }


def _for_category(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, category_id: uuid.UUID) -> Pathway | None:
    return session.scalar(
        select(Pathway).where(
            Pathway.plant_id == plant_id,
            Pathway.shop_id == shop_id,
            Pathway.category_id == category_id,
            Pathway.deleted_at.is_(None),
        )
    )


def create_pathway(session: Session, plant_id: uuid.UUID, actor: Actor, content: dict[str, Any]) -> Pathway:
    """Starts a pathway for a category (draft). One pathway per category in a shop (409)."""
    given = content.get("scope") or {}
    shop = org.shop_row(session, plant_id, uuid.UUID(str(given["shop_id"])))
    org.require_categories(session, plant_id, [uuid.UUID(str(given["category_id"]))])
    sc = _scope(shop, given)
    if _for_category(session, plant_id, uuid.UUID(sc["shop_id"]), uuid.UUID(sc["category_id"])):
        raise conflict("The shop already has a pathway for this category")
    views = training_views(session, plant_id, uuid.UUID(sc["shop_id"]))
    c = sync_items(normalize(content, sc), views)
    _validate(session, plant_id, c, views)
    p = Pathway(
        plant_id=plant_id,
        shop_id=uuid.UUID(sc["shop_id"]),
        category_id=uuid.UUID(sc["category_id"]),
        pathway_key=pathway_key(sc, plant_id),
        vertical=sc["vertical"],
        shop_group=sc["shop_group"],
        area=sc["area"],
        unique_group=sc["unique_group"],
        unique_name=sc["unique_name"],
        version=0,
        minor=0,
        draft=c,
        created_by=actor.user_id,
    )
    session.add(p)
    session.flush()
    cat = org.category_names(session, plant_id).get(p.category_id, str(p.category_id))
    inbox.log_activity(
        session, plant_id, p.shop_id, actor.name, "started", f"the {cat} pathway", f"/pathways/{p.id}", actor.user_id
    )
    return p


def save_draft(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    pathway_id: uuid.UUID,
    content: dict[str, Any],
    if_match: str | None,
) -> Pathway:
    p = get_header(session, plant_id, pathway_id)
    check_if_match(if_match, etag(p))
    _check_scope(p, content)
    views = training_views(session, plant_id, p.shop_id)
    c = sync_items(normalize(content, scope_of(p)), views)
    _validate(session, plant_id, c, views)
    live = live_content(session, p)
    apply_edit(p, sync_items(live, views) if live else None, c)
    session.flush()
    return p


def discard_draft(
    session: Session, plant_id: uuid.UUID, actor: Actor, pathway_id: uuid.UUID, if_match: str | None
) -> None:
    p = get_header(session, plant_id, pathway_id)
    check_if_match(if_match, etag(p))
    if p.request_id is not None:
        raise locked()
    if p.live_version_id is None:
        p.deleted_at, p.deleted_by = utcnow(), actor.user_id
    else:
        discard(p)
    session.flush()


def restore(
    session: Session, plant_id: uuid.UUID, actor: Actor, pathway_id: uuid.UUID, version: int, minor: int | None
) -> Pathway:
    p = get_header(session, plant_id, pathway_id)
    if p.request_id is not None:
        raise locked()
    p.draft = version_content(session, plant_id, pathway_id, version, minor)
    session.flush()
    return p


def rekey(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    pathway_id: uuid.UUID,
    scope: dict[str, Any],
    if_match: str | None,
) -> Pathway:
    """Changes the scope of a pathway that was never live."""
    p = get_header(session, plant_id, pathway_id)
    check_if_match(if_match, etag(p))
    if p.live_version_id is not None:
        raise conflict("Only a pathway that was never live can change its scope")
    if p.request_id is not None:
        raise locked()
    shop = org.shop_row(session, plant_id, uuid.UUID(str(scope["shop_id"])))
    org.require_categories(session, plant_id, [uuid.UUID(str(scope["category_id"]))])
    sc = _scope(shop, scope)
    other = _for_category(session, plant_id, uuid.UUID(sc["shop_id"]), uuid.UUID(sc["category_id"]))
    if other is not None and other.id != p.id:
        raise conflict("The shop already has a pathway for this category")
    p.shop_id, p.category_id = uuid.UUID(sc["shop_id"]), uuid.UUID(sc["category_id"])
    p.vertical, p.shop_group, p.area, p.unique_group, p.unique_name = (
        sc["vertical"],
        sc["shop_group"],
        sc["area"],
        sc["unique_group"],
        sc["unique_name"],
    )
    p.pathway_key = pathway_key(sc, plant_id)
    views = training_views(session, plant_id, p.shop_id)
    p.draft = sync_items(
        normalize(
            {**(p.draft or {}), "items": [i for i in (p.draft or {}).get("items", []) if i["training_id"] in views]}, sc
        ),
        views,
    )
    session.flush()
    return p


def sequence_change(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    pathway_id: uuid.UUID,
    items: list[dict[str, Any]],
    note: str,
    if_match: str | None,
) -> Pathway:
    """Day, order or duration change: live at once as a minor version; a never-live pathway edits its draft."""
    p = get_header(session, plant_id, pathway_id)
    check_if_match(if_match, etag(p))
    views = training_views(session, plant_id, p.shop_id)
    live = live_content(session, p)
    if live is None:
        if p.request_id is not None:
            raise locked()
        base = p.draft or normalize({"items": [], "journey": {"stages": []}}, scope_of(p))
        p.draft = apply_sequence(sync_items(base, views), items)
        session.flush()
        return p
    new_live = apply_sequence(sync_items(live, views), items)
    if same(new_live["items"], sync_items(live, views)["items"]):
        return p
    write_version(session, p, new_live, "sequence", note, None, actor, minor=p.minor + 1)
    if p.draft is not None and p.request_id is None:
        p.draft = apply_sequence(p.draft, items)
    cat = org.category_names(session, plant_id).get(p.category_id, "")
    inbox.log_activity(
        session,
        plant_id,
        p.shop_id,
        actor.name,
        "moved",
        f"{note} in the {cat} pathway",
        f"/pathways/{p.id}",
        actor.user_id,
    )
    session.flush()
    return p


def resync_drafts(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> None:
    """Keeps every pathway draft's items equal to what applies to its category (pathways.ts resyncStages).

    Live versions are immutable; reads of live run the same sync (viewItems).
    """
    views = None
    for p in session.scalars(
        select(Pathway).where(
            Pathway.plant_id == plant_id,
            Pathway.shop_id == shop_id,
            Pathway.deleted_at.is_(None),
            Pathway.draft.is_not(None),
        )
    ):
        if p.request_id is not None or p.draft is None:
            continue
        views = views if views is not None else training_views(session, plant_id, shop_id)
        nxt = sync_items(p.draft, views)
        if not same(nxt, p.draft):
            p.draft = nxt
    session.flush()


# ---------------------------------------------------------------- submissions
def training_changes_for(
    views: dict[str, TrainingView], session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, category_id: str
) -> list[uuid.UUID]:
    """Training drafts that go with this pathway: new for the category, or added to or taken out of it."""
    out = []
    for x in trainings.shop_trainings(session, plant_id, shop_id):
        if x.draft is None or x.t.request_id is not None:
            continue
        in_draft = category_id in x.draft["category_ids"]
        if (x.live is None and in_draft) or (
            x.live is not None and (category_id in x.live["category_ids"]) != in_draft
        ):
            out.append(x.t.id)
    return out


def _bundle(session: Session, plant_id: uuid.UUID, p: Pathway, paper_ids: list[uuid.UUID]) -> dict[str, Any]:
    if p.draft is None:
        raise conflict("The pathway has no changes to send")
    views = training_views(session, plant_id, p.shop_id)
    doc = sync_items(p.draft, views)
    live = live_content(session, p)
    live_view = sync_items(live, views) if live else None
    cat = org.category_names(session, plant_id).get(p.category_id, str(p.category_id))
    new_trainings = training_changes_for(views, session, plant_id, p.shop_id, str(p.category_id))
    tb = trainings.bundle(session, plant_id, new_trainings) if new_trainings else None
    provider = approvals.part_provider("paper") if paper_ids else None
    if paper_ids and provider is None:
        raise invalid("papers cannot be sent with a pathway yet (no paper module)")
    pb = provider.bundle(session, plant_id, paper_ids) if provider else None
    names = _names(session, plant_id, views)
    parts = [
        PartIn("pathway", p.id, f"{cat} pathway", f"v{p.version + 1}"),
        *(tb[0] if tb else []),
        *(pb[0] if pb else []),
    ]
    diff = [
        *pathway_diff(live_view, doc, names),
        *sequence_diff(live_view, doc, names["trainings"]),
        *(tb[1] if tb else []),
        *(pb[1] if pb else []),
    ]
    chain: list[StepDef] | None = merge_chains(
        workflows.flow_steps(session, plant_id, "pathway", p.shop_id), tb[2] if tb else None, pb[2] if pb else None
    )
    extra = " + ".join(
        x
        for x in [
            tb and f"{len(tb[0])} training change{'s' if len(tb[0]) > 1 else ''}",
            pb and f"{len(pb[0])} paper{'s' if len(pb[0]) > 1 else ''}",
        ]
        if x
    )
    issues = pathway_issues(doc, views, level_order(session, plant_id))
    return {
        "doc": doc,
        "cat": cat,
        "parts": parts,
        "diff": diff,
        "chain": chain or None,
        "new_trainings": new_trainings,
        "provider": provider,
        "version": f"v{p.version + 1}{f' + {extra}' if extra else ''}",
        "blocking": [i["msg"] for i in issues if i["block"]],
    }


def submit(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    pathway_id: uuid.UUID,
    note: str | None,
    paper_ids: list[uuid.UUID],
) -> ApprovalRequest:
    p = get_header(session, plant_id, pathway_id)
    if p.request_id is not None:
        raise locked()
    b = _bundle(session, plant_id, p, paper_ids)
    if b["blocking"]:
        raise invalid("; ".join(b["blocking"]))
    p.draft = b["doc"]  # the tidied draft is stored first: with no workflow, sending publishes it at once
    session.flush()
    xs = trainings.load(session, [trainings.get_header(session, plant_id, i) for i in b["new_trainings"]])
    reason = note or f"Needed for the {b['cat']} pathway"
    trainings.log_requested(session, xs, reason, actor)
    req = approvals.submit(
        session,
        plant_id,
        actor,
        p.shop_id,
        "pathway",
        b["parts"],
        f"{b['cat']} pathway",
        b["version"],
        f"/pathways/{p.id}",
        b["diff"],
        note or "",
        b["chain"],
    )
    if req.status == "pending":
        mark_submitted(p, req.id)
    trainings.mark_sent(session, b["new_trainings"], req, reason, actor)
    if b["provider"]:
        b["provider"].mark_submitted(session, plant_id, paper_ids, req)
    session.flush()
    return req


def _preview(
    session: Session, plant_id: uuid.UUID, actor: Actor, ids: list[uuid.UUID], paper_ids: list[uuid.UUID]
) -> dict[str, Any]:
    if len(ids) != 1:
        raise invalid("send one pathway at a time")
    p = get_header(session, plant_id, ids[0])
    b = _bundle(session, plant_id, p, paper_ids)
    return {
        "parts": [
            {"kind": x.kind, "document_id": x.document_id, "label": x.label, "version": x.version, "change": x.change}
            for x in b["parts"]
        ],
        "diff": b["diff"],
        "steps": [s.to_api() for s in b["chain"]] if b["chain"] else None,
        "approval_line": approvals.approval_line(b["chain"], org.role_names(session, plant_id)),
        "blocking_issues": b["blocking"],
    }


def _on_approved(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor) -> None:
    for i in ids:
        p = session.get(Pathway, i)
        if p is None:
            continue
        if p.draft is not None:
            views = training_views(session, p.plant_id, p.shop_id)
            write_version(
                session, p, sync_items(p.draft, views), "approved", req.note or "Pathway updated", req.id, actor
            )
            p.draft = None
        p.request_id = None
        p.sent_back_by = p.sent_back_at = p.sent_back_note = None
    session.flush()


def _on_sent_back(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor, note: str) -> None:
    for i in ids:
        p = session.get(Pathway, i)
        if p is not None:
            mark_sent_back(p, actor.user_id, utcnow(), note)


def _on_withdrawn(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor) -> None:
    for i in ids:
        p = session.get(Pathway, i)
        if p is not None:
            mark_withdrawn(p)


approvals.register_handler("pathway", approvals.Handler(_on_approved, _on_sent_back, _on_withdrawn))
approvals.register_preview("pathway", _preview)


# ---------------------------------------------------------------- delete
def _people(session: Session, p: Pathway, c: dict[str, Any] | None) -> tuple[list[dict[str, Any]], int]:
    mine = org.employees_of(session, p.shop_id, p.category_id)
    tids = [uuid.UUID(i["training_id"]) for i in (c or {}).get("items", [])]
    busy = {e for e, _ in org.open_batch_members(session, tids, [e["id"] for e in mine])}  # type: ignore[misc]
    return mine, len([e for e in mine if e["id"] in busy])


def _do_delete(session: Session, p: Pathway, actor: Actor) -> None:
    """Deletes now: its people move to a placeholder and the central team is told; an unused category is dropped."""
    c = working(session, p)
    name = org.category_names(session, p.plant_id).get(p.category_id, str(p.category_id))
    mine, in_training = _people(session, p, c)
    now = utcnow()
    p.deleted_at, p.deleted_by, p.pathway_group_id, p.delete_request_id = now, actor.user_id, None, None
    session.flush()
    if not mine:
        used = session.scalar(
            select(Pathway.id)
            .where(Pathway.plant_id == p.plant_id, Pathway.category_id == p.category_id, Pathway.deleted_at.is_(None))
            .limit(1)
        )
        org.drop_category_if_unused(session, p.plant_id, p.category_id, actor.user_id, used is not None)
        inbox.log_activity(
            session, p.plant_id, p.shop_id, actor.name, "removed", f"the {name} pathway", "/pathways", actor.user_id
        )
        return
    m = MissingPathway(
        plant_id=p.plant_id,
        shop_id=p.shop_id,
        pathway_key=p.pathway_key,
        category_id=p.category_id,
        name=name,
        in_training=in_training,
        created_by=actor.user_id,
    )
    session.add(m)
    session.flush()
    for e in mine:
        session.add(MissingPathwayMember(plant_id=p.plant_id, missing_pathway_id=m.id, employee_id=e["id"]))
    org.hold_employees(session, [cast(uuid.UUID, e["id"]) for e in mine], name, now)
    inbox.log_activity(
        session,
        p.plant_id,
        p.shop_id,
        actor.name,
        "deleted",
        f"{name}; {len(mine)} people need a pathway",
        f"/pathways/assign?m={m.id}",
        actor.user_id,
    )
    session.flush()


def _delete_parts(session: Session, p: Pathway) -> tuple[list[PartIn], list[dict[str, Any]], str]:
    c = working(session, p)
    name = org.category_names(session, p.plant_id).get(p.category_id, str(p.category_id))
    mine, in_training = _people(session, p, c)
    diff = [
        {
            "kind": "removed",
            "section": "Pathway",
            "label": name,
            "before": f"{len((c or {}).get('items', []))} trainings",
        },
        {
            "kind": "changed",
            "section": "People",
            "label": "Have this pathway",
            "before": str(len(mine)),
            "after": "Temporary pathway",
        },
        {"kind": "changed", "section": "People", "label": "In training now", "before": str(in_training)},
    ]
    return [PartIn("pathway_delete", p.id, f"Delete {name} pathway", "Delete")], diff, name


def delete_pathway(session: Session, plant_id: uuid.UUID, actor: Actor, pathway_id: uuid.UUID) -> dict[str, Any]:
    """Deletes at once, or asks to when the shop has a "Deleting a pathway" workflow (done | pending)."""
    p = get_header(session, plant_id, pathway_id)
    if p.request_id is not None:
        raise locked()
    if p.delete_request_id is not None:
        raise conflict("A delete of this pathway is already waiting for approval", "request-waiting")
    steps = workflows.flow_steps(session, plant_id, "pathway_delete", p.shop_id)
    if not steps:
        _do_delete(session, p, actor)
        return {"status": "done", "approval_request_id": None, "resource_id": p.id}
    parts, diff, name = _delete_parts(session, p)
    req = approvals.submit(
        session,
        plant_id,
        actor,
        p.shop_id,
        "pathway_delete",
        parts,
        f"Delete {name} pathway",
        "delete",
        f"/pathways/{p.id}",
        diff,
        "",
        steps,
    )
    if req.status == "pending":
        p.delete_request_id = req.id
        session.flush()
        return {"status": "pending", "approval_request_id": req.id, "resource_id": p.id}
    return {"status": "done", "approval_request_id": req.id, "resource_id": p.id}


def _delete_preview(
    session: Session, plant_id: uuid.UUID, actor: Actor, ids: list[uuid.UUID], _papers: list[uuid.UUID]
) -> dict[str, Any]:
    if len(ids) != 1:
        raise invalid("delete one pathway at a time")
    p = get_header(session, plant_id, ids[0])
    parts, diff, _ = _delete_parts(session, p)
    steps = workflows.flow_steps(session, plant_id, "pathway_delete", p.shop_id)
    return {
        "parts": [
            {"kind": x.kind, "document_id": x.document_id, "label": x.label, "version": x.version} for x in parts
        ],
        "diff": diff,
        "steps": [s.to_api() for s in steps] if steps else None,
        "approval_line": approvals.approval_line(steps, org.role_names(session, plant_id)),
        "blocking_issues": ["The pathway is in review; withdraw it first"] if p.request_id else [],
    }


def _del_approved(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor) -> None:
    for i in ids:
        p = session.get(Pathway, i)
        if p is not None and p.deleted_at is None:
            p.delete_request_id = None
            _do_delete(session, p, actor)


def _del_clear(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], *_: Any) -> None:
    for i in ids:
        p = session.get(Pathway, i)
        if p is not None:
            p.delete_request_id = None
    session.flush()


approvals.register_handler("pathway_delete", approvals.Handler(_del_approved, _del_clear, _del_clear))
approvals.register_preview("pathway_delete", _delete_preview)


# ---------------------------------------------------------------- groups
def group_out(g: PathwayGroup) -> dict[str, Any]:
    return {
        "id": g.id,
        "plant_id": g.plant_id,
        "shop_id": g.shop_id,
        "name": g.name,
        "color": g.color,
        "created_at": g.created_at,
        "updated_at": g.updated_at,
        "created_by": g.created_by,
    }


def get_group(session: Session, plant_id: uuid.UUID, group_id: uuid.UUID) -> PathwayGroup:
    g = session.get(PathwayGroup, group_id)
    if g is None or g.plant_id != plant_id or g.deleted_at is not None:
        raise not_found("pathway group")
    return g


def list_groups(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(PathwayGroup).where(PathwayGroup.plant_id == plant_id, PathwayGroup.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where(PathwayGroup.shop_id == shop_id)
    rows = list(session.scalars(stmt.order_by(PathwayGroup.seq, PathwayGroup.created_at)))
    chunk, page = page_list(rows, cursor, limit)
    return [group_out(g) for g in chunk], page


def add_group(session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, name: str) -> PathwayGroup:
    """Colours come from the app theme, in order (pathwayGroups.ts GROUP_COLORS)."""
    org.shop_row(session, plant_id, shop_id)
    n = int(
        session.scalar(
            select(func.count())
            .select_from(PathwayGroup)
            .where(PathwayGroup.shop_id == shop_id, PathwayGroup.deleted_at.is_(None))
        )
        or 0
    )
    g = PathwayGroup(
        plant_id=plant_id,
        shop_id=shop_id,
        name=name.strip(),
        color=GROUP_COLORS[n % len(GROUP_COLORS)],
        seq=n,
        created_by=actor.user_id,
    )
    session.add(g)
    session.flush()
    return g


def rename_group(session: Session, plant_id: uuid.UUID, group_id: uuid.UUID, name: str) -> PathwayGroup:
    g = get_group(session, plant_id, group_id)
    g.name = name.strip()
    session.flush()
    return g


def remove_group(session: Session, plant_id: uuid.UUID, actor: Actor, group_id: uuid.UUID) -> None:
    """Its pathways become ungrouped."""
    g = get_group(session, plant_id, group_id)
    g.deleted_at, g.deleted_by = utcnow(), actor.user_id
    for p in session.scalars(select(Pathway).where(Pathway.pathway_group_id == g.id)):
        p.pathway_group_id = None
    session.flush()


def place(session: Session, plant_id: uuid.UUID, pathway_id: uuid.UUID, group_id: uuid.UUID | None) -> Pathway:
    p = get_header(session, plant_id, pathway_id)
    if group_id is not None:
        g = get_group(session, plant_id, group_id)
        if g.shop_id != p.shop_id:
            raise invalid("the group is of another shop")
    p.pathway_group_id = group_id
    session.flush()
    return p


# ---------------------------------------------------------------- missing pathways
def missing_out(session: Session, m: MissingPathway) -> dict[str, Any]:
    left = list(
        session.scalars(
            select(MissingPathwayMember.employee_id).where(
                MissingPathwayMember.missing_pathway_id == m.id, MissingPathwayMember.assigned_at.is_(None)
            )
        )
    )
    return {
        "id": m.id,
        "plant_id": m.plant_id,
        "pathway_key": m.pathway_key,
        "shop_id": m.shop_id,
        "category_id": m.category_id,
        "name": m.name,
        "at": m.created_at,
        "by": org.user_name(session, m.created_by) if m.created_by else "Skillsense",
        "employee_ids": left,
        "in_training": m.in_training,
    }


def list_missing(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(MissingPathway).where(MissingPathway.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(MissingPathway.shop_id == shop_id)
    rows = list(session.scalars(stmt.order_by(MissingPathway.created_at.desc())))
    chunk, page = page_list(rows, cursor, limit)
    return [missing_out(session, m) for m in chunk], page


def assign(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    missing_id: uuid.UUID,
    employee_ids: list[uuid.UUID],
    category_id: uuid.UUID,
) -> MissingPathway:
    """Gives people of a deleted pathway a category (and so the category's pathway)."""
    m = session.get(MissingPathway, missing_id)
    if m is None or m.plant_id != plant_id:
        raise not_found("deleted-pathway record")
    org.require_categories(session, plant_id, [category_id])
    rows = {
        r.employee_id: r
        for r in session.scalars(
            select(MissingPathwayMember).where(
                MissingPathwayMember.missing_pathway_id == m.id, MissingPathwayMember.assigned_at.is_(None)
            )
        )
    }
    wrong = [str(e) for e in employee_ids if e not in rows]
    if wrong:
        raise invalid(f"not waiting for a pathway here: {', '.join(wrong)}")
    now = utcnow()
    org.give_category(session, list(dict.fromkeys(employee_ids)), category_id)
    for e in employee_ids:
        rows[e].assigned_at = now
    session.flush()
    return m


# ---------------------------------------------------------------- summaries and library
def summaries(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> list[dict[str, Any]]:
    stmt = select(Pathway).where(Pathway.plant_id == plant_id, Pathway.deleted_at.is_(None))
    if shop_id is not None:
        stmt = stmt.where(Pathway.shop_id == shop_id)
    views_by: dict[uuid.UUID, dict[str, TrainingView]] = {}
    lv = level_order(session, plant_id)
    out = []
    for p in session.scalars(stmt.order_by(Pathway.created_at)):
        views = views_by.setdefault(p.shop_id, training_views(session, plant_id, p.shop_id))
        w = working(session, p)
        doc = sync_items(w, views) if w else None
        issues = pathway_issues(doc, views, lv) if doc else []
        out.append(
            {
                "pathway_id": p.id,
                "category_id": p.category_id,
                "state": header_state(p),
                "trainings": len(doc["items"]) if doc else 0,
                "people": len(org.employees_of(session, p.shop_id, p.category_id)),
                "issues": [i["msg"] for i in issues],
            }
        )
    return out


def library(session: Session, plant_id: uuid.UUID) -> list[dict[str, Any]]:
    cats = org.category_names(session, plant_id)
    out = []
    for p in session.scalars(
        select(Pathway)
        .where(Pathway.plant_id == plant_id, Pathway.deleted_at.is_(None), Pathway.live_version_id.is_not(None))
        .order_by(Pathway.created_at)
    ):
        live = live_content(session, p) or {"items": []}
        out.append(
            {
                "pathway_id": p.id,
                "shop_id": p.shop_id,
                "category_id": p.category_id,
                "name": cats.get(p.category_id, str(p.category_id)),
                "trainings": len(live["items"]),
                "version": version_label(p.version, p.minor),
            }
        )
    return out


# ---------------------------------------------------------------- copies
def _match(views: dict[str, TrainingView], src: TrainingView) -> TrainingView | None:
    live = [v for v in views.values() if v.live and not v.live_closed]
    return next((v for v in live if v.code == src.code), None) or next(
        (v for v in live if v.name.lower() == src.name.lower()), None
    )


def copy_preview(
    session: Session, plant_id: uuid.UUID, pathway_id: uuid.UUID, shop_id: uuid.UUID
) -> dict[str, list[str]]:
    p = get_header(session, plant_id, pathway_id)
    org.shop_row(session, plant_id, shop_id)
    src_views = training_views(session, plant_id, p.shop_id)
    target = training_views(session, plant_id, shop_id)
    found: list[str] = []
    missing: list[str] = []
    for i in (live_content(session, p) or p.draft or {"items": []})["items"]:
        t = src_views.get(i["training_id"])
        if t is not None:
            (found if _match(target, t) else missing).append(t.name)
    return {"found": found, "missing": missing}


def copy(
    session: Session, plant_id: uuid.UUID, actor: Actor, pathway_id: uuid.UUID, scope: dict[str, Any]
) -> dict[str, Any]:
    """Copies trainings, rules and journey into the target scope's pathway draft (matched by code, then name)."""
    p = get_header(session, plant_id, pathway_id)
    src = live_content(session, p) or p.draft
    if src is None:
        raise not_found("pathway content")
    shop = org.shop_row(session, plant_id, uuid.UUID(str(scope["shop_id"])))
    org.require_categories(session, plant_id, [uuid.UUID(str(scope["category_id"]))])
    sc = _scope(shop, scope)
    src_views = training_views(session, plant_id, p.shop_id)
    target = training_views(session, plant_id, uuid.UUID(sc["shop_id"]))
    mapping: dict[str, str] = {}
    missing: list[str] = []
    for i in src["items"]:
        t = src_views.get(i["training_id"])
        m = _match(target, t) if t else None
        if m:
            mapping[i["training_id"]] = m.id
        elif t:
            missing.append(t.name)
    doc = normalize(
        {
            "items": [
                {**i, "training_id": mapping[i["training_id"]], "assignees": None}
                for i in src["items"]
                if i["training_id"] in mapping
            ],
            "journey": {
                **src["journey"],
                "stages": [
                    {
                        **s,
                        "stage_key": new_stage_key(),
                        "training_ids": [mapping[x] for x in s["training_ids"] if x in mapping],
                    }
                    for s in src["journey"]["stages"]
                ],
            },
        },
        sc,
    )
    dst = _for_category(session, plant_id, uuid.UUID(sc["shop_id"]), uuid.UUID(sc["category_id"]))
    if dst is not None and dst.request_id is not None:
        raise locked("The target pathway is in review")
    for tid in mapping.values():  # the copied trainings now apply to the target category too
        trainings.set_category(session, plant_id, actor, uuid.UUID(tid), uuid.UUID(sc["category_id"]), True)
    if dst is None:
        dst = Pathway(
            plant_id=plant_id,
            shop_id=uuid.UUID(sc["shop_id"]),
            category_id=uuid.UUID(sc["category_id"]),
            pathway_key=pathway_key(sc, plant_id),
            vertical=sc["vertical"],
            shop_group=sc["shop_group"],
            area=sc["area"],
            unique_group=sc["unique_group"],
            unique_name=sc["unique_name"],
            version=0,
            minor=0,
            created_by=actor.user_id,
        )
        session.add(dst)
    dst.draft = doc
    session.flush()
    return {"pathway_id": dst.id, "matched": len(mapping), "missing": missing}


# ---------------------------------------------------------------- gates
def _move_roles(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[str]:
    return [
        s.role_code for s in workflows.flow_steps(session, plant_id, "stage", shop_id) or [] if s.action != "Inform"
    ]


def _waiting(session: Session, p: Pathway, employee_ids: list[uuid.UUID] | None = None) -> dict[uuid.UUID, Any]:
    """Who of the pathway's people waits at which gate (or move-on step) now."""
    live = live_content(session, p)
    if live is None:
        return {}
    views = training_views(session, p.plant_id, p.shop_id)
    doc = sync_items(live, views)
    people = [e for e in org.employees_of(session, p.shop_id, p.category_id) if not e.get("pending_request_id")]
    if employee_ids is not None:
        people = [e for e in people if e["id"] in set(employee_ids)]
    eids = [e["id"] for e in people]
    tids = [uuid.UUID(i["training_id"]) for i in doc["items"]]
    mandatory = {i["training_id"] for i in doc["items"] if i["req"] == "Mandatory"}
    done = {(str(e), str(t)) for e, t in org.done_trainings(session, eids, tids)}  # type: ignore[arg-type]
    busy = {(str(e), str(t)) for e, t in org.open_batch_members(session, tids, eids)}  # type: ignore[arg-type]
    passes = {
        (str(g.employee_id), g.stage_key) for g in session.scalars(select(GatePass).where(GatePass.pathway_id == p.id))
    }
    moves = _move_roles(session, p.plant_id, p.shop_id)
    out = {}
    for e in eids:
        w = waiting_at(str(e), doc["journey"]["stages"], mandatory, done, busy, passes, moves)
        if w is not None:
            out[e] = (w, doc["journey"]["stages"][w.stage_index])
    return out  # type: ignore[return-value]


# ---------------------------------------------------------------- one person's journey (W2-8 ports)
@dataclass
class Journey:
    """Where one person stands on the live pathway of their shop and category."""

    pathway_id: uuid.UUID
    stages: list[dict[str, Any]]
    items: dict[str, dict[str, Any]]  # training id -> pathway item (live trainings only)
    done: set[str]  # training ids passed (or marked done / skipped)
    busy: set[str]  # training ids the person is in an open batch of
    passes: set[str]  # gate and move-on pass keys
    moves: list[str]  # roles of the "Moving to the next stage" workflow
    names: dict[str, str]

    def trainings_done(self, s: dict[str, Any]) -> bool:
        must = {t for t, i in self.items.items() if i["req"] == "Mandatory"}
        return all(t in self.done and t not in self.busy for t in s["training_ids"] if t in must)

    def stage_done(self, k: int) -> bool:
        """evaluation.ts stageDone: a gate when approved; else its compulsory trainings passed and moved on."""
        s = self.stages[k]
        if is_gate(s):
            return s["stage_key"] in self.passes
        last = k == len(self.stages) - 1
        moved = last or all(move_key(s["stage_key"], n) in self.passes for n in range(len(self.moves)))
        return self.trainings_done(s) and moved

    def current(self) -> int | None:
        """Index of the first stage not done (None = the journey is complete)."""
        return next((k for k in range(len(self.stages)) if not self.stage_done(k)), None)


def journey_of(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID) -> Journey | None:
    """The person's journey, or None when their shop and category have no live pathway."""
    emp = org.employees_by_id(session, plant_id, [employee_id]).get(employee_id)
    if emp is None:
        return None
    p = _for_category(session, plant_id, cast(uuid.UUID, emp["shop_id"]), cast(uuid.UUID, emp["category_id"]))
    live = live_content(session, p) if p is not None and p.live_version_id is not None else None
    if p is None or live is None:
        return None
    views = training_views(session, plant_id, p.shop_id)
    doc = sync_items(live, views)
    items = {i["training_id"]: i for i in doc["items"]}
    tids = [uuid.UUID(t) for t in items]
    done = {str(t) for _e, t in org.done_trainings(session, [employee_id], tids)}
    busy = {str(t) for _e, t in org.open_batch_members(session, tids, [employee_id])}
    passes = {
        g.stage_key
        for g in session.scalars(
            select(GatePass).where(GatePass.pathway_id == p.id, GatePass.employee_id == employee_id)
        )
    }
    names = {k: v.name for k, v in views.items()}
    return Journey(
        p.id, doc["journey"]["stages"], items, done, busy, passes, _move_roles(session, plant_id, p.shop_id), names
    )


def batch_block(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID, training_id: uuid.UUID) -> str | None:
    """The pathway part of evaluation.ts notEligibleReason (MP-06, WF-19), or None.

    Not in their pathway; an earlier stage still open (a gate waiting for approval, a stage waiting to move on,
    or a stage to finish first); or, inside a stage set to "In order", a compulsory training above it not passed.
    shortcut: a person whose shop and category have no live pathway is not checked here (seeded and demo shops
    form batches before any pathway is approved); make it "Not in their pathway" once every shop has one.
    """
    j = journey_of(session, plant_id, employee_id)
    if j is None:
        return None
    tid = str(training_id)
    if tid not in j.items:
        return "Not in their pathway"
    k = next((n for n, s in enumerate(j.stages) if tid in s["training_ids"]), -1)
    if k > 0:
        for n in range(k):
            if j.stage_done(n):
                continue
            s = j.stages[n]
            if is_gate(s):
                return f"Waits for {s['name']} approval"
            return "Waits for approval to move on" if j.trainings_done(s) else f"Finish {s['name']} first"
    if k >= 0 and j.stages[k].get("in_order"):
        s = j.stages[k]
        must = {t for t, i in j.items.items() if i["req"] == "Mandatory"}
        for above in s["training_ids"][: s["training_ids"].index(tid)]:
            if above in must and above not in j.done:
                return f"Pass {j.names.get(above, 'the training above')} first"
    return None


def current_gate(session: Session, plant_id: uuid.UUID, employee_id: uuid.UUID) -> dict[str, Any] | None:
    """The person's current stage when it is a gate (for stations' "Area / line allocation" pass), else None."""
    j = journey_of(session, plant_id, employee_id)
    k = j.current() if j is not None else None
    if j is None or k is None or not is_gate(j.stages[k]):
        return None
    s = j.stages[k]
    return {"pathway_id": str(j.pathway_id), "stage_key": s["stage_key"], "name": s["name"], "type": s["type"]}


def gate_queue(
    session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID | None, mine: bool
) -> list[dict[str, Any]]:
    """People waiting for a decision, grouped by pathway and stage (evaluation.ts gateQueue)."""
    stmt = select(Pathway).where(
        Pathway.plant_id == plant_id, Pathway.deleted_at.is_(None), Pathway.live_version_id.is_not(None)
    )
    if shop_id is not None:
        stmt = stmt.where(Pathway.shop_id == shop_id)
    central = actor.is_central or (
        actor.user_id is not None and actor.user_id in org.people_for_role(session, plant_id, "central", None)
    )
    groups: dict[str, dict[str, Any]] = {}
    for p in session.scalars(stmt):
        for e, (w, _stage) in _waiting(session, p).items():
            if (
                mine
                and not central
                and not (w.decider and actor.user_id in org.people_for_role(session, plant_id, w.decider, p.shop_id))
            ):
                continue
            key = f"{p.id}|{w.pass_key}"
            g = groups.setdefault(
                key,
                {
                    "group_key": key,
                    "pathway_id": p.id,
                    "shop_id": p.shop_id,
                    "category_id": p.category_id,
                    "stage_key": w.pass_key,
                    "stage_name": w.title,
                    "decider_role_code": w.decider or None,
                    "employee_ids": [],
                },
            )
            g["employee_ids"].append(e)
    return sorted(groups.values(), key=lambda g: -len(g["employee_ids"]))


def pass_out(g: GatePass) -> dict[str, Any]:
    return {
        "id": g.id,
        "plant_id": g.plant_id,
        "employee_id": g.employee_id,
        "pathway_id": g.pathway_id,
        "stage_key": g.stage_key,
        "by": g.created_by,
        "at": g.created_at,
        "note": g.note,
    }


def list_passes(
    session: Session,
    plant_id: uuid.UUID,
    employee_id: uuid.UUID | None,
    pathway_id: uuid.UUID | None,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(GatePass).where(GatePass.plant_id == plant_id)
    if employee_id is not None:
        stmt = stmt.where(GatePass.employee_id == employee_id)
    if pathway_id is not None:
        stmt = stmt.where(GatePass.pathway_id == pathway_id)
    rows = list(session.scalars(stmt.order_by(GatePass.created_at.desc(), GatePass.id)))
    chunk, page = page_list(rows, cursor, limit)
    return [pass_out(g) for g in chunk], page


def approve_gate(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    pathway_id: uuid.UUID,
    stage_key: str,
    employee_ids: list[uuid.UUID],
    note: str | None,
) -> list[GatePass]:
    """Moves people past a gate: only the decider (or central), only people waiting there now (ST-70)."""
    p = get_header(session, plant_id, pathway_id)
    if not employee_ids:
        raise invalid("employee_ids is empty")
    waiting = _waiting(session, p, list(dict.fromkeys(employee_ids)))
    here = {e: w for e, (w, _s) in waiting.items() if w.pass_key == stage_key}
    wrong = [str(e) for e in employee_ids if e not in here]
    if wrong:
        raise invalid(f"not waiting at this stage: {', '.join(wrong)}")
    decider = next(iter(here.values())).decider
    central = actor.is_central or (
        actor.user_id is not None and actor.user_id in org.people_for_role(session, plant_id, "central", None)
    )
    if not central and not (decider and actor.user_id in org.people_for_role(session, plant_id, decider, p.shop_id)):
        raise forbidden("Only the stage's decider can move people past it")
    out = []
    for e in dict.fromkeys(employee_ids):
        old = session.scalar(
            select(GatePass).where(
                GatePass.employee_id == e, GatePass.pathway_id == p.id, GatePass.stage_key == stage_key
            )
        )
        if old is not None:
            session.delete(old)
            session.flush()
        g = GatePass(
            plant_id=plant_id, employee_id=e, pathway_id=p.id, stage_key=stage_key, note=note, created_by=actor.user_id
        )
        session.add(g)
        out.append(g)
    session.flush()
    title = next(iter(here.values())).title
    n = len(out)
    inbox.log_activity(
        session,
        plant_id,
        p.shop_id,
        actor.name,
        "approved",
        f"{n} {'person' if n == 1 else 'people'} past {title}",
        "/approvals/stages",
        actor.user_id,
    )
    return out
