"""Paper requests and notices against PostgreSQL (sim-retrain RF-16d, RF-16e). Rolled back per test."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.modules.inbox import service
from tests.approvals.dbutil import Api, training_body


def test_one_open_request_per_paper_rf16d_e(api: Api, db: Session) -> None:
    t = api.as_("anil").post("/trainings", json=training_body(api)).json()
    body = {"shop_id": str(api.w.shop), "training_id": t["id"], "variant": "first"}
    first = api.as_("suresh").post("/paper-requests", json=body)
    assert first.status_code == 200, first.text
    assert first.json()["owner_user_ids"] == [str(api.w.users["ravi"])]  # the classroom trainer writes it
    second = api.as_("mahesh").post("/paper-requests", json=body).json()
    assert second["id"] == first.json()["id"] and second["asked_by"] == [
        "Suresh",
        "Mahesh",
    ]  # a name, not a second notice
    notes = api.as_("ravi").get("/notices").json()["data"]
    assert (
        len(notes) == 1
        and notes[0]["kind"] == "paper"
        and notes[0]["title"] == "Write the paper for Safety Orientation"
    )
    assert service.close_paper_requests(db, api.w.plant, second["paper_key"]) == 1  # the paper is live
    assert api.get("/paper-requests", params={"status": "closed"}).json()["data"][0]["status"] == "closed"
    assert api.get("/notices", params={"unread": "true"}).json()["data"] == []
