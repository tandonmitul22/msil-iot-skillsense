"""Versioned document rules (store/versioned.ts, sim-retrain RF-18a-d) and paging helpers. Pure."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import pytest

from app.modules.approvals.shared import ProblemError, decode_cursor, encode_cursor, kind_to_api, kind_to_db, page_list
from app.modules.approvals.versioning import (
    apply_edit,
    check_if_match,
    discard,
    doc_state,
    edited_draft,
    etag,
    header_state,
    mark_sent_back,
    mark_submitted,
    meta,
    same,
    version_label,
)


@dataclass
class H:
    id: uuid.UUID
    version: int = 0
    minor: int = 0
    draft: dict[str, Any] | None = None
    request_id: uuid.UUID | None = None
    sent_back_by: uuid.UUID | None = None
    sent_back_at: datetime | None = None
    sent_back_note: str | None = None
    live_version_id: uuid.UUID | None = None


LIVE = {"name": "5S", "rules": {"pass": 70}, "subs": ["a", "b"]}


def test_same_ignores_key_order_and_unset_keys() -> None:
    """RF-18d: key order does not matter."""
    assert same({"a": 1, "b": {"x": 1, "y": None}}, {"b": {"x": 1}, "a": 1})
    assert not same({"a": [1, 2]}, {"a": [2, 1]})


def test_change_makes_a_draft_rf18a() -> None:
    assert edited_draft(LIVE, {**LIVE, "name": "5S basics"}) == {**LIVE, "name": "5S basics"}


def test_changed_back_to_live_no_draft_rf18b() -> None:
    h = H(
        uuid.uuid4(),
        version=1,
        live_version_id=uuid.uuid4(),
        draft={**LIVE, "name": "x"},
        sent_back_at=datetime.now(UTC),
    )
    assert apply_edit(h, LIVE, dict(reversed(list(LIVE.items())))) is False
    assert h.draft is None and h.sent_back_at is None


def test_new_document_keeps_its_draft_rf18d() -> None:
    h = H(uuid.uuid4())
    assert apply_edit(h, None, {"name": ""}) is True
    assert h.draft == {"name": ""}


def test_locked_while_in_review() -> None:
    h = H(uuid.uuid4(), request_id=uuid.uuid4())
    with pytest.raises(ProblemError) as e:
        apply_edit(h, LIVE, {"name": "y"})
    assert e.value.status_code == 409 and e.value.code == "document-locked"
    with pytest.raises(ProblemError):
        discard(h)


@pytest.mark.parametrize(
    ("live", "draft", "req", "back", "state"),
    [
        (False, None, None, None, "new"),
        (True, None, None, None, "live"),
        (True, {"a": 1}, None, None, "draft"),
        (False, {"a": 1}, None, None, "new"),
        (False, {"a": 1}, "r", None, "review"),
        (True, {"a": 1}, None, "x", "changes"),
    ],
)
def test_doc_state(live: bool, draft: Any, req: Any, back: Any, state: str) -> None:
    assert doc_state(live, draft, req, back) == state


def test_submitted_then_sent_back() -> None:
    h = H(uuid.uuid4(), draft={"a": 1}, sent_back_at=datetime.now(UTC))
    rid = uuid.uuid4()
    mark_submitted(h, rid)
    assert header_state(h) == "review" and h.sent_back_at is None
    mark_sent_back(h, None, datetime.now(UTC), "please fix")
    assert header_state(h) == "changes" and h.request_id is None
    m = meta(h, "Mahesh", None)
    assert m["sent_back"]["note"] == "please fix" and m["state"] == "changes"


def test_etag_changes_with_the_draft_and_if_match() -> None:
    h = H(uuid.uuid4(), draft={"a": 1})
    t1 = etag(h)
    h.draft = {"a": 2}
    t2 = etag(h)
    assert t1 != t2
    check_if_match(t2, t2)
    check_if_match("*", t2)
    check_if_match(f"W/{t2}", t2)
    with pytest.raises(ProblemError) as e:
        check_if_match(t1, t2)
    assert e.value.status_code == 412 and e.value.code == "etag-mismatch"
    with pytest.raises(ProblemError) as e:
        check_if_match(None, t2)
    assert e.value.status_code == 428


def test_version_label() -> None:
    assert version_label(2) == "v2" and version_label(2, 1) == "v2.1"


def test_cursor_round_trip_and_bad_cursor() -> None:
    assert decode_cursor(encode_cursor(150)) == 150
    assert decode_cursor(None) == 0
    with pytest.raises(ProblemError):
        decode_cursor("not-a-cursor!")


def test_page_list() -> None:
    items, page = page_list(list(range(5)), None, 2)
    assert items == [0, 1] and page["has_more"]
    items, page = page_list(list(range(5)), page["next_cursor"], 10)
    assert items == [2, 3, 4] and page == {"next_cursor": None, "has_more": False}


def test_kind_spelling() -> None:
    assert kind_to_db("pathway_delete") == "pathwayDelete" and kind_to_api("pathwayDelete") == "pathway_delete"
    assert kind_to_db("training") == "training"
