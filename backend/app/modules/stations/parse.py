"""Station files: parse the template rows into stations, seats, skills, leads and data checks.

Port of frontend/src/store/stationData.ts (parseFiles, nameFor). Pure functions: the seed
(db/seed/load_templates.py) and the upload endpoint use the same code.
Rule: a station is matched by its CODE, never by its name.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

from app.modules.stations.xlsx import Cell, Row

Group = Literal["A", "B"]
COVER_CODES: dict[str, str] = {"surplus": "surplus", "reliever": "reliever", "absenteeism": "absentee"}
COVER_LABEL: dict[str, str] = {"surplus": "Surplus", "reliever": "Reliever", "absentee": "Absenteeism"}
LEAD_CODES: dict[str, str] = {
    "shift incharge": "Shift incharge",
    "line incharge": "Line incharge",
    "supervisor": "Supervisor",
}
OFFLINE_CODES = ("attrition", "dpm", "no2")


@dataclass
class StationRow:
    code: str
    name: str
    line: str
    area: str
    maru: str
    four_m: str


@dataclass
class SeatRow:
    seat_key: str
    group: str
    kind: str  # station | cover
    code: str
    staff_id: str | None


@dataclass
class SkillRow:
    staff_id: str
    code: str
    level: int
    group: str


@dataclass
class LeadRow:
    group: str  # A, B or ""
    role: str
    staff_id: str


@dataclass
class Offline:
    label: str
    staff_id: str | None


@dataclass
class Check:
    id: str
    text: str


@dataclass
class Parsed:
    stations: list[StationRow] = field(default_factory=list)
    seats: list[SeatRow] = field(default_factory=list)
    skills: list[SkillRow] = field(default_factory=list)
    leads: list[LeadRow] = field(default_factory=list)
    role_leads: list[LeadRow] = field(default_factory=list)
    offline: list[Offline] = field(default_factory=list)
    checks: list[Check] = field(default_factory=list)
    departments: list[str] = field(default_factory=list)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_json(d: dict[str, Any]) -> Parsed:
        return Parsed(
            stations=[StationRow(**x) for x in d.get("stations", [])],
            seats=[SeatRow(**x) for x in d.get("seats", [])],
            skills=[SkillRow(**x) for x in d.get("skills", [])],
            leads=[LeadRow(**x) for x in d.get("leads", [])],
            role_leads=[LeadRow(**x) for x in d.get("role_leads", [])],
            offline=[Offline(**x) for x in d.get("offline", [])],
            checks=[Check(**x) for x in d.get("checks", [])],
            departments=list(d.get("departments", [])),
        )


@dataclass
class Files:
    area: list[Row] = field(default_factory=list)
    deployment: list[Row] = field(default_factory=list)
    skill: list[Row] = field(default_factory=list)
    supervisor: list[Row] = field(default_factory=list)
    incharge: list[Row] = field(default_factory=list)


Record = dict[str, Cell]


def norm(v: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(v if v is not None else "").lower())


def txt(v: Any) -> str:
    return "" if v is None else str(v).strip()


def from_header(rows: Sequence[Row], header_key: str) -> Sequence[Row]:
    """Drop note rows above the header (the area and incharge sheets have one)."""
    for i, r in enumerate(rows):
        if any(norm(c) == header_key for c in r):
            return rows[i:]
    return rows


def table(rows: Sequence[Row]) -> list[Record]:
    if not rows:
        return []
    head, *body = rows
    keys = [norm(h) for h in head]
    out: list[Record] = []
    for r in body:
        if not any(c is not None and txt(c) != "" for c in r):
            continue
        out.append({k: (r[i] if i < len(r) else None) for i, k in enumerate(keys)})
    return out


def grp(v: Any) -> str:
    g = txt(v).upper()
    return g if g in ("A", "B") else ""


def maru_of(v: Any) -> str:
    m = re.sub(r"\s", "", txt(v).upper())
    return "A/AR" if m == "A/AR" else "A" if m == "A" else ""


def line_key(s: str) -> str:
    """shortcut: lines compare ignoring case, spaces and a stray "s" before "line"; upgrade to a line master."""
    return re.sub(r"\s+", "", re.sub(r"\bsline$", "line", s.lower()))


def parse_files(f: Files) -> Parsed:
    area = table(from_header(f.area, "station"))
    dep = table(from_header(f.deployment, "station"))
    skill = table(from_header(f.skill, "staffid"))
    sup = table(from_header(f.supervisor, "supervisorstaffid"))
    inc = table(from_header(f.incharge, "lineincharge"))

    p = Parsed()
    # Seats come from the area master; the deployment master says who sits on them.
    who: dict[str, str] = {}
    for r in dep:
        g, c = grp(r.get("group")), norm(r.get("station"))
        if g and c and r.get("employeeid") is not None:
            who[f"{g}|{c}"] = txt(r.get("employeeid"))
    for r in area:
        code = txt(r.get("station"))
        c, g = norm(code), grp(r.get("group"))
        if not code:
            continue
        if c in OFFLINE_CODES:
            if not any(norm(o.label) == c for o in p.offline):
                p.offline.append(Offline(code, None))
            continue
        if code.lower() in LEAD_CODES:
            continue
        if c in COVER_CODES:
            if g:
                kind = COVER_CODES[c]
                p.seats.append(SeatRow(f"{g}-{kind}", g, "cover", kind, who.get(f"{g}|{c}")))
            continue
        if not any(s.code == code for s in p.stations):
            p.stations.append(
                StationRow(
                    code=code,
                    name=txt(r.get("stationdescription")),
                    line=txt(r.get("line")),
                    area=txt(r.get("area")),
                    maru=maru_of(r.get("maruaar")),
                    four_m=txt(r.get("specialcheckpoint4m")),
                )
            )
        if g:
            p.seats.append(SeatRow(f"{g}-{code}", g, "station", code, who.get(f"{g}|{c}")))
    # Lead rows are roles. Offline staff are kept as a note.
    for r in dep:
        c, g = txt(r.get("station")).lower(), grp(r.get("group"))
        emp = r.get("employeeid")
        if c in LEAD_CODES and emp is not None:
            p.leads.append(LeadRow(g, LEAD_CODES[c], txt(emp)))
        if norm(r.get("station")) in OFFLINE_CODES and emp is not None:
            o = next((x for x in p.offline if norm(x.label) == norm(r.get("station"))), None)
            if o:
                o.staff_id = txt(emp)
            else:
                p.offline.append(Offline(txt(r.get("station")), txt(emp)))
    for r in sup:
        if r.get("supervisorstaffid") is not None:
            p.role_leads.append(LeadRow(grp(r.get("group")), "Supervisor", txt(r.get("supervisorstaffid"))))
    for r in inc:
        if r.get("lineincharge") is not None:
            p.role_leads.append(LeadRow(grp(r.get("groups")), "Line incharge", txt(r.get("lineincharge"))))
        gsi = r.get("groupshiftincharge")
        if gsi is not None and not any(x.role == "Shift incharge" and x.staff_id == txt(gsi) for x in p.role_leads):
            p.role_leads.append(LeadRow(grp(r.get("groups")), "Shift incharge", txt(gsi)))
    for r in skill:
        if r.get("staffid") is None or r.get("stationname") is None:
            continue
        try:
            level = int(float(txt(r.get("currentlevel")) or 0))
        except ValueError:
            level = 0
        p.skills.append(SkillRow(txt(r.get("staffid")), txt(r.get("stationname")), level, grp(r.get("groupname"))))
    p.departments = sorted({txt(r.get("department")) for r in area if txt(r.get("department"))})
    p.checks = _checks(p, area, dep, skill, sup, inc)
    return p


def _checks(
    p: Parsed, area: list[Record], dep: list[Record], skill: list[Record], sup: list[Record], inc: list[Record]
) -> list[Check]:
    """Flagged for the shop to confirm; nothing is dropped. Same ids and texts as the prototype."""
    checks: list[Check] = []

    def add(cid: str, text: str) -> None:
        if not any(c.id == cid for c in checks):
            checks.append(Check(cid, text))

    # 1. The same person in two groups.
    group_of = {s.staff_id: s.group for s in p.seats if s.staff_id}
    for sk in p.skills:
        g = group_of.get(sk.staff_id)
        if g and sk.group and sk.group != g:
            add(f"group-{sk.staff_id}", f"{sk.staff_id}: group {g} in deployment, group {sk.group} in the skill matrix")
    # 2. One line written several ways (insertion order kept, as a JS Set).
    lines: dict[str, dict[str, None]] = {}

    def add_line(v: Any) -> None:
        t = txt(v)
        if t:
            lines.setdefault(line_key(t), {})[t] = None

    for r in [*area, *dep]:
        add_line(r.get("line"))
    for r in skill:
        add_line(r.get("linename"))
    for r in sup:
        add_line(r.get("line"))
    for r in inc:
        add_line(r.get("lines"))
    for variants in lines.values():
        if len(variants) > 1:
            v = list(variants)
            add(f"line-{'|'.join(v)}", f"Line name written {len(v)} ways: {', '.join(v)}")
    # 3. One station code with two names.
    names: dict[str, dict[str, str]] = {}

    def add_name(code: Any, name: Any) -> None:
        c, n = txt(code), txt(name)
        if c and n and norm(c) not in COVER_CODES:
            names.setdefault(c, {})[n.lower()] = n

    for r in area:
        add_name(r.get("station"), r.get("stationdescription"))
    for r in dep:
        add_name(r.get("station"), r.get("stationdescription"))
    for r in skill:
        add_name(r.get("stationname"), r.get("description"))
    for c, m in names.items():
        if len(m) > 1:
            add(f"name-{c}", f"Station {c} has {len(m)} names: {', '.join(m.values())}")
    # 4. Stations in deployment or skill matrix that are not in the area master.
    known = {s.code for s in p.stations}
    for r in dep:
        c = txt(r.get("station"))
        if (
            c
            and c not in known
            and norm(c) not in COVER_CODES
            and c.lower() not in LEAD_CODES
            and norm(c) not in OFFLINE_CODES
        ):
            add(f"dep-st-{c}", f"Station {c} is in the deployment master but not in the area master")
    for r in skill:
        c = txt(r.get("stationname"))
        if c and c not in known:
            add(f"skill-st-{c}", f"Station {c} is in the skill matrix but not in the area master")
    # 5. Lead rows: the deployment master and the role master name different people.
    for role in ("Line incharge", "Shift incharge", "Supervisor"):
        for g in ("A", "B"):
            d = [x.staff_id for x in p.leads if x.role == role and x.group == g]
            rm = [x.staff_id for x in p.role_leads if x.role == role and x.group in (g, "")]
            if d and rm and not any(x in rm for x in d):
                add(f"lead-{role}-{g}", f"{role} group {g}: deployment {', '.join(d)}, role master {', '.join(rm)}")
    # 6. People on seats with no skill rows.
    skilled = {s.staff_id for s in p.skills}
    seated = [s for s in p.seats if s.staff_id]
    none = sum(1 for s in seated if s.staff_id not in skilled)
    if none:
        add("skill-none", f"{none} of {len(seated)} people on seats have no skill matrix rows")
    # 7. Station and Maru value disagree between files.
    for r in skill:
        st = next((x for x in p.stations if x.code == txt(r.get("stationname"))), None)
        if st and maru_of(r.get("maruaar")) != st.maru:
            add(
                f"maru-{st.code}",
                f"Station {st.code}: Maru {st.maru or 'none'} in area master, "
                f"{maru_of(r.get('maruaar')) or 'none'} in skill matrix",
            )
    # 8. A station with no one on it in a crew.
    for s in p.seats:
        if s.kind == "station" and not s.staff_id:
            add(f"empty-{s.seat_key}", f"Group {s.group} station {s.code} has nobody in the deployment master")
    # 9. The department is not a shop name; it is loaded into the target shop.
    if p.departments:
        add("dept", f"Department {', '.join(p.departments)} is loaded into the chosen shop")
    # 10. Surplus is a cover seat but the file gives it a station description.
    sur = next((r for r in area if norm(r.get("station")) == "surplus" and txt(r.get("stationdescription"))), None)
    if sur:
        add(
            "surplus",
            f"Surplus has a station description ({txt(sur.get('stationdescription'))}). It is treated as a cover seat",
        )
    return checks


_FIRST = [
    "Rajesh",
    "Sumit",
    "Amit",
    "Vijay",
    "Manoj",
    "Dilip",
    "Naveen",
    "Pankaj",
    "Rahul",
    "Sandeep",
    "Mukesh",
    "Ashok",
    "Ravi",
    "Dinesh",
    "Suresh",
    "Mahesh",
    "Anand",
    "Vikas",
    "Ramesh",
    "Sachin",
    "Pradeep",
    "Mohit",
    "Arvind",
    "Harish",
    "Kamal",
    "Lokesh",
    "Naresh",
    "Yogesh",
    "Bharat",
    "Gaurav",
]
_LAST = [
    "Tyagi",
    "Dahiya",
    "Sharma",
    "Singh",
    "Gupta",
    "Rawat",
    "Chauhan",
    "Tomar",
    "Negi",
    "Bisht",
    "Pal",
    "Meena",
    "Saini",
    "Joshi",
    "Verma",
    "Mishra",
    "Thakur",
    "Rana",
    "Bhatt",
    "Dagar",
    "Nagar",
    "Kashyap",
]


def name_for(staff_id: str) -> str:
    """The files hold staff IDs only. Names are placeholders made from the ID, the same every time."""
    digits = re.sub(r"\D", "", str(staff_id))
    n = int(digits) if digits else 0
    return f"{_FIRST[n % len(_FIRST)]} {_LAST[(n + n // len(_FIRST)) % len(_LAST)]}"


def seat_label(kind: str, code: str) -> str:
    return COVER_LABEL.get(code, code) if kind == "cover" else code


# ---------------------------------------------------------------- reading uploaded workbooks
def pick_sheet(book: dict[str, list[Row]], hint: str | None = None) -> list[Row]:
    """The sheet whose name contains `hint` (case-insensitive), else the first sheet."""
    if hint:
        for name, rows in book.items():
            if hint in name.lower():
                return rows
    return next(iter(book.values()), [])


def files_from_books(books: dict[str, dict[str, list[Row]]]) -> Files:
    """Map uploaded workbooks (by form field) to the five tables. The role master holds both the
    supervisor and the incharge sheet, so one upload in either field fills both."""
    role = books.get("supervisor") or books.get("incharge") or {}
    return Files(
        area=pick_sheet(books.get("area", {})),
        deployment=pick_sheet(books.get("deployment", {})),
        skill=pick_sheet(books.get("skill", {})),
        supervisor=pick_sheet(books.get("supervisor") or role, "supervisor"),
        incharge=pick_sheet(books.get("incharge") or role, "incharge"),
    )
