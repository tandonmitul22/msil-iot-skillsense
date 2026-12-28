"""Plants, shops, roles and permissions, roster rules, users, jobs, plant isolation (PostgreSQL)."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.modules.org import jobs
from app.modules.org.jobs import JobOutcome
from tests.auth._db import World, make_plant, problem


@pytest.fixture
def w(db: Session) -> World:
    return World(db)


def test_plants_and_shops(client: TestClient, w: World) -> None:
    r = client.get("/api/v1/plants", headers=w.h(w.u_ct)).json()
    assert [p["id"] for p in r["data"]] == [str(w.plant.id)] and r["page"] == {"next_cursor": None, "has_more": False}
    page1 = client.get(w.p("/shops"), params={"limit": 1}, headers=w.h(w.u_ct)).json()
    assert page1["data"][0]["code"] == "PA-AS1" and page1["page"]["has_more"] is True
    page2 = client.get(
        w.p("/shops"), params={"limit": 1, "cursor": page1["page"]["next_cursor"]}, headers=w.h(w.u_ct)
    ).json()
    assert page2["data"][0]["code"] == "PA-WE1" and page2["page"]["has_more"] is False


def test_other_plant_is_403(client: TestClient, w: World, db: Session) -> None:
    other = make_plant(db)
    for path in ("/shops", "/roles", "/users", "/user-roles", "/employees", "/intake-batches", "/jobs/hr-sync"):
        r = client.get(f"/api/v1/plants/{other.id}{path}", headers=w.h(w.u_central))
        assert r.status_code == 403, path
        assert problem(r)["code"] == "forbidden"


def test_roles_crud_and_permissions(client: TestClient, w: World) -> None:
    h = w.h(w.u_pctl)
    r = client.post(w.p("/roles"), json={"name": "Line incharge", "scope": "Shop"}, headers=h)
    assert r.status_code == 201, r.text
    role = r.json()
    assert role["code"] == "line_incharge" and role["caps"] == []
    assert (
        client.post(w.p("/roles"), json={"code": "line_incharge", "name": "X", "scope": "Shop"}, headers=h).status_code
        == 409
    )
    r = client.put(w.p(f"/roles/{role['id']}/permissions"), json={"caps": ["people", "paper.wis"]}, headers=h)
    assert r.json()["caps"] == ["paper.wis", "people"]
    r = client.put(w.p(f"/roles/{role['id']}/permissions"), json={"caps": ["people"]}, headers=h)
    assert r.json()["caps"] == ["people"]
    assert client.put(w.p(f"/roles/{role['id']}/permissions"), json={"caps": ["fly"]}, headers=h).status_code == 422
    r = client.patch(w.p(f"/roles/{role['id']}"), json={"name": "Line in-charge"}, headers=h)
    assert r.json()["name"] == "Line in-charge"
    listed = client.get(w.p("/roles"), params={"limit": 200}, headers=w.h(w.u_ct)).json()["data"]
    assert {"central", "line_incharge", "sadmin"} <= {x["code"] for x in listed}
    assert client.delete(w.p(f"/roles/{role['id']}"), headers=h).status_code == 204
    assert client.patch(w.p(f"/roles/{role['id']}"), json={"name": "x"}, headers=h).status_code == 404


def test_role_in_use_and_system_roles(client: TestClient, w: World) -> None:
    h = w.h(w.u_central)
    r = client.delete(w.p(f"/roles/{w.sadmin.id}"), headers=h)
    assert r.status_code == 409 and problem(r)["code"] == "in-use"
    assert client.delete(w.p(f"/roles/{w.central.id}"), headers=h).status_code == 409


def test_masters_writes_need_role_and_cap(client: TestClient, w: World, db: Session) -> None:
    assert client.post(w.p("/roles"), json={"name": "X", "scope": "Shop"}, headers=w.h(w.u_sadmin)).status_code == 403
    # a pctl role without the masters cap in this plant is refused too
    db.execute(text("DELETE FROM role_permission WHERE role_id = :r AND cap = 'masters'"), {"r": w.pctl.id})
    r = client.post(w.p("/roles"), json={"name": "Y", "scope": "Shop"}, headers=w.h(w.u_pctl))
    assert r.status_code == 403 and "masters" in problem(r)["detail"]


def _add(client: TestClient, w: World, user: Any, role: Any, shop: Any, who: Any) -> Any:
    return client.post(
        w.p("/user-roles"),
        json={"user_id": str(user.id), "role_id": str(role.id), "shop_id": str(shop.id)},
        headers=w.h(who),
    )


def test_roster_rules(client: TestClient, w: World) -> None:
    # shop admin: shop roles in own shop only, never sadmin
    r = _add(client, w, w.u_ct, w.sup, w.shop, w.u_sadmin)
    assert r.status_code == 201, r.text
    assert _add(client, w, w.u_ct, w.sup, w.shop, w.u_sadmin).status_code == 409
    assert _add(client, w, w.u_ct, w.sadmin, w.shop, w.u_sadmin).status_code == 403
    assert _add(client, w, w.u_ct, w.pctl, w.shop, w.u_sadmin).status_code == 403
    assert _add(client, w, w.u_ct, w.sup, w.shop2, w.u_sadmin).status_code == 403
    # plant control and central: any role, any shop
    assert _add(client, w, w.u_ct, w.sadmin, w.shop2, w.u_pctl).status_code == 201
    assert _add(client, w, w.u_ct, w.hr, w.shop2, w.u_central).status_code == 201
    # a trainer cannot change the roster at all
    assert _add(client, w, w.u_hr, w.sup, w.shop, w.u_ct).status_code == 403
    rid = r.json()["id"]
    listed = client.get(w.p("/user-roles"), params={"user_id": str(w.u_ct.id)}, headers=w.h(w.u_ct)).json()["data"]
    assert len(listed) == 4
    assert client.delete(w.p(f"/user-roles/{rid}"), headers=w.h(w.u_sadmin2)).status_code == 403
    assert client.delete(w.p(f"/user-roles/{rid}"), headers=w.h(w.u_sadmin)).status_code == 204
    assert client.delete(w.p(f"/user-roles/{rid}"), headers=w.h(w.u_sadmin)).status_code == 404


def test_user_role_needs_shop(client: TestClient, w: World) -> None:
    r = client.post(
        w.p("/user-roles"), json={"user_id": str(w.u_ct.id), "role_id": str(w.sup.id)}, headers=w.h(w.u_central)
    )
    assert r.status_code == 422


def test_list_users_filters(client: TestClient, w: World) -> None:
    h = w.h(w.u_ct)
    by_role = client.get(w.p("/users"), params={"role_id": str(w.sadmin.id)}, headers=h).json()["data"]
    assert {u["login"] for u in by_role} == {"anil", "imran"}
    by_shop = client.get(
        w.p("/users"), params={"role_id": str(w.sadmin.id), "shop_id": str(w.shop2.id)}, headers=h
    ).json()
    assert [u["login"] for u in by_shop["data"]] == ["imran"]
    by_name = client.get(w.p("/users"), params={"q": "KAV"}, headers=h).json()["data"]
    assert [u["login"] for u in by_name] == ["kavita"]
    assert client.get(w.p("/users"), params={"q": "%"}, headers=h).json()["data"] == []


def test_jobs_run_and_status(client: TestClient, w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[uuid.UUID] = []

    def fake(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
        calls.append(plant_id)
        return JobOutcome("2 new, 0 updated, 1 not mapped", pending=1)

    monkeypatch.setitem(
        jobs._REGISTRY,
        "hr-sync",
        jobs.JobSpec("hr-sync", fake, frozenset({"central", "pctl", "sadmin", "hr"}), "nightly"),
    )
    r = client.post(w.p("/jobs/hr-sync/runs"), json={}, headers=w.h(w.u_hr))
    assert r.status_code == 202, r.text
    assert r.json()["status"] == "done" and calls == [w.plant.id]
    st = client.get(w.p("/jobs/hr-sync"), headers=w.h(w.u_ct)).json()
    assert st["pending"] == 1 and st["last_result"].startswith("2 new") and st["schedule"] == "nightly"
    assert client.post(w.p("/jobs/hr-sync/runs"), json={}, headers=w.h(w.u_ct)).status_code == 403
    assert client.post(w.p("/jobs/nope/runs"), json={}, headers=w.h(w.u_central)).status_code == 422


def test_failing_job_is_recorded(client: TestClient, w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
        raise RuntimeError("source down")

    monkeypatch.setitem(
        jobs._REGISTRY, "level-sync", jobs.JobSpec("level-sync", broken, frozenset({"central"}), "manual")
    )
    r = client.post(w.p("/jobs/level-sync/runs"), headers=w.h(w.u_central))
    assert r.status_code == 202 and r.json()["status"] == "failed" and "source down" not in r.text
    # sadmin may run hr-sync only
    assert client.post(w.p("/jobs/level-sync/runs"), headers=w.h(w.u_sadmin)).status_code == 403


def test_unregistered_job_is_404(client: TestClient, w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delitem(jobs._REGISTRY, "refresher-run", raising=False)
    assert client.get(w.p("/jobs/refresher-run"), headers=w.h(w.u_ct)).status_code == 404


def test_trainee_token_cannot_list_staff_data(client: TestClient, w: World, db: Session) -> None:
    from datetime import UTC, datetime

    from app.modules.auth.service import encode_access

    tok = encode_access(
        {"sub": str(uuid.uuid4()), "plant_id": str(w.plant.id), "roles": ["self"], "shop_ids": [str(w.shop.id)]},
        datetime.now(UTC),
    )
    r = client.get(w.p("/users"), headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 403
