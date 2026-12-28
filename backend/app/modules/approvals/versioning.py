"""Version rules of every configurable document (port of frontend/src/store/versioned.ts).

live   the approved version (a `<doc>_version` row), or None before the first approval
draft  the working copy as JSON on the header; None when there are no unsaved changes
A draft in an open approval (request_id set) is locked. Approval makes it live as version + 1.
Sequence-only changes skip approval and become a minor version.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime
from typing import Any, Protocol

from app.modules.approvals.shared import ProblemError, locked


class DocHeader(Protocol):
    id: uuid.UUID
    version: int
    minor: int
    draft: dict[str, Any] | None
    request_id: uuid.UUID | None
    sent_back_by: uuid.UUID | None
    sent_back_at: datetime | None
    sent_back_note: str | None
    live_version_id: uuid.UUID | None


def stable(v: Any) -> Any:
    """Deep copy with dict keys sorted and None-valued keys dropped (versioned.ts `stable`)."""
    if isinstance(v, list):
        return [stable(x) for x in v]
    if isinstance(v, dict):
        return {k: stable(v[k]) for k in sorted(v) if v[k] is not None}
    if isinstance(v, float) and v.is_integer():
        return int(v)  # 6 and 6.0 are the same number (JSON from the browser vs NUMERIC from the DB)
    return v


def same(a: Any, b: Any) -> bool:
    """Deep compare ignoring key order and unset keys."""
    return json.dumps(stable(a), sort_keys=True, default=str) == json.dumps(stable(b), sort_keys=True, default=str)


def doc_state(has_live: bool, draft: object | None, request_id: object | None, sent_back: object | None) -> str:
    """openapi DocState: new = draft only, never approved; draft = live plus a draft (the prototype said
    "draft" for both; the spec splits them)."""
    if request_id:
        return "review"
    if draft is not None:
        return "changes" if sent_back else "draft" if has_live else "new"
    return "live" if has_live else "new"


def header_state(h: DocHeader) -> str:
    return doc_state(h.live_version_id is not None, h.draft, h.request_id, h.sent_back_at)


def version_label(version: int, minor: int = 0) -> str:
    return f"v{version}.{minor}" if minor else f"v{version}"


def edited_draft(live: dict[str, Any] | None, new: dict[str, Any]) -> dict[str, Any] | None:
    """editDoc: the new draft, or None when it equals what is live (changed back: nothing to send)."""
    if live is not None and same(new, live):
        return None
    return new


def apply_edit(h: DocHeader, live: dict[str, Any] | None, new: dict[str, Any]) -> bool:
    """Sets the header's draft from an edit. Returns True when a draft exists afterwards.

    Locked while in review (409 document-locked). Changed back to live: the draft and the
    sent-back note go away (versioned.ts editDoc).
    """
    if h.request_id is not None:
        raise locked()
    nxt = edited_draft(live, new)
    if nxt is None:
        h.draft = None
        clear_sent_back(h)
        return False
    h.draft = nxt
    return True


def clear_sent_back(h: DocHeader) -> None:
    h.sent_back_by = None
    h.sent_back_at = None
    h.sent_back_note = None


def discard(h: DocHeader) -> None:
    if h.request_id is not None:
        raise locked()
    h.draft = None
    clear_sent_back(h)


def mark_submitted(h: DocHeader, request_id: uuid.UUID) -> None:
    h.request_id = request_id
    clear_sent_back(h)


def mark_sent_back(h: DocHeader, by: uuid.UUID | None, at: datetime, note: str) -> None:
    h.request_id = None
    h.sent_back_by = by
    h.sent_back_at = at
    h.sent_back_note = note


def mark_withdrawn(h: DocHeader) -> None:
    h.request_id = None


def etag(h: DocHeader, *extra: Any) -> str:
    """Changes whenever the draft, the live version or the review state changes."""
    payload = json.dumps(
        [
            str(h.id),
            h.version,
            h.minor,
            str(h.live_version_id),
            stable(h.draft),
            str(h.request_id),
            str(h.sent_back_at),
            *map(str, extra),
        ],
        sort_keys=True,
        default=str,
    )
    return '"' + hashlib.sha256(payload.encode()).hexdigest()[:32] + '"'


def check_if_match(if_match: str | None, current: str) -> None:
    """412 etag-mismatch unless If-Match names the current ETag (or is "*")."""
    if if_match is None:
        raise ProblemError(428, "precondition-required", "If-Match is required")
    tags = [t.strip() for t in if_match.split(",")]
    if "*" in tags:
        return
    bare = current.strip('"')
    if not any(t.removeprefix("W/").strip('"') == bare for t in tags):
        raise ProblemError(412, "etag-mismatch", "The document changed since it was read; reload and retry")


def meta(h: DocHeader, sent_back_name: str | None, updated_at: datetime | None, *etag_extra: Any) -> dict[str, Any]:
    out: dict[str, Any] = {
        "version": h.version,
        "minor": h.minor,
        "state": header_state(h),
        "request_id": h.request_id,
        "etag": etag(h, *etag_extra),
        "updated_at": updated_at,
    }
    if h.sent_back_at is not None:
        out["sent_back"] = {"by": sent_back_name or "", "at": h.sent_back_at, "note": h.sent_back_note or ""}
    return out
