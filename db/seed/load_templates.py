"""Seed step 2 (W2-2): load the 6 master data templates into one shop, per db/seed/seed-plan.md.

Order (each step needs the one before): area master, deployment master, skill matrix, role master
(stations, seats, people on seats, skill levels, leads, offline staff, line incharges as sign-in users),
then the classroom file and the L4 test master (trainings, papers, questions).
Stations, seats and skills go through the same parser and loader as the upload endpoint
(app.modules.stations.parse / service.load_parsed). One station_import row records files and checks.
Idempotent: business keys are matched, a second run changes nothing. One transaction for the whole run.

Usage (from the repo root):
  DATABASE_URL=... python -m db.seed.load_templates [--plant PA] [--shop PA-AS1] [--dir db/seed/templates]
Needs seed_masters first.
"""

from __future__ import annotations

import argparse
import re
import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from db.seed._common import TEMPLATES, Report, engine_from_env, get_or_create, plant_id, session_scope, shop_id, t
from db.seed.seed_masters import add_user
from sqlalchemy import insert, select, update
from sqlalchemy.orm import Session

# isort: split
# _common puts backend/ on sys.path, so the app imports come after it.
from app.modules.stations import parse
from app.modules.stations import service as stations
from app.modules.stations.xlsx import Row, read_workbook

FILES = {
    "area": "area_master_template.xlsx",
    "deployment": "deployment_master_template.xlsx",
    "skill": "skill_matrix_template.xlsx",
    "supervisor": "role_master_template.xlsx",
    "classroom": "classroom_template.xlsx",
    "l4": "L4TestMaster_template.xlsx",
}
DEPARTMENT_SHOP = {"AS3": "PA-AS1"}  # open question: confirm the department -> shop map
WORKFORCE = {"operators": ["RA", "FTE"], "supervisors & above": ["SUP"]}
DEVANAGARI = re.compile(r"[\u0900-\u097F]")
MARKS = re.compile(r"(\d+(?:\.\d+)?)\s*marks?\s+per\s+question", re.IGNORECASE)

training_t = t("training", "id", "plant_id", "shop_id", "code", "version", "minor", "live_version_id", "deleted_at")
tv_t = t(
    "training_version",
    *("id", "plant_id", "training_id", "version", "minor", "kind", "note", "name", "head_id", "format", "hours"),
    *("paper_type", "source", "eval_method", "test_plan", "criterion_type", "criterion_score", "station_specific"),
    *("evaluator_role_id", "approver_role_codes"),
)
tv_category_t = t("training_version_category", "id", "plant_id", "training_version_id", "category_id")
paper_t = t(
    "paper",
    *("id", "plant_id", "shop_id", "paper_key", "training_id", "variant", "version", "minor", "live_version_id"),
    "deleted_at",
)
pv_t = t("paper_version", "id", "plant_id", "paper_id", "version", "minor", "kind", "note", "attempt_mode", "out_lang")
pq_t = t(
    "paper_question",
    *("id", "plant_id", "paper_version_id", "question_key", "seq", "q_type", "question_text", "lang", "op_text"),
    *("options", "correct", "marks"),
)
head_t = t("main_head", "id", "shop_id", "code", "deleted_at")
category_t = t("category", "id", "plant_id", "code", "deleted_at")
import_t = t("station_import", "id", "plant_id", "shop_id", "files", "checks", "parsed", "status", "counts")


def txt(v: Any) -> str:
    return "" if v is None else str(v).strip()


def table(rows: Sequence[Row], header_key: str) -> list[dict[str, Any]]:
    return parse.table(parse.from_header(rows, header_key))


def lookup(s: Session, tbl: Any, **keys: Any) -> uuid.UUID:
    return get_or_create(s, tbl, keys, {}, None)


# ---------------------------------------------------------------- trainings and papers
def ensure_training(
    s: Session,
    plant: uuid.UUID,
    shop: uuid.UUID,
    code: str,
    name: str,
    head: str,
    *,
    report: Report,
    fmt: str = "Classroom",
    hours: float = 1,
    paper_type: str = "classroom",
    test_plan: str = "post",
    criterion_type: str = "None",
    criterion_score: float = 70,
    categories: Sequence[str] = (),
    eval_method: str = "Assessment",
    extra: dict[str, Any] | None = None,
) -> tuple[uuid.UUID, uuid.UUID, bool]:
    """(training id, live version id, created). An existing training is left as it is."""
    row = s.execute(
        select(training_t.c.id, training_t.c.live_version_id).where(
            training_t.c.shop_id == shop, training_t.c.code == code, training_t.c.deleted_at.is_(None)
        )
    ).first()
    if row is not None and row.live_version_id is not None:
        report.wrote("training", False)
        return row.id, row.live_version_id, False
    tid, vid = uuid.uuid4(), uuid.uuid4()
    s.execute(insert(training_t).values(id=tid, plant_id=plant, shop_id=shop, code=code, version=1, minor=0))
    s.execute(
        insert(tv_t).values(
            id=vid,
            plant_id=plant,
            training_id=tid,
            version=1,
            minor=0,
            kind="direct",
            note="Seeded from template",
            name=name,
            head_id=lookup(s, head_t, shop_id=shop, code=head),
            format=fmt,
            hours=hours,
            paper_type=paper_type,
            source="Shop",
            eval_method=eval_method,
            test_plan=test_plan,
            criterion_type=criterion_type,
            criterion_score=criterion_score,
            **(extra or {}),
        )
    )
    s.execute(update(training_t).where(training_t.c.id == tid).values(live_version_id=vid))
    for cat in categories:
        keys = {
            "plant_id": plant,
            "training_version_id": vid,
            "category_id": lookup(s, category_t, plant_id=plant, code=cat),
        }
        get_or_create(s, tv_category_t, keys, {}, report)
    report.wrote("training", True)
    report.wrote("training_version", True)
    return tid, vid, True


def question_rows(rows: list[dict[str, Any]], code: str) -> list[dict[str, Any]]:
    return [r for r in rows if txt(r.get("controlno")) == code]


def seq_of(q: dict[str, Any], default: int) -> int:
    try:
        return int(float(txt(q.get("sequence")) or default))
    except ValueError:
        return default


def ensure_paper(
    s: Session,
    plant: uuid.UUID,
    shop: uuid.UUID,
    shop_code: str,
    training: uuid.UUID,
    code: str,
    variant: str,
    revision: int,
    note: str,
    attempt_mode: str,
    marks: float,
    questions: list[dict[str, Any]],
    report: Report,
) -> None:
    key = f"{shop_code}#{code}##{variant}"
    found = s.execute(
        select(paper_t.c.id).where(
            paper_t.c.plant_id == plant, paper_t.c.paper_key == key, paper_t.c.deleted_at.is_(None)
        )
    ).scalar()
    if found is not None:
        report.wrote("paper", False)
        return
    pid, vid = uuid.uuid4(), uuid.uuid4()
    hindi = any(DEVANAGARI.search(txt(q.get("question"))) for q in questions)
    s.execute(
        insert(paper_t).values(
            id=pid, plant_id=plant, shop_id=shop, paper_key=key, training_id=training, variant=variant,
            version=revision, minor=0,
        )
    )  # fmt: skip
    s.execute(
        insert(pv_t).values(
            id=vid, plant_id=plant, paper_id=pid, version=revision, minor=0, kind="direct", note=note,
            attempt_mode=attempt_mode, out_lang="Hindi" if hindi else "Hinglish",
        )
    )  # fmt: skip
    s.execute(update(paper_t).where(paper_t.c.id == pid).values(live_version_id=vid))
    report.wrote("paper", True)
    report.wrote("paper_version", True)
    for i, q in enumerate(sorted(questions, key=lambda r: seq_of(r, 0)), start=1):
        text = txt(q.get("question"))
        seq = seq_of(q, i)
        subjective = txt(q.get("type")).lower() == "subjective"
        options = [txt(q.get(f"answeroption{n}")) for n in range(1, 5) if txt(q.get(f"answeroption{n}"))]
        correct_raw = txt(q.get("correctoption"))
        correct = [] if subjective or not correct_raw else [int(float(correct_raw)) - 1]  # the file is 1-based
        s.execute(
            insert(pq_t).values(
                id=uuid.uuid4(), plant_id=plant, paper_version_id=vid, question_key=f"q{seq}", seq=seq,
                q_type="subjective" if subjective else "single", question_text=text,
                lang="Hindi" if DEVANAGARI.search(text) else "Hinglish", op_text=text,
                options=[] if subjective else options, correct=correct, marks=marks,
            )
        )  # fmt: skip
        report.wrote("paper_question", True)


def marks_of(desc: Any) -> float:
    m = MARKS.search(txt(desc))
    return float(m.group(1)) if m else 1.0


def revision_of(v: Any) -> int:
    try:
        return int(float(txt(v) or 0))
    except ValueError:
        return 0


def load_classroom(
    s: Session, plant: uuid.UUID, shop: uuid.UUID, shop_code: str, book: dict[str, list[Row]], report: Report
) -> None:
    master = table(parse.pick_sheet(book, "training master"), "controlnumber")
    tests = table(parse.pick_sheet(book, "tests master"), "controlno")
    report.read["Classroom training master"] += len(master)
    report.read["Classroom tests master"] += len(tests)
    known = set()
    for r in master:
        code = txt(r.get("controlnumber"))
        if not code:
            report.skip("Classroom training master", "no control number")
            continue
        known.add(code)
        ttype = txt(r.get("trainingtype"))
        tid, _, _ = ensure_training(
            s,
            plant,
            shop,
            code,
            txt(r.get("trainingtopic")) or code,
            "common",
            test_plan="prepost" if txt(r.get("evaluation")).lower().startswith("pre") else "post",
            criterion_type="None",  # the pass mark "1" in the file is left unset (open question)
            categories=WORKFORCE.get(txt(r.get("applicableworkforce")).lower(), []),
            report=report,
        )
        ensure_paper(
            s,
            plant,
            shop,
            shop_code,
            tid,
            code,
            "refresher" if ttype.lower() == "refresher" else "first",
            revision_of(r.get("revisionno")),
            txt(r.get("trainingtestname")),
            "Written" if txt(r.get("filledby")).lower() == "trainee" else "Trainer",
            marks_of(r.get("testpaperdescription")),
            question_rows(tests, code),
            report,
        )
    for q in tests:
        if txt(q.get("controlno")) not in known:
            report.skip("Classroom tests master", "control number not in the training master")


def load_l4(
    s: Session, plant: uuid.UUID, shop: uuid.UUID, shop_code: str, book: dict[str, list[Row]], report: Report
) -> None:
    master = table(parse.pick_sheet(book, "area test"), "controlnumber")
    questions = table(parse.pick_sheet(book, "question"), "controlno")
    report.read["Area test master"] += len(master)
    report.read["Questions"] += len(questions)
    done: set[str] = set()
    for r in master:
        code = txt(r.get("controlnumber"))
        if not code or code in done:
            report.skip("Area test master", "same control number repeated per group" if code else "no control number")
            continue
        done.add(code)
        name = txt(r.get("trainingtestname")) or code
        tid, _, _ = ensure_training(
            s, plant, shop, code, name, "additional", paper_type="l4", criterion_type="None", report=report
        )
        ensure_paper(
            s,
            plant,
            shop,
            shop_code,
            tid,
            code,
            "first",
            revision_of(r.get("revisionno")),
            name,
            "Written",
            marks_of(r.get("testpaperdescription")),
            question_rows(questions, code),
            report,
        )


# ---------------------------------------------------------------- stations
def load_stations(
    s: Session,
    plant: uuid.UUID,
    shop: uuid.UUID,
    books: dict[str, dict[str, list[Row]]],
    names: dict[str, str],
    report: Report,
) -> parse.Parsed:
    p = parse.parse_files(parse.files_from_books(books))
    for dept in p.departments:
        if DEPARTMENT_SHOP.get(dept) is None:
            report.skip("Area Master", f"department {dept} has no shop in DEPARTMENT_SHOP; loaded into the chosen shop")
    report.read["Area Master"] += len(table(parse.pick_sheet(books["area"]), "station"))
    report.read["Deployment Master"] += len(table(parse.pick_sheet(books["deployment"]), "station"))
    report.read["Skill Matrix"] += len(table(parse.pick_sheet(books["skill"]), "staffid"))
    counts = stations.load_parsed(s, plant, shop, p, "HR", None)
    report.merge_counts("stations (upserted)", counts)
    seeded = s.execute(select(import_t.c.id).where(import_t.c.shop_id == shop, import_t.c.status == "applied")).first()
    if seeded is None:
        s.execute(
            import_t.insert().values(
                id=uuid.uuid4(),
                plant_id=plant,
                shop_id=shop,
                files={"names": names, "source": "seed"},
                checks=stations.import_checks(p),
                parsed=p.to_json(),
                status="applied",
                counts=counts,
            )
        )
        report.wrote("station_import", True)
    # Line incharges from the role master are sign-in users (prototype LINE_INCHARGES).
    seen: set[str] = set()
    for lead in p.role_leads:
        if lead.role != "Line incharge" or lead.staff_id in seen:
            continue
        seen.add(lead.staff_id)
        title = f"Line incharge, group {lead.group}" if lead.group else "Line incharge"
        add_user(s, plant, f"lic-{lead.staff_id}", parse.name_for(lead.staff_id), title, ["lic"], [shop], report)
    return p


def load_templates(
    s: Session,
    plant_code: str = "PA",
    shop_code: str = "PA-AS1",
    folder: Path = TEMPLATES,
    report: Report | None = None,
) -> Report:
    report = report or Report()
    plant = plant_id(s, plant_code)
    shop = shop_id(s, plant, shop_code)
    books = {k: read_workbook((folder / f).read_bytes()) for k, f in FILES.items()}
    station_books = {k: books[k] for k in ("area", "deployment", "skill", "supervisor")}
    load_stations(s, plant, shop, station_books, {k: FILES[k] for k in station_books}, report)
    load_classroom(s, plant, shop, shop_code, books["classroom"], report)
    load_l4(s, plant, shop, shop_code, books["l4"], report)
    s.flush()
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Load the 6 master data templates into one shop.")
    ap.add_argument("--plant", default="PA")
    ap.add_argument("--shop", default="PA-AS1")
    ap.add_argument("--dir", type=Path, default=TEMPLATES)
    a = ap.parse_args()
    with session_scope(engine_from_env()) as s:
        print(load_templates(s, a.plant, a.shop, a.dir).text())


if __name__ == "__main__":
    main()
