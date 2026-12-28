# Skillsense test plan

Owner: chunk W1-F. Date: 28 Dec 2026. Inputs: `docs/build/build-deploy-plan.md` section 4, the prototype sims in
`D:\Skillsense\tools` (`e2e-flow.mjs`, `sim-retrain.mjs`, `sim-stations.mjs`, `sim-assessments.mjs`,
`verify-copy.mjs`), and the API contract `docs/api/openapi.yaml` (W1-B).
How to run each suite: `tests/README.md`.

## 1. Scope and approach

The prototype holds the business rules in its browser stores. The sims drove those stores and printed one line per
rule. This plan keeps every one of those rules as a named test and moves each rule down to the cheapest level that
can prove it once the backend exists:

1. Today (wave 1) the rules run as Playwright `@store` specs against the prototype (or `frontend/`) dev server. They
   import the app's own store modules in the page, exactly as the sims did, and assert in Node with Playwright.
2. In wave 2 each backend module re-implements its rules server-side. The same rule ids get a pytest unit or
   integration test in `backend/tests/` (owner: the W2 chunk named in the traceability table). The scoring numbers
   must match the `@store` specs to the decimal.
3. In wave 3 the e2e specs switch from the store driver to the HTTP API and the UI, and run against the dev EC2.

Out of scope here: performance tuning, VAPT itself (MSIL security runs it), UAT sign-off content (trainers own it).

## 2. Test levels

| # | Level | What it proves | Tool and location | Where it runs | Owner |
|---|---|---|---|---|---|
| L1 | Unit | Pure rules per backend service (scoring, pass rules, re-train due, allocation proposal, schedule checks, Excel file checks) | pytest, `backend/tests/unit/<module>/` | CI (every PR) | each W2 chunk |
| L1f | Front-end type-check | The UI compiles against the API client types | `npm run typecheck` in `frontend/` | CI (every PR) | W2-6 |
| L2 | API contract, static | The spec keeps its conventions: auth on, roles named, plant scoping, problem+json errors, cursor paging, If-Match on drafts, Idempotency-Key on exam writes, 429 on login, no answer key in exam questions, an endpoint for every rule family | pytest, `tests/api/test_spec_static.py` (ids API-S-*) | CI (every PR) | W1-F, W1-B keeps it green |
| L2l | API contract, live | A running backend answers as the spec says (status codes, bodies validated against the spec's JSON Schemas) | pytest, `tests/api/test_contract_live.py` (ids API-L-*) | CI against the backend job; EC2 smoke after each deploy | W1-F harness, W2 chunks fill the planned stubs |
| L3 | Integration with Postgres | Services + SQLAlchemy + Alembic schema on a real PostgreSQL 16: transactions, constraints, approval flows, time-based jobs (refresher waits, deadlines) | pytest, `backend/tests/integration/`, CI `postgres:16-alpine` service, clean schema per test module (`alembic upgrade head` then transaction rollback per test) | CI (every PR) | each W2 chunk |
| L4 | End to end | Whole user paths: setup -> training -> pathway -> paper -> batch -> pre-test -> attendance -> score, re-training, workflows, station allocation; every screen opens | Playwright, `tests/e2e/` (`@store` today, `@ui` and later `@api` specs) | `@store`: CI and dev PC against the Vite dev server. `@ui`: CI against `vite preview` of the build, then the dev EC2 | W1-F, W3-3 |
| L5 | Load | 200 tablets sit one exam at once: login, start, save every answer, submit; p95 < 500 ms, errors < 1% | k6 v2.4.0, `tests/load/exam.k6.js` | A load host in the EC2's subnet (never on the 1.5 GB EC2 itself) | W3-4 |
| L6 | Security | SAST (SonarQube), dependencies (pip-audit, npm audit), image scan (Trivy), secrets (gitleaks); auth review (argon2 params, JWT expiry 15 min / 12 h, roles per endpoint, login rate limit); API-S-05/06/07/12/13 and API-L03/04/08/31/32 | `.github/workflows/security.yml` (W1-C), pytest contract tests, review note | CI (PR + weekly); review before EC2 go-live; MSIL VAPT before LAN | W1-C, W3-5 |
| L7 | Tablet hand test | Zebra ET40: screen size, kiosk mode, touch targets, Wi-Fi drop mid-exam and resume, battery saver, QR join, OTP sign-in, clock drift vs server timer | Hand test sheet (section 7) | Real ET40 on the plant Wi-Fi against the dev EC2, then LAN | trainers + W3-3 |
| L8 | Migration up/down | Every Alembic revision upgrades and downgrades cleanly on empty and on a copy of real data | CI job `migrations` (W1-C): upgrade head -> downgrade base -> upgrade head -> offline SQL. Plus before each EC2/LAN upgrade: restore last night's dump into a scratch database, `alembic upgrade head`, row counts compared, then `alembic downgrade -1` and back | CI; EC2 scratch namespace before each upgrade | W1-A, W3-6 |
| L9 | Restore drill | The nightly `pg_dump` can be restored and the app works on it | Restore into namespace `skillsense-drill`, run L2l + `@ui` smoke against it, compare row counts per table with the source, log time to restore | EC2 monthly; LAN monthly | W3-6, operations |
| L10 | Offline install drill | The release bundle installs on a fresh RHEL host with no internet, and `values-lan.yaml` renders | Fresh no-internet EC2 from the RHEL image: `install-bundle.sh`, `helm template -f deploy/values-lan.yaml`, then L2l smoke + `@ui` smoke; any outbound connection attempt is a failure (check VPC flow logs / `ss` output) | Fresh EC2 once per release candidate before LAN | W1-E, W3-6 |
| L11 | Data check | Seed from the 6 master templates matches their row counts; nobody is dropped (ST-12, ST-58, ST-59 rules) | Script report from `db/seed/` | CI on seed changes; once on EC2 after seeding | W1-A |

## 3. Entry and exit gates

| Gate | Entry (must be true to start) | Exit (must be true to pass) |
|---|---|---|
| G1 Pull request | Branch builds; spec present | CI green: ruff + mypy + pytest (L1, L3) with service coverage >= 70%; `tests/api` static (L2) all pass; front-end type-check; `@store` e2e pass on the dev server; migrations job pass; security.yml has no high/critical |
| G2 Merge to main | G1 passed; one review | Same as G1 on the merge commit; no test quarantined without an issue |
| G3 Release tag | main green; changelog entry | Multi-arch images built and Trivy-clean (no critical); bundle and `SHA256SUMS` made; `@ui` e2e pass against `vite preview` of the built frontend with the CI backend |
| G4 Deploy to dev EC2 | G3 passed; last night's backup present | After `helm upgrade`: L2l smoke (health, login, one GET per module) and `@ui` smoke pass; L8 upgrade on a restored copy passed before the real upgrade; rollback (`helm rollback skillsense <rev>`) tested once per release line |
| G5 EC2 sign-off (wave 3) | G4 passed | Full e2e on EC2 pass (W3-3); k6 report meets thresholds (W3-4); security pass has no open high (W3-5); restore drill and offline install drill logged (W3-6); tablet hand sheet signed (L7) |
| G6 LAN go-live | G5 passed; MSIL VAPT scheduled | VAPT report closed; offline install on a LAN node passes L10 smoke; trainers' UAT sign-off sheet signed; restore drill run once on LAN |

A flaky test is quarantined only with an issue link and an owner, and fixed inside one sprint. Re-running until
green is not a pass.

## 4. Where each suite runs

| Suite | CI (GitHub Actions) | Dev PC | Dev EC2 (t4g.small, 1.5 GB, no internet) | LAN |
|---|---|---|---|---|
| `backend/tests` unit + integration | yes, every PR (Postgres service container) | optional, light | no | no |
| `tests/api` static | yes, every PR (seconds) | yes | no | no |
| `tests/api` live | yes, against the CI backend once W2 lands | yes, against a local backend | yes, from the dev PC through the EICE tunnel / port-forward, after each deploy | yes, from a LAN admin PC |
| `tests/e2e` `@store` | yes, against `npm run dev` of `frontend/` | yes, one worker (`E2E_WORKERS=1`) | no (the store driver needs Vite's unbundled modules) | no |
| `tests/e2e` `@ui` | yes, against `vite preview` | yes | yes, browser runs on the dev PC or a CI runner, never on the EC2 | yes, from a LAN PC |
| `tests/load` k6 | no (needs the target network) | no | yes, from a separate load host in the same subnet (about 1 GB RAM for 200 VUs); the EC2 only serves | rehearsal on LAN before go-live |
| Migration up/down | yes (`migrations` job) | no | yes, on a restored copy before each upgrade | yes, same |
| Restore drill | no | no | monthly | monthly |
| Offline install drill | no | no | fresh no-internet EC2 per release candidate | first install |
| Security scans | yes (`security.yml`) | optional | Trivy on the bundle images before install | VAPT |

Memory rule: nothing heavy runs on the dev EC2 next to k3s. Browsers and k6 always run elsewhere.

## 5. Test data

- Every test makes its own data. `@store` specs get a fresh page (fresh in-memory demo data) per test. Backend
  integration tests run in a transaction that rolls back. No test depends on another test's leftovers.
- Seeds: demo seed (the prototype's data) for e2e; a `load` seed for k6 with 200 trainee employees `LOAD-0001` to
  `LOAD-0200` in one batch with an open exam session and a 20-question paper; one staff test user per role.
- No production or personal data in any test. HR sync is tested with the masked HR sample only.
- Credentials for live runs come from environment variables or CI secrets (`API_LOGIN`, `API_PASSWORD`,
  `STAFF_LOGIN`, `STAFF_PASSWORD`). Never in files.

## 6. Traceability: business rule -> test id

Every check printed by the sims is listed once. "Ported" means a spec in this repo asserts it today. "Planned" means
the rule needs server behaviour (notices, waits measured in days, file uploads) that is cheaper to prove in a
backend integration test; the W2 chunk named in "Also at" writes it with the id shown, and the e2e level picks it up
in wave 3. Ids are stable: never reuse one for a different rule.

### 6.1 Main path (from `tools/e2e-flow.mjs` steps 1-11) -> `tests/e2e/specs/main-path.spec.ts`

| Test id | Rule | Source | Test | Also at | Status |
|---|---|---|---|---|---|
| MP-01 | Pathway and Topics (configuration) workflows are attached in the demo shop | e2e-flow 1 | e2e `main-path.spec.ts` | W2-3 INT | Ported |
| MP-02 | A new employee category gets a new pathway | e2e-flow 2 | e2e `main-path.spec.ts` | W2-3 INT | Ported |
| MP-03 | A hands-on (Practical) training defaults to OK/NG | e2e-flow 3 | e2e `main-path.spec.ts` | W2-3 unit | Ported |
| MP-03 | Trainings can be sent with no reason; they wait for approval with named steps | e2e-flow 3 | e2e `main-path.spec.ts` | W2-3 INT, API-L26 | Ported |
| MP-03 | Signed by every step: trainings are live | e2e-flow 3 | e2e `main-path.spec.ts` | W2-3 INT | Ported |
| MP-03b | Changed and changed back: no draft is left to send | e2e-flow 3b | e2e `main-path.spec.ts` | W2-3 unit, API-L25 | Ported |
| MP-03c | A 0 hour training with a 0% pass rule can be added and counts as 1 day | e2e-flow 3b | e2e `main-path.spec.ts` | W2-3 unit (RF-18e) | Ported |
| MP-03d | A training with a refresher: the refresher is made with it, both go in one request and go live, linked by refresherFor | e2e-flow 3b | e2e `main-path.spec.ts` | W2-3 INT (RF-18p) | Ported |
| MP-04 | Pathway calendar: Day 1 / Day 3 placement, stage 2 needs stage 1, no stage-order clash | e2e-flow 4 | e2e `main-path.spec.ts` | W2-3 unit | Ported |
| MP-04 | Pathway is approved and live | e2e-flow 4 | e2e `main-path.spec.ts` | W2-3 INT | Ported |
| MP-05 | Test paper with marks, sub-topics, draw per topic and shuffle has no blocking issue | e2e-flow 5 | e2e `main-path.spec.ts` | W2-4 unit | Ported |
| MP-05 | A question without a sub-topic blocks sending | e2e-flow 5 | e2e `main-path.spec.ts` | W2-4 unit | Ported |
| MP-05 | Test paper approved by the template workflow | e2e-flow 5 | e2e `main-path.spec.ts` | W2-4 INT | Ported |
| MP-05 | OK/NG paper needs no marks and is approved | e2e-flow 5 | e2e `main-path.spec.ts` | W2-4 unit | Ported |
| MP-06 | Four new people are eligible for stage 1 | e2e-flow 6 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-06 | Nobody can join stage 2 yet, with a reason | e2e-flow 6 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-07 | Pre-test comes first in a pre+post batch | e2e-flow 7 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-07 | Pre-test sat by all 4 | e2e-flow 7 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-08 | Post-test: three pass, person 4 fails Clamp only (sub-topic mark decides) | e2e-flow 7 | e2e `main-path.spec.ts` | W2-4 unit, API-L27 | Ported |
| MP-08 | Attendance: first column is the pre-test, then the post-test; everyone present in both | sim-retrain 10 (attendance rule) applied to the main path | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-09 | Results wait for the supervisor (result workflow), then are final | e2e-flow 7 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-10 | Re-training due: person 4, Clamp only | e2e-flow 8 | e2e `main-path.spec.ts` | W2-5 INT, API-L28 | Ported |
| MP-10 | The re-training batch teaches Clamp and has no pre-test | e2e-flow 8 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-10 | The retest asks only Clamp questions | e2e-flow 8 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-10 | Person 4 passes; the earlier Torque mark is kept | e2e-flow 8 | e2e `main-path.spec.ts` | W2-4 unit | Ported |
| MP-11 | Stage 2 waits for all of stage 1 (the no-evaluation training too) | e2e-flow 9 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-11 | No evaluation + no workflow: attended = passed, auto-approved | e2e-flow 9 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-11 | All four can join stage 2 now | e2e-flow 9 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-12 | OK/NG: one NG of two points = 50% = not passed (needs 100%) | e2e-flow 10 | e2e `main-path.spec.ts` | W2-4 unit | Ported |
| MP-12 | Someone failed, so the "only when someone fails" step runs | e2e-flow 10 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-12 | Re-check due: person 2, Exits only; the re-check asks only the Exits point | e2e-flow 10 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-12 | Everyone passed: the fail-only step is skipped, auto-approved | e2e-flow 10 | e2e `main-path.spec.ts` | W2-5 unit | Ported |
| MP-13 | Pathway complete for all four | e2e-flow 11 | e2e `main-path.spec.ts` | W2-5 INT | Ported |
| MP-14 | The finished batch page renders | new | e2e `main-path.spec.ts` | `@ui` on EC2 | Ported |

### 6.2 Approval workflows (from `tools/e2e-flow.mjs` steps 12-19) -> `tests/e2e/specs/workflows.spec.ts`

| Test id | Rule | Source | Test | Also at | Status |
|---|---|---|---|---|---|
| WF-12 | A shop with no workflows: a training goes live at once, not left "in review" (no request id, no draft) | e2e-flow 12 | e2e `workflows.spec.ts` | W2-3 INT, API-L26 | Ported |
| WF-13 | Two roles sign the same step: Manager alone leaves it pending; both signed = approved | e2e-flow 13 | e2e `workflows.spec.ts` | W2-3 INT | Ported |
| WF-14 | Result step conditions: "if someone fails" and "if below 60%" run on batch A, "if all pass" does not; on the re-training batch only "if all pass" runs | e2e-flow 14 | e2e `workflows.spec.ts` | W2-5 unit | Ported |
| WF-15 | Result workflow: supervisor and manager sign together; HR is told once final | e2e-flow 15 | e2e `workflows.spec.ts` | W2-5 INT, W2-1 notices | Ported |
| WF-15 | Past its time limit, the step is approved by System | e2e-flow 15 | e2e `workflows.spec.ts` | W2-5 INT (job) | Ported |
| WF-16 | Forming a batch needs approval: teaching is locked until signed | e2e-flow 16 | e2e `workflows.spec.ts` | W2-5 INT | Ported |
| WF-17 | A new employee waits for approval and cannot join a batch; approved = in | e2e-flow 17 | e2e `workflows.spec.ts` | W2-1 INT | Ported |
| WF-17 | Sent back: the person is not added | e2e-flow 17 | e2e `workflows.spec.ts` | W2-1 INT | Ported |
| WF-18 | Deleting a pathway waits for approval; approved = deleted | e2e-flow 18 | e2e `workflows.spec.ts` | W2-3 INT | Ported |
| WF-19 | Moving to the next stage needs the gate decider (Manager); a person still in an open batch of the stage is not listed; after approval nobody waits (the last stage needs no move) | e2e-flow 19 | e2e `workflows.spec.ts` | W2-3 INT | Ported |

### 6.3 Stations, allocation, OJT (from `tools/sim-stations.mjs`), re-training and scoring (from `tools/sim-retrain.mjs` sections 0-7, 9-12), assessment maths (from `tools/sim-assessments.mjs`)

Names in the "Rule" column are the exact names the specs report, so a failing run points at this row.

| Test id | Rule | Source | Test | Also at | Status |
|---|---|---|---|---|---|
| ST-01 | Assembly stations are the 7 real codes | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-02 | No made-up ST-xx station is left | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-03 | Maru value per station (24R and 24L are A/AR) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-04 | 20 seats (7 stations + 3 cover seats, 2 groups), all filled | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-05 | Surplus, Reliever, Absenteeism are cover seats, not stations | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-06 | Lead rows and offline rows are kept apart from the stations | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-07 | Seats match by code: 24R is 6072189 (A) and 639544 (B) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-08 | Data check: 6072189 group A vs B | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-09 | Data check: line name written 3 ways | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-10 | Data check: station 25R has 2 names | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-11 | Data check: line incharge IDs differ | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-12 | Nobody dropped: all 20 people are in the app | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-13 | Skill-matrix file levels kept (6072189: 24R L3, 24RA L4) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-14 | Skilled and Maru passed: can sit | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-15 | No Maru pass: Maru test first (24R) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-16 | With the Maru pass but no level: needs OJT | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-17 | Staff with a Maru result and no level: needs OJT | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-18 | Maru test paper is live with the 20 file questions | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-19 | Healthy by default: no gaps in either group | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-20 | Every station of both groups has at least one L4 | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-21 | Several stations have 2 or more L4 people | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-22 | Everyone listed as L4 is level 4 at that station | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-23 | Demo has a few trainees, each with an L4 of the station | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-24 | No L4 left at a station shows the No L4 gap | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-25 | L4 people back: the gap closes | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-26 | The screens say L4; no single assigned senior any more | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-27 | Reliever A is ready (level at all 7 stations) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-30 | Bench person with level 3 at 25R can sit there | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-31 | Allocate: new person on the seat; the old one is off it | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-32 | Allocation is logged (feeds the Allocated to station rule) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-33 | Proposing saves nothing | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-34 | Open seats 24C and 24RB get a qualified person | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-35 | Everyone proposed is qualified (level and Maru) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-36 | 24L is filled or left open with a next step | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-37 | Filled seats are left alone | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-38 | Nobody is proposed twice | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-39 | A seat it cannot fill stays open with Start OJT or Maru test as next step | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-40 | Accept saves the proposal | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-41 | Level 4 is placed before level 3 | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-42 | Nobody qualified: seat stays open with Start OJT for the best candidate | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-43 | The open seat is listed as a gap | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-50 | Start OJT makes an OJT batch for that station | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-51 | Evaluator is the line incharge of the group from the role master | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-52 | New station marks the OJT retrain trigger | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-53 | Station OJT training: Line incharge is evaluator and first approver | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-54 | Allocated to station reads from the deployment master | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-55 | 4M: same text is skipped, different text becomes a step | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-56 | Station OK/NG sheet has 4 standard steps (no 4M step: files repeat the description) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-57 | Maru test sits in the RA pathway as Conditional | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-58 | Parser: 7 stations, 20 seats, 9+ checks | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-59 | Every seat staff ID comes from the deployment file | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-60 | Start OJT writes a placement with an L4 of the station | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-61 | The station shows it already has a trainee | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-62 | A second trainee on the same station is refused | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-63 | The same station in the other group is separate and still free | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-64 | No L4 at the station: trainee blocked, Start OJT refused | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-65 | The missing L4 is listed once | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-66 | Auto allocate offers OJT only where the station can take a trainee | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-70 | Gate pass only when it is the current stage | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-71 | A manual level change is sent as a request (shop manager approves) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-72 | A second change for the same person and station is blocked while one waits | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-73 | Approved: level 3 and a manual event | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-74 | A manual drop to none counts as it was set | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-75 | syncLevels is safe to run again | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-76 | No duplicate level events on a second run | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-77 | The same file shows no differences against the app | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-78 | Station edit goes live after approval | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-79 | A later import lists the station that differs | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-80 | A station with people on it cannot be retired | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-81 | Added station has its seats in both groups | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-82 | An empty station can be retired | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-83 | L4 area test AS3-TRN-021 exists and is a Conditional pathway step | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-84 | Its pass mark is left empty (flagged for the shop) | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-85 | Trainee reached L3: the station has room for a new trainee | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| ST-86 | The placement closes by itself at L3 | sim-stations.mjs | e2e `stations.spec.ts` | W2-2 unit + API-L29/L30 | Ported |
| RT-00a | Training and paper are live | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-00b | Workflow: re-train failed only, retest failed only, 2 rounds, then Manager decides | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01a | Asha passes (100%) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01b | Bhanu: 67% total is above 60%, but Clamp is 0% so Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01c | Chetan fails Clamp and Safety | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01d | Divya fails Clamp | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01e | Results approved by the Supervisor | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01f | Re-training due, round 1: Bhanu Clamp, Chetan Clamp+Safety, Divya Clamp (Asha not) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-01g | Bhanu's result is Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02a | Re-training batch teaches Clamp and Safety only, 3 people, no Asha | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02b | No pre-test, 1 day, round 1 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02c | Retest plan per person: Bhanu Clamp, Chetan Clamp+Safety | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02d | Bhanu's retest asks only Clamp (2 questions) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02e | Chetan's retest asks Clamp and Safety (4 questions), no Torque | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02f | Divya's retest asks only Clamp | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02g | Bhanu passes Clamp: passed; Torque and Safety marks kept from the first test | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02h | Chetan passes Clamp, fails Safety again: Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02i | Divya fails Clamp again: Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-02j | Round 2 due: Chetan Safety only, Divya Clamp (Bhanu done) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-03a | Round 2 batch: Safety (Chetan) and Clamp (Divya) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-03b | Chetan is asked only Safety, Divya only Clamp | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-03c | Chetan passes: Torque from test 1, Clamp from round 1, Safety from round 2 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-03d | Divya used both rounds: last step, the Manager decides | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-03e | Passed now: Asha, Bhanu, Chetan; Divya waits for the Manager | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-05a | Safety set to No criteria | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-05b | Asha: Safety 0% but no criteria, total 67% >= 60%: passed | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-05c | Bhanu: total 33% is below 60%: Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-05d | Bhanu re-trains Clamp only; Safety (no criteria) is not re-trained | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06a | Batch planned with 3 tests, passed by the average | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06b | Test 1 asks only Torque | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06c | Test 1 saved: Chetan absent = 0, back to teaching | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06d | Test 2 asks only Clamp and Safety | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06e | Evaluator changes Bhanu's automatic 100% to 50% (marked changed) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06f | Final test on paper opens straight for marking | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06g | Excel check finds: same ID twice, unknown ID, not in batch, 'abc', 120 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06h | Excel check finds an unknown sub-topic column and missing ones | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06i | A correct file passes (the # example row is skipped) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06j | All 3 tests saved, results final | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06k | Asha: (100 + 100 + 90) / 3 = 97%: passed | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06l | Bhanu: (0 + 50 + 70) / 3 = 40%: Not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06m | Chetan: missed Test 1 = 0, so Torque is (0 + 80) / 2 = 40%: Not yet on Torque | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06n | Attendance: Chetan absent in Test 1, present in the others | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-06o | Results on the profiles: Asha passed, Chetan not yet | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07a | New batch: 1 day (the minimum), every sub-topic on the start date | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07b | Saved as 3 days (start, +14, +30); Torque on days 1 and 2; tests on days 2 and 3 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07c | Day dates: 4 Jan, 18 Jan, 3 Feb | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07d | No class in the gap (10 Jan); 18 Jan is day 2; the batch ends 3 Feb | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07e | Torque is taught on days 1 and 2 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07f | Opening the schedule again shows the same dates | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07g | Cannot save: a sub-topic with no day, or fewer days than the minimum | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07h | A day added before a held test: the test keeps 18 Jan (now day 3) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-07i | Older batch: day 2 is the next day, Clamp on day 2 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-09a | Asha's answer sheet: 6 questions, 100% scored by the app | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-09b | Evaluator changes one right answer to 0 marks: 83%, marked changed, the app's own marks kept | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-09c | Undo: back to the app's marks (100%) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-09d | Took the test but marked absent by hand: no score (counts 0) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-09e | Not absent again: his answers count; no 2nd test in the same batch | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10a | Pre-test on printed paper: open for marking, 6 objective questions | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10b | The answer key has the same questions in the same order as the printed paper | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10c | Pre-test Excel: one score column, 3 rows, no errors | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10d | Pre-test scores: Asha 60%, Bhanu 30%, Chetan absent | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10e | Attendance counts the pre-test: first column, Chetan absent | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-10f | Only the post-test decides: Bhanu passes with a 30% pre-test; the pre-test is still shown | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-11a | Test 1 (Torque) cannot open before Torque is taught | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-11b | Torque taught: Test 1 opens | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-11c | The final test waits for Clamp and Safety, also on paper | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-11d | Everything taught: the final test opens | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-12a | Earliest date: Test 1 (Torque, taught in 2 parts) day +14; the final test day +30 | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-12b | Test 1 moved to +7 (before Torque part 2): cannot save, says move it to 18 Jan or later | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-12c | Final test before Safety: cannot save; on the last day: fine | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-12d | A test already held keeps its date (not checked again) | sim-retrain.mjs | e2e `retrain.spec.ts` | W2-4/W2-5 unit + integration | Ported |
| RT-04 | Fail-rule choices: Retest all / Whole again / Whole retrain, failed retest: what is taught, what is asked, pass after retest | sim-retrain.mjs s.4 | e2e `retrain.spec.ts` (3 tests) | W2-5 integration | Ported |
| AS-01 | valid set-up has no issues | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-02 | weights must add to 100 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-03 | a sub-topic in no group is blocked | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-04 | a sub-topic in two groups is blocked | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-05 | weight 0 is blocked | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-06 | pass 0 is allowed | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-07 | strong: 85.6% and pass | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-08 | A 45 / B 100: 69.75% passes overall but group A fails, so the test fails | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-09 | A 90 / B 65: B below 70 fails the test | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-10 | A 50 exactly meets its mark | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-11 | every group fine but overall low fails | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-12 | max with A under 50 and B 100 is below 72.5 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-13 | each: one failed test fails it | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-14 | overall: the same person passes on the average | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-15 | both: fails because one test failed | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-16 | each: every test below the overall mark fails | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-18 | running until the last test | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-19 | each: an early failed test decides it | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-20 | overall: an early bad test does not decide it | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-21 | group rule also on the average (A averages 45) | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-22 | average of 12 is the mean | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-23 | each: a missed test is not a pass | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-24 | overall: a missed test counts 0 but may still pass | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-25 | never sat: fails | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-26 | never sat: fails even with 0% marks | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-27 | 0% pass: sat with 0 marks passes | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-28 | 0% pass: one sat, rest missed: fails | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-29 | 0% pass: single test, sat | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-30 | 0% pass: single test, absent | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-31 | PASS_MIN is 0 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-32 | OK/NG marks: one NG of two equal questions = 50% | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-33 | OK/NG marks: all OK sub-topic is 100 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-34 | OK/NG with an NG still passes when the pass is below 100 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-35 | OK/NG: group A weighted by sub-topic marks | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-36 | OK/NG: A = 50 exactly still passes group A | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-37 | OK/NG: one more NG drops A below 50, the test fails though overall is above 60 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-38 | OK/NG: unanswered counts as NG | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-39 | OK/NG: weighting by marks (2:1 inside a group) | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-40 | monthly dates | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-41 | 31 Jan + 1 month = 28 Feb | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-42 | quarterly | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-43 | one time = one date | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-44 | sheet: empty, zero-mark and unknown sub-topic points are left out | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-45 | sheet: a point goes under its sub-topic | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-46 | sheet: marks per point give sub-topic % (3 of 4 = 75, 2 of 2 = 100) | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-47 | sheet: weighted 4:2 = 83.33 and passes 70 | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-48 | sheet: fails when the heavy point is NG | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-49 | sitting: marks per sub-topic (50, 100, none asked = 0) | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-50 | absent counts 0: a missed test pulls the average down | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-51 | absent never passes a test of its own | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-52 | time limit: 30 min, 10 s in, 1790 s left | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-53 | time limit: time up gives 0, never negative | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |
| AS-54 | time limit: no limit or no start gives null | sim-assessments.mjs | e2e `assessments.spec.ts` | W2-4 unit (same numbers) | Ported |

### 6.4 Rules planned at the integration level (from `tools/sim-retrain.mjs` sections 8 and 13-19)

These need waits counted in days, notices, uploads and reward expiry. The prototype runs them with a test clock; the
backend proves them with a controllable clock in integration tests, then wave 3 adds them to e2e over the API.

| Test id | Rule | Source | Test | Also at | Status |
|---|---|---|---|---|---|
| RF-08a | Refresher every month, notify 2 months early: notified from the batch start (10 days ago) | sim-retrain.mjs:332 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08b | No refresher training: the batch person is notified that it is missing and to ask the shop admin; nothing is made by itself, nobody waits | sim-retrain.mjs:337 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08c | Still nothing is made by itself, however late | sim-retrain.mjs:339 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08d | A refresher draft (not live): nothing to check or form yet | sim-retrain.mjs:344 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08e | Live: the shop admin is notified to check it for updates; the batch is not notified yet | sim-retrain.mjs:349 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08f | One day before the wait ends: still no batch notice | sim-retrain.mjs:351 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08g | Not checked, 7 days over: the classroom trainer is notified to form the batch | sim-retrain.mjs:355 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08h | No batch after 7 more days: formed by itself, a refresher batch of the refresher training for both | sim-retrain.mjs:359 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08i | An old workflow with the 'make' step is read as the check step | sim-retrain.mjs:362 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08j | They are no longer listed as due; the test needs the refresher training's own paper, which is missing | sim-retrain.mjs:364 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08k | The test cannot open while its paper is missing | sim-retrain.mjs:367 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08l | Its own paper is live (copied from the main training's): the test can open | sim-retrain.mjs:372 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08m | Asha passed the refresher training: the main training's qualification is renewed | sim-retrain.mjs:381 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08n | Bhanu failed it: shown as a failed refresher of the main training | sim-retrain.mjs:382 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-08o | A shop without this workflow: nothing happens by itself | sim-retrain.mjs:383 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-13a | Columns: a misspelt column, a column twice and a missing one are all named | sim-retrain.mjs:487 | INT (pytest + Postgres) | W2-3 + W2-4; e2e once the API exists | Planned |
| RF-13b | Numbers: not a number, out of range, not whole; 5 is fine | sim-retrain.mjs:488 | INT (pytest + Postgres) | W2-3 + W2-4; e2e once the API exists | Planned |
| RF-13c | Questions file: 6 problems with row and column (options, right option, marks, sub-topic, empty question, unknown type) | sim-retrain.mjs:491 | INT (pytest + Postgres) | W2-3 + W2-4; e2e once the API exists | Planned |
| RF-13d | A missing Marks column fails; a correct row passes | sim-retrain.mjs:492 | INT (pytest + Postgres) | W2-3 + W2-4; e2e once the API exists | Planned |
| RF-14a | The link: the refresher training names its main training (refresherFor); the main training finds it | sim-retrain.mjs:509 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14b | Its own config: pass mark 90% and a 4th sub-topic on the refresher; the main training keeps 60% and 3 | sim-retrain.mjs:513 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14c | Its own paper: a different paper, live | sim-retrain.mjs:521 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14d | Already made: shop admin notified to check it for updates; the batch is not notified yet | sim-retrain.mjs:530 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14e | Checked: the classroom trainer is notified to form the batch at once | sim-retrain.mjs:534 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14f | Not checked: the batch is formed anyway, of the refresher training, with its own paper | sim-retrain.mjs:538 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-14g | No second check notice for the same round | sim-retrain.mjs:540 | INT (pytest + Postgres) | W2-3 + W2-5; e2e once the API exists | Planned |
| RF-15a | Passed in batch 1 on 25 Dec 2026: in batch 1's refresher, due 25 Dec 2027 | sim-retrain.mjs:561 | INT (pytest + Postgres) | W2-5; e2e once the API exists | Planned |
| RF-15b | Failed in batch 1, passed in batch 3 on 7 Jan 2027: in batch 3's refresher (not batch 1's), due 7 Jan 2028 | sim-retrain.mjs:562 | INT (pytest + Postgres) | W2-5; e2e once the API exists | Planned |
| RF-15c | Never passed (Chetan): in no refresher round | sim-retrain.mjs:563 | INT (pytest + Postgres) | W2-5; e2e once the API exists | Planned |
| RF-15d | A refresher batch refuses people who never passed it | sim-retrain.mjs:566 | INT (pytest + Postgres) | W2-5; e2e once the API exists | Planned |
| RF-15e | Bhanu cannot join before his own refresher date | sim-retrain.mjs:567 | INT (pytest + Postgres) | W2-5; e2e once the API exists | Planned |
| RF-16a | The training needs a question paper and has none | sim-retrain.mjs:581 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-16b | The batch is formed anyway; it shows the paper is missing | sim-retrain.mjs:584 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-16c | Its test cannot open while the paper is missing | sim-retrain.mjs:586 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-16d | 'Ask to write it' notifies the paper owners (classroom trainer); a second ask adds the name, not a second notice | sim-retrain.mjs:592 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-16e | The owner writes it and it is live: the ask closes (it goes to History) and the alert goes away | sim-retrain.mjs:597 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-16f | Now the test opens | sim-retrain.mjs:599 | INT (pytest + Postgres) | W2-4 + W2-5; e2e once the API exists | Planned |
| RF-17a | A 'Notify someone' step is not a sign-off; nobody is told while it waits | sim-retrain.mjs:612 | INT (pytest + Postgres) | W2-1 (notices); e2e once the API exists | Planned |
| RF-17b | Approved: the supervisor gets a notice that it is live | sim-retrain.mjs:616 | INT (pytest + Postgres) | W2-1 (notices); e2e once the API exists | Planned |
| RF-17c | Opened or marked as read: it moves to History | sim-retrain.mjs:618 | INT (pytest + Postgres) | W2-1 (notices); e2e once the API exists | Planned |
| RF-18a | A change makes a draft (Send Edit shows) | sim-retrain.mjs:633 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18b | Changed back to what is live: no draft, so no Send | sim-retrain.mjs:635 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18c | Papers: the same (draft dropped when equal to live) | sim-retrain.mjs:640 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18d | Shared editDoc: any document type; key order does not matter; a new document keeps its draft | sim-retrain.mjs:644 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18e | 0 h training: allowed, counts as 1 day, no duration error | sim-retrain.mjs:647 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18f | 0% pass: Bhanu got 0% on every sub-topic and still passes (he sat the test) | sim-retrain.mjs:657 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18g | 0% pass: Chetan did not sit it: no score, absent does not pass | sim-retrain.mjs:658 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18h | Only a refresher training gets the warning | sim-retrain.mjs:665 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18i | Closing it shows the error: add a new refresher training as soon as possible | sim-retrain.mjs:668 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18j | Same settings: nothing to update | sim-retrain.mjs:671 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18k | Update lists what it overwrites | sim-retrain.mjs:674 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18l | Update to latest version copies the shared settings into a refresher draft (name and link kept); then it is up to date | sim-retrain.mjs:677 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18m | Send both: one request with the standard and the refresher training | sim-retrain.mjs:680 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18n | Both are live with the same settings | sim-retrain.mjs:682 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18o | Refresher not changed: only the standard training is sent and goes live | sim-retrain.mjs:686 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-18p | Add training with a refresher: the refresher is made with it and both are sent together | sim-retrain.mjs:693 | INT (pytest + Postgres) | W2-3; e2e once the API exists | Planned |
| RF-19a | Expiry counts only with a reward and no refresher | sim-retrain.mjs:720 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19b | No reward: the expiry is ignored, the pass stays | sim-retrain.mjs:724 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19c | Retest only, no deskill: expired but keeps the reward, due date = pass + 30 days | sim-retrain.mjs:730 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19d | The Evaluator's due list offers a retest batch of the training itself (no refresher training needed) | sim-retrain.mjs:732 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19e | She can join that batch (refresherReason is clear) | sim-retrain.mjs:733 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19f | Retest only: nothing to teach, the test opens at once | sim-retrain.mjs:737 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19g | Passing the retest renews it: new expiry date, no longer overdue | sim-retrain.mjs:740 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19h | Retrain and retest: the due list says so (a full batch with teaching) | sim-retrain.mjs:743 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19i | Deskill on fail: not attending the retest does not deskill | sim-retrain.mjs:748 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19j | Deskill on fail: Asha failed the retest and loses L1; Bhanu (not attended) keeps it | sim-retrain.mjs:751 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19k | The profile shows L1 as taken away | sim-retrain.mjs:753 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19l | Deskill on not attended: Asha did not sit the retest by the expiry date, loses L1 | sim-retrain.mjs:760 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19m | Deskill on not attended: Bhanu sat it and failed: no deskill | sim-retrain.mjs:761 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19n | A deskilled person stays on the due list, so a retest batch can win the reward back | sim-retrain.mjs:762 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19o | Deskill on both: not attended (Asha) and failed (Bhanu) lose it; Chetan passed the retest keeps it | sim-retrain.mjs:768 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19p | Passing a retest after deskilling renews this training (no deskill left on it) | sim-retrain.mjs:770 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19q | Pathway A: the expired training takes its own reward and the other training's reward away | sim-retrain.mjs:783 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19r | Pathway B: only its own reward goes; the other training's reward stays | sim-retrain.mjs:784 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |
| RF-19s | A pathway not listed takes away the training's own reward by default | sim-retrain.mjs:785 | INT (pytest + Postgres) | W2-5 + W2-2; e2e once the API exists | Planned |

### 6.5 Screens (from `tools/verify-copy.mjs`) -> `tests/e2e/specs/smoke.spec.ts`

| Test id | Rule | Source | Test | Also at | Status |
|---|---|---|---|---|---|
| UI-01 | First visit asks what you want to do; the choice is remembered | Shell start choice (28 Dec) | e2e `smoke.spec.ts` | `@ui` on EC2 | Ported |
| UI-02 | Every setup screen opens with its title (Trainings, Pathways, Papers, Workflows, Stations, Masters, Notifications), no uncaught errors | verify-copy 1, 4, 7, 8 | e2e `smoke.spec.ts` (desktop + tablet size) | `@ui` on EC2 | Ported |
| UI-03 | Run-training screens open (Evaluator, New batch, Employees, Overview) | verify-copy 7, 8 | e2e `smoke.spec.ts` (desktop + tablet size) | `@ui` on EC2 | Ported |
| UI-04 | The Mode switch moves between Run training and Setup | Shell | e2e `smoke.spec.ts` | `@ui` on EC2 | Ported |
| UI-05 | Notifications page has To do, Sent, History | verify-copy 4 | e2e `smoke.spec.ts` | `@ui` on EC2 | Ported |
| UI-06 | Add on Trainings asks Training or Assessment | verify-copy 18 | e2e `smoke.spec.ts` | `@ui` on EC2 | Ported |
| UI-07 | Stations lists the real stations (24RA), no made-up ST-12, in four steps | verify-copy 19, 20 (screen renamed since: The line / Who sits where / Empty seats / New people) | e2e `smoke.spec.ts` | `@ui` on EC2 | Ported |
| UI-08 | Run-training screens fit a tablet width with no sideways scroll | plan section 4 (ET40) | e2e `smoke.spec.ts` (tablet project) | L7 hand test | Ported |
| UI-09 | The bell links to All notifications | verify-copy 5 | - | W2-6 adds to `smoke.spec.ts` | Planned |
| UI-10 | A refresher training's own paper opens without a pathway | verify-copy 6 | - | W2-6 `@ui` | Planned |
| UI-11 | An empty list section shows "No trainings yet" | verify-copy 14 | - | W2-6 `@ui` | Planned |
| UI-12 | "Qualification expires" is offered only on a training with a reward | verify-copy 15 | - | W2-3 unit + W2-6 `@ui` | Planned |
| UI-13 | An assessment paper shows in Papers and its question bank opens | verify-copy 16, 17 | - | W2-6 `@ui` | Planned |
| UI-14 | No errors in the console on the main screens | verify-copy 12 | `pageErrors` fixture (uncaught errors) in every spec | console errors after W2-6 removes dev warnings | Partly |
| - | Single-file review copy opens from disk, one user, Test menu, saved in localStorage across reload | verify-copy 1-3, 9-11 | not carried over: review-copy only; the real app stores data on the server (covered by API-L and INT tests) | - | Not applicable |

### 6.6 Contract and platform checks

| Test id | Rule | Test | Status |
|---|---|---|---|
| API-S01..S14 | Spec conventions (3.1, unique operationIds, refs resolve, schemas valid, roles named, auth on unless public, plant scoping with 403, problem+json, cursor paging, If-Match + 412 on drafts, Idempotency-Key on exam writes, 429 on login, no answer key in exam questions, 2xx schemas present) | `tests/api/test_spec_static.py` | Ported, passing on the W1-B spec |
| API-S20 | Every rule family above has the endpoints it needs | `tests/api/test_spec_static.py` | Ported, passing |
| API-L01..L08 | Health, 401 problem without token, bad login says nothing more, 422 on short password, `/me` and every plant collection validate against the spec, another plant gives 403/404 | `tests/api/test_contract_live.py` | Ported, skipped until a backend runs |
| API-L20..L32 | Exam idempotency, time-up 409, resume, answer key hidden, If-Match 412, auto-approve, scoring, re-train due, allocation, OJT limits, login rate limit, plant isolation | `tests/api/test_contract_live.py` stubs | Planned (W2 owners named in the stub) |
| LD-01 | 200 tablets: p95 < 500 ms overall and for saveAnswer and submitAttempt; http errors < 1%; checks > 99%; >= 99% of attempts submitted; replayed save returns Idempotent-Replayed; resume keeps answers; questions carry no answer key | `tests/load/exam.k6.js` | Ready, runs in W3-4 |

## 7. Tablet hand test sheet (Zebra ET40, level L7)

Run on two ET40 tablets on the plant Wi-Fi against the dev EC2 (later the LAN). Tester writes Pass/Fail, a note and
initials on each line; the sheet is signed by the trainer and the tester.

| # | Step | Expected |
|---|---|---|
| T1 | Open the exam link from the session QR code | Join screen in under 3 s; no zoom needed; text readable at arm's length |
| T2 | Sign in with employee number + OTP; then with the QR join token | Both work; wrong OTP 3 times shows the wait message (429) |
| T3 | Answer 5 questions, turn Wi-Fi off, answer 2 more, turn Wi-Fi on | Answers made offline are saved when back; none lost; no duplicates |
| T4 | Kill the browser mid-exam and reopen the link | Same attempt resumes with answers and the server's remaining time |
| T5 | Change the tablet clock by +10 min | Timer follows the server, not the tablet clock |
| T6 | Let the time run out | Attempt closes by itself; a late save is refused politely |
| T7 | Kiosk mode on: try Home / Back / notifications | Trainee cannot leave the exam (kiosk config) |
| T8 | Portrait and landscape | No sideways scroll; buttons at least 48 px; nothing cut off |
| T9 | Battery saver on, screen dimmed | Exam still saves; no reload loop |
| T10 | 30 tablets in one room at once (with the trainer's PC open on the Test monitor) | Monitor shows every attempt live; no tablet waits more than 2 s for a save |

## 8. Reporting

- CI keeps the Playwright HTML report and `results/junit.xml` as artifacts; pytest writes JUnit with `--junitxml`.
- Each wave 3 chunk writes its run to `docs/build/reports/<chunk>.md`: suite, environment, commit, pass/fail counts,
  failures with severity (Critical: data loss, wrong score or pass, security; High: a path blocked; Medium: a wrong
  message or a slow screen; Low: cosmetic), and the fix owner.
