"""Trainings: versioned drafts, list sections, materials, log, refresher trainings, submissions.

Port of frontend/src/store/trainings.ts. Pure rules live in rules.py and are re-exported here.
The draft is JSON in the API shape (TrainingContent without code/templates/refresher_id, which are
header facts). Approval writes an immutable training_version row with its child rows.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any, cast

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.approvals import org
from app.modules.approvals import service as approvals
from app.modules.approvals.models import ApprovalRequest
from app.modules.approvals.service import Actor, PartIn, StepDef, merge_chains
from app.modules.approvals.shared import conflict, forbidden, invalid, locked, not_found, page_list, page_query, utcnow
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
)
from app.modules.inbox import service as inbox
from app.modules.trainings.models import (
    MainHead,
    Training,
    TrainingLog,
    TrainingMaterial,
    TrainingSubtopic,
    TrainingSuggestionDismissal,
    TrainingVersion,
    TrainingVersionCategory,
    TrainingVersionReward,
    TrainingVersionStation,
)
from app.modules.trainings.rules import (
    GroupName,
    Names,
    badge,
    change_kind,
    close_warning,
    default_criterion,
    default_rules,
    expiry_on,
    fill_rules,
    min_days_of,
    name_key,
    name_problems,
    new_key,
    next_code,
    paper_type_for_maker,
    refresher_draft,
    refresher_overwrites,
    refresher_updated,
    training_diff,
    training_issues,
)
from app.modules.workflows import service as workflows

__all__ = [
    "default_rules",
    "expiry_on",
    "min_days_of",
    "name_problems",
    "normalize",
    "refresher_draft",
    "training_diff",
    "training_issues",
]

RULE_KEYS = (
    "method",
    "test_plan",
    "criterion",
    "reward_ids",
    "freq",
    "count",
    "result_basis",
    "refresher",
    "refresher_paper",
    "expiry",
    "expiry_plan",
    "retrigger",
    "api",
)


# ---------------------------------------------------------------- content shape
def _crit(c: dict[str, Any] | None, fmt: str) -> dict[str, Any]:
    c = c or default_criterion(fmt)
    kind = str(c.get("type") or "Score")
    if kind == "OkNg":  # the DB keeps Score/None; OK/NG passes only when every point is OK
        return {"type": "Score", "score": 100}
    score = c.get("score")
    return {"type": kind, "score": int(score) if score is not None else (0 if kind == "None" else 70)}


def _period(p: dict[str, Any] | None) -> dict[str, Any] | None:
    if not p or p.get("n") in (None, "") or not p.get("unit"):
        return None
    return {"n": int(p["n"]), "unit": str(p["unit"])}


def normalize(c: dict[str, Any]) -> dict[str, Any]:
    """The stored form of TrainingContent: every field present, defaults filled, header facts removed.

    The same function shapes a draft and a rebuilt live version, so "changed back to live" compares equal.
    """
    fmt = str(c.get("format") or "Classroom")
    rules = fill_rules(fmt, c.get("rules"))
    rules = {k: rules.get(k) for k in RULE_KEYS}
    rules["criterion"] = _crit(rules.get("criterion"), fmt)
    rules["reward_ids"] = [str(x) for x in rules.get("reward_ids") or []]
    rules["count"] = int(rules.get("count") or 1)
    rules["refresher"] = _period(rules.get("refresher"))
    rules["expiry"] = _period(rules.get("expiry"))
    rules["refresher_paper"] = bool(rules.get("refresher_paper"))
    hours = c.get("hours")
    return {
        "name": str(c.get("name") or ""),
        "main_head_id": str(c.get("main_head_id")),
        "format": fmt,
        "hours": float(hours) if hours is not None else 1.0,
        "min_days": int(c["min_days"]) if c.get("min_days") is not None else None,
        "subtopics": [
            {
                "subtopic_key": str(s.get("subtopic_key") or new_key()),
                "title": str(s.get("title") or ""),
                "criterion": _crit(s.get("criterion"), fmt),
            }
            for s in c.get("subtopics") or []
        ],
        "category_ids": [str(x) for x in c.get("category_ids") or []],
        "for_all": bool(c.get("for_all")),
        "enterprise": bool(c.get("enterprise")),
        "station_codes": [str(x) for x in c.get("station_codes") or []],
        "station_specific": bool(c.get("station_specific")),
        "paper_type": str(c.get("paper_type") or "classroom"),
        "rules": rules,
        "evaluator_role_code": c.get("evaluator_role_code") or None,
        "approver_role_codes": [str(x) for x in c.get("approver_role_codes") or []],
        "material_version": int(c["material_version"]) if c.get("material_version") is not None else None,
        "source": str(c.get("source") or "Shop"),
        "source_detail": c.get("source_detail"),
        "locked": False,  # the corporate lock was removed (30 Dec); the column stays, always False
        "closed": bool(c.get("closed")),
        "refresher_of_id": str(c["refresher_of_id"]) if c.get("refresher_of_id") else None,
    }


def _num(v: Decimal | float | int | None) -> float:
    return float(v) if v is not None else 0.0


def _load_versions(session: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, dict[str, Any]]:
    """Rebuilds TrainingContent of version rows (bulk)."""
    vids = {i for i in ids if i is not None}
    if not vids:
        return {}
    vs = list(session.scalars(select(TrainingVersion).where(TrainingVersion.id.in_(vids))))
    subs: dict[uuid.UUID, list[TrainingSubtopic]] = {}
    for s in session.scalars(
        select(TrainingSubtopic).where(TrainingSubtopic.training_version_id.in_(vids)).order_by(TrainingSubtopic.seq)
    ):
        subs.setdefault(s.training_version_id, []).append(s)
    cats: dict[uuid.UUID, list[str]] = {}
    for c in session.scalars(
        select(TrainingVersionCategory)
        .where(TrainingVersionCategory.training_version_id.in_(vids))
        .order_by(TrainingVersionCategory.created_at, TrainingVersionCategory.id)
    ):
        cats.setdefault(c.training_version_id, []).append(str(c.category_id))
    sts: dict[uuid.UUID, list[uuid.UUID]] = {}
    for st in session.scalars(
        select(TrainingVersionStation)
        .where(TrainingVersionStation.training_version_id.in_(vids))
        .order_by(TrainingVersionStation.created_at, TrainingVersionStation.id)
    ):
        sts.setdefault(st.training_version_id, []).append(st.station_id)
    rws: dict[uuid.UUID, list[str]] = {}
    for r in session.scalars(
        select(TrainingVersionReward)
        .where(TrainingVersionReward.training_version_id.in_(vids))
        .order_by(TrainingVersionReward.created_at, TrainingVersionReward.id)
    ):
        rws.setdefault(r.training_version_id, []).append(str(r.outcome_id))
    st_codes = org.station_codes_by_id(session, [x for v in sts.values() for x in v])
    role_codes = org.role_codes_by_id(session, [v.evaluator_role_id for v in vs])
    mats = (
        {
            m.id: m.material_version
            for m in session.scalars(
                select(TrainingMaterial).where(TrainingMaterial.id.in_({v.material_id for v in vs if v.material_id}))
            )
        }
        if any(v.material_id for v in vs)
        else {}
    )
    out: dict[uuid.UUID, dict[str, Any]] = {}
    for v in vs:
        rules = {
            "method": v.eval_method,
            "test_plan": v.test_plan,
            "criterion": {"type": v.criterion_type, "score": int(_num(v.criterion_score))},
            "reward_ids": rws.get(v.id, []),
            "freq": v.freq,
            "count": v.repeat_count,
            "result_basis": v.result_basis,
            "refresher": {"n": v.refresher_n, "unit": v.refresher_unit}
            if v.refresher_n is not None and v.refresher_unit
            else None,
            "refresher_paper": v.refresher_paper,
            "expiry": {"n": v.expiry_n, "unit": v.expiry_unit} if v.expiry_n is not None and v.expiry_unit else None,
            "expiry_plan": v.expiry_plan,
            "retrigger": v.retrigger,
            "api": v.api_config,
        }
        out[v.id] = normalize(
            {
                "name": v.name,
                "main_head_id": v.head_id,
                "format": v.format,
                "hours": _num(v.hours),
                "min_days": v.min_days,
                "subtopics": [
                    {
                        "subtopic_key": s.subtopic_key,
                        "title": s.title,
                        "criterion": {"type": s.criterion_type, "score": int(_num(s.criterion_score))},
                    }
                    for s in subs.get(v.id, [])
                ],
                "category_ids": cats.get(v.id, []),
                "for_all": v.for_all,
                "enterprise": v.enterprise,
                "station_codes": [st_codes[x] for x in sts.get(v.id, []) if x in st_codes],
                "station_specific": v.station_specific,
                "paper_type": v.paper_type,
                "rules": rules,
                "evaluator_role_code": role_codes.get(v.evaluator_role_id) if v.evaluator_role_id else None,
                "approver_role_codes": v.approver_role_codes or [],
                "material_version": mats.get(v.material_id) if v.material_id else None,
                "source": v.source,
                "source_detail": v.source_detail,
                "locked": False,  # never read (corporate lock removed 30 Dec)
                "closed": v.closed,
                "refresher_of_id": v.refresher_for_id,
            }
        )
    return out


def live_content(session: Session, t: Training) -> dict[str, Any] | None:
    return _load_versions(session, [t.live_version_id]).get(t.live_version_id) if t.live_version_id else None


def working_content(session: Session, t: Training) -> dict[str, Any] | None:
    return t.draft if t.draft is not None else live_content(session, t)


@dataclass
class Loaded:
    t: Training
    live: dict[str, Any] | None
    draft: dict[str, Any] | None

    @property
    def working(self) -> dict[str, Any] | None:
        return self.draft if self.draft is not None else self.live


def load(session: Session, ts: list[Training]) -> list[Loaded]:
    lives = _load_versions(session, [t.live_version_id for t in ts])
    return [Loaded(t, lives.get(t.live_version_id) if t.live_version_id else None, t.draft) for t in ts]


def get_header(session: Session, plant_id: uuid.UUID, training_id: uuid.UUID) -> Training:
    t = session.get(Training, training_id)
    if t is None or t.plant_id != plant_id or t.deleted_at is not None:
        raise not_found("training")
    return t


def shop_trainings(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[Loaded]:
    ts = list(
        session.scalars(
            select(Training)
            .where(Training.plant_id == plant_id, Training.shop_id == shop_id, Training.deleted_at.is_(None))
            .order_by(Training.code)
        )
    )
    return load(session, ts)


def refresher_map(items: list[Loaded]) -> dict[str, Loaded]:
    """main training id -> its refresher training (live, or a draft / in review), not closed."""
    out: dict[str, Loaded] = {}
    for x in items:
        w = x.working
        if w and w.get("refresher_of_id") and not w.get("closed"):
            out.setdefault(str(w["refresher_of_id"]), x)
    return out


def refresher_of(session: Session, plant_id: uuid.UUID, main: Training) -> Loaded | None:
    return refresher_map(shop_trainings(session, plant_id, main.shop_id)).get(str(main.id))


# ---------------------------------------------------------------- logs
def add_log(session: Session, t: Training, action: str, note: str | None, actor: Actor | None) -> None:
    session.add(
        TrainingLog(
            plant_id=t.plant_id, training_id=t.id, action=action, note=note, created_by=actor.user_id if actor else None
        )
    )


# ---------------------------------------------------------------- shop context (names, issues)
@dataclass
class ShopCtx:
    shop: dict[str, Any]
    items: list[Loaded]
    heads: list[MainHead]
    names: Names
    group: list[GroupName] = field(default_factory=list)

    def issues(self, x: Loaded) -> list[str]:
        w = x.working
        if w is None:
            return []
        own = [
            str(o.working["name"]) for o in self.items if o.t.id != x.t.id and o.working and not o.working.get("closed")
        ]
        return training_issues(w, {str(h.id) for h in self.heads}, own, self.group)


def _group_names(session: Session, plant_id: uuid.UUID, shop: dict[str, Any]) -> list[GroupName]:
    seen: dict[str, GroupName] = {}
    for s in org.shops_of_plant(session, plant_id):
        if s["group_name"] != shop["group_name"] or s["id"] == shop["id"]:
            continue
        for x in shop_trainings(session, plant_id, s["id"]):  # type: ignore[arg-type]
            lv = x.live
            if lv and not lv.get("closed") and lv.get("source") != "Enterprise":
                seen.setdefault(str(lv["name"]).strip().lower(), GroupName(str(lv["name"]), str(s["name"])))
    return list(seen.values())


def shop_ctx(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, with_group: bool = True) -> ShopCtx:
    shop = org.shop_row(session, plant_id, shop_id)
    heads = ensure_heads(session, plant_id, shop_id)
    names = Names(
        heads={str(h.id): h.name for h in heads},
        categories={str(k): v for k, v in org.category_names(session, plant_id).items()},
        roles=org.role_names(session, plant_id),
        outcomes={str(k): str(v["name"]) for k, v in org.outcomes(session, plant_id).items()},
    )
    return ShopCtx(
        shop,
        shop_trainings(session, plant_id, shop_id),
        heads,
        names,
        _group_names(session, plant_id, shop) if with_group else [],
    )


# ---------------------------------------------------------------- output
def _present(c: dict[str, Any] | None, t: Training, refresher_id: uuid.UUID | None) -> dict[str, Any] | None:
    if c is None:
        return None
    return {
        **c,
        "code": t.code,
        "refresher_id": refresher_id,
        "templates": {"paper": str(t.paper_workflow_id)} if t.paper_workflow_id else None,
    }


def document_out(
    session: Session, x: Loaded, refresher_id: uuid.UUID | None = None, issues: list[str] | None = None
) -> dict[str, Any]:
    t = x.t
    sent_back = org.user_name(session, t.sent_back_by) if t.sent_back_by else None
    state = header_state(t)
    return {
        "id": t.id,
        "plant_id": t.plant_id,
        "shop_id": t.shop_id,
        "code": t.code,
        "meta": meta(t, sent_back, t.updated_at),
        "live": _present(x.live, t, refresher_id),
        "draft": _present(x.draft, t, refresher_id),
        "flow": t.result_flow,
        "summary": {"badge": badge(state, x.live, x.draft, t.version, t.minor), "issues": issues or []},
        "created_at": t.created_at,
        "updated_at": t.updated_at,
        "created_by": t.created_by,
        "source_training_id": t.source_training_id,
    }


def one_out(session: Session, plant_id: uuid.UUID, t: Training) -> dict[str, Any]:
    ctx = shop_ctx(session, plant_id, t.shop_id)
    x = next((i for i in ctx.items if i.t.id == t.id), None) or load(session, [t])[0]
    ref = refresher_map(ctx.items).get(str(t.id))
    return document_out(session, x, ref.t.id if ref else None, ctx.issues(x))


def list_trainings(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    state: str | None,
    code: str | None,
    live_only: bool,
    category_id: uuid.UUID | None,
    main_head_id: uuid.UUID | None,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Training.shop_id).where(Training.plant_id == plant_id, Training.deleted_at.is_(None)).distinct()
    if shop_id is not None:
        stmt = stmt.where(Training.shop_id == shop_id)
    out: list[dict[str, Any]] = []
    for sid in sorted(session.scalars(stmt), key=str):
        ctx = shop_ctx(session, plant_id, sid)
        refs = refresher_map(ctx.items)
        for x in ctx.items:
            w = x.working or {}
            if state and header_state(x.t) != state:
                continue
            if code and x.t.code != code:
                continue
            if live_only and (x.live is None or x.live.get("closed")):
                continue
            if category_id and str(category_id) not in w.get("category_ids", []):
                continue
            if main_head_id and w.get("main_head_id") != str(main_head_id):
                continue
            ref = refs.get(str(x.t.id))
            out.append(document_out(session, x, ref.t.id if ref else None, ctx.issues(x)))
    return page_list(out, cursor, limit)


# ---------------------------------------------------------------- validation
def validate_content(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, c: dict[str, Any]) -> None:
    head = session.get(MainHead, uuid.UUID(c["main_head_id"]))
    if head is None or head.shop_id != shop_id or head.deleted_at is not None:
        raise invalid("main_head_id is not a list section of this shop")
    org.require_categories(session, plant_id, [uuid.UUID(x) for x in c["category_ids"]])
    codes = [c["evaluator_role_code"] or "", *c["approver_role_codes"]]
    org.require_role_ids(session, plant_id, codes)
    known = org.station_ids_by_code(session, shop_id)
    unknown = [s for s in c["station_codes"] if s not in known]
    if unknown:
        raise invalid(f"unknown station code(s): {', '.join(unknown)}")
    outs = {str(k) for k in org.outcomes(session, plant_id)}
    if any(r not in outs for r in c["rules"]["reward_ids"]):
        raise invalid("unknown reward (outcome)")
    keys = [s["subtopic_key"] for s in c["subtopics"]]
    if len(keys) != len(set(keys)):
        raise invalid("sub-topic keys must be unique")


# ---------------------------------------------------------------- versions
def write_version(
    session: Session, t: Training, c: dict[str, Any], kind: str, note: str, request_id: uuid.UUID | None, actor: Actor
) -> TrainingVersion:
    """Makes `c` live as version + 1 with its child rows (immutable)."""
    roles = org.roles_by_code(session, t.plant_id, [c["evaluator_role_code"] or ""])
    stations = org.station_ids_by_code(session, t.shop_id)
    material_id = None
    if c["material_version"] is not None:
        material_id = session.scalar(
            select(TrainingMaterial.id).where(
                TrainingMaterial.training_id == t.id, TrainingMaterial.material_version == c["material_version"]
            )
        )
    r = c["rules"]
    v = TrainingVersion(
        plant_id=t.plant_id,
        training_id=t.id,
        version=t.version + 1,
        minor=0,
        kind=kind,
        note=note,
        request_id=request_id,
        name=c["name"],
        head_id=uuid.UUID(c["main_head_id"]),
        format=c["format"],
        hours=Decimal(str(c["hours"])),
        paper_type=c["paper_type"],
        source=c["source"],
        source_detail=c["source_detail"],
        locked=c["locked"],
        closed=c["closed"],
        min_days=c["min_days"],
        station_specific=c["station_specific"],
        for_all=c["for_all"],
        enterprise=c["enterprise"],
        refresher_for_id=uuid.UUID(c["refresher_of_id"]) if c["refresher_of_id"] else None,
        material_id=material_id,
        evaluator_role_id=roles.get(c["evaluator_role_code"] or ""),
        approver_role_codes=c["approver_role_codes"],
        eval_method=r["method"],
        api_config=r["api"],
        test_plan=r["test_plan"],
        criterion_type=r["criterion"]["type"],
        criterion_score=Decimal(r["criterion"]["score"]),
        freq=r["freq"],
        repeat_count=r["count"],
        result_basis=r["result_basis"],
        refresher_n=(r["refresher"] or {}).get("n"),
        refresher_unit=(r["refresher"] or {}).get("unit"),
        refresher_paper=r["refresher_paper"],
        expiry_n=(r["expiry"] or {}).get("n"),
        expiry_unit=(r["expiry"] or {}).get("unit"),
        expiry_plan=r["expiry_plan"],
        retrigger=r["retrigger"],
        created_by=actor.user_id,
    )
    session.add(v)
    session.flush()
    for i, s in enumerate(c["subtopics"]):
        session.add(
            TrainingSubtopic(
                plant_id=t.plant_id,
                training_version_id=v.id,
                subtopic_key=s["subtopic_key"],
                seq=i,
                title=s["title"],
                criterion_type=s["criterion"]["type"],
                criterion_score=Decimal(s["criterion"]["score"]),
            )
        )
    for cid in dict.fromkeys(c["category_ids"]):
        session.add(TrainingVersionCategory(plant_id=t.plant_id, training_version_id=v.id, category_id=uuid.UUID(cid)))
    for code in dict.fromkeys(c["station_codes"]):
        if code in stations:
            session.add(
                TrainingVersionStation(plant_id=t.plant_id, training_version_id=v.id, station_id=stations[code])
            )
    for oid in dict.fromkeys(r["reward_ids"]):
        session.add(TrainingVersionReward(plant_id=t.plant_id, training_version_id=v.id, outcome_id=uuid.UUID(oid)))
    t.version, t.minor, t.live_version_id = t.version + 1, 0, v.id
    session.flush()
    return v


def list_versions(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    get_header(session, plant_id, training_id)
    stmt = (
        select(TrainingVersion)
        .where(TrainingVersion.training_id == training_id)
        .order_by(TrainingVersion.version.desc(), TrainingVersion.minor.desc())
    )
    rows, page = page_query(session, stmt, cursor, limit)
    names = org.user_names(session, [v.created_by for v in rows])
    return [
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
    ], page


def version_content(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, version: int, minor: int | None = None
) -> dict[str, Any]:
    t = get_header(session, plant_id, training_id)
    stmt = select(TrainingVersion).where(TrainingVersion.training_id == t.id, TrainingVersion.version == version)
    stmt = (
        stmt.where(TrainingVersion.minor == minor) if minor is not None else stmt.order_by(TrainingVersion.minor.desc())
    )
    v = session.scalars(stmt.limit(1)).first()
    if v is None:
        raise not_found("training version")
    c = _load_versions(session, [v.id])[v.id]
    return {**c, "code": t.code}


# ---------------------------------------------------------------- writes
def _adopt(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, src_id: uuid.UUID, given: dict[str, Any]
) -> dict[str, Any]:
    """Copies a training from another shop (or the standard catalogue) as an Add draft (adoptTraining)."""
    src_t = session.get(Training, src_id)
    if src_t is not None and src_t.plant_id == plant_id and src_t.deleted_at is None:
        src = working_content(session, src_t)
        if src is None:
            raise not_found("training to copy")
        valid = set(org.station_ids_by_code(session, shop_id))
        src_shop = next((s for s in org.shops_of_plant(session, plant_id) if s["id"] == src_t.shop_id), {"name": ""})
        return {
            **src,
            "main_head_id": given["main_head_id"],
            "station_codes": [s for s in src["station_codes"] if s in valid],
            "subtopics": [{**s, "subtopic_key": new_key()} for s in src["subtopics"]],
            "material_version": None,
            "locked": False,
            "closed": False,
            "enterprise": bool(given.get("enterprise")),  # a plain copy is the shop's own training
            "refresher_of_id": None,
            "category_ids": given.get("category_ids") or src["category_ids"],
            "source": given.get("source") if given.get("source") not in (None, "Shop") else "Similar shop",
            "source_detail": given.get("source_detail") or str(src_shop["name"]),
        }
    cat = org.catalogue_entry(session, plant_id, src_id)
    if cat is None:
        raise not_found("training or catalogue entry to copy")
    fmt = str(cat["format"])
    return {
        **given,
        "name": cat["name"],
        "format": fmt,
        "hours": float(str(cat["hours"] or 0)),
        "subtopics": [
            {"subtopic_key": new_key(), "title": str(s), "criterion": default_criterion(fmt)}
            for s in cast(list[Any], cat["subtopics"] or [])
        ],
        "rules": default_rules(fmt),
        "source": "Standard catalogue",
        "source_detail": str(cat["code"]),
    }


def _new_training(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, code: str, draft: dict[str, Any], actor: Actor
) -> Training:
    taken = session.scalar(
        select(Training.id).where(Training.shop_id == shop_id, Training.code == code, Training.deleted_at.is_(None))
    )
    if taken is not None:
        raise conflict(f"Training code {code} is already used in this shop")
    t = Training(
        plant_id=plant_id, shop_id=shop_id, code=code, version=0, minor=0, draft=draft, created_by=actor.user_id
    )
    session.add(t)
    session.flush()
    return t


def create_training(session: Session, plant_id: uuid.UUID, actor: Actor, body: dict[str, Any]) -> Training:
    shop_id = uuid.UUID(str(body["shop_id"]))
    shop = org.shop_row(session, plant_id, shop_id)
    given = dict(body["content"])
    if body.get("copy_from_training_id"):
        given = _adopt(session, plant_id, shop_id, uuid.UUID(str(body["copy_from_training_id"])), normalize(given))
    c = normalize(given)
    _need_ent(session, plant_id, actor, shop_id, c)
    validate_content(session, plant_id, shop_id, c)
    head = session.get(MainHead, uuid.UUID(c["main_head_id"]))
    code = str(body["content"].get("code") or "") or next_code(
        str(shop["group_name"]),
        str(shop["name"]),
        head.code if head else "",
        bool(head and head.station_based),
        [x.t.code for x in shop_trainings(session, plant_id, shop_id)],
    )
    t = _new_training(session, plant_id, shop_id, code, c, actor)
    add_log(session, t, "Add started", body.get("note"), actor)
    inbox.log_activity(
        session,
        plant_id,
        shop_id,
        actor.name,
        "added",
        f"{c['name'] or code} as a new training",
        f"/trainings/{t.id}",
        actor.user_id,
    )
    if body.get("with_refresher") and c["rules"].get("refresher"):
        make_refresher(session, plant_id, actor, t)
    session.flush()
    return t


def _editable(t: Training) -> None:
    """In review: nobody edits."""
    if t.request_id is not None:
        raise locked()


LOCK_SCREEN = "scr:trainings"


# ---------------------------------------------------------------- Enterprise trainings (30 Dec)
ENT_CAP = "fn:trainings.enterprise"
ENT_TEXT = "Only someone with the Enterprise trainings switch can create, change or close an Enterprise training"
COPY_CLOSE = "An Enterprise training copy closes when its source training is closed"
ENT_HEAD = "Enterprise"


def enterprise_holder(session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID) -> bool:
    """Central, or a role (that counts in the shop) with Trainings > Enterprise trainings on."""
    if actor.is_central:
        return True
    if actor.user_id is None:
        return False
    from app.modules.org.gate import caps_here

    held, caps = caps_here(session, actor.user_id, plant_id, shop_id)
    return "central" in held or {ENT_CAP, LOCK_SCREEN} <= caps


def _is_ent(*cs: dict[str, Any] | None) -> bool:
    return any(bool((c or {}).get("enterprise")) for c in cs)


def _need_ent(
    session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, *cs: dict[str, Any] | None
) -> None:
    """Touching a training with enterprise=true (or turning the flag on or off) needs the switch (403)."""
    if _is_ent(*cs) and not enterprise_holder(session, plant_id, actor, shop_id):
        raise forbidden(ENT_TEXT)


def _resync_pathways(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> None:
    from app.modules.pathways import service as pathways  # lazy: pathways imports trainings

    pathways.resync_drafts(session, plant_id, shop_id)


def save_draft(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    training_id: uuid.UUID,
    body: dict[str, Any],
    if_match: str | None,
) -> Training:
    """editDoc: creates the draft from live on first edit; changed back to live = no draft (RF-18a/b)."""
    t = get_header(session, plant_id, training_id)
    check_if_match(if_match, etag(t))
    live = live_content(session, t)
    working = t.draft if t.draft is not None else live
    c = normalize(body)
    _need_ent(session, plant_id, actor, t.shop_id, c, working, live)
    _editable(t)
    validate_content(session, plant_id, t.shop_id, c)
    started = t.draft is None
    if apply_edit(t, live, c) and started:
        add_log(session, t, f"{'Edit' if live else 'Add'} started", None, actor)
    session.flush()
    _resync_pathways(session, plant_id, t.shop_id)
    return t


def discard_draft(
    session: Session, plant_id: uuid.UUID, actor: Actor, training_id: uuid.UUID, if_match: str | None
) -> None:
    t = get_header(session, plant_id, training_id)
    check_if_match(if_match, etag(t))
    if t.request_id is not None:
        raise locked()
    _need_ent(session, plant_id, actor, t.shop_id, t.draft, live_content(session, t))
    if t.live_version_id is None:  # a never-live training is removed
        t.deleted_at, t.deleted_by = utcnow(), actor.user_id
    else:
        discard(t)
        add_log(session, t, "Draft discarded", None, actor)
    session.flush()
    _resync_pathways(session, plant_id, t.shop_id)


def restore(
    session: Session, plant_id: uuid.UUID, actor: Actor, training_id: uuid.UUID, version: int, minor: int | None
) -> Training:
    t = get_header(session, plant_id, training_id)
    if t.request_id is not None:
        raise locked()
    c = version_content(session, plant_id, training_id, version, minor)
    c.pop("code", None)
    _need_ent(session, plant_id, actor, t.shop_id, c, working_content(session, t))
    t.draft = normalize(c)
    add_log(session, t, "Earlier version restored as draft", f"v{version}", actor)
    session.flush()
    return t


def close(session: Session, plant_id: uuid.UUID, actor: Actor, training_id: uuid.UUID) -> tuple[Training, str | None]:
    """Starts a Close change. Closing a refresher training writes the warning into the training log."""
    t = get_header(session, plant_id, training_id)
    live = live_content(session, t)
    if live is None:
        raise conflict("A training that was never live is discarded, not closed")
    working = t.draft if t.draft is not None else live
    if t.request_id is not None:
        raise locked()
    if t.source_training_id is not None and not live.get("closed"):
        raise conflict(COPY_CLOSE)
    _need_ent(session, plant_id, actor, t.shop_id, working, live)
    main = None
    if working.get("refresher_of_id"):
        mt = session.get(Training, uuid.UUID(working["refresher_of_id"]))
        main = working_content(session, mt) if mt is not None and mt.deleted_at is None else None
    warning = close_warning(working, main)
    apply_edit(t, live, {**working, "closed": True})
    add_log(session, t, "Close started", warning, actor)
    session.flush()
    _resync_pathways(session, plant_id, t.shop_id)
    return t, warning


def set_workflow(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    training_id: uuid.UUID,
    flow: dict[str, Any] | None,
    templates: dict[str, Any] | None,
) -> Training:
    """Not versioned: applies to live and draft at once (domain-model D4)."""
    t = get_header(session, plant_id, training_id)
    t.result_flow = flow
    if templates is not None:
        paper = templates.get("paper")
        if paper:
            wid = uuid.UUID(str(paper))
            w = workflows.template_content(session, plant_id, wid)
            if w is None or w.get("use") != "paper":
                raise invalid("templates.paper is not a test paper template")
            t.paper_workflow_id = wid
            pt = paper_type_for_maker(workflows.template_maker(w))
            if pt and t.draft is not None and t.request_id is None:
                t.draft = {**t.draft, "paper_type": pt}
        else:
            t.paper_workflow_id = None
    steps = " → ".join(str(s.get("role_code")) for s in (flow or {}).get("steps") or [])
    add_log(session, t, "Workflow changed", steps or None, actor)
    session.flush()
    return t


def set_category(
    session: Session, plant_id: uuid.UUID, actor: Actor, training_id: uuid.UUID, category_id: uuid.UUID, applies: bool
) -> Training:
    """setTrainingCategory: no change while in review, for a "For all" training, or when it already is so."""
    t = get_header(session, plant_id, training_id)
    org.require_categories(session, plant_id, [category_id])
    live = live_content(session, t)
    w = t.draft if t.draft is not None else live
    cid = str(category_id)
    if w is None or t.request_id is not None or w.get("for_all") or (cid in w["category_ids"]) == applies:
        return t
    cats = [*w["category_ids"], cid] if applies else [c for c in w["category_ids"] if c != cid]
    started = t.draft is None
    if apply_edit(t, live, {**w, "category_ids": cats}) and started:
        add_log(session, t, f"{'Edit' if live else 'Add'} started", None, actor)
    session.flush()
    return t


def make_refresher(session: Session, plant_id: uuid.UUID, actor: Actor, main: Training) -> Training:
    """The refresher training of a main training: the existing one, else a new draft copy (RF-14a)."""
    have = refresher_of(session, plant_id, main)
    if have is not None:
        return have.t
    m = working_content(session, main)
    if m is None:
        raise not_found("training")
    c = normalize(refresher_draft(m, main.id, main.code))
    t = _new_training(session, plant_id, main.shop_id, f"{main.code}-R", c, actor)
    add_log(session, t, "Add started", f"Refresher of {m['name']}", actor)
    inbox.log_activity(
        session,
        plant_id,
        main.shop_id,
        actor.name,
        "added",
        f"{c['name']} as the refresher of {m['name']}",
        f"/trainings/{t.id}",
        actor.user_id,
    )
    session.flush()
    return t


def sync_refresher(
    session: Session, plant_id: uuid.UUID, actor: Actor, main_id: uuid.UUID
) -> tuple[Training, list[str]]:
    """ "Update to latest version": copies the main training's shared settings into the refresher draft (RF-18j-l)."""
    main = get_header(session, plant_id, main_id)
    m = working_content(session, main)
    ref = refresher_of(session, plant_id, main)
    if m is None or ref is None or ref.working is None:
        raise not_found("refresher training")
    labels = refresher_overwrites(m, main.id, main.code, ref.working)
    if not labels:
        return ref.t, []
    if ref.t.request_id is not None:
        raise locked()
    apply_edit(ref.t, ref.live, normalize(refresher_updated(m, main.id, main.code, ref.working)))
    add_log(session, ref.t, "Updated from the main training", ", ".join(labels), actor)
    session.flush()
    return ref.t, labels


def refresher_info(session: Session, plant_id: uuid.UUID, main_id: uuid.UUID) -> workflows.MainInfo:
    t = session.get(Training, main_id)
    if t is None or t.plant_id != plant_id:
        return workflows.MainInfo(False, None, False, "", False)
    live = live_content(session, t)
    ref = refresher_of(session, plant_id, t)
    return workflows.MainInfo(
        has_refresher_rule=bool(live and live["rules"].get("refresher") and not live.get("closed")),
        refresher_id=ref.t.id if ref else None,
        refresher_live=bool(ref and ref.live and not ref.live.get("closed")),
        refresher_name=str(ref.live["name"]) if ref and ref.live else "",
        refresher_changing=bool(ref and (ref.t.draft is not None or ref.t.request_id is not None)),
    )


# ---------------------------------------------------------------- submissions
def change_steps(session: Session, plant_id: uuid.UUID, x: Loaded) -> list[StepDef] | None:
    """A training's own content workflow: Topics, plus Content when the slides changed."""
    slides = ((x.draft or {}).get("material_version") or 0) != ((x.live or {}).get("material_version") or 0)
    shop = x.t.shop_id
    return merge_chains(
        workflows.flow_steps(session, plant_id, "configuration", shop),
        workflows.flow_steps(session, plant_id, "content", shop) if slides else None,
    )


def bundle(
    session: Session, plant_id: uuid.UUID, ids: list[uuid.UUID]
) -> tuple[list[PartIn], list[dict[str, Any]], list[StepDef] | None]:
    """Parts, diff and chain for sending trainings, alone or with a pathway (trainingBundle)."""
    xs = load(session, [get_header(session, plant_id, i) for i in ids])
    names = shop_ctx(session, plant_id, xs[0].t.shop_id, with_group=False).names if xs else Names()
    parts: list[PartIn] = []
    diff: list[dict[str, Any]] = []
    chains: list[list[StepDef] | None] = []
    for x in xs:
        k = change_kind(x.live, x.draft)
        name = (x.working or {}).get("name") or x.t.code
        parts.append(PartIn("training", x.t.id, f"{k} · {name}", "v1" if k == "Add" else f"v{x.t.version + 1}", k))
        diff += training_diff(x.live, x.draft, names)
        chains.append(change_steps(session, plant_id, x))
    own = merge_chains(*chains)
    return parts, diff, own or None


def check_sendable(session: Session, plant_id: uuid.UUID, ids: list[uuid.UUID]) -> list[Loaded]:
    if not ids:
        raise invalid("training_ids is empty")
    xs = load(session, [get_header(session, plant_id, i) for i in dict.fromkeys(ids)])
    if len({x.t.shop_id for x in xs}) > 1:
        raise invalid("Trainings of one request must be of one shop")
    for x in xs:
        if x.t.request_id is not None:
            raise locked(f"{x.t.code} is already in review")
        if x.draft is None:
            raise conflict(f"{x.t.code} has no changes to send")
    return xs


def _ent_at_once(session: Session, plant_id: uuid.UUID, actor: Actor, xs: list[Loaded]) -> bool:
    """Every training sent is an Enterprise change (flag on in draft or live, or the refresher of one sent with
    it), and the sender holds the Enterprise trainings switch: no workflow."""
    if not xs:
        return False
    ent = {str(x.t.id) for x in xs if _is_ent(x.draft, x.live)}
    if not ent:
        return False
    rest = [x for x in xs if str(x.t.id) not in ent]
    if any(str((x.working or {}).get("refresher_of_id") or "") not in ent for x in rest):
        return False
    return enterprise_holder(session, plant_id, actor, xs[0].t.shop_id)


def blocking_issues(session: Session, plant_id: uuid.UUID, xs: list[Loaded]) -> list[str]:
    if not xs:
        return []
    ctx = shop_ctx(session, plant_id, xs[0].t.shop_id)
    by_id = {i.t.id: i for i in ctx.items}
    return [f"{x.t.code}: {msg}" for x in xs for msg in ctx.issues(by_id.get(x.t.id, x))]


def mark_sent(session: Session, ids: list[uuid.UUID], req: ApprovalRequest, reason: str | None, actor: Actor) -> None:
    """markTrainingsSubmitted: approved at once (no workflow) = already live, so not marked in review."""
    for i in ids:
        t = session.get(Training, i)
        if t is not None and req.status == "pending":
            mark_submitted(t, req.id)
    session.flush()


def log_requested(session: Session, xs: list[Loaded], reason: str | None, actor: Actor) -> None:
    for x in xs:
        add_log(session, x.t, f"{change_kind(x.live, x.draft)} requested", reason, actor)


def submit(
    session: Session, plant_id: uuid.UUID, actor: Actor, ids: list[uuid.UUID], reason: str | None
) -> ApprovalRequest:
    xs = check_sendable(session, plant_id, ids)
    issues = blocking_issues(session, plant_id, xs)
    if issues:
        raise invalid("; ".join(issues))
    ids = [x.t.id for x in xs]
    parts, diff, chain = bundle(session, plant_id, ids)
    if _ent_at_once(session, plant_id, actor, xs):
        chain = None  # decision 4: an Enterprise trainings holder's Enterprise changes are approved at once
    one = xs[0]
    title = str((one.working or {}).get("name") or one.t.code) if len(xs) == 1 else f"{len(xs)} trainings"
    version = parts[0].version if len(xs) == 1 else f"{len(xs)} changes"
    link = f"/trainings/{one.t.id}" if len(xs) == 1 else "/trainings"
    log_requested(session, xs, reason, actor)
    req = approvals.submit(
        session, plant_id, actor, one.t.shop_id, "training", parts, title, version, link, diff, reason or "", chain
    )
    mark_sent(session, ids, req, reason, actor)
    return req


def _preview(
    session: Session, plant_id: uuid.UUID, actor: Actor, ids: list[uuid.UUID], _papers: list[uuid.UUID]
) -> dict[str, Any]:
    xs = load(session, [get_header(session, plant_id, i) for i in ids])
    parts, diff, chain = bundle(session, plant_id, ids)
    if _ent_at_once(session, plant_id, actor, xs):
        chain = None
    names = org.role_names(session, plant_id)
    return {
        "parts": [
            {"kind": p.kind, "document_id": p.document_id, "label": p.label, "version": p.version, "change": p.change}
            for p in parts
        ],
        "diff": diff,
        "steps": [s.to_api() for s in chain] if chain else None,
        "approval_line": approvals.approval_line(chain, names),
        "blocking_issues": blocking_issues(session, plant_id, xs),
    }


# ---------------------------------------------------------------- approval handler
def _role_label(session: Session, plant_id: uuid.UUID, code: str) -> str:
    return org.role_names(session, plant_id).get(code, code)


def _on_step(
    session: Session, req: ApprovalRequest, ids: list[uuid.UUID], action: str, role: str, note: str | None, actor: Actor
) -> None:
    verb = "Approved" if action == "Approve" else "Checked" if action == "Check" else "Reviewed"
    label = _role_label(session, req.plant_id, role)
    for i in ids:
        t = session.get(Training, i)
        if t is not None:
            add_log(session, t, f"{verb} · {label}", note, actor)


def _on_approved(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor) -> None:
    shops: set[uuid.UUID] = set()
    sources: list[Training] = []
    for x in load(session, [t for t in (session.get(Training, i) for i in ids) if t is not None]):
        t = x.t
        if t.source_training_id is None and _is_ent(x.live, x.draft):
            sources.append(t)  # E3 / E5: its copies follow once it is live
        if x.draft is not None:
            k = change_kind(x.live, x.draft)
            write_version(session, t, normalize(x.draft), "approved", req.note or "Training updated", req.id, actor)
            add_log(session, t, f"{k} live", req.note or None, actor)
            t.draft = None
        t.request_id = None
        t.sent_back_by = t.sent_back_at = t.sent_back_note = None
        shops.add(t.shop_id)
    session.flush()
    for s in shops:
        _resync_pathways(session, req.plant_id, s)
    for t in sources:
        sync_copies(session, req.plant_id, t, actor)


def _on_sent_back(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor, note: str) -> None:
    for i in ids:
        t = session.get(Training, i)
        if t is not None:
            mark_sent_back(t, actor.user_id, utcnow(), note)
            add_log(session, t, "Returned", note, actor)


def _on_withdrawn(session: Session, req: ApprovalRequest, ids: list[uuid.UUID], actor: Actor) -> None:
    for i in ids:
        t = session.get(Training, i)
        if t is not None:
            mark_withdrawn(t)
            add_log(session, t, "Withdrawn", None, actor)


approvals.register_handler("training", approvals.Handler(_on_approved, _on_sent_back, _on_withdrawn, _on_step))
approvals.register_preview("training", _preview)


# ---------------------------------------------------------------- log entries
def list_log(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    get_header(session, plant_id, training_id)
    stmt = (
        select(TrainingLog)
        .where(TrainingLog.training_id == training_id)
        .order_by(TrainingLog.created_at.desc(), TrainingLog.id)
    )
    rows, page = page_query(session, stmt, cursor, limit)
    names = org.user_names(session, [r.created_by for r in rows])
    return [
        {
            "at": r.created_at,
            "by": names.get(r.created_by, "Skillsense") if r.created_by else "Skillsense",
            "action": r.action,
            "note": r.note,
        }
        for r in rows
    ], page


# ---------------------------------------------------------------- materials
MATERIAL_TYPES = {
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".pdf": "application/pdf",
}


def material_kind_ok(file_name: str, head: bytes) -> bool:
    """PPT, PPTX or PDF, by extension and by the file's first bytes (magic numbers)."""
    ext = Path(file_name).suffix.lower()
    if ext == ".pdf":
        return head.startswith(b"%PDF")
    if ext == ".pptx":
        return head.startswith(b"PK\x03\x04")
    if ext == ".ppt":
        return head.startswith(b"\xd0\xcf\x11\xe0")
    return False


def safe_name(file_name: str) -> str:
    base = Path(file_name.replace("\\", "/")).name
    cleaned = "".join(ch if ch.isalnum() or ch in "._- " else "_" for ch in base).strip().replace(" ", "_")
    return cleaned[:120] or "slides"


def check_material_target(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, actor: Actor | None = None
) -> Training:
    t = get_header(session, plant_id, training_id)
    w = working_content(session, t)
    if actor is not None:
        _need_ent(session, plant_id, actor, t.shop_id, w)
    _editable(t)
    return t


def next_material_version(session: Session, training_id: uuid.UUID) -> int:
    return (
        int(
            session.scalar(
                select(func.coalesce(func.max(TrainingMaterial.material_version), 0)).where(
                    TrainingMaterial.training_id == training_id
                )
            )
            or 0
        )
        + 1
    )


def add_material(
    session: Session, plant_id: uuid.UUID, actor: Actor, t: Training, n: int, rel_path: str, note: str | None
) -> TrainingMaterial:
    """A new slide version; the draft names it, so it goes live with the training's next approval."""
    m = TrainingMaterial(
        plant_id=plant_id,
        training_id=t.id,
        material_version=n,
        file_path=rel_path,
        slides=[],
        note=note,
        created_by=actor.user_id,
    )
    session.add(m)
    session.flush()
    live = live_content(session, t)
    w = t.draft if t.draft is not None else live
    if w is not None:
        started = t.draft is None
        if apply_edit(t, live, {**w, "material_version": n}) and started:
            add_log(session, t, f"{'Edit' if live else 'Add'} started", None, actor)
    add_log(session, t, "Slides uploaded", f"v{n}", actor)
    session.flush()
    return m


def material_out(session: Session, m: TrainingMaterial, names: dict[uuid.UUID, str] | None = None) -> dict[str, Any]:
    names = names if names is not None else org.user_names(session, [m.created_by])
    name = Path(m.file_path).name.split("_", 1)[-1]
    return {
        "material_version": m.material_version,
        "file_name": name,
        "file_url": f"/api/v1/plants/{m.plant_id}/trainings/{m.training_id}/materials/{m.material_version}/file",
        "slides": m.slides or [],
        "at": m.created_at,
        "by": names.get(m.created_by, "Skillsense") if m.created_by else "Skillsense",
        "note": m.note,
    }


def list_materials(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    get_header(session, plant_id, training_id)
    stmt = (
        select(TrainingMaterial)
        .where(TrainingMaterial.training_id == training_id)
        .order_by(TrainingMaterial.material_version.desc())
    )
    rows, page = page_query(session, stmt, cursor, limit)
    names = org.user_names(session, [r.created_by for r in rows])
    return [material_out(session, r, names) for r in rows], page


def material_file(
    session: Session, plant_id: uuid.UUID, training_id: uuid.UUID, n: int, upload_dir: str
) -> tuple[Path, str]:
    get_header(session, plant_id, training_id)
    m = session.scalar(
        select(TrainingMaterial).where(
            TrainingMaterial.training_id == training_id, TrainingMaterial.material_version == n
        )
    )
    if m is None:
        raise not_found("slide version")
    root = Path(upload_dir).resolve()
    path = (root / m.file_path).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise not_found("slide file")
    return path, Path(m.file_path).name.split("_", 1)[-1]


# ---------------------------------------------------------------- list sections
def ensure_heads(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[MainHead]:
    """The shop's list sections (functional heads). A new shop has none."""
    rows = list(
        session.scalars(
            select(MainHead)
            .where(MainHead.shop_id == shop_id, MainHead.deleted_at.is_(None))
            .order_by(MainHead.seq, MainHead.created_at)
        )
    )
    return rows  # no sections by default: the shop adds its own (30 Dec)


def head_out(h: MainHead) -> dict[str, Any]:
    return {
        "id": h.id,
        "code": h.code,
        "name": h.name,
        "station_based": h.station_based,
        "system": h.is_system,
        "note": h.note,
    }


def set_heads(
    session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, heads: list[dict[str, Any]]
) -> list[MainHead]:
    """Replaces a shop's list sections. System heads cannot be removed (409)."""
    org.shop_row(session, plant_id, shop_id)
    current = {h.id: h for h in ensure_heads(session, plant_id, shop_id)}
    keep: set[uuid.UUID] = set()
    for h in heads:
        if h.get("id"):
            hid = uuid.UUID(str(h["id"]))
            if hid not in current:
                raise invalid("a list section id is not of this shop")
            keep.add(hid)
    gone = [row for hid, row in current.items() if hid not in keep]
    if any(row.is_system for row in gone):
        raise conflict("System list sections cannot be removed")
    now = utcnow()
    for row in gone:
        row.deleted_at, row.deleted_by = now, actor.user_id
    session.flush()
    used = {row.code for hid, row in current.items() if hid in keep}
    for i, h in enumerate(heads):
        if h.get("id"):
            row = current[uuid.UUID(str(h["id"]))]
            row.name, row.note, row.seq = h["name"], h.get("note"), i
            if not row.is_system:
                row.station_based = bool(h["station_based"])
        else:
            code = str(h.get("code") or f"h-{uuid.uuid4().hex[:8]}")
            if code in used:
                raise invalid(f"list section code {code} is used twice")
            used.add(code)
            session.add(
                MainHead(
                    plant_id=plant_id,
                    shop_id=shop_id,
                    code=code,
                    name=h["name"],
                    station_based=bool(h["station_based"]),
                    note=h.get("note"),
                    seq=i,
                    created_by=actor.user_id,
                )
            )
    session.flush()
    return ensure_heads(session, plant_id, shop_id)


def remove_head(
    session: Session,
    plant_id: uuid.UUID,
    actor: Actor,
    shop_id: uuid.UUID,
    head_id: uuid.UUID,
    move: dict[uuid.UUID, uuid.UUID],
    remove_trainings: bool,
) -> dict[str, Any]:
    """Removes one list section (30 Dec). Its open trainings move to other sections of the shop (no approval:
    the section only says where a training sits in the list), or are removed too: drafts that were never live
    are deleted, live ones get a Close change that the app sends for approval."""
    org.shop_row(session, plant_id, shop_id)
    heads = {h.id: h for h in ensure_heads(session, plant_id, shop_id)}
    head = heads.get(head_id)
    if head is None:
        raise not_found("list section")
    if head.is_system:
        raise conflict("System list sections cannot be removed")
    mine = []
    for x in shop_trainings(session, plant_id, shop_id):
        w = x.working or {}
        if w.get("main_head_id") == str(head_id) and not w.get("closed"):
            mine.append(x)
    moved = deleted = 0
    closing: list[uuid.UUID] = []
    if mine and remove_trainings:
        busy = [str((x.working or {}).get("name") or x.t.code) for x in mine if x.t.request_id is not None]
        if busy:
            raise conflict(f"Waiting for approval, so they can't be removed yet: {', '.join(busy)}")
        now = utcnow()
        for x in mine:
            if x.t.live_version_id is None:
                x.t.deleted_at, x.t.deleted_by = now, actor.user_id
                add_log(session, x.t, "Deleted", f'List section "{head.name}" removed', actor)
                deleted += 1
            else:
                close(session, plant_id, actor, x.t.id)
                closing.append(x.t.id)
    elif mine:
        missing = [str((x.working or {}).get("name") or x.t.code) for x in mine if x.t.id not in move]
        if missing:
            raise invalid(f"Pick a section for: {', '.join(missing)}")
        for x in mine:
            to = move[x.t.id]
            if to == head_id or to not in heads:
                raise invalid("Move to another list section of this shop")
            if x.t.live_version_id is not None:
                v = session.get(TrainingVersion, x.t.live_version_id)
                if v is not None:
                    v.head_id = to
            if x.t.draft is not None:
                x.t.draft = {**x.t.draft, "main_head_id": str(to)}
            add_log(session, x.t, "Moved", f'From "{head.name}" to "{heads[to].name}"', actor)
            moved += 1
    head.deleted_at, head.deleted_by = utcnow(), actor.user_id
    session.flush()
    _resync_pathways(session, plant_id, shop_id)
    return {"moved": moved, "deleted": deleted, "closing": closing}


# ---------------------------------------------------------------- suggestions
def suggestions(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[dict[str, Any]]:
    """Trainings other shops of the same shop group use and this shop has not (similar-shop ideas).

    The WIS-engine ideas need the AI switch, which is off in release 1 (features.ai = false).
    """
    shop = org.shop_row(session, plant_id, shop_id)
    own = {
        name_key(str(x.working["name"]))
        for x in shop_trainings(session, plant_id, shop_id)
        if x.working and not x.working.get("closed")
    }
    dismissed = set(
        session.scalars(
            select(TrainingSuggestionDismissal.suggestion_key).where(TrainingSuggestionDismissal.shop_id == shop_id)
        )
    )
    out: dict[str, dict[str, Any]] = {}
    for s in org.shops_of_plant(session, plant_id):
        if s["group_name"] != shop["group_name"] or s["id"] == shop_id:
            continue
        for x in shop_trainings(session, plant_id, s["id"]):  # type: ignore[arg-type]
            lv = x.live
            if not lv or lv.get("closed") or lv.get("source") == "Enterprise":
                continue
            k = name_key(str(lv["name"]))
            if k in own:
                continue
            if k in out:
                out[k]["kind"] = "similar-2+"
                continue
            out[k] = {
                "suggestion_id": f"sim-{k}",
                "kind": "similar",
                "title": lv["name"],
                "source_training_id": x.t.id,
                "station_code": None,
            }
    return [v for v in out.values() if v["suggestion_id"] not in dismissed]


def dismiss(session: Session, plant_id: uuid.UUID, actor: Actor, shop_id: uuid.UUID, suggestion_id: str) -> None:
    org.shop_row(session, plant_id, shop_id)
    have = session.scalar(
        select(TrainingSuggestionDismissal.id).where(
            TrainingSuggestionDismissal.shop_id == shop_id, TrainingSuggestionDismissal.suggestion_key == suggestion_id
        )
    )
    if have is None:
        session.add(
            TrainingSuggestionDismissal(
                plant_id=plant_id, shop_id=shop_id, suggestion_key=suggestion_id, created_by=actor.user_id
            )
        )
        session.flush()


def holds_evaluator(session: Session, plant_id: uuid.UUID, user_id: uuid.UUID, t: Training) -> bool:
    """@evaluator: the caller holds the training's evaluator role in its shop."""
    w = working_content(session, t) or {}
    role = w.get("evaluator_role_code")
    return bool(role) and user_id in org.people_for_role(session, plant_id, str(role), t.shop_id)


def same_content(a: dict[str, Any] | None, b: dict[str, Any] | None) -> bool:
    return same(a, b)


# ---------------------------------------------------------------- Enterprise copies (30 Dec, E3-E5)
# An Enterprise training lives in one shop (the source). When it goes live, every other shop of the plant gets a
# linked copy (training.source_training_id) in its list section "Enterprise". The source owns the name, format,
# hours, sub-topics, rules and slides; a shop may add its own sub-topics and slides (kept on each update).
# Each shop writes its own paper. Copies go live at once (no workflow).
def _source_keys(session: Session, src_id: uuid.UUID) -> set[str]:
    """Sub-topic keys the source ever had: a copy's sub-topic with one of them belongs to the source."""
    vids = select(TrainingVersion.id).where(TrainingVersion.training_id == src_id)
    return set(
        session.scalars(select(TrainingSubtopic.subtopic_key).where(TrainingSubtopic.training_version_id.in_(vids)))
    )


def _ent_head(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, actor: Actor) -> MainHead:
    """The shop's list section "Enterprise", made when missing."""
    heads = ensure_heads(session, plant_id, shop_id)
    for h in heads:
        if h.code == "enterprise" or h.name.strip().lower() == ENT_HEAD.lower():
            return h
    used = {h.code for h in heads}
    h = MainHead(
        plant_id=plant_id,
        shop_id=shop_id,
        code="enterprise" if "enterprise" not in used else f"enterprise-{uuid.uuid4().hex[:6]}",
        name=ENT_HEAD,
        station_based=False,
        seq=max((x.seq for x in heads), default=-1) + 1,
        created_by=actor.user_id,
    )
    session.add(h)
    session.flush()
    return h


def _copy_material(
    session: Session, src: Training, s: dict[str, Any], copy: Training, base: dict[str, Any] | None, actor: Actor
) -> int | None:
    """The copy's slide version: the shop's own upload stays; otherwise the source's slides (same file)."""
    prefix = f"trainings/{src.id}/"
    cur = (base or {}).get("material_version")
    if cur is not None:
        m = session.scalar(
            select(TrainingMaterial).where(
                TrainingMaterial.training_id == copy.id, TrainingMaterial.material_version == cur
            )
        )
        if m is not None and not m.file_path.replace("\\", "/").startswith(prefix):
            return int(cur)  # the shop's own slides (decision 2)
    if s.get("material_version") is None:
        return None
    sm = session.scalar(
        select(TrainingMaterial).where(
            TrainingMaterial.training_id == src.id, TrainingMaterial.material_version == s["material_version"]
        )
    )
    if sm is None:
        return None
    have = session.scalar(
        select(TrainingMaterial.material_version).where(
            TrainingMaterial.training_id == copy.id, TrainingMaterial.file_path == sm.file_path
        )
    )
    if have is not None:
        return int(have)
    n = next_material_version(session, copy.id)
    session.add(
        TrainingMaterial(
            plant_id=copy.plant_id,
            training_id=copy.id,
            material_version=n,
            file_path=sm.file_path,
            slides=sm.slides or [],
            note=f"From {src.code} v{sm.material_version}",
            created_by=actor.user_id,
        )
    )
    session.flush()
    return n


def _copy_content(
    s: dict[str, Any], base: dict[str, Any] | None, head_id: str, src_keys: set[str], src_shop: str, mv: int | None
) -> dict[str, Any]:
    """The source's fields over the copy (or, for a new copy, over the source itself), keeping the shop's own
    sub-topics."""
    b = base if base is not None else {**s, "station_codes": [], "main_head_id": head_id}
    own = [
        x
        for x in b.get("subtopics") or []
        if x["subtopic_key"] not in src_keys and x["subtopic_key"] not in {y["subtopic_key"] for y in s["subtopics"]}
    ]
    return normalize(
        {
            **b,
            "name": s["name"],
            "format": s["format"],
            "hours": s["hours"],
            "rules": s["rules"],
            "paper_type": s["paper_type"],
            "min_days": s["min_days"],
            "station_specific": s["station_specific"],
            "subtopics": [*s["subtopics"], *own],
            "closed": bool(s["closed"]) or not s["enterprise"],
            "enterprise": False,  # the copy is not itself a source
            "source": "Enterprise",
            "source_detail": src_shop,
            "material_version": mv,
            "refresher_of_id": None,
        }
    )


def sync_copies(
    session: Session, plant_id: uuid.UUID, src: Training, actor: Actor, only_shop: uuid.UUID | None = None
) -> list[uuid.UUID]:
    """Creates or updates the linked copy of a live Enterprise training in every other shop of the plant (E3),
    or closes the copies when the flag is off or the source is closed (E5). Returns the shops changed."""
    if src.source_training_id is not None or src.deleted_at is not None:
        return []
    s = live_content(session, src)
    if s is None:
        return []
    existing = {
        t.shop_id: t
        for t in session.scalars(
            select(Training).where(Training.source_training_id == src.id, Training.deleted_at.is_(None))
        )
    }
    active = bool(s["enterprise"]) and not s["closed"]
    if not active and not existing:
        return []
    src_keys = _source_keys(session, src.id)
    shops = org.shops_of_plant(session, plant_id)
    src_shop = str(next((x["name"] for x in shops if x["id"] == src.shop_id), ""))
    touched: list[uuid.UUID] = []
    for sh in shops:
        sid = cast(uuid.UUID, sh["id"])
        if sid == src.shop_id or (only_shop is not None and sid != only_shop):
            continue
        copy = existing.get(sid)
        live = live_content(session, copy) if copy is not None else None
        if not active and (live is None or live.get("closed")):
            continue  # nothing to close
        if copy is None:
            head = _ent_head(session, plant_id, sid, actor)
            code = next_code(
                str(sh["group_name"]),
                str(sh["name"]),
                head.code,
                False,
                [x.t.code for x in shop_trainings(session, plant_id, sid)],
            )
            copy = Training(
                plant_id=plant_id,
                shop_id=sid,
                code=code,
                version=0,
                minor=0,
                draft=None,
                source_training_id=src.id,
                result_flow=src.result_flow,
                paper_workflow_id=src.paper_workflow_id,
                created_by=actor.user_id,
            )
            session.add(copy)
            session.flush()
            head_id = str(head.id)
        else:
            head_id = str((live or {}).get("main_head_id") or _ent_head(session, plant_id, sid, actor).id)
        c = _copy_content(s, live, head_id, src_keys, src_shop, _copy_material(session, src, s, copy, live, actor))
        if live is not None and same(c, live):
            continue
        what = (
            "Enterprise copy added"
            if live is None
            else "Closed with its Enterprise training"
            if c["closed"] and not live.get("closed")
            else "Updated from its Enterprise training"
        )
        write_version(session, copy, c, "direct", f"{what}: {src.code}", None, actor)
        if copy.draft is not None:
            if c["closed"] and copy.request_id is None:
                copy.draft = None
            else:
                d = copy.draft
                dc = _copy_content(
                    s,
                    d,
                    str(d.get("main_head_id") or head_id),
                    src_keys,
                    src_shop,
                    _copy_material(session, src, s, copy, d, actor),
                )
                copy.draft = None if same(dc, c) and copy.request_id is None else dc
        add_log(session, copy, what, f"{src.code} · {src_shop}", actor)
        touched.append(sid)
    session.flush()
    for sid in touched:
        _resync_pathways(session, plant_id, sid)
    return touched


def enterprise_sources(session: Session, plant_id: uuid.UUID) -> list[Training]:
    """Live, open Enterprise trainings of the plant (sources, not copies)."""
    ts = list(
        session.scalars(
            select(Training).where(
                Training.plant_id == plant_id,
                Training.deleted_at.is_(None),
                Training.source_training_id.is_(None),
                Training.live_version_id.is_not(None),
            )
        )
    )
    return [x.t for x in load(session, ts) if x.live and x.live.get("enterprise") and not x.live.get("closed")]


def copy_to_new_shop(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, actor: Actor | None = None) -> int:
    """E4: a shop made in Admin gets the copies of every live Enterprise training of the plant."""
    who = actor or Actor(None, "Skillsense")
    n = 0
    for src in enterprise_sources(session, plant_id):
        n += len(sync_copies(session, plant_id, src, who, only_shop=shop_id))
    return n


def drop_copies_of_shop(session: Session, shop_id: uuid.UUID) -> None:
    """Before an admin deletes a shop: its Enterprise copies (and their empty "Enterprise" section) go too."""
    now = utcnow()
    for t in session.scalars(
        select(Training).where(
            Training.shop_id == shop_id, Training.source_training_id.is_not(None), Training.deleted_at.is_(None)
        )
    ):
        t.deleted_at = now
    session.flush()
    left = {
        str((x.working or {}).get("main_head_id"))
        for x in load(
            session,
            list(session.scalars(select(Training).where(Training.shop_id == shop_id, Training.deleted_at.is_(None)))),
        )
    }
    for h in session.scalars(
        select(MainHead).where(
            MainHead.shop_id == shop_id, MainHead.code.like("enterprise%"), MainHead.deleted_at.is_(None)
        )
    ):
        if str(h.id) not in left:
            h.deleted_at = now
    session.flush()
