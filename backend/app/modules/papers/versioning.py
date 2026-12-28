"""Versioned document rules shared by papers and assessments (prototype `src/store/versioned.ts`).

A header row holds `version`, `minor`, `live_version_id`, `draft` (JSON), `request_id` (in review) and the
sent-back note. Each approved version is an immutable `<doc>_version` row. Pure helpers, no DB access.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime
from typing import Any, Literal, Protocol

DocState = Literal["new", "live", "draft", "review", "changes"]


class VersionedHeader(Protocol):
    id: uuid.UUID
    version: int
    minor: int
    live_version_id: uuid.UUID | None
    draft: dict[str, Any] | None
    request_id: uuid.UUID | None
    sent_back_by: uuid.UUID | None
    sent_back_at: datetime | None
    sent_back_note: str | None


def stable(v: Any) -> Any:
    """Deep copy with dict keys sorted and None values dropped (prototype `same` ignores undefined keys)."""
    if isinstance(v, list):
        return [stable(x) for x in v]
    if isinstance(v, dict):
        return {k: stable(x) for k, x in sorted(v.items()) if x is not None}
    return v


def same(a: Any, b: Any) -> bool:
    return json.dumps(stable(a), sort_keys=True, default=str) == json.dumps(stable(b), sort_keys=True, default=str)


def doc_state(h: VersionedHeader) -> DocState:
    """The spec's DocState: new = draft only, never approved; draft = live plus a draft (the prototype
    called a never-approved draft "draft"; the UI badge reads `meta.version` to tell them apart)."""
    if h.request_id:
        return "review"
    if h.draft is not None:
        if h.sent_back_at:
            return "changes"
        return "draft" if h.live_version_id else "new"
    return "live" if h.live_version_id else "new"


def etag(h: VersionedHeader) -> str:
    """Content tag of the header: changes whenever the draft, version or review state changes."""
    raw = json.dumps(
        [
            str(h.id),
            h.version,
            h.minor,
            str(h.live_version_id),
            stable(h.draft),
            str(h.request_id),
            str(h.sent_back_at),
        ],
        sort_keys=True,
        default=str,
    )
    return '"' + hashlib.sha256(raw.encode()).hexdigest()[:32] + '"'


def etag_matches(h: VersionedHeader, if_match: str) -> bool:
    tags = [t.strip() for t in if_match.split(",")]
    want = etag(h)
    return "*" in tags or want in tags or want.strip('"') in [t.strip('"').removeprefix("W/").strip('"') for t in tags]


def meta(h: VersionedHeader, updated_at: datetime | None) -> dict[str, Any]:
    """VersionMeta of the spec."""
    sent_back = None
    if h.sent_back_at:
        sent_back = {"by": str(h.sent_back_by or ""), "at": h.sent_back_at, "note": h.sent_back_note or ""}
    return {
        "version": h.version,
        "minor": h.minor,
        "state": doc_state(h),
        "request_id": h.request_id,
        "sent_back": sent_back,
        "etag": etag(h),
        "updated_at": updated_at,
    }


def edit_draft(h: VersionedHeader, content: dict[str, Any], live: dict[str, Any] | None) -> None:
    """Save the whole draft. Changed back to what is live: no draft any more (prototype `editDoc`)."""
    if live is not None and same(content, live):
        h.draft = None
        clear_sent_back(h)
    else:
        h.draft = content


def clear_sent_back(h: VersionedHeader) -> None:
    h.sent_back_by = None
    h.sent_back_at = None
    h.sent_back_note = None
