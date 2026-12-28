# Seed data (W1-A plan, W2-2 scripts)

Seeds load into a database after `alembic upgrade head`. Run them from the repo root, in this order:

| Step | Command | Writes | Use |
|---|---|---|---|
| 1 | `python -m db.seed.seed_masters` | plants PA/PB/PC, shops, roles + permissions, categories, outcomes, trigger events, standard catalogue, main heads, sign-in users and their roles (prototype `data/org.ts`) | every install |
| 2 | `python -m db.seed.load_templates [--plant PA] [--shop PA-AS1] [--dir db/seed/templates]` | the 6 Excel templates: stations + WIS, seats, people on seats, skill levels (+ level events for L3/L4), leads, offline staff, line incharges as users, classroom and L4 trainings with their papers and questions, one `station_import` row with the checks | every install |
| 3 | `python -m db.seed.seed_demo` | prototype demo employees and intake batches, OJT training TR-031, demo levels, bench people, Maru passes, two demo trainees | UAT and e2e only |
| 4 | `python -m db.seed.seed_load [--count 200]` | 200 trainees `LOAD-0001`..`LOAD-0200` in one batch (training EMS-7.2-1.0-F4, status Training) for the k6 exam test | load test only |

Every command needs `DATABASE_URL` (e.g. `postgresql+psycopg://user:pass@host/skillsense`) and the backend
dependencies (`backend/requirements.txt`). Each prints a row-count report per table and, for the templates,
rows read and skipped per sheet with the reason (validation gate L11).

The templates are kept in `db/seed/templates/` (copies of `D:\Skillsense\templates`), so the seed and the
tests run without that folder. The column-by-column mapping is in `db/seed/seed-plan.md`.

## Rules the scripts keep

- Idempotent: rows are matched on their business keys (`plant.code`, `shop.code`, `station (shop, code)`,
  `employee.emp_no`, `training (shop, code)`, `paper.paper_key`, role/category/outcome codes). A second run
  writes no new rows.
- One transaction per run, so a bad file leaves the database as it was.
- `created_by` is NULL for seed rows (system).
- Stations are matched by CODE, never by name (prototype rule in `stationData.ts`).
- The station files are read with the same parser and loader as the upload endpoint
  (`backend/app/modules/stations/parse.py`, `service.load_parsed`). `.xlsx` is read with the standard
  library (`backend/app/modules/stations/xlsx.py`), so no openpyxl is needed.
- No secrets. Seed users get no `password_hash`; W2-1 sets first passwords or OTP.

## Defaults used (open questions)

- Department `AS3` loads into shop `PA-AS1`.
- The template pass mark `1` is left unset: `criterion_type = 'None'` on the classroom and L4 trainings.
- Applicable workforce `Operators` = categories RA and FTE; `Supervisors & above` = SUP.
- Shop Safety Incharge and Shop Quality Incharge columns of the role master are not stored.

## HR sample (W2-8)

`hr-sample.csv` holds 200 fake, masked employees of plant `PA` (`HR-0001`..`HR-0200`, `Test Person 001`..,
`mobile_last4` only; no real personal data) in the HR feed columns of `docs/hr-feed.md`. It is not a seed step: the
HR sync job reads it as its source in dev, after step 1, with no HR database:

```
SKILLSENSE_HR_SOURCE=csv python -m app.jobs.hr_sync --mode full --plant PA     # from backend/
```

Outside `SKILLSENSE_ENVIRONMENT=dev` the job refuses this source. Expected first run and the row mix: `docs/hr-feed.md` section 4.
