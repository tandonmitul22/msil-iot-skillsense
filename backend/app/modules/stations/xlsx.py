"""Read the sheets of an .xlsx file into rows, with the standard library only.

An .xlsx file is a zip of XML parts. This reads the shared strings, the sheet list and each sheet's
cells, and returns every sheet as a list of rows (str | int | float | None per cell), header row first,
the same shape the prototype parser (frontend/src/store/stationData.ts) reads.

shortcut: no styles, so dates come back as Excel serial numbers and formulas as their cached value;
switch to openpyxl if a template ever needs dates or rich text.
Security: the files come from signed-in master-data owners. Python's expat (2.4+) refuses entity
expansion attacks, zip members are size-capped below, and no external entities are resolved.
"""

from __future__ import annotations

import io
import re
import zipfile
from xml.etree import ElementTree as ET  # noqa: S405 - see the security note above

Cell = str | int | float | None
Row = list[Cell]

_NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
_MAX_PART = 50 * 1024 * 1024  # 50 MB unpacked per part; the real templates are under 100 KB
_COL = re.compile(r"([A-Z]+)")


class XlsxError(ValueError):
    """The file is not a readable .xlsx workbook."""


def _xml(z: zipfile.ZipFile, name: str) -> ET.Element:
    info = z.getinfo(name)
    if info.file_size > _MAX_PART:
        raise XlsxError(f"{name} is too large")
    return ET.fromstring(z.read(name))  # noqa: S314 - see the security note above


def _col_index(ref: str) -> int:
    m = _COL.match(ref)
    if not m:
        return 0
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _number(text: str) -> int | float:
    f = float(text)
    return int(f) if f.is_integer() else f


def _text(el: ET.Element) -> str:
    return "".join(t.text or "" for t in el.iter(f"{{{_NS['m']}}}t"))


def read_workbook(data: bytes) -> dict[str, list[Row]]:
    """Return {sheet name: rows}. Trailing empty cells are kept as None up to the widest cell in the row."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise XlsxError("not an .xlsx file") from exc
    with z:
        names = set(z.namelist())
        if "xl/workbook.xml" not in names:
            raise XlsxError("not an .xlsx file")
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            shared = [_text(si) for si in _xml(z, "xl/sharedStrings.xml").findall("m:si", _NS)]
        rels = {
            r.get("Id"): r.get("Target", "")
            for r in _xml(z, "xl/_rels/workbook.xml.rels").findall("rel:Relationship", _NS)
        }
        out: dict[str, list[Row]] = {}
        for sheet in _xml(z, "xl/workbook.xml").findall("m:sheets/m:sheet", _NS):
            target = rels.get(sheet.get(f"{{{_NS['r']}}}id"), "")
            path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
            if path not in names:
                continue
            out[sheet.get("name", "")] = _rows(_xml(z, path), shared)
        return out


def _rows(root: ET.Element, shared: list[str]) -> list[Row]:
    rows: list[Row] = []
    for row in root.findall("m:sheetData/m:row", _NS):
        r_attr = row.get("r")
        index = int(r_attr) - 1 if r_attr and r_attr.isdigit() else len(rows)
        while len(rows) < index:
            rows.append([])
        cells: Row = []
        for c in row.findall("m:c", _NS):
            col = _col_index(c.get("r", "")) if c.get("r") else len(cells)
            while len(cells) < col:
                cells.append(None)
            cells.append(_value(c, shared))
        while cells and cells[-1] is None:
            cells.pop()
        rows.append(cells)
    return rows


def _value(c: ET.Element, shared: list[str]) -> Cell:
    kind = c.get("t", "n")
    if kind == "inlineStr":
        is_ = c.find("m:is", _NS)
        return _text(is_) if is_ is not None else None
    v = c.find("m:v", _NS)
    if v is None or v.text is None:
        return None
    if kind == "s":
        i = int(v.text)
        return shared[i] if 0 <= i < len(shared) else None
    if kind in ("str", "e"):
        return v.text
    if kind == "b":
        return 1 if v.text == "1" else 0
    try:
        return _number(v.text)
    except ValueError:
        return v.text
