# Skillsense entity names (W1-A, for W1-B)

Status: stable names. Full fields are in `D:\Skillsense\skillsense\docs\schema\domain-model.md`.

Conventions:
- Table names are singular snake_case. Every table has `id uuid` PK, `plant_id`, `created_at`, `updated_at`, `created_by` (the `plant` table is the root and has no `plant_id`).
- Tables marked SD have soft delete (`deleted_at`, `deleted_by`).
- The prototype's human key (employee number, station code, training code, pathway key, paper key) is kept as a unique business key next to the uuid. API paths can use either; W1-B should pick one per resource.
- Versioned documents (training, pathway, paper, workflow, assessment) are a header table plus a `<doc>_version` table. The header holds the draft (JSON) and review state; each approved version is an immutable row with child rows.

| Area | Entity (table) | Key fields | Prototype type |
|---|---|---|---|
| Org | plant | id, code, name, location | `Plant` |
| Org | shop | id, code (`PA-AS1`), name, group_name, vertical | `Shop` |
| Org | role (SD) | id, code (`mgr`), name, scope | `Role` |
| Org | role_permission | role_id, cap | `PERMISSIONS` / `Cap` |
| Org | app_user (SD) | id, login, name, title, employee_id | `Person` |
| Org | user_role (SD) | user_id, role_id, shop_id | `Assignment` |
| Masters | category (SD) | id, code (`FTE`), name | `Category` |
| Masters | outcome (SD) | id, code (`l3`), name, kind | `Outcome` |
| Masters | trigger_event (SD) | id, code (`join`), name, source | `Trigger` |
| Masters | station (SD = retire) | id, shop_id, code (`24R`), name, line, area | `Station`, `StationRow` |
| Masters | station_wis_step | station_id, seq, kind | `WisStep` |
| Masters | catalogue_training | code, name, format | `StandardEntry` |
| People | intake_batch | id, shop_id, code (`B-1207`), category_id | `Batch` in store/people.ts |
| People | employee (SD) | id, emp_no, name, shop_id, category_id, shift | `Employee` |
| People | employee_override (SD) | employee_id, training_id, status | `Override` |
| People | employee_retrain | employee_id, training_id, reason | `Employee.retrain` |
| People | employee_profile | employee_id | `ProfileDetails` |
| People | employee_history | employee_id, kind, happened_on | `HistoryItem` |
| Training | main_head (SD) | id, shop_id, code, name | `MainHead` |
| Training | training (SD) | id, shop_id, code, version, live_version_id | `Versioned<Training>` |
| Training | training_version | id, training_id, version, minor, name | `Training` |
| Training | training_subtopic | training_version_id, subtopic_key, title | `SubTopic` |
| Training | training_version_category / _station / _reward | training_version_id + category_id / station_id / outcome_id | `Training.categories`, `.stations`, `Rules.rewardIds` |
| Training | training_material | training_id, material_version, file_path | `MaterialVersion` |
| Training | training_log | training_id, action | `LogEntry` |
| Workflows | workflow (SD) | id, shop_id, workflow_key, use | `Versioned<MraWorkflow>` |
| Workflows | workflow_version | workflow_id, version, name, steps | `MraWorkflow` |
| Workflows | workflow_setup | shop_id | `Setup` |
| Workflows | refresher_flow (SD) | shop_id | `RefresherFlow` |
| Workflows | refresher_task | id, shop_id, training_id, step, status | `RefresherTask` |
| Pathways | pathway_group (SD) | id, shop_id, name | `PathwayGroup` |
| Pathways | pathway (SD) | id, shop_id, category_id, pathway_key | `Versioned<PathwayDoc>`, `Scope` |
| Pathways | pathway_version | pathway_id, version, minor | `PathwayDoc`, `Journey` |
| Pathways | pathway_item | pathway_version_id, training_id, lane | `PathwayItem` |
| Pathways | pathway_stage | pathway_version_id, stage_key, seq, type | `Stage` |
| Pathways | pathway_stage_training | pathway_stage_id, training_id | `Stage.trainingIds` |
| Pathways | missing_pathway / missing_pathway_member | id, pathway_key / employee_id | `MissingPathway` |
| Pathways | gate_pass | employee_id, pathway_id, stage_key | `GatePass` |
| Papers | paper (SD) | id, paper_key, training_id, variant | `Versioned<PaperDoc>`, `PaperRef` |
| Papers | paper_version | paper_id, version | `PaperDoc` |
| Papers | paper_question | paper_version_id, question_key | `Question` |
| Assessments | assessment (SD) | id, shop_id, code | `Versioned<Assessment>` |
| Assessments | assessment_version | assessment_id, version, name | `Assessment` / `ADef` |
| Assessments | assessment_run | id, assessment_version_id | `Run` |
| Assessments | assessment_run_member, assessment_score, assessment_sitting | run_id + employee_id / test_index | `Run.employeeIds`, `Entry`, `Sitting` |
| Batches | batch | id, shop_id, training_id, status | `Batch` in store/evaluation.ts |
| Batches | batch_member (SD) | batch_id, employee_id | `Batch.employeeIds` and per-trainee maps |
| Batches | batch_test, batch_test_score | batch_id, test_key / employee_id | `BatchTest`, `TakenTest` |
| Batches | attempt, attempt_answer | id, employee_id / question_key | `Attempt`, `Answer` |
| Batches | result_approval_step | batch_id or run_id, seq | `ApprovalStep`, `RunStep` |
| Batches | result, result_reward | id, employee_id, training_id | `Result` |
| Approvals | approval_request | id, shop_id, kind, status | `Request` |
| Approvals | approval_part, approval_step, approval_comment | request_id | `Part`, `Step`, `Comment` |
| Stations | seat | id, shop_id, group_code, code, employee_id | `Seat` |
| Stations | employee_skill | employee_id, station_id, level | `State.skills` / `SkillRow` |
| Stations | alloc_event, level_event, placement | employee_id, station_id | `AllocEvent`, `LevelEvent`, `Placement` |
| Stations | station_lead, station_offline_staff, station_import | shop_id | `LeadRow`, `Parsed.offline`, `Check` |
| Inbox | notice, notice_recipient | id / notice_id, user_id | `Notice` |
| Inbox | activity | id, shop_id, verb | `Activity` |
