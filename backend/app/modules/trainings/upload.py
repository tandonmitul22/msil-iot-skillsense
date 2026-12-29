"""Streaming multipart/form-data upload without python-multipart (not in the pinned requirements).

The body is streamed to a temp file on the upload volume with a byte cap, then the parts are found
with mmap, so a 50 MB file never sits in memory (backend limit is 256 MiB).
shortcut: handles the plain multipart the browser sends (no nested multipart, no transfer encodings);
switch to python-multipart if it is added to the requirements.
"""

from __future__ import annotations

import mmap
import re
import shutil
import tempfile
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path

from app.modules.approvals.shared import ProblemError, invalid

_DISPO = re.compile(r'(\w+\*?)="?([^";]*)"?')


@dataclass
class Part:
    name: str
    filename: str | None
    content_type: str | None
    start: int
    end: int

    @property
    def size(self) -> int:
        return self.end - self.start


def boundary_of(content_type: str | None) -> bytes:
    if not content_type or not content_type.lower().startswith("multipart/form-data"):
        raise invalid("send the slides as multipart/form-data")
    m = re.search(r'boundary="?([^";]+)"?', content_type)
    if not m:
        raise invalid("multipart boundary missing")
    return m.group(1).encode("latin-1")


async def receive_to_temp(
    stream: AsyncIterator[bytes], folder: Path, limit: int, too_big: str = "the upload is too large"
) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix="upload-", suffix=".part", dir=folder)
    path = Path(name)
    total = 0
    try:
        with open(fd, "wb") as f:
            async for chunk in stream:
                total += len(chunk)
                if total > limit:
                    raise invalid(too_big)
                f.write(chunk)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


def split_multipart(path: Path, boundary: bytes) -> list[Part]:
    delim = b"--" + boundary
    parts: list[Part] = []
    if path.stat().st_size == 0:
        raise invalid("empty upload")
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
        pos = data.find(delim)
        if pos < 0:
            raise invalid("malformed multipart body")
        while True:
            pos += len(delim)
            if data[pos : pos + 2] == b"--":
                break
            if data[pos : pos + 2] == b"\r\n":
                pos += 2
            head_end = data.find(b"\r\n\r\n", pos)
            if head_end < 0:
                raise invalid("malformed multipart body")
            headers = data[pos:head_end].decode("utf-8", "replace").split("\r\n")
            start = head_end + 4
            nxt = data.find(b"\r\n" + delim, start)
            if nxt < 0:
                raise invalid("malformed multipart body")
            name, filename, ctype = "", None, None
            for h in headers:
                key, _, value = h.partition(":")
                if key.strip().lower() == "content-disposition":
                    fields = dict(_DISPO.findall(value))
                    name = fields.get("name", "")
                    filename = fields.get("filename")
                elif key.strip().lower() == "content-type":
                    ctype = value.strip()
            parts.append(Part(name, filename, ctype, start, nxt))
            pos = nxt + 2
    return parts


def read_part(path: Path, part: Part, limit: int = 4096) -> bytes:
    with open(path, "rb") as f:
        f.seek(part.start)
        return f.read(min(part.size, limit))


def copy_part(src: Path, part: Part, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        fi.seek(part.start)
        left = part.size
        while left > 0:
            buf = fi.read(min(left, 1024 * 1024))
            if not buf:
                raise ProblemError(422, "validation-failed", "upload ended early")
            fo.write(buf)
            left -= len(buf)


def move(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dst))
