"""Seed step 1 (W2-2): plants, shops, roles + permissions, categories, outcomes, trigger events, standard
catalogue, main heads, sign-in users and their roles. Values are the prototype seed (frontend/src/data/org.ts,
store/trainings.ts STANDARD and main heads). Idempotent: a second run changes nothing.

Usage (from the repo root):  DATABASE_URL=postgresql+psycopg://... python -m db.seed.seed_masters
Seed users get no password (W2-1 sets first passwords or OTP).
"""

from __future__ import annotations

import uuid
from typing import Any

from db.seed._common import Report, engine_from_env, get_or_create, session_scope, t
from sqlalchemy.orm import Session

PLANTS = [("PA", "Plant A", "Manesar"), ("PB", "Plant B", "Gurgaon"), ("PC", "Plant C", "Kharkhoda")]
SHOPS = [
    ("PA-AS1", "PA", "Assembly", "Assembly Shop 1", "Production", "A1"),
    ("PA-AS2", "PA", "Assembly", "Assembly Shop 2", "Production", "A2"),
    ("PA-WE1", "PA", "Weld", "Weld Shop 1", "Production", "W1"),
    ("PB-AS1", "PB", "Assembly", "Assembly Shop 1", "Production", "A1"),
    ("PC-AS1", "PC", "Assembly", "Assembly Shop 1", "Production", "A1"),
]
ROLES = [
    ("central", "Central team", "Enterprise"),
    ("pctl", "Plant control", "Plant"),
    ("vic", "VI control", "Plant"),
    ("sadmin", "Shop admin", "Shop"),
    ("hr", "HR team", "Enterprise"),
    ("emr", "EMR team", "Plant"),
    ("cc", "Classroom coordinator", "Shop"),
    ("ct", "Classroom trainer", "Shop"),
    ("sic", "Shift in-charge", "Shop"),
    ("lic", "Line incharge", "Shop"),
    ("sup", "Supervisor", "Shop"),
    ("mgr", "Shop manager", "Shop"),
    ("qic", "Quality in-charge", "Shop"),
    ("qaqs", "QA-QS team", "Enterprise"),
    ("safety", "Safety in-charge", "Plant"),
    ("dpm", "DPM", "Plant"),
    ("tm", "Training manager", "Plant"),
    ("idtr", "IDTR (Government)", "External"),
    ("self", "Trainee (self)", "Trainee"),
]
ALL_CAPS = [
    "trainings", "sections", "pathway", "scope", "workflows", "masters", "paper.classroom", "paper.ojt",
    "paper.l4", "paper.wis", "paper.refresher", "paper.msta", "people",
]  # fmt: skip
PERMISSIONS = {
    "central": ALL_CAPS,
    "pctl": ["trainings", "sections", "pathway", "scope", "workflows", "masters", "people"],
    "vic": ["trainings", "pathway", "paper.classroom"],
    "sadmin": ["trainings", "sections", "pathway", "scope", "workflows", "paper.ojt", "people"],
    "ct": ["paper.classroom"],
    "cc": ["paper.refresher", "people"],
    "qic": ["paper.l4"],
    "sup": ["paper.wis", "people"],
    "lic": ["paper.wis", "people"],
    "hr": ["paper.msta", "people"],
    "tm": ["workflows"],
    "mgr": [],
}
CATEGORIES = [
    ("FTE", "FTE", "Full-time employees", 1248, "#2563eb"),
    ("RA", "Regular Associate", "Shop-floor associates", 3906, "#0d9488"),
    ("SUP", "Supervisor", "Line and shift leads", 312, "#c2410c"),
    ("GET", "Graduate Engineer Trainee", "Engineers in their first year", 86, "#7c3aed"),
    ("DET", "Diploma Engineer Trainee", "Diploma holders in training", 140, "#0891b2"),
    ("APP", "Apprentice", "Apprenticeship Act trainees", 420, "#65a30d"),
    ("CW", "Contract Worker", "Workers through contractors", 980, "#b45309"),
]
OUTCOMES = [
    ("msta", "MSTA certificate", "Certificate", 0, 0),
    ("done", "Completion certificate", "Certificate", 0, 0),
    ("l1", "L1", "Level", 1, 12),
    ("l2", "L2", "Level", 2, 12),
    ("l3", "L3", "Level", 3, 12),
    ("l4", "L4", "Level", 4, 12),
    ("lb", "L badge", "Badge", 10, 12),
    ("bd", "Blue D badge", "Badge", 11, 12),
    ("rd", "Red D badge", "Badge", 12, 12),
]
TRIGGERS = [
    ("join", "Joined MSIL", "HR"),
    ("shop", "Allocated to shop", "HR"),
    ("area", "Allocated to area / line", "MES"),
    ("station", "Allocated to station", "Deployment master"),
    ("wis", "WIS revision", "WIS"),
    ("4m", "4M change", "MES"),
    ("defect", "Quality defect by person", "Quality"),
    ("absent", "Absent more than 30 days", "Attendance"),
    ("expiry", "Validity expiring", "Schedule"),
]
CATALOGUE = [
    ("TR-058", "Emergency Response Drill", "Drill", 1, ["Alarm types", "Evacuation route"]),
    (
        "TR-063",
        "5S Workplace Basics",
        "Classroom",
        1.5,
        ["Sort & set in order", "Shine & standardise", "Sustain audits"],
    ),
    ("TR-071", "Forklift Operation", "Practical", 3, ["Pre-use inspection", "Load handling", "Safe parking"]),
    ("TR-084", "Quality Fundamentals", "E-learning", 1, ["Defect types", "Quality gates"]),
    ("TR-090", "People Leadership Essentials", "Workshop", 6, ["Giving feedback", "Shift handover", "Conflict"]),
    ("TR-092", "Problem Solving (Why-Why)", "Workshop", 3, ["Why-why analysis", "Countermeasure"]),
]
MAIN_HEADS = [
    ("common", "Common Mandatory", False),
    ("additional", "Additional Training", False),
    ("station", "Station Training", True),
]
ALL_SHOPS = [s[0] for s in SHOPS]
# login, name, title, roles, shops (data/org.ts PEOPLE + STAFF; line incharges come from the role master)
USERS = [
    ("anil", "Anil Kumar", "Shop admin · Supervisor", ["sadmin", "sup"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("ravi", "Ravi Singh", "Classroom trainer", ["ct"], ["PA-AS1", "PA-AS2"]),
    ("meena", "Meena Joshi", "Classroom coordinator", ["cc"], ["PA-AS1", "PA-AS2"]),
    ("neha", "Neha Verma", "Quality in-charge", ["qic"], ["PA-AS1", "PA-AS2"]),
    ("sanjay", "Sanjay Kumar", "Shop manager", ["mgr"], ["PA-AS1", "PA-AS2"]),
    ("priya", "Priya Mehta", "Training manager", ["tm"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("vikram", "Vikram Rao", "Plant control · Plant A", ["pctl"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("kavita", "Kavita Iyer", "Central team", ["central"], ALL_SHOPS),
    ("rakesh", "Rakesh Yadav", "Supervisor", ["sup"], ["PA-AS1"]),
    ("sunil", "Sunil Mehra", "Supervisor", ["sup"], ["PA-AS1", "PA-AS2"]),
    ("arun", "Arun Pal", "Classroom trainer", ["ct"], ["PA-AS1"]),
    ("gopal", "Gopal Das", "Shift in-charge", ["sic"], ["PA-AS1", "PA-AS2"]),
    ("imran", "Imran Khan", "Classroom trainer", ["ct", "sadmin"], ["PA-WE1"]),
    ("hari", "Hari Prasad", "Safety in-charge", ["safety"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("deepa", "Deepa Nair", "HR team", ["hr"], ALL_SHOPS),
    ("mahesh", "Mahesh Gupta", "EMR team", ["emr"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("rajiv", "Rajiv Bhatt", "DPM", ["dpm"], ["PA-AS1", "PA-AS2", "PA-WE1"]),
    ("kavitar", "Kavita Rao", "Classroom trainer", ["ct", "sadmin"], ["PB-AS1"]),
    ("spatel", "S. Patel", "Shop admin", ["sadmin"], ["PC-AS1"]),
]

plant_t = t("plant", "id", "code", "name", "location")
shop_t = t("shop", "id", "plant_id", "code", "name", "group_name", "vertical", "short_name")
role_t = t("role", "id", "plant_id", "code", "name", "scope", "deleted_at")
perm_t = t("role_permission", "id", "plant_id", "role_id", "cap")
category_t = t("category", "id", "plant_id", "code", "name", "note", "headcount", "color", "deleted_at")
outcome_t = t("outcome", "id", "plant_id", "code", "name", "kind", "sort_order", "validity_months", "deleted_at")
trigger_t = t("trigger_event", "id", "plant_id", "code", "name", "source", "deleted_at")
catalogue_t = t("catalogue_training", "id", "plant_id", "code", "name", "format", "hours", "subtopics")
head_t = t("main_head", "id", "plant_id", "shop_id", "code", "name", "station_based", "is_system", "seq", "deleted_at")
user_t = t("app_user", "id", "plant_id", "login", "name", "title", "is_active", "deleted_at")
user_role_t = t("user_role", "id", "plant_id", "user_id", "role_id", "shop_id", "deleted_at")


def add_user(
    s: Session,
    plant: uuid.UUID,
    login: str,
    name: str,
    title: str,
    roles: list[str],
    shops: list[uuid.UUID],
    report: Report,
) -> uuid.UUID:
    """A sign-in user (no password) holding `roles` in `shops` of the plant."""
    values = {"name": name, "title": title, "is_active": True}
    uid = get_or_create(s, user_t, {"plant_id": plant, "login": login}, values, report)
    for code in roles:
        rid = get_or_create(s, role_t, {"plant_id": plant, "code": code}, {}, None)
        for shop in shops:
            keys = {"plant_id": plant, "user_id": uid, "role_id": rid, "shop_id": shop}
            get_or_create(s, user_role_t, keys, {}, report)
    return uid


def seed_masters(s: Session, report: Report | None = None) -> Report:
    report = report or Report()
    plants: dict[str, uuid.UUID] = {}
    for code, name, loc in PLANTS:
        plants[code] = get_or_create(s, plant_t, {"code": code}, {"name": name, "location": loc}, report)
    shops: dict[str, tuple[uuid.UUID, uuid.UUID]] = {}
    for code, plant, group, name, vertical, short in SHOPS:
        pid = plants[plant]
        values: dict[str, Any] = {"name": name, "group_name": group, "vertical": vertical, "short_name": short}
        sid = get_or_create(s, shop_t, {"plant_id": pid, "code": code}, values, report)
        shops[code] = (pid, sid)
        for i, (hcode, hname, station_based) in enumerate(MAIN_HEADS):
            head = {"name": hname, "station_based": station_based, "is_system": True, "seq": i}
            get_or_create(s, head_t, {"plant_id": pid, "shop_id": sid, "code": hcode}, head, report)
    for pid in plants.values():
        for code, name, scope in ROLES:
            rid = get_or_create(s, role_t, {"plant_id": pid, "code": code}, {"name": name, "scope": scope}, report)
            for cap in PERMISSIONS.get(code, []):
                get_or_create(s, perm_t, {"plant_id": pid, "role_id": rid, "cap": cap}, {}, report)
        for code, name, note, headcount, color in CATEGORIES:
            values = {"name": name, "note": note, "headcount": headcount, "color": color}
            get_or_create(s, category_t, {"plant_id": pid, "code": code}, values, report)
        for code, name, kind, order, validity in OUTCOMES:
            values = {"name": name, "kind": kind, "sort_order": order, "validity_months": validity}
            get_or_create(s, outcome_t, {"plant_id": pid, "code": code}, values, report)
        for code, name, source in TRIGGERS:
            get_or_create(s, trigger_t, {"plant_id": pid, "code": code}, {"name": name, "source": source}, report)
        for code, name, fmt, hours, subs in CATALOGUE:
            values = {"name": name, "format": fmt, "hours": hours, "subtopics": subs}
            get_or_create(s, catalogue_t, {"plant_id": pid, "code": code}, values, report)
    for login, name, title, roles, shop_codes in USERS:
        by_plant: dict[uuid.UUID, list[uuid.UUID]] = {}
        for sc in shop_codes:
            pid, sid = shops[sc]
            by_plant.setdefault(pid, []).append(sid)
        for pid, sids in by_plant.items():
            add_user(s, pid, login, name, title, roles, sids, report)
    return report


def main() -> None:
    with session_scope(engine_from_env()) as s:
        print(seed_masters(s).text())


if __name__ == "__main__":
    main()
