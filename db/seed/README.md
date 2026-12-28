# Seed data (W1-A)

Two kinds of seed load into an empty database after `alembic upgrade head`:

| Seed | Source | Use |
|---|---|---|
| Master data | the 6 Excel templates in `D:\Skillsense\templates` | real stations, seats, skills, leads, classroom and L4 papers for the pilot shop |
| Demo data | the prototype's seed constants (`src/data/org.ts`, store `SEED` arrays) | UAT and e2e tests, so screens look the same as the prototype |

The column-by-column mapping is in `D:\Skillsense\skillsense\db\seed\seed-plan.md`.
No seed script exists yet. This folder holds the plan; the script is a wave 2 task (W2-2 owns masters and stations).

## Planned layout

```
db/seed/
  README.md            this file
  seed-plan.md         template file/column -> table/column
  seed_masters.py      (W2) plant, shops, roles, permissions, categories, outcomes, triggers, users
  seed_templates.py    (W2) reads the 6 .xlsx files with openpyxl, writes stations, seats, skills, leads, papers
  seed_demo.py         (W2) prototype demo employees, trainings, pathways, batches, results
  config.yaml          (W2) department -> shop code map, workforce -> category map, default plant
```

## Planned run order

1. `seed_masters.py`: plant `PA`, its shops, roles (`ROLES`), `role_permission` (`PERMISSIONS`), categories, outcomes, triggers, `catalogue_training` (`STANDARD`), main heads (`common`, `additional`) per shop, sign-in users (`PEOPLE`, `STAFF`) and `user_role` (`ASSIGNMENTS`).
2. `seed_templates.py --shop PA-AS1 --dir <templates folder>`: in this order, because each step needs the one before: area master, deployment master, skill matrix, role master, classroom, L4 test master. One `station_import` row records the files and the mismatch checks.
3. `seed_demo.py` (UAT only): demo employees, trainings, workflows, pathways, papers, batches, results.

## Rules for the scripts

- Idempotent: upsert on the business keys (`shop.code`, `station (shop_id, code)`, `employee.emp_no`, `training (shop_id, code)`, `paper.paper_key`). A second run changes nothing.
- One transaction per file, so a bad file leaves the database as it was.
- `created_by` is NULL for seed rows (system).
- Match stations by CODE, never by name (prototype rule in `stationData.ts`).
- Print a row-count report per table at the end. The validation gate in the build plan ("seed from the 6 templates matches row counts") compares it with the file row counts.
- No secrets. Seed users get no `password_hash`; W2-1 sets first passwords or OTP.
- Read the files with `openpyxl` in read-only mode (`openpyxl==3.1.5`, pinned in the backend manifest by W2).
