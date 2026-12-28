# HR feed (pretend contract until the real one arrives)

Status: **assumed**. When the real HR sample arrives, set the column names in the mapping (section 3). No code change should be needed.
Code: `backend/app/jobs/hr_sync.py`. Tests: `backend/tests/hrsync/`.

## 1. Columns (one row per employee)

| Column | Type | Required | Use |
|---|---|---|---|
| `plant_code` | text | yes | Which plant (one sync per plant) |
| `emp_no` | text | yes | Employee number (key; trimmed, upper-cased, 3-20 of `A-Z 0-9 -`) |
| `name` | text | yes | Full name (HR owns it: updated on every sync) |
| `dept_code` | text | new people | Mapped to shop (e.g. `AS3` -> `PA-AS1`), or a shop code itself |
| `category_code` | text | new people | Category code or name (FTE, RA, APP ...) |
| `designation` | text | no | Job title (read, not stored yet) |
| `shift` | text | new people | `A` / `B` / `C`. `G` (general) or blank: see section 5 |
| `joined_on` | date | new people | Joining date (triggers induction pathway) |
| `left_on` | date | no | Set when the person leaves |
| `status` | text | yes | `active` / `inactive` / `left` (any case) |
| `supervisor_emp_no` | text | no | Reporting line (read, not stored yet) |
| `mobile_last4` | text | no | Masked; for identity hints only (read, not stored yet) |
| `updated_at` | timestamp | yes | Last change in HR; drives the delta sync. A time without a zone is read as UTC |

Optional: any `employee_profile` field (`dob`, `gender`, `blood_group`, `mobile`, `emergency_contact`, `home_address`,
`languages` (comma list), `supervisor_name`, `line`, `station_text`, `contract`, `skill_level_text`, `attendance_pct`,
`kaizens`, `safety_days`, `education`). When the column is there, HR owns the value.

"New people" columns are checked only when the person is not in Skillsense yet. For people already in, the app owns
shop, category and shift, so those HR columns are ignored.

## 2. Two modes

```
python -m app.jobs.hr_sync [--mode full|delta] [--plant CODE]     # default: delta, every plant
POST /api/v1/plants/{plant_id}/jobs/hr-sync/runs                  # always delta
```

| Mode | When | What it does |
|---|---|---|
| `full` | Once, first setup (and on demand, e.g. after fixing the mapping) | Reads every row of the plant. |
| `delta` | Nightly after that | Reads rows with `updated_at` > last watermark minus `SKILLSENSE_HR_OVERLAP_MIN` (default 60 min). With no watermark yet it reads every row, and the run is recorded as `full`. |

- Watermark: the `job_run.watermark` of the latest `hr-sync` run of the plant with `status = done` and a watermark.
- Each run stores `job_run.mode` (what it actually did) and `job_run.watermark` = the max `updated_at` it read,
  never below the previous watermark (rows re-read inside the overlap are older); the previous one when no rows came.
- Re-running is safe: upsert by plant + `emp_no`; an unchanged row changes nothing.
- A pending row (section 5) is not re-read by the next delta unless HR changes it. Fix the cause, then run `--mode full`.
- DB source: filtered in SQL with parameters: `WHERE <plant_code> = :plant_code [AND <updated_at> > :since]`.

## 3. Column mapping (config, not code)

Setting `SKILLSENSE_HR_COLUMN_MAP` (JSON, logical name -> source column), default = identity on the names in
section 1. Example when the real feed differs:

```json
{"plant_code": "WERKS", "emp_no": "PERNR", "name": "ENAME", "dept_code": "ORGEH", "joined_on": "DOJ", "updated_at": "AEDTM"}
```

- Keys must be names from section 1 (feed columns or profile fields); values must be plain column names
  (`[A-Za-z_][A-Za-z0-9_]*`); two names may not share a source column. Otherwise the run fails with 503.
- Source columns are matched without regard to case; columns not in the map are ignored.
- Department -> shop mapping stays in `SKILLSENSE_HR_SHOP_MAP` (default `{"AS3": "PA-AS1"}`).

Other settings: `SKILLSENSE_HR_SOURCE` (`db` default, or `csv`), `HR_SOURCE_URL` (secret, SQLAlchemy URL),
`SKILLSENSE_HR_SOURCE_VIEW` (default `skillsense_employees`, `name` or `schema.name`), `SKILLSENSE_HR_SAMPLE_PATH`,
`SKILLSENSE_HR_OVERLAP_MIN`.

## 4. Dev data

`db/seed/hr-sample.csv`: 200 fake, masked employees of plant `PA` (`HR-0001`..`HR-0200`, `Test Person 001`..,
`mobile_last4` only). Columns are the logical names of section 1.

Run it with no HR database (`SKILLSENSE_ENVIRONMENT=dev` only; any other environment refuses it):

```
SKILLSENSE_HR_SOURCE=csv python -m app.jobs.hr_sync --mode full --plant PA
```

The file is read through the same column map and the same plant / delta filters as the DB source.
`SKILLSENSE_HR_SAMPLE_PATH` points elsewhere (default: the repo file). On a plant seeded by `db.seed.seed_masters`
a first full run gives `182 new, 0 updated, 0 left, 10 skipped, 8 not mapped`:

- dept `AS3` (most rows, -> `PA-AS1`), `PA-AS2` and `PA-WE1` (shop codes), `MNT` (2 rows, no shop: pending);
- categories RA, FTE, APP, CW, SUP;
- shift `G` (4 rows) and blank (2 rows): pending as new people;
- 6 `status=left` and 2 `inactive` with `left_on` (leavers, skipped when not in the app), 2 `inactive` without `left_on`;
- 7 rows updated on 2026-12-28 09:00..09:30 IST (the rest in November), so a delta right after reads only those.

## 5. Row rules

| Row | Result |
|---|---|
| bad or repeated `emp_no`, unknown `status`, `left_on` not a date | pending ("not mapped") |
| `status=left`, or `left_on` set (any status) | leaver: a live employee is soft removed (`deleted_at`, `deleted_by` NULL). Never a hard delete. Not in the app or already removed: skipped |
| `status=inactive`, no `left_on` | skipped: no create, no update (long leave, suspension). Becomes a leaver once HR sets `left_on` |
| `active`, already in the app | HR name and profile fields updated; shop, category, shift kept |
| `active`, new | created with source `HR` and a `join` history line (no approval). Needs a shop, a category, shift `A`/`B`/`C` and `joined_on`; else pending |
| removed in the app (soft deleted), any status | skipped: never brought back or changed. Re-add the person in the app; HR then updates the new live row |
| a person missing from the feed | never touched |

- `employee.shift` allows only `A`, `B`, `C` (0001_initial CHECK). `G` or blank cannot be stored, so a new person
  with it is pending; for people already in, the shift column is ignored.
- A leaver gets a `leave` history line ("Left", dated `left_on`, else the run date). Migration 0007 adds the kind.
- Job summary: `N new, N updated, N left, N skipped, N not mapped`; `job_run.pending` = not mapped.
