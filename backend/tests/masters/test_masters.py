"""Masters: unit tests of the pure rules, then API tests against a seeded database (skipped without one)."""

from __future__ import annotations

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.modules.masters import service as svc
from app.modules.masters.common import decode_cursor, encode_cursor, page_of
from tests.stations.dbkit import World


# ---------------------------------------------------------------- unit
def test_initials_and_slug() -> None:
    assert svc.initials("Graduate Engineer Trainee") == "GET"
    assert svc.initials("") == "CAT"
    assert svc.slug("Blue D badge") == "blue-d-badge"


def test_unique_code_adds_a_number() -> None:
    assert svc.unique_code("GET", ["FTE"]) == "GET"
    assert svc.unique_code("GET", ["get", "GET2"]) == "GET3"


def test_changed_step_numbers() -> None:
    a = [svc.Step("x", "normal"), svc.Step("y", "quality")]
    b = [svc.Step("x", "normal"), svc.Step("y2", "quality"), svc.Step("z", "safety")]
    assert svc.changed_step_numbers(a, b) == [2, 3]
    assert svc.changed_step_numbers(a, a) == []


def test_new_station_steps() -> None:
    steps = svc.new_station_steps("Test station")
    assert [s.kind for s in steps] == ["normal", "quality"] and "Test station" in steps[0].text


def test_cursor_round_trip_and_pages() -> None:
    assert decode_cursor(encode_cursor(150)) == 150
    data, page = page_of(list(range(5)), None, 2)
    assert data == [0, 1] and page["has_more"]
    data, page = page_of(list(range(5)), page["next_cursor"], 4)
    assert data == [2, 3, 4] and page == {"next_cursor": None, "has_more": False}


def test_bad_cursor_is_400() -> None:
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as e:
        decode_cursor("!!notbase64")
    assert e.value.status_code == 400


# ---------------------------------------------------------------- API
def _get_all(client: TestClient, url: str, h: dict[str, str]) -> list[dict[str, Any]]:
    r = client.get(url, headers=h, params={"limit": 200})
    assert r.status_code == 200, r.text
    return list(r.json()["data"])


def test_auth_401_and_other_plant_403(client: TestClient, world: World) -> None:
    assert client.get(f"{world.base}/categories").status_code == 401
    other = world.db.execute(sa.text("SELECT id FROM plant WHERE code = 'PB'")).scalar_one()
    h = world.headers("kavita", "central", plant=other)
    r = client.get(f"{world.base}/categories", headers=h)
    assert r.status_code == 403 and r.json()["code"] == "forbidden"


def test_categories_crud(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    codes = [c["code"] for c in _get_all(client, f"{world.base}/categories", h)]
    assert set(codes) == {"FTE", "RA", "SUP", "GET", "DET", "APP", "CW"}
    r = client.post(f"{world.base}/categories", headers=h, json={"name": "Graduate Engineer Trainee"})
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["code"] == "GET2" and new["color"]
    r = client.patch(f"{world.base}/categories/{new['id']}", headers=h, json={"note": "Second GET"})
    assert r.status_code == 200 and r.json()["note"] == "Second GET"
    assert client.patch(f"{world.base}/categories/{new['id']}", headers=h, json={}).status_code == 422
    assert client.delete(f"{world.base}/categories/{new['id']}", headers=h).status_code == 204
    assert client.patch(f"{world.base}/categories/{new['id']}", headers=h, json={"note": "x"}).status_code == 404


def test_category_code_taken_is_409(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    r = client.post(f"{world.base}/categories", headers=h, json={"name": "Dup", "code": "RA"})
    assert r.status_code == 409


def test_category_in_use_cannot_be_deleted(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    ra = next(c for c in _get_all(client, f"{world.base}/categories", h) if c["code"] == "RA")
    r = client.delete(f"{world.base}/categories/{ra['id']}", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "in-use"


def test_category_caps_pathway_is_enough(client: TestClient, world: World) -> None:
    # Shop admin has cap "pathway" (not "masters"): a new pathway may add its category.
    r = client.post(f"{world.base}/categories", headers=world.headers("anil", "sadmin"), json={"name": "Interns"})
    assert r.status_code == 201
    # Classroom trainer: role not allowed.
    r = client.post(f"{world.base}/categories", headers=world.headers("ravi", "ct"), json={"name": "No"})
    assert r.status_code == 403


def test_outcomes_and_in_use(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    rows = _get_all(client, f"{world.base}/outcomes", h)
    assert [o["code"] for o in rows if o["kind"] == "Level"] == ["l1", "l2", "l3", "l4"]
    l3 = next(o for o in rows if o["code"] == "l3")
    assert l3["order"] == 3 and l3["validity_months"] == 12
    r = client.delete(f"{world.base}/outcomes/{l3['id']}", headers=h)  # TR-031 rewards L3
    assert r.status_code == 409 and r.json()["code"] == "in-use"
    r = client.post(f"{world.base}/outcomes", headers=h, json={"name": "Gold star", "kind": "Badge", "order": 20})
    assert r.status_code == 201 and r.json()["code"] == "gold-star"
    oid = r.json()["id"]
    assert (
        client.patch(f"{world.base}/outcomes/{oid}", headers=h, json={"validity_months": 6}).json()["validity_months"]
        == 6
    )
    assert client.patch(f"{world.base}/outcomes/{oid}", headers=h, json={"validity_months": 61}).status_code == 422
    assert client.delete(f"{world.base}/outcomes/{oid}", headers=h).status_code == 204
    assert (
        client.post(
            f"{world.base}/outcomes", headers=world.headers("anil", "sadmin"), json={"name": "x", "kind": "Badge"}
        ).status_code
        == 403
    )


def test_trigger_events(client: TestClient, world: World) -> None:
    h = world.headers("vikram", "pctl")
    rows = _get_all(client, f"{world.base}/trigger-events", h)
    assert next(t for t in rows if t["code"] == "station")["source"] == "Deployment master"  # ST-54
    r = client.post(f"{world.base}/trigger-events", headers=h, json={"name": "Line change", "source": "MES"})
    assert r.status_code == 201
    tid = r.json()["id"]
    assert (
        client.patch(f"{world.base}/trigger-events/{tid}", headers=h, json={"source": "Manual"}).json()["source"]
        == "Manual"
    )
    assert (
        client.post(f"{world.base}/trigger-events", headers=h, json={"name": "x", "source": "Nope"}).status_code == 422
    )
    assert client.delete(f"{world.base}/trigger-events/{tid}", headers=h).status_code == 204


def test_stations_list_and_wis(client: TestClient, world: World) -> None:
    h = world.headers("ravi", "ct")
    rows = _get_all(client, f"{world.base}/stations?shop_id={world.shop}", h)
    assert [s["code"] for s in rows] == ["24R", "24RA", "24RB", "24L", "24C", "25R", "25RB"]  # ST-01
    assert [s["maru"] for s in rows] == ["A/AR", "A", "A", "A/AR", "A", "A", "A"]  # ST-03
    s24r = rows[0]
    assert len(s24r["wis_steps"]) == 4 and s24r["wis_rev"] == 1  # ST-56
    one = client.get(f"{world.base}/stations/{s24r['id']}", headers=h).json()
    assert one["code"] == "24R"
    assert client.get(f"{world.base}/stations?code=24RA", headers=h).json()["data"][0]["code"] == "24RA"
    hp = world.headers("vikram", "pctl")
    steps = [{"seq": i + 1, "text": w["text"], "kind": w["kind"]} for i, w in enumerate(s24r["wis_steps"])]
    steps[1]["text"] = "Changed text"
    r = client.put(f"{world.base}/stations/{s24r['id']}/wis-steps", headers=hp, json={"steps": steps})
    assert r.status_code == 200 and r.json()["wis_rev"] == 2 and r.json()["changed_steps"] == [2]
    bad = [{"seq": 2, "text": "x", "kind": "normal"}]
    assert (
        client.put(f"{world.base}/stations/{s24r['id']}/wis-steps", headers=hp, json={"steps": bad}).status_code == 422
    )
    assert (
        client.put(f"{world.base}/stations/{s24r['id']}/wis-steps", headers=h, json={"steps": steps}).status_code == 403
    )


def test_catalogue_and_paging(client: TestClient, world: World) -> None:
    h = world.headers("ravi", "ct")
    r = client.get(f"{world.base}/catalogue-trainings", headers=h, params={"limit": 4})
    body = r.json()
    assert len(body["data"]) == 4 and body["page"]["has_more"]
    r2 = client.get(f"{world.base}/catalogue-trainings", headers=h, params={"cursor": body["page"]["next_cursor"]})
    assert [c["code"] for c in r2.json()["data"]] == ["TR-090", "TR-092"] and not r2.json()["page"]["has_more"]
