"""HR sync rules without a database: column map, delta window, watermark, leaver rule, the CSV dev sample."""

from __future__ import annotations

import csv
import re
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from app.jobs import hr_sync

SAMPLE = Path(__file__).resolve().parents[3] / "db" / "seed" / "hr-sample.csv"
IST = timezone(timedelta(hours=5, minutes=30))


# ---------------------------------------------------------------- column map
def test_column_map_defaults_to_identity_and_takes_overrides() -> None:
    ident = hr_sync.column_map()
    assert all(ident[c] == c for c in hr_sync.FEED_COLUMNS) and ident["blood_group"] == "blood_group"
    cmap = hr_sync.column_map({"emp_no": "PERNR", "updated_at": "AEDTM"})
    assert cmap["emp_no"] == "PERNR" and cmap["updated_at"] == "AEDTM" and cmap["name"] == "name"


@pytest.mark.parametrize(
    "raw",
    [
        {"emp_no": "PERNR; DROP TABLE x"},
        {"emp_no": "a.b"},
        {"emp_no": ""},
        {"emp_no": '"PERNR"'},
        {"emp_nr": "PERNR"},  # unknown logical name (typo)
        {"emp_no": "NAME_COL", "name": "name_col"},  # two names, one column
        {"emp_no": "name"},  # clashes with the identity of `name`
    ],
)
def test_column_map_rejects_bad_maps(raw: dict[str, str]) -> None:
    with pytest.raises(ValueError):
        hr_sync.column_map(raw)


def test_to_logical_renames_case_insensitively_and_drops_the_rest() -> None:
    cmap = hr_sync.column_map({"emp_no": "PERNR", "name": "ENAME"})
    row = {"pernr": "E-1", "ENAME": "Test", "Plant_Code": "PA", "emp_no": "ignored", "secret": "x"}
    assert hr_sync.to_logical(row, cmap) == {"emp_no": "E-1", "name": "Test", "plant_code": "PA"}


# ---------------------------------------------------------------- delta window and watermark
def test_delta_since_uses_the_overlap_and_falls_back_to_full() -> None:
    wm = datetime(2026, 12, 28, 3, 0, tzinfo=UTC)
    assert hr_sync.delta_since("full", wm, 60) is None
    assert hr_sync.delta_since("delta", None, 60) is None
    assert hr_sync.delta_since("delta", wm, 60) == datetime(2026, 12, 28, 2, 0, tzinfo=UTC)
    assert hr_sync.delta_since("delta", wm, 0) == wm


def test_next_watermark_is_the_max_seen_never_below_the_previous() -> None:
    prev = datetime(2026, 12, 28, 3, 0, tzinfo=UTC)
    rows: list[dict[str, Any]] = [
        {"updated_at": "2026-12-28T09:00:00+05:30"},  # 03:30 UTC
        {"updated_at": datetime(2026, 12, 28, 3, 10, tzinfo=UTC)},
        {"updated_at": "not a time"},
        {"updated_at": None},
        {},
    ]
    assert hr_sync.next_watermark(rows, prev) == datetime(2026, 12, 28, 3, 30, tzinfo=UTC)
    assert hr_sync.next_watermark(rows, None) == datetime(2026, 12, 28, 3, 30, tzinfo=UTC)
    older = [{"updated_at": "2026-12-28T02:30:00+00:00"}]  # re-read inside the overlap
    assert hr_sync.next_watermark(older, prev) == prev
    assert hr_sync.next_watermark([], prev) == prev
    assert hr_sync.next_watermark([], None) is None


def test_naive_times_are_utc() -> None:
    assert hr_sync.as_datetime("2026-12-28 10:00:00") == datetime(2026, 12, 28, 10, tzinfo=UTC)
    assert hr_sync.as_datetime(datetime(2026, 12, 28, 10)) == datetime(2026, 12, 28, 10, tzinfo=UTC)


# ---------------------------------------------------------------- leaver rule
@pytest.mark.parametrize(
    ("status", "left_on", "state"),
    [
        ("active", None, "active"),
        ("ACTIVE", "", "active"),
        ("left", None, "left"),
        ("Left", "2026-12-20", "left"),
        ("inactive", "2026-12-20", "left"),
        ("inactive", None, "inactive"),
        ("active", "2026-12-20", "left"),
        ("retired", None, None),
        (None, None, None),
        ("left", "someday", None),
    ],
)
def test_row_state(status: str | None, left_on: str | None, state: str | None) -> None:
    assert hr_sync.row_state({"status": status, "left_on": left_on}) == state


# ---------------------------------------------------------------- CSV dev source
def test_sample_is_200_masked_rows() -> None:
    with SAMPLE.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 200
    assert set(rows[0]) == set(hr_sync.FEED_COLUMNS)
    assert all(re.fullmatch(r"Test Person \d{3}", r["name"]) for r in rows)
    assert all(re.fullmatch(r"HR-\d{4}", r["emp_no"]) for r in rows)
    assert all(re.fullmatch(r"\d{4}", r["mobile_last4"]) for r in rows)
    assert {r["plant_code"] for r in rows} == {"PA"}
    assert sum(r["status"] == "left" for r in rows) == 6


def test_read_csv_filters_plant_and_delta() -> None:
    assert len(hr_sync.read_csv(SAMPLE, "PA")) == 200
    assert hr_sync.read_csv(SAMPLE, "PB") == []
    since = datetime(2026, 12, 28, 8, 30, tzinfo=IST)
    recent = hr_sync.read_csv(SAMPLE, "PA", since=since)
    assert [r["emp_no"] for r in recent] == [
        "HR-0002",
        "HR-0009",
        "HR-0020",
        "HR-0045",
        "HR-0101",
        "HR-0160",
        "HR-0199",
    ]
    assert recent[0]["left_on"] is None  # blank cell


def test_read_csv_applies_the_column_map(tmp_path: Path) -> None:
    src = tmp_path / "hr.csv"
    src.write_text("WERKS,PERNR,ENAME\nPA,HR-9001,Test Person 901\nPB,HR-9002,Test Person 902\n", encoding="utf-8")
    cmap = hr_sync.column_map({"plant_code": "WERKS", "emp_no": "PERNR", "name": "ENAME"})
    assert hr_sync.read_csv(src, "PA", cmap) == [{"plant_code": "PA", "emp_no": "HR-9001", "name": "Test Person 901"}]
