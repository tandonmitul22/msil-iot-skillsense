"""Reads of other modules' tables (Trainings, Papers, People, Org, Stations), by id, with small Core queries.

The brief forbids importing another module's mapped classes, so the columns used here are declared as
lightweight `sa.table` constructs. Everything is parameterised; nothing is string-built.
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules.batches import rules as rl

U = UUID(as_uuid=True)

training_t = sa.table(
    "training",
    sa.column("id", U),
    sa.column("plant_id", U),
    sa.column("shop_id", U),
    sa.column("code", sa.Text),
    sa.column("live_version_id", U),
    sa.column("result_flow", JSONB),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
tv_t = sa.table(
    "training_version",
    sa.column("id", U),
    sa.column("training_id", U),
    sa.column("name", sa.Text),
    sa.column("format", sa.Text),
    sa.column("hours", sa.Numeric),
    sa.column("source", sa.Text),
    sa.column("closed", sa.Boolean),
    sa.column("min_days", sa.Integer),
    sa.column("refresher_for_id", U),
    sa.column("eval_method", sa.Text),
    sa.column("test_plan", sa.Text),
    sa.column("criterion_type", sa.Text),
    sa.column("criterion_score", sa.Numeric),
    sa.column("refresher_n", sa.Integer),
    sa.column("refresher_unit", sa.Text),
    sa.column("refresher_paper", sa.Boolean),
)
sub_t = sa.table(
    "training_subtopic",
    sa.column("training_version_id", U),
    sa.column("seq", sa.Integer),
    sa.column("title", sa.Text),
    sa.column("criterion_type", sa.Text),
    sa.column("criterion_score", sa.Numeric),
)
reward_t = sa.table("training_version_reward", sa.column("training_version_id", U), sa.column("outcome_id", U))
tstation_t = sa.table("training_version_station", sa.column("training_version_id", U), sa.column("station_id", U))
employee_t = sa.table(
    "employee",
    sa.column("id", U),
    sa.column("plant_id", U),
    sa.column("shop_id", U),
    sa.column("emp_no", sa.Text),
    sa.column("name", sa.Text),
    sa.column("category_id", U),
    sa.column("pending_request_id", U),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
override_t = sa.table(
    "employee_override",
    sa.column("employee_id", U),
    sa.column("training_id", U),
    sa.column("status", sa.Text),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
role_t = sa.table(
    "role",
    sa.column("id", U),
    sa.column("plant_id", U),
    sa.column("code", sa.Text),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
user_role_t = sa.table(
    "user_role",
    sa.column("user_id", U),
    sa.column("role_id", U),
    sa.column("shop_id", U),
    sa.column("plant_id", U),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
app_user_t = sa.table("app_user", sa.column("id", U), sa.column("name", sa.Text))
station_t = sa.table(
    "station", sa.column("id", U), sa.column("plant_id", U), sa.column("shop_id", U), sa.column("code", sa.Text)
)
paper_t = sa.table(
    "paper",
    sa.column("id", U),
    sa.column("plant_id", U),
    sa.column("shop_id", U),
    sa.column("training_id", U),
    sa.column("station_id", U),
    sa.column("variant", sa.Text),
    sa.column("live_version_id", U),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
pv_t = sa.table(
    "paper_version",
    sa.column("id", U),
    sa.column("paper_id", U),
    sa.column("version", sa.Integer),
    sa.column("shuffle", sa.Boolean),
    sa.column("draw", JSONB),
    sa.column("checklist", JSONB),
)
pq_t = sa.table(
    "paper_question",
    sa.column("paper_version_id", U),
    sa.column("question_key", sa.Text),
    sa.column("seq", sa.Integer),
    sa.column("q_type", sa.Text),
    sa.column("question_text", sa.Text),
    sa.column("options", JSONB),
    sa.column("correct", ARRAY(sa.SmallInteger)),
    sa.column("okng", sa.Text),
    sa.column("marks", sa.Numeric),
    sa.column("subtopic", sa.Text),
    sa.column("image_path", sa.Text),
    sa.column("audio_path", sa.Text),
    sa.column("extra", JSONB),
)


# ---------------------------------------------------------------- trainings
def _num(v: Any, default: float = 0.0) -> float:
    return float(v) if v is not None else default


def _when(only_if: Any, s: Mapping[str, Any]) -> tuple[str, float]:
    """Step condition from StepDef.only_if (["any_fail"], ["low:60"] ...) or the prototype `when`/`low`."""
    raw = s.get("when")
    low = _num(s.get("low"), 60.0)
    items = only_if if isinstance(only_if, list) else ([raw] if raw else [])
    for it in items:
        txt = str(it).strip()
        name, _, arg = txt.partition(":")
        key = name.replace("_", "").replace("-", "").lower()
        if key in ("anyfail", "somefail", "fail"):
            return "anyFail", low
        if key in ("allpass", "pass"):
            return "allPass", low
        if key in ("low", "below"):
            return "low", _num(arg or s.get("low"), 60.0)
    return "always", low


def parse_flow(raw: Mapping[str, Any] | None) -> rl.ResultFlow | None:
    """training.result_flow (openapi ResultFlow; older prototype keys also read) as rules.ResultFlow."""
    if not raw:
        return None
    steps_raw = raw.get("steps")
    if steps_raw is None:
        steps_raw = raw.get("normal") or []
    steps: list[rl.FlowStep] = []
    for s in steps_raw if isinstance(steps_raw, list) else []:
        if not isinstance(s, Mapping):
            continue
        role = str(s.get("role_code") or s.get("roleId") or "")
        when, low = _when(s.get("only_if"), s)
        with_raw = s.get("with_roles") or s.get("with") or []
        with_roles = tuple(
            str(w.get("role_code") or w.get("roleId") or "") if isinstance(w, Mapping) else str(w) for w in with_raw
        )
        steps.append(
            rl.FlowStep(
                role=role,
                people=tuple(str(p) for p in s.get("people") or []),
                sign=str(s.get("sign") or "any"),
                n=int(s["n"]) if s.get("n") is not None else None,
                when=when,
                low=low,
                due=s.get("due") if isinstance(s.get("due"), Mapping) else None,
                with_roles=tuple(w for w in with_roles if w),
                inform=bool(s.get("inform")) or str(s.get("action", "")) == "Inform",
            )
        )
    of = raw.get("on_fail") or raw.get("onFail") or {}
    on_fail = rl.FailRule()
    if isinstance(of, Mapping):
        on_fail = rl.FailRule(
            retrain=str(of.get("retrain", on_fail.retrain)),
            retest=str(of.get("retest", on_fail.retest)),
            tries=int(of.get("tries", on_fail.tries)),
            after=str(of.get("after", on_fail.after)),
            decide_role=of.get("decide_role_code") or of.get("decideRole") or on_fail.decide_role,
        )
    due = raw.get("due") if isinstance(raw.get("due"), Mapping) else None
    conduct = str(raw.get("conduct_role_code") or raw.get("conductRole") or "")
    return rl.ResultFlow(conduct, tuple(steps), due, on_fail)


@dataclass(frozen=True)
class TrainingRow:
    rules: rl.Training
    shop_id: uuid.UUID
    code: str
    version_id: uuid.UUID
    refresher_paper: bool
    hours: float


def load_training(session: Session, plant_id: uuid.UUID, training_id: uuid.UUID) -> TrainingRow:
    """The live version of a training in this plant. 404 when unknown, 409 when it has no live version."""
    row = session.execute(
        sa.select(training_t).where(
            training_t.c.id == training_id, training_t.c.plant_id == plant_id, training_t.c.deleted_at.is_(None)
        )
    ).first()
    if row is None:
        raise ProblemError(404, "not-found", "training not found in this plant")
    if row.live_version_id is None:
        raise ProblemError(409, "conflict", "The training has no approved version yet")
    v = session.execute(sa.select(tv_t).where(tv_t.c.id == row.live_version_id)).one()
    subs = session.execute(sa.select(sub_t).where(sub_t.c.training_version_id == v.id).order_by(sub_t.c.seq)).all()
    rewards = session.scalars(sa.select(reward_t.c.outcome_id).where(reward_t.c.training_version_id == v.id)).all()
    n_stations = session.scalar(
        sa.select(sa.func.count()).select_from(tstation_t).where(tstation_t.c.training_version_id == v.id)
    )
    months = days = None
    if v.refresher_n:
        unit = v.refresher_unit or "months"
        if unit == "years":
            months = v.refresher_n * 12
        elif unit == "months":
            months = v.refresher_n
        else:
            days = v.refresher_n
    hours = _num(v.hours, 8.0)
    min_days = v.min_days or max(1, math.ceil(hours / 8))
    t = rl.Training(
        id=str(row.id),
        name=v.name,
        method=v.eval_method,
        crit_type=v.criterion_type,
        crit_score=_num(v.criterion_score, 70.0),
        test_plan=v.test_plan,
        subtopics=tuple(rl.Subtopic(s.title, s.criterion_type, _num(s.criterion_score, 70.0)) for s in subs),
        min_days=max(1, int(min_days)),
        reward_ids=tuple(str(r) for r in rewards),
        flow=parse_flow(row.result_flow),
        source=v.source,
        closed=bool(v.closed),
        is_ojt=v.format == "On the floor" and bool(n_stations),
        refresher_for=str(v.refresher_for_id) if v.refresher_for_id else None,
        refresher_months=months,
        refresher_days=days,
    )
    return TrainingRow(t, row.shop_id, row.code, v.id, bool(v.refresher_paper), hours)


def live_trainings(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> list[uuid.UUID]:
    stmt = sa.select(training_t.c.id).where(
        training_t.c.plant_id == plant_id, training_t.c.deleted_at.is_(None), training_t.c.live_version_id.is_not(None)
    )
    if shop_id is not None:
        stmt = stmt.where(training_t.c.shop_id == shop_id)
    return list(session.scalars(stmt).all())


# ---------------------------------------------------------------- papers
@dataclass(frozen=True)
class PaperInfo:
    paper_id: uuid.UUID
    version_id: uuid.UUID
    version: int
    questions: list[rl.Question]
    draw: rl.Draw | None
    shuffle: bool
    checklist: list[rl.Point] = field(default_factory=list)
    images: Mapping[str, str] = field(default_factory=dict)
    # Issue 25-27: question sound, and a picture / sound per answer option (B stores them on the paper question).
    audio: Mapping[str, str] = field(default_factory=dict)
    option_images: Mapping[str, list[str | None]] = field(default_factory=dict)
    option_audio: Mapping[str, list[str | None]] = field(default_factory=dict)


def _paper(session: Session, version_id: uuid.UUID) -> PaperInfo:
    v = session.execute(sa.select(pv_t).where(pv_t.c.id == version_id)).one()
    qs = session.execute(sa.select(pq_t).where(pq_t.c.paper_version_id == version_id).order_by(pq_t.c.seq)).all()
    draw = None
    if isinstance(v.draw, Mapping):
        per = v.draw.get("per_topic") or v.draw.get("perTopic") or {}
        tm = v.draw.get("total_marks")
        draw = rl.Draw(
            bool(v.draw.get("on")),
            {str(k): int(n) for k, n in per.items()} if isinstance(per, Mapping) else {},
            float(tm) if isinstance(tm, (int, float)) and tm > 0 else None,
        )
    checklist: list[rl.Point] = []
    if isinstance(v.checklist, Mapping):
        for i, s in enumerate(v.checklist.get("steps") or []):
            if isinstance(s, Mapping):
                checklist.append(
                    rl.Point(str(s.get("step_key") or s.get("id") or i), None, str(s.get("kind") or "normal"))
                )
    questions = [
        rl.Question(
            key=q.question_key,
            type=q.q_type,
            marks=_num(q.marks, 1.0),
            correct=tuple(int(c) for c in (q.correct or [])),
            okng=q.okng or "OK",
            subtopic=q.subtopic,
            text=q.question_text,
            options=tuple(str(o) for o in (q.options or [])),
        )
        for q in qs
    ]
    images = {q.question_key: q.image_path for q in qs if q.image_path}
    audio = {q.question_key: q.audio_path for q in qs if q.audio_path}

    def _list(q: Any, k: str) -> list[str | None]:
        x = (q.extra or {}).get(k) if isinstance(q.extra, Mapping) else None
        return [str(i) if i else None for i in x] if isinstance(x, list) else []

    opt_img = {q.question_key: _list(q, "option_images") for q in qs if _list(q, "option_images")}
    opt_aud = {q.question_key: _list(q, "option_audio") for q in qs if _list(q, "option_audio")}
    return PaperInfo(
        v.paper_id, v.id, v.version, questions, draw, bool(v.shuffle), checklist, images, audio, opt_img, opt_aud
    )


def paper_version(session: Session, version_id: uuid.UUID) -> PaperInfo:
    return _paper(session, version_id)


def live_paper(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, tr: TrainingRow, kind: str
) -> PaperInfo | None:
    """The batch's paper: the refresher variant for a refresher batch when it is live, else the first paper.
    A refresher training has its own paper only. OJT: the first station paper with a live checklist."""
    base = sa.select(paper_t.c.live_version_id, paper_t.c.variant, paper_t.c.station_id).where(
        paper_t.c.plant_id == plant_id,
        paper_t.c.shop_id == shop_id,
        paper_t.c.training_id == uuid.UUID(tr.rules.id),
        paper_t.c.deleted_at.is_(None),
        paper_t.c.live_version_id.is_not(None),
    )
    rows = session.execute(base).all()
    if tr.rules.is_ojt:
        pick = next((r for r in rows if r.station_id is not None), None)
    else:
        plain = [r for r in rows if r.station_id is None]
        want = "refresher" if kind == "refresher" and tr.refresher_paper and not tr.rules.refresher_for else "first"
        pick = next((r for r in plain if r.variant == want), None) or next(
            (r for r in plain if r.variant == "first"), None
        )
    return _paper(session, pick.live_version_id) if pick is not None else None


def okng_points(t: rl.Training, paper: PaperInfo | None) -> list[rl.Point]:
    """OK/NG points: the OK/NG paper's questions, else one per sub-topic, else the training itself.
    OJT: the station checklist steps."""
    if t.is_ojt:
        return list(paper.checklist) if paper else []
    if paper and paper.questions:
        return [rl.Point(q.key, q.subtopic) for q in paper.questions]
    if t.subtopics:
        return [rl.Point(f"sub:{s.title}", s.title) for s in t.subtopics]
    return [rl.Point("all")]


# ---------------------------------------------------------------- people and roles
@dataclass(frozen=True)
class EmployeeRow:
    id: uuid.UUID
    shop_id: uuid.UUID
    emp_no: str
    name: str
    category_id: uuid.UUID
    pending: bool


def employees(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, EmployeeRow]:
    ids = list(ids)
    if not ids:
        return {}
    rows = session.execute(
        sa.select(employee_t).where(
            employee_t.c.plant_id == plant_id, employee_t.c.id.in_(ids), employee_t.c.deleted_at.is_(None)
        )
    ).all()
    return {
        r.id: EmployeeRow(r.id, r.shop_id, r.emp_no, r.name, r.category_id, r.pending_request_id is not None)
        for r in rows
    }


def shop_employees(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID) -> list[EmployeeRow]:
    rows = session.execute(
        sa.select(employee_t)
        .where(employee_t.c.plant_id == plant_id, employee_t.c.shop_id == shop_id, employee_t.c.deleted_at.is_(None))
        .order_by(employee_t.c.emp_no)
    ).all()
    return [
        EmployeeRow(r.id, r.shop_id, r.emp_no, r.name, r.category_id, r.pending_request_id is not None) for r in rows
    ]


def emp_ids_by_no(session: Session, plant_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> dict[str, str]:
    return {e.emp_no.strip().upper(): str(e.id) for e in employees(session, plant_id, ids).values()}


def overrides(session: Session, employee_ids: Sequence[uuid.UUID], training_id: uuid.UUID) -> dict[uuid.UUID, str]:
    if not employee_ids:
        return {}
    rows = session.execute(
        sa.select(override_t.c.employee_id, override_t.c.status).where(
            override_t.c.employee_id.in_(list(employee_ids)),
            override_t.c.training_id == training_id,
            override_t.c.deleted_at.is_(None),
        )
    ).all()
    return {r.employee_id: r.status for r in rows}


def role_ids(session: Session, plant_id: uuid.UUID, codes: Iterable[str]) -> dict[str, uuid.UUID]:
    codes = sorted(set(codes))
    if not codes:
        return {}
    rows = session.execute(
        sa.select(role_t.c.code, role_t.c.id).where(
            role_t.c.plant_id == plant_id, role_t.c.code.in_(codes), role_t.c.deleted_at.is_(None)
        )
    ).all()
    return {r.code: r.id for r in rows}


def role_codes(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = list(set(ids))
    if not ids:
        return {}
    return {r.id: r.code for r in session.execute(sa.select(role_t.c.id, role_t.c.code).where(role_t.c.id.in_(ids)))}


def holders(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, codes: Iterable[str]) -> dict[str, int]:
    """People per role in a shop (for a step where "all" must sign)."""
    codes = sorted(set(codes))
    if not codes:
        return {}
    rows = session.execute(
        sa.select(role_t.c.code, sa.func.count(sa.distinct(user_role_t.c.user_id)))
        .join(user_role_t, user_role_t.c.role_id == role_t.c.id)
        .where(
            role_t.c.plant_id == plant_id,
            role_t.c.code.in_(codes),
            user_role_t.c.shop_id == shop_id,
            user_role_t.c.deleted_at.is_(None),
        )
        .group_by(role_t.c.code)
    ).all()
    return {str(c): int(n) for c, n in rows}


def user_names(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = [i for i in set(ids) if i is not None]
    if not ids:
        return {}
    return {
        r.id: r.name
        for r in session.execute(sa.select(app_user_t.c.id, app_user_t.c.name).where(app_user_t.c.id.in_(ids)))
    }


def station_id(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID, code: str) -> uuid.UUID:
    sid = session.scalar(
        sa.select(station_t.c.id).where(
            station_t.c.plant_id == plant_id, station_t.c.shop_id == shop_id, station_t.c.code == code
        )
    )
    if sid is None:
        raise ProblemError(422, "validation-failed", f"Unknown station {code}")
    return uuid.UUID(str(sid))


def station_codes(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = [i for i in set(ids) if i is not None]
    if not ids:
        return {}
    return {
        r.id: r.code
        for r in session.execute(sa.select(station_t.c.id, station_t.c.code).where(station_t.c.id.in_(ids)))
    }
