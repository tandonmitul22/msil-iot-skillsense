"""Uploads for People: multipart bodies, .csv / .xlsx sheets, employee photos. Standard library only.

python-multipart and openpyxl are not in the locked dependencies, so multipart is parsed with `email` and .xlsx
with `zipfile` + ElementTree (first sheet, shared strings, inline strings, numbers). Every reader is size-capped.
"""

from __future__ import annotations

import csv
import io
import os
import re
import tempfile
import zipfile
from dataclasses import dataclass
from email.message import EmailMessage
from email.parser import BytesParser
from email.policy import HTTP
from pathlib import Path
from xml.etree import ElementTree as ET  # noqa: N817 - the usual alias

from app.core.errors import ProblemError

JPEG = b"\xff\xd8\xff"
PNG = b"\x89PNG\r\n\x1a\n"
XLSX_MAX_UNZIPPED = 20 * 1024 * 1024
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
PKG_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"


def _bad(detail: str, field: str = "file") -> ProblemError:
    return ProblemError(422, "validation-failed", detail, errors=[{"field": field, "message": detail}])


@dataclass(frozen=True)
class Part:
    filename: str | None
    content_type: str | None
    data: bytes


def parse_multipart(content_type: str | None, body: bytes) -> dict[str, Part]:
    """Fields of a multipart/form-data body by name. 422 when the body is not multipart."""
    if not content_type or not content_type.lower().startswith("multipart/form-data"):
        raise _bad("Send the file as multipart/form-data", "body")
    head = b"Content-Type: " + content_type.encode("latin-1") + b"\r\nMIME-Version: 1.0\r\n\r\n"
    msg = BytesParser(policy=HTTP).parsebytes(head + body)
    if not msg.is_multipart():
        raise _bad("Send the file as multipart/form-data", "body")
    out: dict[str, Part] = {}
    for part in msg.iter_parts():
        if not isinstance(part, EmailMessage):
            continue
        name = part.get_param("name", header="content-disposition")
        if not isinstance(name, str):
            continue
        payload = part.get_payload(decode=True)
        data = payload if isinstance(payload, bytes) else b""
        out[name] = Part(part.get_filename(), part.get_content_type(), data)
    return out


# ---------------------------------------------------------------- sheets
def _col_index(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref)
    n = 0
    for ch in letters.group(0) if letters else "A":
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _read_member(z: zipfile.ZipFile, name: str) -> bytes:
    return z.read(name)


def read_xlsx(data: bytes) -> list[list[str]]:
    """First worksheet of an .xlsx as rows of text."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise _bad("The file could not be read. Save it again as .xlsx or .csv from the template.") from exc
    with z:
        if sum(i.file_size for i in z.infolist()) > XLSX_MAX_UNZIPPED:
            raise _bad("The file is too large once unpacked")
        names = set(z.namelist())
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(_read_member(z, "xl/sharedStrings.xml"))  # noqa: S314 - size-capped, no entities used
            for si in root.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
        sheet = _first_sheet(z, names)
        root = ET.fromstring(_read_member(z, sheet))  # noqa: S314
        rows: list[list[str]] = []
        for row in root.iter(f"{{{NS['m']}}}row"):
            cells: dict[int, str] = {}
            for c in row.findall("m:c", NS):
                idx = _col_index(c.get("r", "A1"))
                kind = c.get("t")
                if kind == "inlineStr":
                    text = "".join(t.text or "" for t in c.iter(f"{{{NS['m']}}}t"))
                else:
                    v = c.find("m:v", NS)
                    text = v.text or "" if v is not None else ""
                    if kind == "s" and text.isdigit() and int(text) < len(shared):
                        text = shared[int(text)]
                cells[idx] = text.strip()
            width = max(cells) + 1 if cells else 0
            rows.append([cells.get(i, "") for i in range(width)])
        return rows


def _first_sheet(z: zipfile.ZipFile, names: set[str]) -> str:
    if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
        wb = ET.fromstring(_read_member(z, "xl/workbook.xml"))  # noqa: S314
        first = wb.find("m:sheets/m:sheet", NS)
        rels = ET.fromstring(_read_member(z, "xl/_rels/workbook.xml.rels"))  # noqa: S314
        if first is not None:
            rid = first.get(REL_NS)
            for rel in rels.iter(PKG_REL):
                if rel.get("Id") == rid:
                    target = (rel.get("Target") or "").lstrip("/")
                    path = target if target.startswith("xl/") else f"xl/{target}"
                    if path in names:
                        return path
    sheets = sorted(n for n in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n))
    if not sheets:
        raise _bad("The file has no sheet")
    return sheets[0]


def read_sheet(filename: str | None, data: bytes) -> list[list[str]]:
    """Rows of a .csv or .xlsx upload (lib/sheets.ts readSheetFile). 422 for other types or an empty file."""
    name = (filename or "").lower()
    if name.endswith(".csv"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise _bad("The .csv file is not UTF-8. Save it again from the template.") from exc
        rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text))]
    elif name.endswith(".xlsx"):
        rows = read_xlsx(data)
    else:
        raise _bad(f'"{filename or "file"}" is not an .xlsx or .csv file. Upload the template.')
    if not any(any(c for c in r) for r in rows):
        raise _bad("The file is empty.")
    return rows


# ---------------------------------------------------------------- photos
def photo_kind(data: bytes) -> str:
    """'jpg' or 'png' from the magic bytes; 422 for anything else."""
    if data.startswith(JPEG):
        return "jpg"
    if data.startswith(PNG):
        return "png"
    raise _bad("The photo must be a JPEG or PNG image")


def save_file(root: str, rel_path: str, data: bytes) -> None:
    """Write `data` under `root` atomically (temp file + rename on the same volume)."""
    target = Path(root) / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".up-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def resolve_under(root: str, rel_path: str) -> Path | None:
    """Absolute path of a stored file, or None if missing or outside `root`."""
    base = Path(root).resolve()
    path = (base / rel_path).resolve()
    if base not in path.parents or not path.is_file():
        return None
    return path
