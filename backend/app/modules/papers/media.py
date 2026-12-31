"""Pictures and sound clips of paper questions and answer options (issues 25, 26, 27).

Files live at {SKILLSENSE_UPLOAD_DIR}/papers/{paper_id}/{32 hex}.{ext} and are never overwritten, so an old paper
version keeps its media. The draft stores the file's URL in `image` / `audio` / `option_images` / `option_audio`.
The kind is decided by the file's first bytes, not by its name.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant
from app.core.config import get_settings
from app.modules.approvals.shared import forbidden, invalid, locked, not_found
from app.modules.papers.models import Paper
from app.modules.trainings import upload

IMAGE_MAX = 5 * 1024 * 1024
AUDIO_MAX = 10 * 1024 * 1024
TYPES = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "gif": "image/gif",
    "webm": "audio/webm",
    "ogg": "audio/ogg",
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "m4a": "audio/mp4",
}
NAME = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp|gif|webm|ogg|mp3|wav|m4a)$")
AUDIO_HINT = re.compile(r"\.(webm|ogg|oga|opus|mp3|wav|m4a|aac|mp4)$", re.I)
PICTURE_MSG = "Pictures must be JPG, PNG, WebP or GIF"
SOUND_MSG = "Sound must be WebM, Ogg, MP3, WAV or M4A"
MULTIPART = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {
                            "type": "string",
                            "format": "binary",
                            "description": "Picture max 5 MB, sound max 10 MB",
                        }
                    },
                }
            }
        },
    }
}


def sniff(head: bytes) -> str | None:
    """File extension for the first bytes, or None when it is not a supported picture or sound."""
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    if head.startswith(b"OggS"):
        return "ogg"
    if head.startswith(b"ID3") or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0):
        return "mp3"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "wav"
    if head[4:8] == b"ftyp":
        return "m4a"
    return None


def _writer(session: Session, user: CurrentUser, plant_id: uuid.UUID, shop_id: uuid.UUID) -> bool:
    """The Papers > Write switch (or the old author role codes for roles not set up with switches)."""
    from app.core import fnstate
    from app.modules.org.access import CENTRAL
    from app.modules.org.functions import SET_MARK
    from app.modules.org.gate import caps_here
    from app.modules.papers.router import AUTHORS

    if fnstate.granted() or CENTRAL in user.roles:
        return True
    try:
        uid = uuid.UUID(user.user_id)
    except ValueError:
        return False
    held, caps = caps_here(session, uid, plant_id, shop_id)
    if CENTRAL in held or {"fn:papers.write", "scr:papers"} <= caps:
        return True
    return SET_MARK not in caps and bool(user.roles & set(AUTHORS))


def writable_paper(session: Session, user: CurrentUser, plant_id: uuid.UUID, paper_id: uuid.UUID) -> Paper:
    check_plant(user, str(plant_id))
    p = session.get(Paper, paper_id)
    if p is None or p.plant_id != plant_id or p.deleted_at is not None:
        raise not_found("paper")
    if not _writer(session, user, plant_id, p.shop_id):
        raise forbidden("Your role cannot write papers")
    if p.request_id is not None:
        raise locked("the paper is in review")
    return p


async def receive(request: Request, plant_id: uuid.UUID, paper_id: uuid.UUID) -> dict[str, Any]:
    root = Path(get_settings().upload_dir)
    boundary = upload.boundary_of(request.headers.get("content-type"))
    tmp = await upload.receive_to_temp(
        request.stream(), root / "tmp", AUDIO_MAX + 1024 * 1024, "the file is larger than 10 MB"
    )
    try:
        parts = upload.split_multipart(tmp, boundary)
        part = next((p for p in parts if p.name == "file" and p.filename), None)
        if part is None:
            raise invalid("the form needs a file field")
        ext = sniff(upload.read_part(tmp, part, 16))
        if ext is None:
            sound = AUDIO_HINT.search(part.filename or "") or (part.content_type or "").startswith("audio/")
            raise invalid(SOUND_MSG if sound else PICTURE_MSG)
        kind = "audio" if TYPES[ext].startswith("audio/") else "image"
        cap = AUDIO_MAX if kind == "audio" else IMAGE_MAX
        if part.size > cap:
            raise invalid(
                f"The {'sound clip' if kind == 'audio' else 'picture'} is larger than {cap // (1024 * 1024)} MB"
            )
        name = f"{uuid.uuid4().hex}.{ext}"
        upload.copy_part(tmp, part, root / "papers" / str(paper_id) / name)
        size = part.size
    finally:
        tmp.unlink(missing_ok=True)
    return {
        "kind": kind,
        "url": f"/api/v1/plants/{plant_id}/papers/{paper_id}/media/{name}",
        "content_type": TYPES[ext],
        "size": size,
    }


def file_of(session: Session, plant_id: uuid.UUID, paper_id: uuid.UUID, name: str) -> tuple[Path, str]:
    p = session.get(Paper, paper_id)
    if not NAME.match(name) or p is None or p.plant_id != plant_id:
        raise not_found("media file")
    root = Path(get_settings().upload_dir).resolve()
    path = (root / "papers" / str(paper_id) / name).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise not_found("media file")
    return path, TYPES[name.rsplit(".", 1)[1]]
