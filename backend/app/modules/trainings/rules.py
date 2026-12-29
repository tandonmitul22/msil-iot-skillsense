"""Pure training rules (port of frontend/src/store/trainings.ts). No database, no FastAPI.

Content dicts use the API shape (openapi TrainingContent). service.py re-exports these names.
"""

from __future__ import annotations

import math
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from app.modules.approvals.versioning import same

PRACTICAL = {"Practical", "On the floor", "Drill"}
OKNG_PASS = 100
PASS_MIN = 0
PAPER_TYPES = {"classroom": "Classroom", "ojt": "OJT L1–L3", "l4": "L4", "wis": "WIS", "msta": "MSTA"}
WRITER_ROLE = {"classroom": "ct", "ojt": "sadmin", "l4": "qic", "wis": "sup", "msta": "hr"}
METHOD_LABEL = {"Assessment": "Test with marks", "API": "API", "OkNg": "OK/NG check"}
DEFAULT_HEADS = [("common", "Common Mandatory"), ("additional", "Additional Training")]
# Settings a refresher shares with its standard training ("Update to latest version" copies these).
SHARED: list[tuple[str, str]] = [
    ("hours", "Duration"),
    ("format", "Format"),
    ("subtopics", "Sub-topics"),
    ("rules", "Rules"),
    ("evaluator_role_code", "Who evaluates"),
    ("approver_role_codes", "Who approves"),
    ("paper_type", "Paper type"),
    ("station_codes", "Stations"),
    ("station_specific", "Station specific"),
    ("min_days", "Minimum days"),
    ("material_version", "Slides"),
]


def is_practical(fmt: str) -> bool:
    return fmt in PRACTICAL


def default_criterion(fmt: str) -> dict[str, Any]:
    return {"type": "Score", "score": OKNG_PASS if is_practical(fmt) else 70}


def default_rules(fmt: str, **over: Any) -> dict[str, Any]:
    """Hands-on formats are judged with an OK/NG check by default; classroom ones with an in-app test (MP-03)."""
    base = {
        "method": "OkNg" if is_practical(fmt) else "Assessment",
        "test_plan": "post",
        "criterion": default_criterion(fmt),
        "freq": "One time",
        "count": 1,
        "result_basis": "average",
    }
    return {**base, **over}


def fill_rules(fmt: str, rules: dict[str, Any] | None) -> dict[str, Any]:
    """Missing rule fields take the format's defaults (an empty method means "the default way")."""
    given = {k: v for k, v in (rules or {}).items() if v not in (None, "")}
    return {**default_rules(fmt), **given}


def training_days(hours: float) -> int:
    """Whole days from the hours (8 h a day). A 0 h training counts as 1 day (RF-18e)."""
    return max(1, math.ceil(hours / 8))


def min_days_of(hours: float, min_days: int | None) -> int:
    return max(1, min_days if min_days is not None else training_days(hours))


def meets_mark(pct: float, mark: float, sat: bool = True) -> bool:
    """0% pass is allowed: everyone who sat the test passes; absent never passes (RF-18f, RF-18g)."""
    return sat and pct >= max(PASS_MIN, mark)


def rewards_of(rules: dict[str, Any]) -> list[str]:
    return [str(x) for x in rules.get("reward_ids") or []]


def expiry_on(rules: dict[str, Any]) -> bool:
    """The expiry counts only on a training with a reward and no refresher (UI-12, RF-19a/b)."""
    return bool(rules.get("expiry")) and not rules.get("refresher") and bool(rewards_of(rules))


def expiry_plan_of(rules: dict[str, Any]) -> dict[str, Any] | None:
    if not expiry_on(rules):
        return None
    return rules.get("expiry_plan") or {"action": "retest", "deskill": {"when": "both"}}


def paper_type_for_maker(role_code: str | None) -> str | None:
    """A test template's maker sets the paper type (trainings.ts withTemplate)."""
    return next((p for p, r in WRITER_ROLE.items() if r == role_code), None)


def name_key(name: str) -> str:
    """Spelling-insensitive key: "5 S", "5s" and "5-S" match."""
    return re.sub(r"[^a-z0-9]", "", name.lower())


def looks_alike(a: str, b: str) -> bool:
    ka, kb = name_key(a), name_key(b)
    return ka == kb or (len(ka) >= 4 and len(kb) >= 4 and (ka in kb or kb in ka))


@dataclass
class GroupName:
    name: str
    where: str


def name_problems(name: str, own_names: list[str], group: list[GroupName]) -> tuple[list[str], list[str]]:
    """(blocking, warnings) for a training name in a shop (v4 name rules)."""
    blocking: list[str] = []
    warnings: list[str] = []
    if not name.strip():
        return ["Give it a name"], warnings
    dup = next((n for n in own_names if name_key(n) == name_key(name)), None)
    if dup:
        blocking.append(f'"{dup}" already exists in this shop')
    same_key = next((g for g in group if name_key(g.name) == name_key(name) and g.name != name.strip()), None)
    if same_key:
        blocking.append(f'Use the shop-group name "{same_key.name}" ({same_key.where})')
    else:
        alike = next((g for g in group if g.name != name.strip() and looks_alike(g.name, name)), None)
        if alike:
            warnings.append(f'Similar to "{alike.name}" at {alike.where}. Use that name if it is the same training.')
    return blocking, warnings


def training_issues(t: dict[str, Any], head_ids: set[str], own_names: list[str], group: list[GroupName]) -> list[str]:
    """Problems that block sending one training (trainings.ts trainingIssues)."""
    out: list[str] = []
    if t.get("closed"):
        if t.get("locked"):
            out.append("Enterprise trainings cannot be closed")
        return out
    if t.get("source") != "Enterprise":
        out += name_problems(str(t.get("name") or ""), own_names, group)[0]
    if not t.get("refresher_of_id") and not t.get("category_ids") and not t.get("for_all"):
        out.append("Choose the employee categories it applies to, or For all")
    if str(t.get("main_head_id")) not in head_ids:
        out.append("Choose a list section")
    rules = t.get("rules") or {}
    if rules.get("method") == "API" and not str((rules.get("api") or {}).get("endpoint") or "").strip():
        out.append("Add the API address")
    if not t.get("evaluator_role_code"):
        out.append("Choose who evaluates")
    out += ["A sub-topic has no name" for s in t.get("subtopics") or [] if not str(s.get("title") or "").strip()]
    return out


def change_kind(live: dict[str, Any] | None, draft: dict[str, Any] | None) -> str:
    if live is None:
        return "Add"
    if draft and draft.get("closed") and not live.get("closed"):
        return "Close"
    return "Edit"


def badge(state: str, live: dict[str, Any] | None, draft: dict[str, Any] | None, version: int, minor: int) -> str:
    """Badge text: Add / Edit / Close on top of the version (trainings.ts trainingBadge)."""
    if state == "new" and draft is not None:
        return "Add · draft"
    if state in ("live", "new"):
        if live and live.get("closed"):
            return "Closed"
        if state == "new":
            return "Not created"
        return f"v{version}.{minor}" if minor else f"v{version}"
    k = change_kind(live, draft)
    return f"{k} · in review" if state == "review" else f"{k} · returned" if state == "changes" else f"{k} · draft"


# ---------------------------------------------------------------- diff
def fmt_hours(h: float) -> str:
    if h <= 0:
        return "0 h"
    if h < 1:
        return f"{round(h * 60)} min"
    return f"{float(f'{h:.2f}'):g} h"


def period_label(p: dict[str, Any] | None) -> str:
    if not p:
        return "None"
    n, unit = int(p.get("n") or 0), str(p.get("unit") or "")
    return f"Every {n} {unit.removesuffix('s') if n == 1 else unit}"


def crit_label(c: dict[str, Any], method: str | None) -> str:
    if c.get("type") == "None":
        return "No evaluation"
    return "All points OK" if method == "OkNg" else f"Score ≥ {c.get('score', 0)}%"


def sub_crit_label(c: dict[str, Any], method: str | None) -> str:
    if c.get("type") == "None":
        return "No criteria"
    return "All points OK" if method == "OkNg" else f"Score ≥ {c.get('score', 0)}%"


@dataclass
class Names:
    """Display names for ids and codes, so diff rows read like the prototype's."""

    heads: dict[str, str] = field(default_factory=dict)
    categories: dict[str, str] = field(default_factory=dict)
    roles: dict[str, str] = field(default_factory=dict)
    outcomes: dict[str, str] = field(default_factory=dict)

    def role(self, code: str | None) -> str:
        return self.roles.get(code or "", code or "None")


def expiry_label(r: dict[str, Any]) -> str:
    if r.get("refresher"):
        return "On the refresher date"
    if not expiry_on(r):
        return "Never"
    plan = r.get("expiry_plan") or {"action": "retest"}
    action = "Retest only" if plan.get("action") == "retest" else "Retrain and retest"
    when = {"missed": "not attended", "failed": "failed", "both": "both"}
    deskill = plan.get("deskill")
    tail = f"deskill if {when.get(str(deskill.get('when')), deskill.get('when'))}" if deskill else "no deskilling"
    return f"{period_label(r.get('expiry'))} · {action} · {tail}"


def rules_fields(r: dict[str, Any], names: Names) -> list[tuple[str, str]]:
    crit = r.get("criterion") or {"type": "Score", "score": 70}
    return [
        ("Tests scored by", METHOD_LABEL.get(str(r.get("method")), str(r.get("method")))),
        ("Tests", "Pre-test + post-test" if r.get("test_plan") == "prepost" else "Post-test only"),
        ("Evaluation", "No · passed when the trainee attends" if crit.get("type") == "None" else "Yes"),
        ("Passing criteria", crit_label(crit, r.get("method"))),
        ("Reward", ", ".join(names.outcomes.get(x, x) for x in rewards_of(r)) or "None"),
        ("Refresher", period_label(r.get("refresher")) if r.get("refresher") else "None"),
        ("Qualification expires", expiry_label(r)),
    ]


def _fields(t: dict[str, Any], names: Names) -> list[tuple[str, str]]:
    method = (t.get("rules") or {}).get("method")
    applies = (
        "For all"
        if t.get("for_all")
        else ", ".join(names.categories.get(str(c), str(c)) for c in t.get("category_ids") or []) or "No category"
    )
    subs = (
        ", ".join(
            f"{s.get('title')} ({sub_crit_label(s.get('criterion') or {}, method)})" for s in t.get("subtopics") or []
        )
        or "None"
    )
    mv = t.get("material_version")
    return [
        ("Name", str(t.get("name") or "")),
        ("List section", names.heads.get(str(t.get("main_head_id")), str(t.get("main_head_id")))),
        ("Applies to", applies),
        ("Enterprise training", "Yes (required for everyone)" if t.get("enterprise") else "No"),
        ("Duration", fmt_hours(float(t.get("hours") or 0))),
        ("Sub-topics", subs),
        ("Stations", ", ".join(t.get("station_codes") or []) or "None"),
        ("Slides", f"v{mv}" if mv else "None"),
        ("Paper type", PAPER_TYPES.get(str(t.get("paper_type") or "classroom"), str(t.get("paper_type")))),
        ("Evaluator", names.role(t.get("evaluator_role_code"))),
        ("Approvers", " → ".join(names.role(r) for r in t.get("approver_role_codes") or []) or "None"),
        *rules_fields(t.get("rules") or {}, names),
    ]


def training_diff(a: dict[str, Any] | None, b: dict[str, Any] | None, names: Names) -> list[dict[str, Any]]:
    if not b:
        return []
    section = str(b.get("name") or b.get("code") or "")
    if not a:
        cats = ", ".join(names.categories.get(str(c), str(c)) for c in b.get("category_ids") or []) or "no category yet"
        after = f"{fmt_hours(float(b.get('hours') or 0))} · {len(b.get('subtopics') or [])} sub-topics · for {cats}"
        return [{"kind": "added", "section": section, "label": "Add", "after": after}]
    if b.get("closed") and not a.get("closed"):
        return [{"kind": "removed", "section": section, "label": "Close", "before": "Retired from the library"}]
    fa = _fields(a, names)
    return [
        {"kind": "changed", "section": section, "label": label, "before": fa[i][1], "after": v}
        for i, (label, v) in enumerate(_fields(b, names))
        if v != fa[i][1]
    ]


# ---------------------------------------------------------------- refresher trainings
def new_key() -> str:
    return f"sub-{uuid.uuid4().hex[:10]}"


def refresher_draft(main: dict[str, Any], main_id: uuid.UUID, main_code: str) -> dict[str, Any]:
    """A refresher training made from its main training (24 Dec): same sub-topics, rules, slides and roles;
    code "<main>-R", name "<main> Refresher"; no categories and no refresher or expiry of its own."""
    rules = {k: v for k, v in (main.get("rules") or {}).items() if k not in ("refresher", "expiry", "expiry_plan")}
    rules["refresher_paper"] = False
    return {
        **main,
        "code": f"{main_code}-R",
        "name": f"{main.get('name')} Refresher",
        "refresher_of_id": str(main_id),
        "refresher_id": None,
        "category_ids": [],
        "for_all": False,
        "enterprise": False,
        "locked": False,
        "closed": False,
        "source": "Shop",
        "source_detail": None,
        "subtopics": [{**s, "subtopic_key": new_key()} for s in main.get("subtopics") or []],
        "rules": rules,
    }


def _shared_view(k: str, t: dict[str, Any]) -> Any:
    if k == "subtopics":
        return [{"title": s.get("title"), "criterion": s.get("criterion")} for s in t.get("subtopics") or []]
    return t.get(k)


def refresher_overwrites(
    main: dict[str, Any], main_id: uuid.UUID, main_code: str, refresher: dict[str, Any]
) -> list[str]:
    """What "Update to latest version" would overwrite on the refresher (names of the settings that differ)."""
    fresh = refresher_draft(main, main_id, main_code)
    return [label for k, label in SHARED if not same(_shared_view(k, fresh), _shared_view(k, refresher))]


def refresher_updated(
    main: dict[str, Any], main_id: uuid.UUID, main_code: str, refresher: dict[str, Any]
) -> dict[str, Any]:
    """Copies the shared settings into the refresher (its name and link are kept; sub-topic keys kept by title)."""
    fresh = refresher_draft(main, main_id, main_code)
    out = dict(refresher)
    for k, _ in SHARED:
        if k == "subtopics":
            keys = {s.get("title"): s.get("subtopic_key") for s in refresher.get("subtopics") or []}
            out[k] = [
                {**s, "subtopic_key": keys.get(s.get("title")) or s["subtopic_key"]}
                for s in fresh.get("subtopics") or []
            ]
        else:
            out[k] = fresh.get(k)
    return out


def close_warning(t: dict[str, Any], main: dict[str, Any] | None) -> str | None:
    """Closing a refresher training whose standard training still has a refresher: add a new one soon (RF-18h/i)."""
    if t.get("refresher_of_id") and main and not main.get("closed") and (main.get("rules") or {}).get("refresher"):
        return (
            f"{t.get('name')} is the refresher training of {main.get('name')}. "
            "Add a new refresher training as soon as possible."
        )
    return None


def next_code(group_name: str, shop_name: str, head_code: str, station_based: bool, used_codes: list[str]) -> str:
    """trainings.ts nextCode: `<GR><shop number>-NN`, 01.. for common, 11.. for station heads, 21.. otherwise."""
    digits = re.search(r"\d+", shop_name)
    prefix = f"{group_name[:2].upper()}{digits.group(0) if digits else '1'}"
    used = set()
    for c in used_codes:
        if c.startswith(prefix):
            tail = c.split("-")[-1]
            used.add(int(tail) if tail.isdigit() else 0)
    n = 1 if head_code == "common" else 11 if station_based else 21
    while n in used:
        n += 1
    return f"{prefix}-{n:02d}"
