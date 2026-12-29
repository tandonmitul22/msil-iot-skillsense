"""Stations API and service tests against the seeded database (skipped without SKILLSENSE_TEST_DATABASE_URL).

The seed is the real one: seed_masters + load_templates (6 files) + seed_demo, so these also check that the
seeded shop is healthy by default and that the database rules match the pure rules.
"""

from __future__ import annotations

import json
import uuid
from datetime import date
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.modules.approvals import service as approvals
from app.modules.stations import rules
from app.modules.stations import service as svc
from app.modules.workflows import service as workflows
from tests.stations.conftest import TEMPLATES
from tests.stations.dbkit import World

FLOOR = ("anil", "sadmin")


def all_rows(client: TestClient, url: str, h: dict[str, str], **params: Any) -> list[dict[str, Any]]:
    r = client.get(url, headers=h, params={"limit": 200, **params})
    assert r.status_code == 200, r.text
    return list(r.json()["data"])


def seats(client: TestClient, w: World) -> dict[str, dict[str, Any]]:
    return {s["seat_key"]: s for s in all_rows(client, f"{w.base}/seats", w.headers(*FLOOR), shop_id=str(w.shop))}


# ---------------------------------------------------------------- seeded state
def test_seed_seats_and_healthy_shop(client: TestClient, world: World) -> None:
    s = seats(client, world)
    assert len(s) == 20 and all(x["employee_id"] for x in s.values())  # ST-04
    assert s["A-24R"]["employee_id"] == str(world.emp("6072189"))  # ST-07
    assert s["B-24R"]["employee_id"] == str(world.emp("639544"))
    assert s["A-reliever"]["label"] == "Reliever" and s["A-reliever"]["kind"] == "cover"  # ST-05
    gaps = all_rows(client, f"{world.base}/station-gaps", world.headers(*FLOOR), shop_id=str(world.shop))
    assert gaps == []  # ST-19


def test_seed_is_idempotent(world: World) -> None:
    from db.seed.load_templates import load_templates  # type: ignore[import-not-found]
    from db.seed.seed_demo import seed_demo  # type: ignore[import-not-found]

    before = world.db.execute(sa.text("SELECT count(*) FROM seat")).scalar_one()
    rep = load_templates(world.db)
    seed_demo(world.db, report=rep)
    assert world.db.execute(sa.text("SELECT count(*) FROM seat")).scalar_one() == before
    assert rep.written["training"] == 0 and rep.written["paper_question"] == 0 and rep.written["employee"] == 0


def test_seed_papers_from_templates(world: World) -> None:
    q = sa.text(
        "SELECT count(*) FROM paper_question pq JOIN paper p ON p.live_version_id = pq.paper_version_id "
        "WHERE p.paper_key = :k"
    )
    assert world.db.execute(q, {"k": "PA-AS1#AS1-TE-022##first"}).scalar_one() == 20  # ST-18
    assert world.db.execute(q, {"k": "PA-AS1#AS3-TRN-021##first"}).scalar_one() == 6  # the file has 6
    crit = world.db.execute(
        sa.text(
            "SELECT tv.criterion_type FROM training t JOIN training_version tv ON tv.id = t.live_version_id "
            "WHERE t.code = 'AS3-TRN-021'"
        )
    ).scalar_one()
    assert crit == "None"  # ST-84


def test_skills_leads_and_events(client: TestClient, world: World) -> None:
    h = world.headers("ravi", "ct")
    e = world.emp("6072189")
    sk = {
        x["station_code"]: x["level"] for x in all_rows(client, f"{world.base}/employee-skills", h, employee_id=str(e))
    }
    assert sk["24RA"] == 4 and sk["24R"] == 3  # ST-13
    leads = all_rows(client, f"{world.base}/station-leads", h, shop_id=str(world.shop))
    assert sum(1 for x in leads if x["kind"] == "line") == 6  # ST-06
    assert any(x["kind"] == "role" and x["code"] == "Line incharge" and x["staff_no"] == "147214" for x in leads)
    offline = all_rows(client, f"{world.base}/station-leads", h, shop_id=str(world.shop), include_offline="true")
    assert any(x["kind"] == "offline" and x["code"] == "DPM" for x in offline)
    lv = all_rows(client, f"{world.base}/level-events", h, employee_id=str(e))
    assert {x["station_code"] for x in lv} >= {"24RA", "24C", "25R"} and all(x["source"] == "import" for x in lv)


# ---------------------------------------------------------------- allocate and auto allocate
def test_allocate_free_and_log(client: TestClient, world: World) -> None:
    h = world.headers(*FLOOR)
    bench = world.emp("EMP-1057")
    r = client.put(f"{world.base}/seats/{world.seat('A-25R')}/occupant", headers=h, json={"employee_id": str(bench)})
    assert r.status_code == 200 and r.json()["employee_id"] == str(bench)  # ST-31
    s = seats(client, world)
    assert str(world.emp("6072214")) not in {x["employee_id"] for x in s.values()}
    ev = all_rows(client, f"{world.base}/alloc-events", h, employee_id=str(bench))
    assert ev[0]["how"] == "allocated" and ev[0]["station_code"] == "25R" and ev[0]["by"] == "Anil Kumar"  # ST-32
    acts = world.db.execute(sa.text("SELECT what FROM activity WHERE shop_id = :s"), {"s": world.shop}).scalars().all()
    assert any("to 25R, group A" in a for a in acts)
    # Moving the same person frees their seat: one person, one seat.
    r = client.put(f"{world.base}/seats/{world.seat('A-24C')}/occupant", headers=h, json={"employee_id": str(bench)})
    assert seats(client, world)["A-25R"]["employee_id"] is None
    assert client.delete(f"{world.base}/seats/{world.seat('A-24C')}/occupant", headers=h).status_code == 204
    assert seats(client, world)["A-24C"]["employee_id"] is None
    assert all_rows(client, f"{world.base}/alloc-events", h, employee_id=str(bench))[0]["how"] == "freed"


def test_allocate_role_and_shop_scope(client: TestClient, world: World) -> None:
    url = f"{world.base}/seats/{world.seat('A-25R')}/occupant"
    body = {"employee_id": str(world.emp("EMP-1057"))}
    assert client.put(url, headers=world.headers("ravi", "ct"), json=body).status_code == 403
    assert client.put(url, headers=world.headers("anil", "sadmin", shops=[]), json=body).status_code == 403
    assert client.put(url, headers=world.headers(*FLOOR), json={"employee_id": str(uuid.uuid4())}).status_code == 404
    bad = f"{world.base}/seats/{uuid.uuid4()}/occupant"
    assert client.put(bad, headers=world.headers(*FLOOR), json=body).status_code == 404


def test_propose_then_apply(client: TestClient, world: World) -> None:
    h = world.headers(*FLOOR)
    for key in ("A-24C", "A-24L", "A-24RB"):
        assert client.delete(f"{world.base}/seats/{world.seat(key)}/occupant", headers=h).status_code == 204
    before = seats(client, world)
    r = client.get(
        f"{world.base}/seat-allocation-proposals", headers=h, params={"shop_id": str(world.shop), "group_code": "A"}
    )
    assert r.status_code == 200, r.text
    pl = r.json()
    assert seats(client, world) == before  # ST-33
    by_seat = {i["seat_id"]: i for i in pl["items"]}
    assert str(world.seat("A-24C")) in by_seat and str(world.seat("A-24RB")) in by_seat  # ST-34
    people = [i["employee_id"] for i in pl["items"]]
    assert len(set(people)) == len(people)  # ST-38
    r = client.post(
        f"{world.base}/seat-allocations",
        headers=h,
        json={"items": [{"seat_id": i["seat_id"], "employee_id": i["employee_id"]} for i in pl["items"]]},
    )
    assert r.status_code == 200 and len(r.json()) == len(pl["items"])  # ST-40
    s = seats(client, world)
    assert all(s_["employee_id"] == by_seat[s_["id"]]["employee_id"] for s_ in s.values() if s_["id"] in by_seat)
    dup = {"items": [{"seat_id": pl["items"][0]["seat_id"], "employee_id": people[0]}] * 2}
    assert client.post(f"{world.base}/seat-allocations", headers=h, json=dup).status_code == 422
    r = client.post(f"{world.base}/shops/{world.shop}/seat-plan-confirmations", headers=h)
    assert r.status_code == 201 and r.json()["shop_id"] == str(world.shop)


# ---------------------------------------------------------------- OJT
def test_start_ojt_uses_the_plants_ojt_code_w5b(client: TestClient, world: World) -> None:
    world.db.execute(sa.text("UPDATE plant SET station_ojt_code = 'NO-SUCH-OJT' WHERE id = :p"), {"p": world.plant})
    r = client.post(
        f"{world.base}/placements",
        headers=world.headers(*FLOOR),
        json={"seat_id": str(world.seat("A-24L")), "employee_id": str(world.emp("EMP-2034")), "station_code": "24L"},
    )
    assert r.status_code == 409 and "NO-SUCH-OJT" in r.text, r.text


def test_start_ojt_and_one_trainee(client: TestClient, world: World) -> None:
    h = world.headers(*FLOOR)
    kav = world.emp("EMP-2034")
    r = client.post(
        f"{world.base}/placements",
        headers=h,
        json={"seat_id": str(world.seat("A-24L")), "employee_id": str(kav), "station_code": "24L"},
    )
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["status"] == "ojt" and p["station_code"] == "24L" and p["group_code"] == "A"  # ST-60
    batch = world.db.execute(
        sa.text(
            "SELECT b.name, t.code, u.login, bm.station_id FROM batch b JOIN training t ON t.id = b.training_id "
            "LEFT JOIN app_user u ON u.id = b.evaluator_id JOIN batch_member bm ON bm.batch_id = b.id "
            "WHERE b.id = :b"
        ),
        {"b": p["batch_id"]},
    ).one()
    assert batch.code == get_settings().stations_ojt_code and batch.station_id is not None  # ST-50 (plant code unset)
    assert batch.login == "lic-147214"  # ST-51
    reason = world.db.execute(
        sa.text("SELECT reason FROM employee_retrain WHERE employee_id = :e"), {"e": kav}
    ).scalar_one()
    assert reason == "Allocated to station 24L"  # ST-52
    other = world.emp("EMP-1063")
    r = client.post(
        f"{world.base}/placements",
        headers=h,
        json={"seat_id": str(world.seat("A-24L")), "employee_id": str(other), "station_code": "24L"},
    )
    assert r.status_code == 409 and "already has a trainee" in r.json()["detail"]  # ST-62
    again = client.post(
        f"{world.base}/placements",
        headers=h,
        json={"seat_id": str(world.seat("B-24L")), "employee_id": str(kav), "station_code": "24L"},
    )
    assert again.status_code == 409
    listed = all_rows(client, f"{world.base}/placements", h, shop_id=str(world.shop), status="ojt")
    assert any(x["id"] == p["id"] for x in listed)
    stop = client.post(f"{world.base}/placements/{p['id']}/stop", headers=h, json={"note": "Left the line"})
    assert stop.status_code == 200 and stop.json()["status"] == "stopped"
    assert client.post(f"{world.base}/placements/{p['id']}/stop", headers=h, json={}).status_code == 409
    r = client.post(
        f"{world.base}/placements",
        headers=h,
        json={"seat_id": str(world.seat("A-24L")), "employee_id": str(other), "station_code": "24L"},
    )
    assert r.status_code == 201  # the station has room again


def test_sync_levels_closes_placement(client: TestClient, world: World) -> None:
    h = world.headers(*FLOOR)
    kav = world.emp("EMP-2034")
    p = client.post(
        f"{world.base}/placements",
        headers=h,
        json={"seat_id": str(world.seat("A-24L")), "employee_id": str(kav), "station_code": "24L"},
    ).json()
    db = world.db
    db.execute(sa.text("UPDATE batch SET status = 'Done' WHERE id = :b"), {"b": p["batch_id"]})
    rid = uuid.uuid4()
    train = db.execute(sa.text("SELECT training_id FROM batch WHERE id = :b"), {"b": p["batch_id"]}).scalar_one()
    db.execute(
        sa.text(
            "INSERT INTO result (id, plant_id, employee_id, shop_id, training_id, batch_id, result_on, pct, passed) "
            "VALUES (:id, :p, :e, :s, :t, :b, :d, 90, true)"
        ),
        {"id": rid, "p": world.plant, "e": kav, "s": world.shop, "t": train, "b": p["batch_id"], "d": date.today()},
    )
    l3 = db.execute(
        sa.text("SELECT id FROM outcome WHERE plant_id = :p AND code = 'l3'"), {"p": world.plant}
    ).scalar_one()
    db.execute(
        sa.text("INSERT INTO result_reward (id, plant_id, result_id, outcome_id) VALUES (:i, :p, :r, :o)"),
        {"i": uuid.uuid4(), "p": world.plant, "r": rid, "o": l3},
    )
    first = svc.sync_levels(db, world.plant, world.shop)
    assert first == {"levels_added": 1, "placements_passed": 1}  # ST-86
    assert svc.sync_levels(db, world.plant, world.shop) == {"levels_added": 0, "placements_passed": 0}  # ST-75/76
    lv = all_rows(client, f"{world.base}/level-events", h, employee_id=str(kav))
    assert lv[0]["source"] == "ojt" and lv[0]["to_level"] == 3 and lv[0]["ref"] == p["batch_id"]
    assert svc.level_sync_job(db, world.plant, None).summary == "0 level events written, 0 placements passed"


# ---------------------------------------------------------------- level change requests
def test_level_change_request_and_approval(client: TestClient, world: World) -> None:
    h = world.headers("anil", "sadmin")
    e = world.emp("EMP-1063")
    body = {"employee_id": str(e), "station_code": "24C", "to_level": 3, "reason": "Checked on the line"}
    r = client.post(f"{world.base}/level-change-requests", headers=h, json=body)
    assert r.status_code == 201 and r.json()["status"] == "pending", r.text  # ST-71
    rid = r.json()["approval_request_id"]
    step = world.db.execute(
        sa.text("SELECT r.code, s.status FROM approval_step s JOIN role r ON r.id = s.role_id WHERE s.request_id = :i"),
        {"i": rid},
    ).one()
    assert step.code == "mgr" and step.status == "pending"
    again = client.post(f"{world.base}/level-change-requests", headers=h, json={**body, "to_level": 4})
    assert again.status_code == 409 and again.json()["code"] == "request-waiting"  # ST-72
    mgr = approvals.actor_for(world.db, str(world.user("sanjay")), {"mgr"})
    approvals.approve(world.db, world.plant, uuid.UUID(rid), mgr, None)
    c = svc.load_ctx(world.db, world.plant, world.shop).ctx
    assert rules.level_of(c, str(e), "24C") == 3 and c.levels[0].source == "manual"  # ST-73
    same = {**body, "station_code": "24RA", "to_level": rules.level_of(c, str(e), "24RA")}
    assert client.post(f"{world.base}/level-change-requests", headers=h, json=same).status_code == 422
    assert (
        client.post(f"{world.base}/level-change-requests", headers=world.headers("ravi", "ct"), json=body).status_code
        == 403
    )


# ---------------------------------------------------------------- station changes
def test_station_change_requests(client: TestClient, world: World) -> None:
    h = world.headers("kavita", "central", shops=[])
    url = f"{world.base}/station-change-requests"
    r = client.post(url, headers=h, json={"shop_id": str(world.shop), "title": "Retire 24R", "retire_codes": ["24R"]})
    assert r.status_code == 409 and r.json()["code"] == "seats-occupied"  # ST-80
    add = {"code": "99X", "name": "Test station", "line": "L", "area": "A"}
    r = client.post(url, headers=h, json={"shop_id": str(world.shop), "title": "Add 99X", "upsert": [add]})
    assert r.status_code == 201 and r.json()["status"] == "done", r.text  # no configuration workflow: live at once
    s = seats(client, world)
    assert "A-99X" in s and "B-99X" in s  # ST-81
    keys = list(s)
    assert keys.index("A-99X") < keys.index("A-surplus")  # station seats stay before the cover seats
    st = all_rows(client, f"{world.base}/stations", h, shop_id=str(world.shop), code="99X")[0]
    assert len(st["wis_steps"]) == 2
    r = client.post(url, headers=h, json={"shop_id": str(world.shop), "title": "Retire 99X", "retire_codes": ["99X"]})
    assert r.status_code == 201 and r.json()["status"] == "done"
    assert "A-99X" not in seats(client, world)  # ST-82
    assert all_rows(client, f"{world.base}/stations", h, shop_id=str(world.shop), code="99X") == []
    edit = {"code": "24C", "name": "Renamed 24C", "line": "Chassis Line", "area": "CH-1A", "maru": "A"}
    r = client.post(url, headers=h, json={"shop_id": str(world.shop), "title": "Edit 24C", "upsert": [edit]})
    assert r.status_code == 201
    assert all_rows(client, f"{world.base}/stations", h, code="24C")[0]["name"] == "Renamed 24C"  # ST-78
    r = client.post(url, headers=h, json={"shop_id": str(world.shop), "title": "Nothing", "upsert": [edit]})
    assert r.status_code == 422
    # sadmin holds the role but not the masters cap.
    assert (
        client.post(
            url,
            headers=world.headers("anil", "sadmin"),
            json={"shop_id": str(world.shop), "title": "x", "upsert": [add]},
        ).status_code
        == 403
    )


def test_station_change_waits_for_configuration_workflow(client: TestClient, world: World) -> None:
    db = world.db
    wv = uuid.uuid4()
    db.execute(
        sa.text("INSERT INTO workflow_setup (id, plant_id, shop_id, enabled) VALUES (:i, :p, :s, :e)"),
        {"i": uuid.uuid4(), "p": world.plant, "s": world.shop, "e": '{"configuration": true}'},
    )
    wid = uuid.uuid4()
    db.execute(
        sa.text(
            "INSERT INTO workflow (id, plant_id, shop_id, workflow_key, use) VALUES (:i, :p, :s, :k, 'configuration')"
        ),
        {"i": wid, "p": world.plant, "s": world.shop, "k": workflows.single_key("configuration", world.shop)},
    )
    steps = json.dumps(
        [
            {"role_code": "sadmin", "action": "Make"},
            {"role_code": "mgr", "action": "Review"},
            {"role_code": "tm", "action": "Approve"},
        ]
    )
    db.execute(
        sa.text(
            "INSERT INTO workflow_version (id, plant_id, workflow_id, version, kind, name, use, steps) "
            "VALUES (:i, :p, :w, 1, 'direct', 'Configuration', 'configuration', CAST(:st AS jsonb))"
        ),
        {"i": wv, "p": world.plant, "w": wid, "st": steps},
    )
    db.execute(sa.text("UPDATE workflow SET live_version_id = :v WHERE id = :w"), {"v": wv, "w": wid})
    h = world.headers("kavita", "central", shops=[])
    edit = {"code": "24C", "name": "Waiting name", "line": "Chassis Line", "area": "CH-1A", "maru": "A"}
    r = client.post(
        f"{world.base}/station-change-requests",
        headers=h,
        json={"shop_id": str(world.shop), "title": "Edit 24C", "upsert": [edit]},
    )
    assert r.status_code == 201 and r.json()["status"] == "pending"
    rid = r.json()["approval_request_id"]
    st = db.execute(
        sa.text(
            "SELECT r.code, s.status FROM approval_step s JOIN role r ON r.id = s.role_id "
            "WHERE s.request_id = :i ORDER BY s.seq"
        ),
        {"i": rid},
    ).all()
    assert [(x.code, x.status) for x in st] == [("mgr", "pending"), ("tm", "waiting")]
    assert all_rows(client, f"{world.base}/stations", h, code="24C")[0]["name"] != "Waiting name"
    approvals.approve(
        db, world.plant, uuid.UUID(rid), approvals.actor_for(db, str(world.user("sanjay")), {"mgr"}), None
    )
    assert all_rows(client, f"{world.base}/stations", h, code="24C")[0]["name"] != "Waiting name"  # tm still signs
    approvals.approve(db, world.plant, uuid.UUID(rid), approvals.actor_for(db, str(world.user("priya")), {"tm"}), None)
    assert all_rows(client, f"{world.base}/stations", h, code="24C")[0]["name"] == "Waiting name"


# ---------------------------------------------------------------- imports
def _multipart(fields: dict[str, str], files: dict[str, str]) -> tuple[bytes, str]:
    boundary = "----w22boundary"
    out = b""
    for k, v in fields.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    for k, name in files.items():
        data = (TEMPLATES / name).read_bytes()
        out += (
            f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
            "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n"
        ).encode()
        out += data + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return out, f"multipart/form-data; boundary={boundary}"


def test_import_upload_and_apply(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    body, ctype = _multipart(
        {"shop_id": str(world.shop)},
        {
            "area": "area_master_template.xlsx",
            "deployment": "deployment_master_template.xlsx",
            "skill": "skill_matrix_template.xlsx",
            "supervisor": "role_master_template.xlsx",
        },
    )
    r = client.post(f"{world.base}/station-imports", headers={**h, "Content-Type": ctype}, content=body)
    assert r.status_code == 201, r.text
    imp = r.json()
    assert imp["status"] == "parsed" and len(imp["checks"]) >= 9 and imp["counts"]["seats"] == 20  # ST-58
    assert imp["diff"] == {"added": [], "changed": [], "retired_codes": []}  # ST-77
    got = client.get(f"{world.base}/station-imports/{imp['id']}", headers=h)
    assert got.status_code == 200 and got.json()["id"] == imp["id"]
    apply_url = f"{world.base}/station-imports/{imp['id']}/apply"
    assert client.post(apply_url, headers=h, json={"accept_check_keys": []}).status_code == 409
    keys = [c["check_key"] for c in imp["checks"]]
    r = client.post(apply_url, headers=h, json={"accept_check_keys": keys})
    assert r.status_code == 200 and r.json()["status"] == "applied", r.text
    assert r.json()["counts"]["loaded"]["seats"] == 20 and r.json()["counts"]["loaded"]["employees_added"] == 0
    assert len(seats(client, world)) == 20
    assert client.post(apply_url, headers=h, json={"accept_check_keys": keys}).status_code == 409


def test_import_rejects_bad_files(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    boundary = "b1"
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="shop_id"\r\n\r\n{world.shop}\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="area"; filename="x.xlsx"\r\n\r\nnot a zip\r\n'
        f"--{boundary}--\r\n"
    ).encode()
    r = client.post(
        f"{world.base}/station-imports",
        headers={**h, "Content-Type": f"multipart/form-data; boundary={boundary}"},
        content=body,
    )
    assert r.status_code == 422
    r = client.post(f"{world.base}/station-imports", headers={**h, "Content-Type": "application/json"}, content=b"{}")
    assert r.status_code == 422


def test_later_import_lists_changed_station(client: TestClient, world: World) -> None:
    h = world.headers("kavita", "central", shops=[])
    edit = {"code": "24C", "name": "Renamed 24C", "line": "Chassis Line", "area": "CH-1A", "maru": "A"}
    client.post(
        f"{world.base}/station-change-requests",
        headers=h,
        json={"shop_id": str(world.shop), "title": "Edit 24C", "upsert": [edit]},
    )
    body, ctype = _multipart({"shop_id": str(world.shop)}, {"area": "area_master_template.xlsx"})
    imp = client.post(f"{world.base}/station-imports", headers={**h, "Content-Type": ctype}, content=body).json()
    assert [x["code"] for x in imp["diff"]["changed"]] == ["24C"]  # ST-79
