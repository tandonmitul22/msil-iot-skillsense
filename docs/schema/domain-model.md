# Skillsense domain model and database schema

Chunk W1-A, 28 Dec 2026. Target: PostgreSQL 16. Source of truth for the tables:
`D:\Skillsense\skillsense\db\migrations\versions\0001_initial.py`. Plain SQL copy: `D:\Skillsense\skillsense\db\schema.sql`.
Field-by-field mapping from the prototype: `D:\Skillsense\skillsense\docs\schema\type-to-table-map.md`.

The schema has 78 tables. It was built from the types and store actions in
`skillsense-prototype/src/store/*.ts` and `src/data/org.ts`, and the column headers of the 6 templates in `D:\Skillsense\templates`.

## 1. Conventions

| Rule | Detail |
|---|---|
| Keys | `id uuid` PK, default `gen_random_uuid()` (core since PG 13, no extension). The prototype's human key is kept as a unique business key: `shop.code` (`PA-AS1`), `employee.emp_no`, `station.code`, `training.code`, `pathway.pathway_key`, `paper.paper_key`, `workflow.workflow_key`. |
| Base columns | Every table: `id`, `plant_id` (FK `plant`), `created_at`, `updated_at`, `created_by` (FK `app_user`, null for seed, HR sync and system jobs). `plant` is the root, so it has no `plant_id`. |
| `updated_at` | Set by one trigger function `set_updated_at()` on every table (`trg_<table>_updated_at`). It uses `now()`, the transaction time. |
| Soft delete | `deleted_at`, `deleted_by` where the prototype deletes, removes or retires a row (list in section 4). Unique business keys on these tables are partial indexes `WHERE deleted_at IS NULL`, so a code can be reused after a delete. |
| Withdraw | A withdrawn approval request is kept with `status = 'withdrawn'` and `withdrawn_at`. It is a closed record, not a deleted one, because it shows in history. |
| Who and when | The prototype's `by` / `at` on a record it creates map to `created_by` / `created_at`. `by` on a later action has its own column (`acted_by`, `decision_by`, `sent_back_by`). |
| Enumerations | `text` + `CHECK (col IN (...))`, named `ck_<table>_<col>`. No PG enum types, so adding a value is one `ALTER TABLE ... DROP/ADD CONSTRAINT`. |
| JSONB | Used for ordered config lists that are read and written whole (workflow steps, result flow, stage evaluators, paper groups, assessment scoring definition), for per-trainee maps the prototype keys by title (`subs`), and for drafts. Inside JSONB, references use business codes (role `code`, user `login`, station `code`, category `code`, outcome `code`), never uuids. |
| Indexes | Every FK column has an index (checked: 0 unindexed FKs except `created_by`, `deleted_by`, `sent_back_by`, which are audit columns). Index names: `ix_<table>_<cols>`, unique `uq_<table>_<cols>`. |
| Times | `timestamptz` for moments, `date` for calendar days (batch start, result date, due dates). Percentages are `numeric(5,2)`. |
| Files | Paths only (`file_path`, `image_path`, `audio_path`, `photo_path`). Files live on the mounted volume (ADR-7). |

## 2. Key design decisions

**D1. Versioned documents: header + immutable version rows + JSON draft.**
The prototype versions five documents the same way (`Versioned<T>` in `store/versioned.ts`): training, pathway, question paper, workflow, assessment.
Each becomes:
- a header table (`training`, `pathway`, `paper`, `workflow`, `assessment`) with the business key, `version`, `minor`, `live_version_id`, `draft jsonb`, `request_id` (in review), and `sent_back_by/at/note`;
- a version table (`<doc>_version`) with one immutable row per approved, sequence or direct version (`kind`), its `note` and `request_id`, and the content as columns plus child rows (subtopics, items, stages, questions).

The live version is the row `live_version_id` points at. History is all version rows, newest first. The draft is the prototype's own document shape in JSON, so the editor flow (edit, discard, restore, send back) needs no child-row churn. On approval the backend validates the draft and writes a new version row with its children.
Why: running work (batches, runs, results) must point at the exact version it used. `batch.paper_version_id` replaces the prototype's `Batch.paper` snapshot copy, and `assessment_run.assessment_version_id` replaces `Run.def`.
Alternative not taken: live and draft both as JSONB. That is faster to wire but gives no FKs from batches and results into papers and trainings, and no SQL over pathway items.

**D2. Config sequences are JSONB; runtime instances are rows.**
A workflow's steps (`workflow_version.steps`), a training's result flow (`training.result_flow`) and a stage's evaluators are config read whole. When a request or batch starts, the engine copies them into rows (`approval_step`, `result_approval_step`), which are what the approvals queue queries ("pending for my role").

**D3. One database per plant, `plant_id` on every row.**
The LAN target runs per plant. `plant_id` keeps rows separable if plants share a database later. Masters (roles, categories, outcomes, triggers) are per plant; enterprise trainings are copied into each shop, as in the prototype seed.
Shortcut: FKs do not include `plant_id`, so the DB does not stop a row of plant A from pointing at a shop of plant B. The service layer checks it. Upgrade to composite FKs `(plant_id, id)` if plants ever share a database.

**D4. Training settings that are not versioned stay on the header.**
`trainings.ts setWorkflow` applies the result workflow and the paper template at once to live and draft. So `result_flow` and `paper_workflow_id` are on `training`, not on `training_version`.

**D5. Attempts and answers are their own rows.**
`attempt` + `attempt_answer` serve both batch tests and assessment sittings (`CHECK num_nonnulls(batch_id, sitting_id) = 1`). A partial unique index allows one open attempt per person per test. This is the hot path for the 200-tablet exam load test; each answer is a single-row upsert keyed `(attempt_id, question_key)`.

**D6. Two different "batch" types.**
`store/people.ts Batch` (an intake group such as "B-1207 FTE December") is `intake_batch`. `store/evaluation.ts Batch` (one training run, teach, test, approve) is `batch`.

**D7. Derived values are not stored.**
Summaries, badges, standings, gaps, proposals, scores computed by `assessmentMath` and the like are computed by the backend. The map file marks each one "not stored, derived".

## 3. Entities

Base columns (`id`, `plant_id`, `created_at`, `updated_at`, `created_by`) are not repeated below. SD = soft delete.
"Doc header" = `version`, `minor`, `live_version_id`, `draft`, `request_id`, `sent_back_by`, `sent_back_at`, `sent_back_note`.
"Version cols" = `<doc>_id`, `version`, `minor`, `kind`, `note`, `request_id`.

### 3.1 Organisation and masters

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| plant | `code` unique | name, location | `Plant` (data/org.ts) | |
| shop | `(plant_id, code)` unique | name, group_name, vertical, short_name | `Shop` | |
| role | `(plant_id, code)` unique | name, scope | `Role` | yes |
| role_permission | role_id → role; `(role_id, cap)` unique | cap | `PERMISSIONS`, `Cap` | |
| app_user | `(plant_id, login)` unique; employee_id → employee | name, title, password_hash (argon2), is_active, last_login_at | `Person` | yes |
| user_role | user_id → app_user, role_id → role, shop_id → shop; unique triple | | `Assignment` | yes |
| category | `(plant_id, code)` unique | name, note, headcount, color | `Category` | yes |
| outcome | `(plant_id, code)` unique | name, kind, sort_order, validity_months | `Outcome` | yes |
| trigger_event | `(plant_id, code)` unique | name, source | `Trigger` | yes |
| station | shop_id → shop; `(shop_id, code)` unique | name, group_name, line, area, wis_rev, changed_steps, maru, four_m | `Station`, `StationRow` | yes (retire) |
| station_wis_step | station_id → station; `(station_id, seq)` unique | step_text, kind | `WisStep` | |
| catalogue_training | `(plant_id, code)` unique | name, format, hours, subtopics | `StandardEntry` | |
| activity | shop_id → shop | by_name, verb, what, link_to | `Activity` (core.ts) | |

### 3.2 People

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| intake_batch | shop_id, category_id; `(shop_id, code)` unique | name, start_on, shift | `Batch` (people.ts) | |
| employee | `(plant_id, emp_no)` unique; shop_id, category_id, intake_batch_id, pending_request_id → approval_request | name, shift, source, joined_at, pathway_hold_from, pathway_hold_at, photo_path | `Employee` | yes |
| employee_override | employee_id, training_id; unique pair | status, reason | `Override` | yes |
| employee_retrain | employee_id, training_id; unique pair | reason | `Employee.retrain` | |
| employee_profile | employee_id unique | dob, gender, blood_group, mobile, emergency_contact, home_address, languages, supervisor_name, line, station_text, contract, skill_level_text, attendance_pct, kaizens, safety_days, education | `ProfileDetails`, `Education` | |
| employee_history | employee_id | happened_on, kind, title, place | `HistoryItem` (HR events only) | |

`employee_profile` holds personal data (PII). W2-1 must restrict who can read it.

### 3.3 Trainings

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| main_head | shop_id; `(shop_id, code)` unique | name, station_based, is_system, note, seq | `MainHead` | yes |
| training | shop_id; `(shop_id, code)` unique; doc header; paper_workflow_id → workflow | result_flow | `Versioned<Training>`, `Training.flow`, `.templates` | yes (discarded new draft) |
| training_version | version cols; head_id → main_head, refresher_for_id → training, material_id → training_material, evaluator_role_id → role | name, format, hours, paper_type, source, source_detail, locked, closed, spacing, min_days, station_specific, for_all, approver_role_codes, eval_method, api_config, test_plan, criterion_type, criterion_score, freq, repeat_count, result_basis, refresher_n/unit, refresher_paper, expiry_n/unit, expiry_plan, retrigger | `Training`, `Rules` | |
| training_subtopic | training_version_id; `(version, seq)` and `(version, subtopic_key)` unique | title, criterion_type, criterion_score | `SubTopic` | |
| training_version_category | training_version_id, category_id; unique pair | | `Training.categories` | |
| training_version_station | training_version_id, station_id; unique pair | | `Training.stations` | |
| training_version_reward | training_version_id, outcome_id; unique pair | | `Rules.rewardIds` | |
| training_material | training_id; `(training_id, material_version)` unique | file_path, slides, note | `MaterialVersion`, `Material`, `Slide` | |
| training_log | training_id | action, note | `LogEntry` | |
| training_suggestion_dismissal | shop_id; `(shop_id, suggestion_key)` unique | | `State.dismissed` | |

### 3.4 Workflows and refreshers

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| workflow | shop_id (null = plant-wide); `(plant_id, workflow_key)` unique; doc header | use | `Versioned<MraWorkflow>` | yes |
| workflow_version | version cols | name, use, steps, default_for, back_to, due, skip_self | `MraWorkflow`, `MraStep`, `Due`, `Together` | |
| workflow_setup | shop_id unique | done, enabled | `Setup` | |
| refresher_flow | shop_id unique; check_role_id, batch_role_id → role | check_people, check_before_n/unit, check_wait_n/unit, batch_people, batch_wait_n/unit | `RefresherFlow`, `Lead` | yes |
| refresher_task | shop_id, training_id, ask_role_id | step, group_key, name, due_on, notified_on, auto_on, people, status, closed_on, made_ref | `RefresherTask` | |

### 3.5 Pathways

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| pathway_group | shop_id | name, color, seq | `PathwayGroup` | yes |
| pathway | shop_id, category_id, pathway_group_id, delete_request_id → approval_request; `(plant_id, pathway_key)` unique; doc header | vertical, shop_group, area, unique_group, unique_name | `Versioned<PathwayDoc>`, `Scope` | yes |
| pathway_version | version cols; start_trigger_id → trigger_event, results_workflow_id → workflow | station_type | `PathwayDoc`, `Journey` | |
| pathway_item | pathway_version_id, training_id; unique pair | lane, req, condition_text, weightage, duration_unit, days, start_day, seq, assignees | `PathwayItem` | |
| pathway_stage | pathway_version_id; `(version, seq)`, `(version, stage_key)` unique; conducted_by/decided_by/paper_by/escalate_to → role; batch_workflow_id → workflow | stage_key, name, type, sections, evaluators, min_days, attempts, on_fail, decisions, needs_previous, in_order, retriggers, on_refresher_fail | `Stage`, `Section`, `Evaluator` | |
| pathway_stage_training | pathway_stage_id, training_id; unique pair | seq | `Stage.trainingIds` | |
| missing_pathway | shop_id, category_id | pathway_key, name, in_training | `MissingPathway` | |
| missing_pathway_member | missing_pathway_id, employee_id; unique pair | assigned_at | `MissingPathway.empIds` | |
| gate_pass | employee_id, pathway_id; `(employee, pathway, stage_key)` unique | stage_key, note | `GatePass` | |

`pathway_stage.stage_key` is the prototype's stage id. It stays the same across versions, so `gate_pass` can point at a stage of any version.

### 3.6 Papers and assessments

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| paper | shop_id, training_id, assessment_id, station_id; `(plant_id, paper_key)` unique; doc header | variant | `Versioned<PaperDoc>`, `PaperRef` | yes |
| paper_version | version cols | overall_pass, attempt_mode, shuffle, out_lang, groups, checklist, copied_from, draw | `PaperDoc`, `Settings`, `QGroup`, `Checklist`, `Draw` | |
| paper_question | paper_version_id; `(version, question_key)` unique | seq, q_type, input_kind, question_text, lang, op_text, image_path, audio_path, options, correct, okng, answer_key, written, voice, voice_eval, evidence, marks, mandatory, skill, subtopic, group_key, ai_source, translations | `Question` | |
| assessment | shop_id; `(shop_id, code)` unique; doc header | | `Versioned<Assessment>` | yes |
| assessment_version | version cols; evaluator_role_id → role | name, mode, freq, test_count, basis, overall_pass, subtopics, groups, points, approver_role_codes, reward_codes, station_specific, station_codes | `Assessment`, `ADef`, `ASub`, `AGroup`, `Point` | |
| assessment_version_category | assessment_version_id, category_id; unique pair | | `Assessment.categoryIds` | |
| assessment_run | shop_id, assessment_version_id, evaluator_id → app_user | name, test_dates, closed_count, is_done, is_final | `Run` | |
| assessment_run_member | run_id, employee_id; unique pair | | `Run.employeeIds` | |
| assessment_score | run_id, employee_id; `(run, employee, test_index)` unique | test_index, subs, answers, absent | `Entry` | |
| assessment_sitting | run_id; `(run_id, test_index)` unique; paper_version_id | share_mode, status, limit_min, opened_at | `Sitting` | |

The answer key (`paper_question.correct`, `answer_key`) stays server-side. The exam API must not send it to tablets (W2-5).

### 3.7 Batches, attempts and results

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| batch | shop_id, training_id, evaluator_id → app_user, hold_request_id → approval_request, paper_version_id, from_batch_id → batch | name, kind, start_on, days, shift, venue, status, delivered, plan, day_offsets, share_mode, limit_min, focus, retest_scope, retrain_round, hold_status, hold_note, second_test, final_by | `Batch` (evaluation.ts) | |
| batch_category | batch_id, category_id; unique pair | | `Batch.categoryIds` | |
| batch_member | batch_id, employee_id (unique while not deleted), station_id, decision_role_id, decision_by, moved_to_batch_id | retest_topics, manual_pct, manual_absent, manual_subs, manual_pre_pct, manual_pre_absent, checks, pre_checks, check_note, score_edited, decision_choice, decision_at, moved_at | `Batch.employeeIds` and the per-trainee maps | yes (removePerson) |
| batch_test | batch_id; `(batch_id, test_key)`, `(batch_id, seq)` unique | name, topics, day_no, held_at, share_mode, limit_min | `BatchTest`, `TakenTest` | |
| batch_test_score | batch_test_id, employee_id; unique pair | pct, subs, absent, edited | `TakenTest.scores` | |
| batch_event | batch_id | what | `Batch.history` | |
| attempt | batch_id or sitting_id (exactly one), batch_test_id, employee_id | phase, status, started_at, submitted_at, superseded_at, seeded | `Attempt`, `Batch.attempts/preAttempts/earlier`, `Sitting.attempts` | |
| attempt_answer | attempt_id; `(attempt_id, question_key)` unique | choice, okng, answer_text, marks, override | `Answer` | |
| result_approval_step | batch_id or run_id (exactly one), role_id, acted_by | seq, status, for_people, acted_at, note, need, signed, with_roles, signed_roles, due, due_at, late | `ApprovalStep`, `RunStep` | |
| result | employee_id, shop_id, training_id, batch_id | result_on, kind, pct, passed, pre_pct, subs, attempts, decision, retrain | `Result` | |
| result_reward | result_id, outcome_id; unique pair | | `Result.rewardIds` | |

### 3.8 Approvals and inbox

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| approval_request | shop_id, submitted_by → app_user | kind, title, version_label, link, submitted_at, note, diff, status, inform_roles, decided_at, withdrawn_at | `Request`, `DiffRow` | withdraw = status |
| approval_part | request_id | seq, kind, doc_key, label, version_label, change_kind, payload | `Part`; stations `AreaPending`, `pendingLevel` | |
| approval_step | request_id; `(request_id, seq)` unique; role_id, acted_by | action, name, people, sign_all, sign_n, skip_self, only_if, due, back_to, with_roles, status, acted_at, note, signed, signed_roles, due_at, escalated | `Step`, `StepDef` | |
| approval_comment | request_id | body | `Comment` | |
| notice | shop_id | kind, title, sub, link_to, sent_by, paper_key, closed_at | `Notice` | |
| notice_recipient | notice_id, user_id; unique pair | read_at | `Notice.people`, `Notice.read` | |

`approval_part.doc_key` points at a document by its business key (training `code`, pathway key, paper key, batch id, employee number). It is polymorphic, so it has no FK. The service resolves it by `kind`.

### 3.9 Stations: seats, skills and OJT

| Table | Keys and relations | Other fields | From prototype | SD |
|---|---|---|---|---|
| seat | shop_id, station_id (null for cover seats), employee_id (current occupant); `(shop_id, seat_key)` unique | group_code, kind, code, import_staff_no | `Seat`, `SeatRow` | |
| alloc_event | shop_id, seat_id, employee_id | code, group_code, how | `AllocEvent` | |
| employee_skill | employee_id, station_id; unique pair | level 0..4, source | `State.skills`, `SkillRow` | |
| level_event | employee_id, station_id | from_level, to_level, source, ref, note | `LevelEvent` | |
| placement | employee_id, station_id, mentor_id → employee, batch_id | group_code, started_at, status, ended_at, note | `Placement` | |
| station_lead | shop_id, employee_id | group_code, role, staff_no, origin (deployment / role_master) | `LeadRow` (`leads`, `roleLeads`) | |
| station_offline_staff | shop_id; `(shop_id, label)` unique | label, staff_no | `Parsed.offline` | |
| station_import | shop_id | files, checks, confirmed, confirmed_at | `Check`, `State.imported/confirmed/checks` | |

## 4. Soft delete and close

| Prototype action | Table and column |
|---|---|
| `usePeople.remove` | `employee.deleted_at` |
| `usePathways.remove`, pathway delete workflow | `pathway.deleted_at` (people move to `missing_pathway`) |
| `usePathwayGroups.removeGroup` | `pathway_group.deleted_at` |
| `useWorkflows.remove` | `workflow.deleted_at` |
| `useRoster.remove` | `user_role.deleted_at` |
| `useEvaluation.removePerson` | `batch_member.deleted_at` |
| Station retire (`askArea`) | `station.deleted_at` |
| `discard` of a document that was never live (training, pathway, paper, assessment) | header `deleted_at` |
| `discard` of a draft of a live document | `draft = NULL` (no delete) |
| Masters list edits that drop an item (roles, categories, outcomes, triggers, list sections) | `deleted_at` on that table |
| `override(..., null)` | `employee_override.deleted_at` |
| `useRefreshers.setFlow(shop, null)` | `refresher_flow.deleted_at` |
| `useApprovals.withdraw` | `approval_request.status = 'withdrawn'`, `withdrawn_at` |
| `useTrainings.close` | a "Close" change: `training_version.closed = true` in a new version |
| `useStations.free` | `seat.employee_id = NULL` plus an `alloc_event` with `how = 'freed'` |

## 5. ERD (Mermaid)

The schema is split by area so each diagram stays readable. Only keys are shown.

### 5.1 Organisation, masters, people

```mermaid
erDiagram
  plant ||--o{ shop : has
  plant ||--o{ app_user : has
  plant ||--o{ role : has
  plant ||--o{ category : has
  plant ||--o{ outcome : has
  plant ||--o{ trigger_event : has
  role ||--o{ role_permission : grants
  app_user ||--o{ user_role : holds
  role ||--o{ user_role : "held as"
  shop ||--o{ user_role : "in shop"
  shop ||--o{ station : has
  station ||--o{ station_wis_step : has
  shop ||--o{ intake_batch : has
  category ||--o{ intake_batch : of
  shop ||--o{ employee : employs
  category ||--o{ employee : "is a"
  intake_batch ||--o{ employee : groups
  employee |o--o| app_user : "signs in as"
  employee ||--o| employee_profile : has
  employee ||--o{ employee_history : has
  employee ||--o{ employee_override : has
  employee ||--o{ employee_retrain : has
  shop ||--o{ activity : logs

  plant {
    uuid id PK
    text code UK
  }
  shop {
    uuid id PK
    uuid plant_id FK
    text code UK
  }
  app_user {
    uuid id PK
    text login UK
    uuid employee_id FK
  }
  role {
    uuid id PK
    text code UK
  }
  user_role {
    uuid user_id FK
    uuid role_id FK
    uuid shop_id FK
  }
  station {
    uuid id PK
    uuid shop_id FK
    text code UK
  }
  employee {
    uuid id PK
    text emp_no UK
    uuid shop_id FK
    uuid category_id FK
  }
```

### 5.2 Trainings, workflows, pathways

```mermaid
erDiagram
  shop ||--o{ main_head : has
  shop ||--o{ training : owns
  training ||--o{ training_version : "versions"
  training |o--o| training_version : "live_version_id"
  main_head ||--o{ training_version : groups
  training_version ||--o{ training_subtopic : has
  training_version ||--o{ training_version_category : "applies to"
  category ||--o{ training_version_category : ""
  training_version ||--o{ training_version_station : "taught at"
  station ||--o{ training_version_station : ""
  training_version ||--o{ training_version_reward : awards
  outcome ||--o{ training_version_reward : ""
  training ||--o{ training_material : slides
  training ||--o{ training_log : log
  workflow ||--o{ training : "paper_workflow_id"
  shop ||--o{ workflow : has
  workflow ||--o{ workflow_version : versions
  shop ||--o| workflow_setup : has
  shop ||--o| refresher_flow : has
  training ||--o{ refresher_task : for
  shop ||--o{ pathway : has
  category ||--o{ pathway : "one per shop"
  pathway_group ||--o{ pathway : groups
  pathway ||--o{ pathway_version : versions
  pathway_version ||--o{ pathway_item : has
  training ||--o{ pathway_item : "used in"
  pathway_version ||--o{ pathway_stage : has
  pathway_stage ||--o{ pathway_stage_training : holds
  training ||--o{ pathway_stage_training : ""
  trigger_event ||--o{ pathway_version : starts
  pathway ||--o{ gate_pass : "gate of"
  employee ||--o{ gate_pass : passes
  missing_pathway ||--o{ missing_pathway_member : has
  employee ||--o{ missing_pathway_member : ""

  training {
    uuid id PK
    uuid shop_id FK
    text code UK
    uuid live_version_id FK
    jsonb draft
  }
  training_version {
    uuid id PK
    uuid training_id FK
    int version
    int minor
  }
  pathway {
    uuid id PK
    text pathway_key UK
    uuid category_id FK
    uuid live_version_id FK
  }
  pathway_stage {
    uuid id PK
    uuid pathway_version_id FK
    text stage_key
  }
  workflow {
    uuid id PK
    text workflow_key UK
    text use
  }
```

### 5.3 Papers, assessments, batches, results

```mermaid
erDiagram
  training ||--o{ paper : "papers of"
  assessment ||--o{ paper : "papers of"
  station ||--o{ paper : "OJT checklist of"
  paper ||--o{ paper_version : versions
  paper_version ||--o{ paper_question : has
  shop ||--o{ assessment : has
  assessment ||--o{ assessment_version : versions
  assessment_version ||--o{ assessment_version_category : "sat by"
  assessment_version ||--o{ assessment_run : "run as"
  assessment_run ||--o{ assessment_run_member : has
  assessment_run ||--o{ assessment_score : has
  assessment_run ||--o{ assessment_sitting : holds
  paper_version ||--o{ assessment_sitting : uses
  training ||--o{ batch : "taught in"
  paper_version ||--o{ batch : "tested with"
  batch ||--o{ batch_category : for
  batch ||--o{ batch_member : has
  employee ||--o{ batch_member : joins
  batch ||--o{ batch_test : plans
  batch_test ||--o{ batch_test_score : has
  batch ||--o{ batch_event : history
  batch ||--o{ attempt : has
  assessment_sitting ||--o{ attempt : has
  attempt ||--o{ attempt_answer : has
  batch ||--o{ result_approval_step : "signed by"
  assessment_run ||--o{ result_approval_step : "signed by"
  employee ||--o{ result : earns
  training ||--o{ result : of
  batch ||--o{ result : from
  result ||--o{ result_reward : awards
  outcome ||--o{ result_reward : ""

  paper {
    uuid id PK
    text paper_key UK
    uuid training_id FK
    text variant
  }
  batch {
    uuid id PK
    uuid training_id FK
    uuid paper_version_id FK
    text status
  }
  attempt {
    uuid id PK
    uuid batch_id FK
    uuid sitting_id FK
    uuid employee_id FK
  }
  result {
    uuid id PK
    uuid employee_id FK
    uuid training_id FK
    date result_on
  }
```

### 5.4 Approvals, notices, stations

```mermaid
erDiagram
  shop ||--o{ approval_request : raises
  app_user ||--o{ approval_request : submits
  approval_request ||--o{ approval_part : carries
  approval_request ||--o{ approval_step : "steps"
  role ||--o{ approval_step : "acts in"
  approval_request ||--o{ approval_comment : has
  approval_request |o--o{ training : "request_id (in review)"
  approval_request |o--o{ batch : "hold_request_id"
  approval_request |o--o{ employee : "pending_request_id"
  shop ||--o{ notice : sends
  notice ||--o{ notice_recipient : to
  app_user ||--o{ notice_recipient : reads
  shop ||--o{ seat : has
  station |o--o{ seat : "seat of"
  employee |o--o{ seat : sits
  seat ||--o{ alloc_event : log
  employee ||--o{ employee_skill : has
  station ||--o{ employee_skill : at
  employee ||--o{ level_event : has
  employee ||--o{ placement : learns
  employee ||--o{ placement : mentors
  station ||--o{ placement : at
  shop ||--o{ station_lead : has
  shop ||--o{ station_offline_staff : has
  shop ||--o{ station_import : has

  approval_request {
    uuid id PK
    text kind
    text status
  }
  approval_step {
    uuid id PK
    uuid request_id FK
    int seq
    uuid role_id FK
  }
  seat {
    uuid id PK
    text seat_key UK
    uuid station_id FK
    uuid employee_id FK
  }
  employee_skill {
    uuid employee_id FK
    uuid station_id FK
    smallint level
  }
```

## 6. Open questions

1. Plant-wide workflows: `MraWorkflow.shopId` is optional, so `workflow.shop_id` is nullable. Confirm whether any workflow is plant-wide in the real app.
2. Enterprise masters: the prototype holds one global list of roles, categories, outcomes and triggers. The schema keeps them per plant (D3). Corporate L&D changes then need a sync to each plant.
3. `employee_profile` fields are made up in the prototype (`profileOf`). The real HR feed decides which fields exist; W2-1 should confirm with the masked HR sample.
4. Incharge master columns "Shop Safety Incharge" and "Shop Quality Incharge" are not used by the prototype. The seed plan does not load them (see `db/seed/seed-plan.md`).
5. Auth tables (refresh tokens, OTP, device pairing for tablets) are not in the prototype and are left to W2-1.
