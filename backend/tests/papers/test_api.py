"""HTTP tests of the papers and assessments routers: roles, plant scope, ETag / If-Match, answer key, errors."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.db import get_session
from app.modules.assessments import router as assessments_router
from app.modules.papers import router as papers_router
from tests.papers.dbutil import World


class As:
    user: CurrentUser


@pytest.fixture
def client(db: Session, world: World) -> Iterator[tuple[TestClient, As]]:
    app = FastAPI()
    try:
        from app.core.errors import install_error_handlers

        install_error_handlers(app)
    except ImportError:  # W2-1's handler not there: plain FastAPI errors
        pass
    app.include_router(papers_router, prefix="/api/v1")
    app.include_router(assessments_router, prefix="/api/v1")
    who = As()
    who.user = CurrentUser(str(world.user), str(world.plant), frozenset({"central"}))

    def session() -> Iterator[Session]:
        yield db

    app.dependency_overrides[get_session] = session
    app.dependency_overrides[get_current_user] = lambda: who.user
    with TestClient(app) as c:
        yield c, who


def base(w: World) -> str:
    return f"/api/v1/plants/{w.plant}"


def paper(c: TestClient, w: World) -> dict[str, Any]:
    r = c.post(f"{base(w)}/papers", json={"shop_id": str(w.shop), "training_id": str(w.training), "variant": "first"})
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


QS = {
    "questions": [
        {
            "question_key": "q1",
            "type": "single",
            "text": "Torque?",
            "options": ["90", "110"],
            "correct": [1],
            "marks": 2,
            "subtopic": "Torque",
        }
    ],
    "overall_pass": 60,
}


def test_paper_flow_with_etag(client: tuple[TestClient, As], world: World) -> None:
    c, _ = client
    doc = paper(c, world)
    url = f"{base(world)}/papers/{doc['id']}/draft"
    assert c.put(url, json=QS).status_code == 422  # If-Match is required
    stale = c.put(url, json=QS, headers={"If-Match": '"nope"'})
    assert stale.status_code == 412
    r = c.put(url, json=QS, headers={"If-Match": doc["meta"]["etag"]})
    assert r.status_code == 200 and r.headers["ETag"] == r.json()["meta"]["etag"]
    sent = c.post(f"{base(world)}/paper-submissions", json={"paper_ids": [doc["id"]]})
    assert sent.status_code == 201 and sent.json()["status"] == "done"
    got = c.get(f"{base(world)}/papers/{doc['id']}").json()
    assert (got["meta"]["state"], got["live"]["questions"][0]["correct"]) == ("live", [1])
    versions = c.get(f"{base(world)}/papers/{doc['id']}/versions").json()
    assert [v["version"] for v in versions["data"]] == [1]


def test_trainee_never_gets_the_answer_key(client: tuple[TestClient, As], world: World) -> None:
    c, who = client
    doc = paper(c, world)
    c.put(f"{base(world)}/papers/{doc['id']}/draft", json=QS, headers={"If-Match": doc["meta"]["etag"]})
    who.user = CurrentUser(str(world.user), str(world.plant), frozenset({"self"}))
    rows = c.get(f"{base(world)}/papers").json()["data"]
    assert "correct" not in rows[0]["draft"]["questions"][0]
    assert c.get(f"{base(world)}/papers/{doc['id']}").status_code == 403
    assert (
        c.post(
            f"{base(world)}/papers",
            json={"shop_id": str(world.shop), "training_id": str(world.training), "variant": "first"},
        ).status_code
        == 403
    )


def test_other_plant_is_refused(client: tuple[TestClient, As], world: World) -> None:
    c, _ = client
    assert c.get(f"/api/v1/plants/{uuid.uuid4()}/papers").status_code == 403


def test_locked_paper_is_a_problem_code(
    client: tuple[TestClient, As], world: World, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.papers.dbutil import link_template, use_steps

    c, _ = client
    use_steps(monkeypatch, "paper", "tm")
    link_template(db, world, world.training)
    doc = paper(c, world)
    r = c.put(f"{base(world)}/papers/{doc['id']}/draft", json=QS, headers={"If-Match": doc["meta"]["etag"]})
    assert c.post(f"{base(world)}/paper-submissions", json={"paper_ids": [doc["id"]]}).json()["status"] == "pending"
    etag = c.get(f"{base(world)}/papers/{doc['id']}").json()["meta"]["etag"]
    r = c.put(f"{base(world)}/papers/{doc['id']}/draft", json=QS, headers={"If-Match": etag})
    assert r.status_code == 409
    if r.headers.get("content-type", "").startswith("application/problem+json"):
        assert r.json()["code"] == "document-locked"


def test_bad_paper_body_is_422(client: tuple[TestClient, As], world: World) -> None:
    c, _ = client
    both = {
        "shop_id": str(world.shop),
        "training_id": str(world.training),
        "assessment_id": str(uuid.uuid4()),
        "variant": "first",
    }
    assert c.post(f"{base(world)}/papers", json=both).status_code == 422
    doc = paper(c, world)
    one = {"question_key": "q1", "type": "single", "text": "Torque?", "options": ["90", "110"], "correct": [1]}
    dup = {"questions": [one, one], "overall_pass": 60}
    r = c.put(f"{base(world)}/papers/{doc['id']}/draft", json=dup, headers={"If-Match": doc["meta"]["etag"]})
    assert r.status_code == 422


def test_overview_endpoint(client: tuple[TestClient, As], world: World) -> None:
    c, _ = client
    r = c.get(f"{base(world)}/paper-overview", params={"shop_id": str(world.shop), "limit": 2})
    body = r.json()
    assert r.status_code == 200 and len(body["data"]) == 2 and body["page"]["has_more"] is True


SETUP = {
    "name": "Monthly",
    "mode": "marks",
    "freq": "Monthly",
    "count": 1,
    "basis": "overall",
    "overall_pass": 0,
    "subtopics": [{"subtopic_key": "t", "title": "Torque"}],
    "groups": [{"group_key": "A", "name": "A", "weight": 100, "pass": 0, "subtopic_keys": ["t"]}],
    "approver_role_codes": ["tm"],
}


def test_assessment_flow(client: tuple[TestClient, As], world: World) -> None:
    c, who = client
    r = c.post(f"{base(world)}/assessments", json={"shop_id": str(world.shop), "content": SETUP})
    assert r.status_code == 201 and r.json()["code"] == "AS-001"
    aid = r.json()["id"]
    assert c.post(f"{base(world)}/assessments/{aid}/submissions", json={}).json()["status"] == "done"
    run = c.post(
        f"{base(world)}/assessment-runs",
        json={"assessment_id": aid, "employee_ids": [str(world.employees[0])], "start_on": "2026-01-05"},
    )
    assert run.status_code == 201, run.text
    rid, emp = run.json()["id"], world.employees[0]
    score = c.put(f"{base(world)}/assessment-runs/{rid}/scores/{emp}/0", json={"subs": {"t": 0}})
    assert score.status_code == 200 and score.json()["scores"][0]["entry"]["subs"] == {"t": 0}
    done = c.post(f"{base(world)}/assessment-runs/{rid}/finished-tests", json={}).json()
    assert done["done"] and done["finals"][0]["verdict"] == "pass"  # 0% pass: sat with 0 marks passes
    sent = c.post(f"{base(world)}/assessment-runs/{rid}/result-approvals").json()
    assert [s["status"] for s in sent["approvals"]] == ["pending"]
    who.user = CurrentUser(str(world.user), str(world.plant), frozenset({"tm"}))
    ok = c.post(f"{base(world)}/assessment-runs/{rid}/result-approvals/approve", json={"note": "fine"})
    assert ok.status_code == 200 and ok.json()["final"] is True
    assert c.post(f"{base(world)}/assessments", json={"shop_id": str(world.shop)}).status_code == 403
    listed = c.get(f"{base(world)}/assessment-runs", params={"employee_id": str(emp)}).json()
    assert [x["id"] for x in listed["data"]] == [rid]


def test_reopen_and_absent(client: tuple[TestClient, As], world: World) -> None:
    c, who = client
    aid = c.post(f"{base(world)}/assessments", json={"shop_id": str(world.shop), "content": SETUP}).json()["id"]
    c.post(f"{base(world)}/assessments/{aid}/submissions", json={})
    rid = c.post(
        f"{base(world)}/assessment-runs",
        json={"assessment_id": aid, "employee_ids": [str(world.employees[0])], "start_on": "2026-01-05"},
    ).json()["id"]
    emp = world.employees[0]
    absent = c.put(f"{base(world)}/assessment-runs/{rid}/scores/{emp}/0", json={"subs": None, "absent": True}).json()
    assert absent["scores"][0]["entry"] == {"subs": None, "answers": None, "absent": True}
    assert c.delete(f"{base(world)}/assessment-runs/{rid}/scores/{emp}/0").status_code == 204
    who.user = CurrentUser(str(uuid.uuid4()), str(world.plant), frozenset({"self"}))
    assert c.put(f"{base(world)}/assessment-runs/{rid}/scores/{emp}/0", json={"subs": {"t": 1}}).status_code == 403
    assert (
        c.post(
            f"{base(world)}/assessment-runs",
            json={"assessment_id": aid, "employee_ids": [str(emp)], "start_on": "2026-01-05"},
        ).status_code
        == 403
    )


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40
WEBM = bytes.fromhex("1a45dfa3") + b"\x00" * 40


def test_media_upload_read_and_save(
    client: tuple[TestClient, As], world: World, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Issues 25-27: picture / sound upload, read back (trainee too), wrong kind and bad names refused."""
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "upload_dir", str(tmp_path))
    c, who = client
    doc = paper(c, world)
    url = f"{base(world)}/papers/{doc['id']}/media"
    r = c.post(url, files={"file": ("q.png", PNG, "image/png")})
    assert r.status_code == 201, r.text
    img = r.json()
    assert img["kind"] == "image" and img["content_type"] == "image/png"
    got = c.get(img["url"])
    assert got.status_code == 200 and got.content == PNG and got.headers["content-type"].startswith("image/png")
    r = c.post(url, files={"file": ("s.webm", WEBM, "audio/webm")})
    assert r.status_code == 201 and r.json()["kind"] == "audio", r.text
    r = c.post(url, files={"file": ("a.txt", b"hello", "text/plain")})
    assert r.status_code == 422 and "Pictures must be" in r.text
    r = c.post(url, files={"file": ("a.mp3", b"hello", "audio/mpeg")})
    assert r.status_code == 422 and "Sound must be" in r.text
    r = c.post(url, files={"file": ("big.png", PNG + b"\x00" * (5 * 1024 * 1024), "image/png")})
    assert r.status_code == 422 and "larger than 5 MB" in r.text
    for bad in ("notvalid.png", "0" * 32 + ".exe"):
        assert c.get(f"{url}/{bad}").status_code == 404
    q = {**QS["questions"][0], "input": "Image", "image": img["url"], "option_images": [img["url"], None]}
    put = c.put(
        f"{base(world)}/papers/{doc['id']}/draft",
        json={**QS, "questions": [q]},
        headers={"If-Match": doc["meta"]["etag"]},
    )
    assert put.status_code == 200, put.text
    saved = put.json()["draft"]["questions"][0]
    assert saved["image"] == img["url"] and saved["option_images"] == [img["url"], None]
    who.user = CurrentUser(str(uuid.uuid4()), str(world.plant), frozenset({"self"}))
    assert c.get(img["url"]).status_code == 200  # a trainee reads the media of the plant
