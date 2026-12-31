"""Unit tests for People rules without a database: import checks, batch codes, files."""

from __future__ import annotations

import io
import uuid
import zipfile
from datetime import date
from pathlib import Path

import pytest

from app.core.errors import ProblemError
from app.modules.org.service import can_edit_holders, slug_code
from app.modules.people import files
from app.modules.people.service import check_import, next_batch_code

FTE, RA = uuid.uuid4(), uuid.uuid4()
CATS = {"fte": FTE, "fixed-term": FTE, "ra": RA}


def test_import_good_file_with_example_row_and_alias() -> None:
    rows = [
        ["Emp ID", "Name", "Category", "Shift"],
        ["#100000", "example", "FTE", "A"],
        ["104401", "Rahul", "fte", "a"],
        ["", "", "", ""],
    ]
    good, errors = check_import(rows, CATS)
    assert errors == []
    assert [(r.emp_no, r.category_id, r.shift) for r in good] == [("104401", FTE, "A")]


def test_import_lists_every_problem_and_keeps_nothing() -> None:
    rows = [
        ["Employee ID", "Name", "Category", "Shift"],
        ["100001", "A", "FTE", "A"],
        ["100001", "B", "FTE", "A"],
        ["E!", "", "XX", "D"],
        ["100002", "Ok", "RA", "B"],
    ]
    good, errors = check_import(rows, CATS)
    assert good == []
    msgs = [(e["row"], e["field"]) for e in errors]
    assert (3, "Employee ID") in msgs  # twice in the file
    assert {(4, "Employee ID"), (4, "Name"), (4, "Category"), (4, "Shift")} <= set(msgs)


def test_import_column_checks() -> None:
    _, errors = check_import([["Employee ID", "Name", "Shift", "Extra"]], CATS)
    text = " ".join(e["message"] for e in errors)
    assert 'Column "Extra" is not in the template' in text and 'Column "Category" is missing' in text
    _, errors = check_import([["Employee ID", "Name", "Category", "Shift"]], CATS)
    assert errors[0]["message"] == "No employee rows in the file"


def test_import_accepts_the_web_clients_employeeinput_headers() -> None:
    """W2-8 (W2-6 hand-off): the browser sends parsed rows back as emp_no,name,category,shift,intake_batch_id,source."""
    rows = [
        ["emp_no", "name", "category", "shift", "intake_batch_id", "source"],
        ["100009", "Ravi", "FTE", "B", "", "Upload"],
    ]
    good, errors = check_import(rows, CATS)
    assert errors == [] and [(g.emp_no, g.name, g.category_id, g.shift) for g in good] == [("100009", "Ravi", FTE, "B")]


def test_batch_code_from_start_date() -> None:
    assert next_batch_code(date(2026, 12, 7), set()) == "B-1207"
    assert next_batch_code(date(2026, 12, 7), {"B-1207", "B-1207-2"}) == "B-1207-3"


def test_roster_rule() -> None:
    assert can_edit_holders({"central"}, "sadmin", "Shop")
    assert can_edit_holders({"pctl"}, "hr", "Enterprise")
    assert can_edit_holders({"sadmin"}, "sup", "Shop")
    assert not can_edit_holders({"sadmin"}, "sadmin", "Shop")
    assert not can_edit_holders({"sadmin"}, "tm", "Plant")
    assert not can_edit_holders({"sup"}, "ct", "Shop")


def test_slug_code() -> None:
    assert slug_code("Line incharge", set()) == "line_incharge"
    assert slug_code("Line incharge", {"line_incharge"}) == "line_incharge_2"
    assert slug_code("9 lives", set()) == "r_9_lives"


def _xlsx(rows: list[list[str]]) -> bytes:
    shared = sorted({c for r in rows for c in r})
    sheet = "".join(
        f'<row r="{i + 1}">'
        + "".join(f'<c r="{chr(65 + j)}{i + 1}" t="s"><v>{shared.index(c)}</v></c>' for j, c in enumerate(r))
        + "</row>"
        for i, r in enumerate(rows)
    )
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {ns}>" + "".join(f"<si><t>{s}</t></si>" for s in shared) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>{sheet}</sheetData></worksheet>")
    return buf.getvalue()


def test_read_sheet_csv_and_xlsx() -> None:
    rows = [["Employee ID", "Name"], ["100001", "Asha"]]
    assert files.read_sheet("p.csv", "\ufeffEmployee ID,Name\r\n100001, Asha\r\n".encode()) == rows
    assert files.read_sheet("p.XLSX", _xlsx(rows)) == rows
    with pytest.raises(ProblemError):
        files.read_sheet("p.txt", b"x")
    with pytest.raises(ProblemError):
        files.read_sheet("p.xlsx", b"not a zip")
    with pytest.raises(ProblemError):
        files.read_sheet("p.csv", b",,\n")


def test_multipart_and_photo_kind() -> None:
    png = files.PNG + b"\x00\x01binary\xff"
    body = (
        b'--XyZ\r\nContent-Disposition: form-data; name="shop_id"\r\n\r\nabc\r\n'
        b'--XyZ\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n'
        b"Content-Type: image/png\r\n\r\n" + png + b"\r\n--XyZ--\r\n"
    )
    parts = files.parse_multipart("multipart/form-data; boundary=XyZ", body)
    assert parts["shop_id"].data == b"abc"
    assert parts["file"].filename == "a.png" and parts["file"].data == png
    assert files.photo_kind(png) == "png" and files.photo_kind(files.JPEG + b"x") == "jpg"
    with pytest.raises(ProblemError):
        files.photo_kind(b"GIF89a")
    with pytest.raises(ProblemError):
        files.parse_multipart("application/json", b"{}")


def test_save_and_resolve_stay_under_root(tmp_path: Path) -> None:
    files.save_file(str(tmp_path), "photos/p/e.png", b"data")
    assert files.resolve_under(str(tmp_path), "photos/p/e.png") == (tmp_path / "photos/p/e.png").resolve()
    assert files.resolve_under(str(tmp_path), "../outside.png") is None
    assert files.resolve_under(str(tmp_path), "photos/p/missing.png") is None
