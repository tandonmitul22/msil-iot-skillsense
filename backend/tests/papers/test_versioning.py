"""Versioned document rules (versioned.ts): state, etag, edit back to live drops the draft."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from app.modules.papers import versioning as v


@dataclass
class H:
    id: uuid.UUID
    version: int = 0
    minor: int = 0
    live_version_id: uuid.UUID | None = None
    draft: dict[str, Any] | None = None
    request_id: uuid.UUID | None = None
    sent_back_by: uuid.UUID | None = None
    sent_back_at: datetime | None = None
    sent_back_note: str | None = None


def h(**kw: Any) -> H:
    return H(id=uuid.UUID(int=1), **kw)


def test_doc_state() -> None:
    live = uuid.uuid4()
    assert v.doc_state(h()) == "new"
    assert v.doc_state(h(live_version_id=live)) == "live"
    assert v.doc_state(h(live_version_id=live, draft={})) == "draft"
    assert v.doc_state(h(draft={})) == "new"
    assert v.doc_state(h(draft={}, sent_back_at=datetime.now(UTC))) == "changes"
    assert v.doc_state(h(draft={}, request_id=uuid.uuid4())) == "review"


def test_etag_changes_with_draft_and_review() -> None:
    a = h(draft={"x": 1})
    tag = v.etag(a)
    assert v.etag_matches(a, tag) and v.etag_matches(a, "*") and v.etag_matches(a, tag.strip('"'))
    a.draft = {"x": 2}
    assert not v.etag_matches(a, tag)
    b = h(draft={"x": 1}, request_id=uuid.uuid4())
    assert v.etag(b) != tag


def test_same_ignores_key_order_and_none() -> None:
    assert v.same({"a": 1, "b": None, "c": [{"y": 1, "x": 2}]}, {"c": [{"x": 2, "y": 1}], "a": 1})
    assert not v.same({"a": 1}, {"a": 2})


def test_edit_back_to_live_drops_draft_and_note() -> None:
    a = h(live_version_id=uuid.uuid4(), sent_back_at=datetime.now(UTC), sent_back_note="fix", draft={"q": 1})
    v.edit_draft(a, {"q": 0}, {"q": 0})
    assert (a.draft, a.sent_back_at, a.sent_back_note) == (None, None, None)


def test_edit_keeps_draft_when_different_or_never_live() -> None:
    a = h()
    v.edit_draft(a, {"q": 1}, None)
    assert a.draft == {"q": 1}
    b = h(live_version_id=uuid.uuid4())
    v.edit_draft(b, {"q": 2}, {"q": 1})
    assert b.draft == {"q": 2}


def test_meta_shape() -> None:
    a = h(
        version=2, minor=1, live_version_id=uuid.uuid4(), sent_back_at=datetime.now(UTC), sent_back_note="n", draft={}
    )
    m = v.meta(a, None)
    assert (m["version"], m["minor"], m["state"], m["sent_back"]["note"]) == (2, 1, "changes", "n")
