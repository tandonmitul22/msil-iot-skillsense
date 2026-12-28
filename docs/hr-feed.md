# HR feed (pretend contract until the real one arrives)

Status: **assumed**. Replace the column names in the mapping (section 3) when the real HR sample arrives. No code change should be needed.

## 1. Columns (one row per employee)

| Column | Type | Required | Use |
|---|---|---|---|
| `plant_code` | text | yes | Which plant (one sync per plant) |
| `emp_no` | text | yes | Employee number (key) |
| `name` | text | yes | Full name |
| `dept_code` | text | yes | Mapped to shop (e.g. `AS3` -> `PA-AS1`) |
| `category_code` | text | yes | FTE, TW, apprentice ... |
| `designation` | text | no | Job title |
| `shift` | text | no | A / B / C / G |
| `joined_on` | date | yes | Joining date (triggers induction pathway) |
| `left_on` | date | no | Set when the person leaves |
| `status` | text | yes | `active` / `inactive` / `left` |
| `supervisor_emp_no` | text | no | Reporting line |
| `mobile_last4` | text | no | Masked; for identity hints only |
| `updated_at` | timestamp | yes | Last change in HR; drives the delta sync |

## 2. Two modes

| Mode | When | What it does |
|---|---|---|
| `full` | Once, first setup (and on demand) | Loads every row for the plant. Creates or updates all employees. |
| `delta` | Nightly after that | Loads only rows with `updated_at` > last good watermark (minus 1 h overlap). Leavers come in as `status=left`. |

Watermark is stored per plant in `job_run` (last successful max `updated_at`). Re-running is safe (upsert by `plant_code` + `emp_no`).
A person missing from the feed is **never** deleted. Only `status=left` / `left_on` marks a leaver (soft delete, history kept).

## 3. Column mapping (config, not code)

Setting `SKILLSENSE_HR_COLUMN_MAP` (JSON), default = identity on the names above. Example when the real feed differs:

```json
{"emp_no": "PERNR", "name": "ENAME", "dept_code": "ORGEH", "joined_on": "DOJ", "updated_at": "AEDTM"}
```

Department -> shop mapping stays in `SKILLSENSE_HR_SHOP_MAP`.

## 4. Dev data

A masked sample of 200 fake employees (`db/seed/hr-sample.csv`) is served as the source in dev.
