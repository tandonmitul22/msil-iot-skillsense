# Skillsense tests

What each suite proves and when it must pass: `docs/test-plan.md`. Backend unit and integration tests live in
`backend/tests/` (run by CI's backend job). This folder holds the cross-cutting suites:

| Folder | Suite | Needs |
|---|---|---|
| `e2e/` | Playwright end-to-end specs (main path, workflows, re-training, stations, assessments, screens) | Node 22, a running UI |
| `api/` | pytest contract tests against `docs/api/openapi.yaml` (static now, live once a backend runs) | Python 3.12 |
| `load/` | k6 exam load test, 200 tablets | k6 v2.4.0, a deployed backend |

None of these run on the dev EC2 itself (1.5 GB RAM). Browsers and k6 run on a PC, a CI runner or a load host.

## e2e (Playwright 1.66.1)

Install once (downloads Chromium, about 150 MB; on a low-memory PC close other apps first):

```
cd tests/e2e
npm ci
npx playwright install chromium
```

Run against the prototype or `frontend/` dev server (the default, `E2E_TARGET=dev`):

```
cd frontend            # or D:\Skillsense\skillsense-prototype
npm run dev            # serves http://127.0.0.1:5180
```

```
cd tests/e2e
npx playwright test                          # everything, one worker on a PC
npx playwright test --grep @store            # rule specs that drive the app's own stores
npx playwright test --grep @ui               # screen smoke specs
npx playwright test specs/main-path.spec.ts  # the main path only
npx playwright test --project tablet         # tablet-size screen checks
npm run report                               # open the HTML report
```

Or let Playwright start the dev server: `E2E_START_DEV=1 npx playwright test` (uses `E2E_APP_DIR`, default
`../../frontend`).

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `E2E_BASE_URL` | `http://127.0.0.1:5180` | Where the UI is served |
| `E2E_TARGET` | `dev` | `dev`: a Vite dev server, `@store` specs run. `app`: a built app (CI preview, EC2, LAN), `@store` specs are skipped |
| `E2E_START_DEV` | unset | `1` starts `npm run dev` in `E2E_APP_DIR` |
| `E2E_APP_DIR` | `../../frontend` | Folder whose dev server to start |
| `E2E_WORKERS` | `1` (PC), `2` (CI) | Parallel browsers |
| `E2E_STORAGE_STATE` | unset | Signed-in session file for a built app with login (made by a set-up step, never committed) |

Against the dev EC2 (wave 3), from the PC with a port-forward through the EC2 Instance Connect Endpoint:

```
E2E_TARGET=app E2E_BASE_URL=https://localhost:8443 npx playwright test --grep @ui
```

How the `@store` specs work: `support/store.ts` opens the app, imports the same `/src/store/*.ts` modules the screens
use (Vite serves them unbundled), and runs one page-side function per step from `flows/`. Assertions stay in the
spec, and rule-by-rule flows return named checks (`support/checks.ts`) whose names are the test ids in
`docs/test-plan.md`. This is the port of `tools/e2e-flow.mjs` and the `sim-*.mjs` scripts; once the frontend talks
to the API (W2-6), the same flows move to an HTTP driver.

Type-check without running browsers: `npm run typecheck` (after `npm ci`).

## api (pytest 9.2.0)

From the repo root (Linux: `.venv/bin/python`):

```
python -m venv .venv
.venv/Scripts/python -m pip install --require-hashes -r tests/api/requirements.txt
.venv/Scripts/python -m pytest tests/api          # static checks; live checks skip
```

- The whole suite skips when `docs/api/openapi.yaml` is missing. Point elsewhere with `OPENAPI_SPEC=<path>`.
- Live checks (`-m live`) run when `API_BASE_URL` is set, e.g. `API_BASE_URL=http://127.0.0.1:8000`. Signed-in checks
  also need `API_LOGIN` and `API_PASSWORD` for a seeded test user. TLS with a private CA: `API_CA_BUNDLE=<pem>`.
- `-m "not live"` runs only the static checks; `-m planned` lists the wave 2 stubs.
- Change a pin: edit `requirements.in`, then
  `uv pip compile tests/api/requirements.in --universal --generate-hashes --python-version 3.12 -o tests/api/requirements.txt`.
- Lint: `ruff check tests/api && ruff format --check tests/api` (settings in `tests/api/ruff.toml`, same as backend).

OpenAPI lint, the pinned Redocly CLI that CI runs (Node 22.13+; about 12 MB, no other packages):

```
cd .github/tools/redocly && npm ci --ignore-scripts && cd ../../..
.github/tools/redocly/node_modules/.bin/redocly lint docs/api/openapi.yaml --config .github/redocly.yaml
python docs/api/check_openapi.py                  # offline twin, standard library only
```

Live checks against a local backend, as CI's `api-contract` job runs them (a migrated database in `DATABASE_URL`,
any test-only `JWT_SECRET`):

```
cd db && alembic upgrade head && cd ..
cd backend && uvicorn app.main:app --port 8000      # in a second terminal
API_BASE_URL=http://127.0.0.1:8000 .venv/Scripts/python -m pytest tests/api
```

## backend (pytest, in `backend/tests/`)

CI runs every test folder in its own pytest process with its own fresh PostgreSQL database (the folders set up their
database in different ways). Locally, with a PostgreSQL 16 server whose user may create databases:

```
DATABASE_URL=postgresql+psycopg://<user>:<password>@127.0.0.1:5432/<db> bash .github/scripts/backend-pytest.sh
```

One folder only: `cd backend && DATABASE_URL=<url> SKILLSENSE_TEST_DATABASE_URL=<url> python -m pytest tests/<folder>`
(an empty database; `tests/stations` and `tests/masters` need `alembic upgrade head` on it first).

## load (k6 v2.4.0)

Prepare: deploy the `load` seed (200 trainees `LOAD-0001`..`LOAD-0200` in one batch), open the exam session from the
trainer's screen, note the plant id and session id. Run from a load host in the EC2's subnet:

```
k6 run \
  -e BASE_URL=https://<ingress host> -e PLANT_ID=<uuid> -e SESSION_ID=<uuid> \
  -e STAFF_LOGIN=<trainer login> -e STAFF_PASSWORD="$STAFF_PASSWORD" \
  -e EMP_FILE=./employees.json \
  --summary-export=exam-summary.json tests/load/exam.k6.js
```

| Variable | Default | Meaning |
|---|---|---|
| `TABLETS` | `200` | Virtual tablets, all starting together |
| `EMP_FILE` | unset | JSON array of employee numbers; without it `EMP_PREFIX` + `0001`..`TABLETS` |
| `THINK_MIN` / `THINK_MAX` | `1` / `4` | Seconds a trainee spends per question |
| `MAX_DURATION` | `30m` | Hard stop |

Pass: every threshold green in the summary (p95 < 500 ms overall and for `saveAnswer` and `submitAttempt`,
`http_req_failed` < 1%, checks > 99%, at least 99% of attempts submitted). Keep `exam-summary.json` with the W3-4 report.

Note for W2-1: 200 tablets in one exam room share a few Wi-Fi gateway addresses. The per-IP login rate limit must
allow that burst, and the ingress must pass the real client address (`X-Forwarded-For` from Traefik/Nginx) or every
tablet looks like one IP.
