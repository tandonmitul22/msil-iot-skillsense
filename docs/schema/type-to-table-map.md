# Prototype type to table map

Chunk W1-A, 28 Dec 2026. Every exported type in `skillsense-prototype/src/store/*.ts`, `src/data/*.ts` and the store `State` shapes, mapped to a table and column.
"derived" = not stored; the backend computes it. "UI only" = browser state, not stored.
Base columns (`id`, `plant_id`, `created_at`, `updated_at`, `created_by`) are on every table and are not repeated.
A prototype `by` / `at` on a record it creates maps to `created_by` / `created_at`.
Inside JSONB columns the prototype's own shape is kept, with references by business code.

## data/org.ts

| Type.field | Table.column |
|---|---|
| `Plant.id` / `.name` / `.location` | `plant.code` / `.name` / `.location` |
| `Shop.id` / `.plantId` / `.group` / `.name` / `.vertical` / `.short` | `shop.code` / `.plant_id` / `.group_name` / `.name` / `.vertical` / `.short_name` |
| `Role.id` / `.name` / `.scope` | `role.code` / `.name` / `.scope` |
| `RoleScope` | CHECK on `role.scope` |
| `Person.id` / `.name` / `.title` | `app_user.login` / `.name` / `.title` |
| `Person.roleIds`, `Person.shopIds` | derived from `user_role` (`syncPerson`) |
| `Assignment.personId` / `.roleId` / `.shopId` | `user_role.user_id` / `.role_id` / `.shop_id` |
| `PEOPLE`, `STAFF`, `DIRECTORY` | `app_user` (sign-in is `password_hash` / `is_active`, not a separate list) |
| `Station.code` / `.name` / `.group` / `.line` / `.area` / `.wisRev` | `station.code` / `.name` / `.group_name` / `.line` / `.area` / `.wis_rev` |
| `Station.wis` | `station_wis_step` rows (`seq`, `step_text`, `kind`) |
| `Station.changed` | `station.changed_steps` |
| `Station.maru` / `.fourM` | `station.maru` / `.four_m` |
| `WisStep.text` / `.kind`, `WisKind` | `station_wis_step.step_text` / `.kind` (CHECK) |
| `Category.id` / `.name` / `.note` / `.headcount` / `.color` | `category.code` / `.name` / `.note` / `.headcount` / `.color` |
| `Outcome.id` / `.name` / `.kind` / `.order` / `.validityMonths` | `outcome.code` / `.name` / `.kind` / `.sort_order` / `.validity_months` |
| `Trigger.id` / `.name` / `.source`, `TriggerSource` | `trigger_event.code` / `.name` / `.source` (CHECK) |
| `Cap`, `CAPS`, `PERMISSIONS` | `role_permission.cap` (CHECK) per `role_id`; `CAPS` labels are UI constants |
| `Vertical`, `VERTICALS` | CHECK on `shop.vertical`, `pathway.vertical` |
| `AREAS`, `UNIQUE_GROUPS` | `pathway.area`, `pathway.unique_group` (free text; lists are UI constants) |
| `STATION_TYPES` | `pathway_version.station_type` (code text) |
| `Format`, `FORMATS` | CHECK on `training_version.format`, `catalogue_training.format` |
| `Skill`, `SKILLS` | CHECK on `paper_question.skill` |
| `Lang`, `LANGS` | CHECK on `paper_version.out_lang`, `paper_question.lang` |
| `LOCATIONS`, `CATEGORY_COLORS` | derived / UI constant |

## data/stationFiles.ts and store/stationData.ts

| Type.field | Table.column |
|---|---|
| `Row`, `Files` | not stored; raw template rows. File names go in `station_import.files` |
| `StationRow.code` / `.name` / `.line` / `.area` / `.maru` / `.fourM` | `station.code` / `.name` / `.line` / `.area` / `.maru` / `.four_m` |
| `Group` | CHECK `'A','B'` on `seat.group_code`, `alloc_event.group_code`, `placement.group_code` |
| `Maru` | CHECK on `station.maru` |
| `CoverKind` | `seat.code` when `seat.kind = 'cover'` (`surplus`, `reliever`, `absentee`) |
| `SeatRow.id` / `.group` / `.kind` / `.code` / `.staffId` | `seat.seat_key` / `.group_code` / `.kind` / `.code` / `.import_staff_no` |
| `SkillRow.staffId` / `.code` / `.level` / `.group` | `employee_skill.employee_id` (via `employee.emp_no`) / `.station_id` / `.level`; `group` not stored (it is the seat group of the file row) |
| `LeadRow.group` / `.role` / `.staffId` | `station_lead.group_code` / `.role` / `.staff_no` (+ `employee_id` when matched) |
| `Check.id` / `.text` | `station_import.checks` (JSONB array) |
| `Parsed.stations` / `.seats` / `.skills` | `station` / `seat` / `employee_skill` |
| `Parsed.leads` / `.roleLeads` | `station_lead` with `origin = 'deployment'` / `'role_master'` |
| `Parsed.offline` | `station_offline_staff.label` / `.staff_no` |

## store/core.ts

| Type.field | Table.column |
|---|---|
| `Session` (personId, shopId, ai) | UI only (JWT subject + chosen shop in the frontend) |
| `Toast` | UI only |
| `Activity.id` / `.at` / `.by` / `.verb` / `.what` / `.shopId` / `.to` | `activity.id` / `.created_at` / `.by_name` (+ `created_by`) / `.verb` / `.what` / `.shop_id` / `.link_to` |

## store/masters.ts and store/roster.ts

| Type.field | Table.column |
|---|---|
| `MasterKey`, `Lists` | the tables `role`, `category`, `outcome`, `trigger_event`, `station` |
| `MastersState.perms` | `role_permission` |
| roster `State.v`, `rosterTick` | UI only (re-render counter) |

## store/people.ts

| Type.field | Table.column |
|---|---|
| `Employee.id` / `.empId` / `.name` / `.shopId` / `.categoryId` / `.shift` | `employee.id` / `.emp_no` / `.name` / `.shop_id` / `.category_id` / `.shift` |
| `Employee.batchId` | `employee.intake_batch_id` |
| `Employee.source` / `.joined` | `employee.source` / `.joined_at` |
| `Employee.overrides` | `employee_override` rows (one per training) |
| `Override.status` / `.reason` / `.by` / `.at` | `employee_override.status` / `.reason` / `created_by` / `created_at` |
| `Employee.retrain[trainingId].reason` / `.at` / `.by` | `employee_retrain.reason` / `created_at` / `created_by` |
| `Employee.pathwayHold.from` / `.at` | `employee.pathway_hold_from` / `.pathway_hold_at` |
| `Employee.pending` | `employee.pending_request_id` |
| `Batch.id` / `.name` / `.shopId` / `.categoryId` / `.start` / `.shift` | `intake_batch.code` / `.name` / `.shop_id` / `.category_id` / `.start_on` / `.shift` |
| `State.lastSync` | derived (latest HR sync job run; W2-1 job log) |
| `State.pendingHr` | derived (HR rows not yet applied) |

## store/profile.ts

| Type.field | Table.column |
|---|---|
| `ProfileDetails.dob` / `.gender` / `.blood` / `.mobile` / `.emergency` / `.home` / `.languages` | `employee_profile.dob` / `.gender` / `.blood_group` / `.mobile` / `.emergency_contact` / `.home_address` / `.languages` |
| `ProfileDetails.supervisor` / `.line` / `.station` / `.contract` / `.skillLevel` | `employee_profile.supervisor_name` / `.line` / `.station_text` / `.contract` / `.skill_level_text` |
| `ProfileDetails.attendance` / `.kaizens` / `.safetyDays` | `employee_profile.attendance_pct` / `.kaizens` / `.safety_days` |
| `ProfileDetails.age` | derived from `dob` |
| `ProfileDetails.education`, `Education.*` | `employee_profile.education` (JSONB array of `{level, subject, place, year, score}`) |
| `ProfileDetails.history`, `HistoryItem.*` | `employee_history.happened_on` / `.kind` / `.title` / `.place` for HR events (join, move, role); cert, award and level lines are derived from `result`, `result_reward`, `level_event` |
| `usePhotos.photos` | `employee.photo_path` (file on the volume) |

## store/trainings.ts

| Type.field | Table.column |
|---|---|
| `Versioned<Training>` (the `docs` map) | `training` header + `training_version` (see versioned.ts below) |
| `Training.id` | `training.id`; the prototype id `shop:code` is `(training.shop_id, training.code)` |
| `Training.code` | `training.code` |
| `Training.name` / `.headId` / `.format` / `.hours` | `training_version.name` / `.head_id` / `.format` / `.hours` |
| `Training.subtopics` | `training_subtopic` rows |
| `Training.stations` | `training_version_station` rows |
| `Training.material` | `training_version.material_id` → `training_material` |
| `Training.paperType`, `PaperType` | `training_version.paper_type` (CHECK) |
| `Training.rules` | `training_version` rule columns (see `Rules`) |
| `Training.evaluatorRole` | `training_version.evaluator_role_id` |
| `Training.approverRoles` | `training_version.approver_role_codes` (JSONB, role codes in order) |
| `Training.flow` | `training.result_flow` (header, not versioned) |
| `Training.templates` (`TrainingTemplates`, `TemplateUse`) | `training.paper_workflow_id` (header, not versioned) |
| `Training.source` / `.sourceDetail` / `.locked` / `.closed` | `training_version.source` / `.source_detail` / `.locked` / `.closed` |
| `Training.categories` | `training_version_category` rows |
| `Training.spacing`, `DaySpacing`, `DayGapUnit` | `training_version.spacing` (JSONB) |
| `Training.minDays` / `.stationSpecific` / `.forAll` | `training_version.min_days` / `.station_specific` / `.for_all` |
| `Training.refresherFor` | `training_version.refresher_for_id` |
| `Source` | CHECK on `training_version.source` |
| `MainHead.id` / `.name` / `.stationBased` / `.system` / `.note` | `main_head.code` / `.name` / `.station_based` / `.is_system` / `.note` |
| `State.heads` (per shop) | `main_head.shop_id`, order in `main_head.seq` |
| `CritType`, `Criterion.type` / `.score` | `*.criterion_type` / `*.criterion_score` on `training_version` and `training_subtopic` |
| `SubTopic.id` / `.title` / `.criterion` | `training_subtopic.subtopic_key` / `.title` / `.criterion_type` + `.criterion_score` |
| `Rules.method`, `EvalMethod` | `training_version.eval_method` |
| `Rules.api`, `ApiConfig.*` | `training_version.api_config` (JSONB `{system, endpoint, scoreField, frequency, status, message}`). No secrets in it; API credentials go in a Kubernetes Secret |
| `Rules.testPlan` | `training_version.test_plan` |
| `Rules.criterion` | `training_version.criterion_type` / `.criterion_score` |
| `Rules.rewardIds` | `training_version_reward` rows |
| `Rules.freq`, `Frequency` | `training_version.freq` |
| `Rules.count` | `training_version.repeat_count` |
| `Rules.resultBasis`, `ResultBasis` | `training_version.result_basis` |
| `Rules.refresher`, `Period.n` / `.unit`, `PeriodUnit` | `training_version.refresher_n` / `.refresher_unit` |
| `Rules.refresherPaper` | `training_version.refresher_paper` |
| `Rules.expiry` | `training_version.expiry_n` / `.expiry_unit` |
| `Rules.expiryPlan`, `ExpiryPlan`, `DeskillWhen` | `training_version.expiry_plan` (JSONB) |
| `Rules.retrigger`, `Retrigger.*` | `training_version.retrigger` (JSONB `{newStation, lineChange, returnAfter, awayDays}`) |
| `Due`, `SignRule`, `StepWhen`, `FlowStep.*`, `FailRule.*`, `ResultFlow.*` | inside `training.result_flow` (JSONB); copied into `result_approval_step` rows when a batch goes for approval |
| `MaterialVersion.v` / `.file` / `.slides` / `.at` / `.by` / `.note` | `training_material.material_version` / `.file_path` / `.slides` / `created_at` / `created_by` / `.note` |
| `Material.older` | the other `training_material` rows of the same training |
| `LogEntry.at` / `.by` / `.action` / `.note` | `training_log.created_at` / `created_by` / `.action` / `.note` |
| `State.logs` | `training_log` |
| `State.dismissed` | `training_suggestion_dismissal.shop_id` / `.suggestion_key` |
| `StandardEntry.code` / `.name` / `.format` / `.hours` / `.subtopics`, `STANDARD` | `catalogue_training.code` / `.name` / `.format` / `.hours` / `.subtopics` |
| `ChangeKind` | `approval_part.change_kind` |
| `Suggestion` (Training + sugId, reason) | derived |
| `GroupName` | derived |

## store/versioned.ts

| Type.field | Table.column (same on training, pathway, paper, workflow, assessment) |
|---|---|
| `Versioned.live` | `<doc>.live_version_id` → `<doc>_version` row and its children |
| `Versioned.version` / `.minor` | `<doc>.version` / `.minor` |
| `Versioned.draft` | `<doc>.draft` (JSONB, prototype shape) |
| `Versioned.requestId` | `<doc>.request_id` |
| `Versioned.sentBack.by` / `.at` / `.note` | `<doc>.sent_back_by` / `.sent_back_at` / `.sent_back_note` |
| `Versioned.history` | all `<doc>_version` rows, newest first |
| `VersionEntry.v` / `.minor` / `.at` / `.by` / `.note` / `.kind` / `.requestId` | `<doc>_version.version` / `.minor` / `created_at` / `created_by` / `.note` / `.kind` / `.request_id` |
| `VersionEntry.snapshot` | the `<doc>_version` row and its children |
| `EntryKind` | CHECK on `<doc>_version.kind` |
| `DocState` | derived (`docState`: request_id, draft, sent_back_at, live_version_id) |

## store/pathways.ts

| Type.field | Table.column |
|---|---|
| `Scope.categoryId` / `.vertical` / `.plantId` / `.shopGroup` / `.shopId` / `.area` / `.uniqueGroup` / `.uniqueName` | `pathway.category_id` / `.vertical` / `plant_id` / `.shop_group` / `.shop_id` / `.area` / `.unique_group` / `.unique_name` |
| pathway key (`pathwayKey(scope)`) | `pathway.pathway_key` |
| `PathwayDoc.scope` | `pathway` scope columns (a draft scope lives in `pathway.draft` until approved) |
| `PathwayDoc.items` | `pathway_item` rows of the version |
| `PathwayDoc.journey` | `pathway_version` + `pathway_stage` rows |
| `Lane`, `Req` | CHECK on `pathway_item.lane` / `.req` |
| `PathwayItem.trainingId` / `.lane` / `.req` / `.condition` / `.weightage` | `pathway_item.training_id` / `.lane` / `.req` / `.condition_text` / `.weightage` |
| `PathwayItem.durationUnit` / `.days` / `.startDay` / `.order` / `.assignees` | `pathway_item.duration_unit` / `.days` / `.start_day` / `.seq` / `.assignees` (JSONB user logins) |
| `EvalMode`, `Evaluator.*` | `pathway_stage.evaluators` (JSONB `[{id, roleId, mode}]`) |
| `Section.*` | `pathway_stage.sections` (JSONB `[{id, name, roleId}]`) |
| `StageType` | CHECK on `pathway_stage.type` |
| `Deskill` | CHECK on `pathway_stage.on_refresher_fail` |
| `Stage.id` / `.name` / `.type` | `pathway_stage.stage_key` / `.name` / `.type` |
| `Stage.conductedBy` / `.decidedBy` / `.paperBy` / `.escalateTo` | `pathway_stage.conducted_by_role_id` / `.decided_by_role_id` / `.paper_by_role_id` / `.escalate_to_role_id` |
| `Stage.sections` / `.evaluators` | `pathway_stage.sections` / `.evaluators` |
| `Stage.trainingIds` | `pathway_stage_training` rows (`seq` = order) |
| `Stage.minDays` / `.attempts` / `.onFail` / `.decisions` | `pathway_stage.min_days` / `.attempts` / `.on_fail` / `.decisions` |
| `Stage.needsPrevious` / `.inOrder` / `.retriggers` / `.onRefresherFail` / `.batchWorkflow` | `pathway_stage.needs_previous` / `.in_order` / `.retriggers` (trigger codes) / `.on_refresher_fail` / `.batch_workflow_id` |
| stage order in `Journey.stages` | `pathway_stage.seq` |
| `Journey.startTrigger` / `.stationType` / `.resultsWorkflow` | `pathway_version.start_trigger_id` / `.station_type` / `.results_workflow_id` |
| `ViewItem`, `StageSpan`, `OrderClash`, `PathwayIssue`, `PathwaySummary` | derived |

## store/pathwayGroups.ts and store/pathwayDelete.ts

| Type.field | Table.column |
|---|---|
| `PathwayGroup.id` / `.name` / `.color` | `pathway_group.id` / `.name` / `.color` |
| `State.groups` (per shop) | `pathway_group.shop_id`, order in `.seq` |
| `State.placed` (pathway key → group) | `pathway.pathway_group_id` |
| `MissingPathway.id` / `.key` / `.shopId` / `.categoryId` / `.name` / `.at` / `.by` / `.inTraining` | `missing_pathway.id` / `.pathway_key` / `.shop_id` / `.category_id` / `.name` / `created_at` / `created_by` / `.in_training` |
| `MissingPathway.empIds` | `missing_pathway_member` rows (`assigned_at` set when `assign` gives them a pathway) |
| pathwayDelete `State.asked` (key → request id) | `pathway.delete_request_id` |

## store/gates.ts

| Type.field | Table.column |
|---|---|
| `GatePass.empId` / `.stageId` / `.by` / `.at` / `.note` | `gate_pass.employee_id` / `.stage_key` (+ `.pathway_id`) / `created_by` / `created_at` / `.note` |

## store/workflows.ts

| Type.field | Table.column |
|---|---|
| `Versioned<Workflow>` (the `docs` map, key e.g. `pathway@PA-AS1`, `w-content`) | `workflow.workflow_key` + `workflow_version` |
| `MraWorkflow.type` | not stored (always `mra`) |
| `MraWorkflow.name` / `.use` / `.steps` / `.shopId` | `workflow_version.name` / `.use` / `.steps` / `workflow.shop_id` |
| `MraWorkflow.defaultFor` / `.backTo` / `.due` / `.skipSelf` | `workflow_version.default_for` / `.back_to` / `.due` / `.skip_self` |
| `FlowUse`, `MraUse` | CHECK on `workflow.use`, `workflow_version.use` |
| `MraAction`, `MraStep.*`, `Together.*`, `Due.*` | inside `workflow_version.steps` (JSONB); copied into `approval_step` rows when a request is sent |
| `Setup.done` / `.on` | `workflow_setup.done` / `.enabled` (JSONB `{use: bool}`) |
| `WorkflowSummary` | derived |

## store/refreshers.ts

| Type.field | Table.column |
|---|---|
| `State.flows` (per shop) | `refresher_flow.shop_id` |
| `RefresherFlow.check.roleId` / `.people` / `.before` / `.wait` | `refresher_flow.check_role_id` / `.check_people` / `.check_before_n` + `_unit` / `.check_wait_n` + `_unit` |
| `RefresherFlow.batch.roleId` / `.people` / `.wait` | `refresher_flow.batch_role_id` / `.batch_people` / `.batch_wait_n` + `_unit` |
| `Lead.n` / `.unit`, `LeadUnit` | the `_n` / `_unit` column pairs (CHECK) |
| `RefresherTask.id` / `.shopId` / `.step` / `.trainingId` / `.groupKey` / `.name` / `.due` | `refresher_task.id` / `.shop_id` / `.step` / `.training_id` / `.group_key` / `.name` / `.due_on` |
| `RefresherTask.at` / `.autoOn` / `.people` / `.status` / `.closedOn` / `.made` / `.ask` | `refresher_task.notified_on` / `.auto_on` / `.people` / `.status` / `.closed_on` / `.made_ref` / `.ask_role_id` |

## store/content.ts

| Type.field | Table.column |
|---|---|
| `PaperDoc.questions` | `paper_question` rows of the version |
| `PaperDoc.groups`, `QGroup.*` | `paper_version.groups` (JSONB; groups unused since 23 Dec) |
| `PaperDoc.overallPass` | `paper_version.overall_pass` |
| `PaperDoc.settings`, `Settings.attempt` / `.shuffle` / `.outLang` | `paper_version.attempt_mode` / `.shuffle` / `.out_lang` |
| `PaperDoc.checklist`, `Checklist.station` / `.wisRev` / `.steps` | `paper_version.checklist` (JSONB `{station, wisRev, steps}`) |
| `PaperDoc.copiedFrom` | `paper_version.copied_from` (paper key) |
| `PaperDoc.draw`, `Draw.on` / `.perTopic` | `paper_version.draw` (JSONB) |
| `Question.id` / `.type` / `.input` / `.text` / `.lang` / `.opText` | `paper_question.question_key` / `.q_type` / `.input_kind` / `.question_text` / `.lang` / `.op_text` |
| `Question.image` / `.audio` | `paper_question.image_path` / `.audio_path` (files on the volume) |
| `Question.options` / `.correct` / `.okng` / `.key` | `paper_question.options` / `.correct` / `.okng` / `.answer_key` |
| `Question.written` / `.voice` / `.voiceEval` / `.evidence` / `.marks` / `.mandatory` | `paper_question.written` / `.voice` / `.voice_eval` / `.evidence` / `.marks` / `.mandatory` |
| `Question.skill` / `.subtopic` / `.group` / `.ai` / `.tr` | `paper_question.skill` / `.subtopic` / `.group_key` / `.ai_source` / `.translations` |
| question order in `questions[]` | `paper_question.seq` |
| `QInput` | CHECK on `paper_question.input_kind` |
| `TestSection`, `GroupScore`, `TestScore`, `CheckKey`, `PaperKind`, `PaperIssue` | derived |

## store/papers.ts

| Type.field | Table.column |
|---|---|
| `Versioned<PaperDoc>` (the `docs` map) | `paper` header + `paper_version` |
| paper key (`paperKey(ref)`) | `paper.paper_key` |
| `PaperRef.pathwayKey` (holds the shop id) / `.trainingCode` / `.station` / `.variant` | `paper.shop_id` / `.training_id` (or `.assessment_id`) / `.station_id` / `.variant` |
| `Variant` | CHECK on `paper.variant` |
| `PaperStatus`, `PaperRow`, `AssessmentPaperRow` | derived |

## store/ai.ts

| Type.field | Table.column |
|---|---|
| `Slide.n` / `.title` / `.bullets` / `.kind` | inside `training_material.slides` (JSONB array) |
| `QType` | CHECK on `paper_question.q_type` |
| `Draft`, `Suggestion` (AI question drafts) | not stored (first release ships without AI); an accepted draft becomes a `Question` in `paper.draft` |
| `ChecklistStep.id` / `.title` / `.keyPoint` / `.check` / `.kind` | inside `paper_version.checklist.steps` (JSONB) |

## store/assessments.ts and lib/assessmentMath.ts

| Type.field | Table.column |
|---|---|
| `Versioned<Assessment>` (the `docs` map) | `assessment` header + `assessment_version` |
| `Assessment.id` / `.code` / `.shopId` | `assessment.id` / `.code` / `.shop_id` |
| `Assessment.name` / `.freq` | `assessment_version.name` / `.freq` |
| `Assessment.categoryIds` | `assessment_version_category` rows |
| `Assessment.points`, `Point.id` / `.subId` / `.title` / `.marks` | `assessment_version.points` (JSONB) |
| `Assessment.evaluatorRole` / `.approverRoles` / `.rewardIds` | `assessment_version.evaluator_role_id` / `.approver_role_codes` / `.reward_codes` |
| `Assessment.stationSpecific` / `.stations` | `assessment_version.station_specific` / `.station_codes` |
| `ADef.subtopics`, `ASub.*` | `assessment_version.subtopics` (JSONB) |
| `ADef.groups`, `AGroup.*` | `assessment_version.groups` (JSONB) |
| `ADef.overallPass` / `.basis` / `.mode` / `.count` | `assessment_version.overall_pass` / `.basis` / `.mode` / `.test_count` |
| `PassBasis`, `AMode` | CHECK on `assessment_version.basis` / `.mode` |
| `Run.id` / `.name` / `.shopId` / `.evaluatorId` | `assessment_run.id` / `.name` / `.shop_id` / `.evaluator_id` |
| `Run.employeeIds` | `assessment_run_member` rows |
| `Run.def` / `.version` | `assessment_run.assessment_version_id` |
| `Run.dates` / `.closed` / `.done` / `.final` | `assessment_run.test_dates` / `.closed_count` / `.is_done` / `.is_final` |
| `Run.scores[empId][test]`, `Entry.subs` / `.answers` / `.absent` | `assessment_score.employee_id` / `.test_index` / `.subs` / `.answers` / `.absent` |
| `Run.sittings[test]`, `Sitting.share` / `.status` / `.limitMin` / `.openedAt` / `.paper` | `assessment_sitting.test_index` / `.share_mode` / `.status` / `.limit_min` / `.opened_at` / `.paper_version_id` |
| `Sitting.attempts` | `attempt` rows with `sitting_id` |
| `Run.approvals`, `RunStep.roleId` / `.status` / `.byId` / `.at` | `result_approval_step` rows with `run_id`: `.role_id` / `.status` / `.acted_by` / `.acted_at` |
| `Subs` | JSONB `{subtopicId: pct}` or NULL (absent) |
| `Meets`, `GroupScore`, `SittingScore`, `Verdict`, `Final`, `OkNgQ`, `SheetQ` | derived (`assessmentMath`) |
| points copied into a run (`startRun(..., points)`) | derived from `assessment_version.points` of the run's version |

## store/evaluation.ts

| Type.field | Table.column |
|---|---|
| `Batch.id` / `.name` / `.shopId` / `.trainingId` / `.kind` | `batch.id` / `.name` / `.shop_id` / `.training_id` / `.kind` |
| `Batch.categoryIds` | `batch_category` rows |
| `Batch.employeeIds` | `batch_member` rows (not deleted) |
| `Batch.date` / `.days` / `.shift` / `.venue` / `.evaluatorId` / `.status` | `batch.start_on` / `.days` / `.shift` / `.venue` / `.evaluator_id` / `.status` |
| `BatchStatus` | CHECK on `batch.status` |
| `Batch.delivered` / `.plan` / `.offsets` | `batch.delivered` / `.plan` / `.day_offsets` |
| `Batch.share`, `ShareMode` | `batch.share_mode` (current test) and `batch_test.share_mode` (held test) |
| `Batch.limit.min` | `batch.limit_min` |
| `Batch.attempts` / `.preAttempts` | `attempt` rows with `batch_id`, `phase = 'post'` / `'pre'` |
| `Batch.earlier[empId]` | earlier `attempt` rows with `superseded_at` set |
| `Batch.manual[empId]` (-1 = absent) | `batch_member.manual_pct` / `.manual_absent` |
| `Batch.manualSubs[empId]` | `batch_member.manual_subs` |
| `Batch.stationOf[empId]` | `batch_member.station_id` |
| `Batch.checks[empId]` / `.preChecks[empId]` | `batch_member.checks` / `.pre_checks` |
| `Batch.manualPre[empId]` (-1 = absent) | `batch_member.manual_pre_pct` / `.manual_pre_absent` |
| `Batch.focus` / `.retestScope` / `.retrainRound` | `batch.focus` / `.retest_scope` / `.retrain_round` |
| `Batch.retestOnly[empId]` | `batch_member.retest_topics` |
| `Batch.hold.requestId` / `.status` / `.note` | `batch.hold_request_id` / `.hold_status` / `.hold_note` |
| `Batch.checkNotes[empId]` | `batch_member.check_note` |
| `Batch.approvals` | `result_approval_step` rows with `batch_id` |
| `Batch.secondTest` | `batch.second_test` |
| `Batch.history[].at` / `.by` / `.what` | `batch_event.created_at` / `created_by` / `.what` |
| `Batch.moved[].empIds` / `.to` / `.at` | `batch_member.moved_to_batch_id` / `.moved_at` on each moved member |
| `Batch.from` | `batch.from_batch_id` |
| `Batch.paper.key` / `.version` / `.doc` | `batch.paper_version_id` (an immutable version, so no copy is needed) |
| `Batch.decisions[empId].choice` / `.roleId` / `.by` / `.at` | `batch_member.decision_choice` / `.decision_role_id` / `.decision_by` / `.decision_at` |
| `Batch.tests`, `BatchTest.id` / `.name` / `.topics` / `.day` | `batch_test.test_key` / `.name` / `.topics` / `.day_no`, order in `.seq` |
| `Batch.taken`, `TakenTest.testId` / `.at` / `.mode` / `.limitMin` | the same `batch_test` row: `.held_at` / `.share_mode` / `.limit_min` (`name`, `topics` are already there) |
| `TakenTest.scores[empId].pct` / `.subs` / `.absent` / `.edited` | `batch_test_score.pct` / `.subs` / `.absent` / `.edited` |
| `Batch.finalBy`, `FinalBy` | `batch.final_by` |
| `Batch.edited` | `batch_member.score_edited` |
| `Batch.createdAt` | `batch.created_at` |
| `Answer.choice` / `.okng` / `.text` / `.marks` / `.override` | `attempt_answer.choice` / `.okng` / `.answer_text` / `.marks` / `.override` (key `question_key`) |
| `Attempt.status` / `.answers` / `.at` / `.startedAt` / `.seeded` | `attempt.status` / `attempt_answer` rows / `.submitted_at` / `.started_at` / `.seeded` |
| `ApprovalStep.roleId` / `.status` / `.byId` / `.at` / `.note` | `result_approval_step.role_id` / `.status` / `.acted_by` / `.acted_at` / `.note` |
| `ApprovalStep.forId` / `.forIds` | `result_approval_step.for_people` (JSONB user logins) |
| `ApprovalStep.need` / `.signed` / `.with` / `.signedRoles` | `result_approval_step.need` / `.signed` / `.with_roles` / `.signed_roles` |
| `ApprovalStep.due` / `.dueAt` / `.late` | `result_approval_step.due` / `.due_at` / `.late` |
| `Result.id` / `.empId` / `.shopId` / `.trainingId` / `.batchId` | `result.id` / `.employee_id` / `.shop_id` / `.training_id` / `.batch_id` |
| `Result.date` / `.kind` / `.pct` / `.pass` / `.pre` / `.subs` / `.attempts` | `result.result_on` / `.kind` / `.pct` / `.passed` / `.pre_pct` / `.subs` / `.attempts` |
| `Result.rewardIds` | `result_reward` rows |
| `Result.decision` / `.retrain` | `result.decision` / `.retrain` (JSONB `{round, focus}`) |
| `NewBatch` | API input only (create batch) |
| `OkNgPoint`, `Miss`, `Score`, `RetrainDue`, `Series`, `Standing`, `Eligible`, `GateGroup`, `TrainingState`, `RefresherDue` | derived |

## store/approvals.ts

| Type.field | Table.column |
|---|---|
| `Request.id` / `.kind` / `.shopId` / `.title` / `.version` / `.link` | `approval_request.id` / `.kind` / `.shop_id` / `.title` / `.version_label` / `.link` |
| `Request.parts` | `approval_part` rows |
| `Request.submittedBy` / `.submittedAt` / `.note` / `.diff` / `.status` / `.inform` | `approval_request.submitted_by` / `.submitted_at` / `.note` / `.diff` / `.status` / `.inform_roles` |
| `Request.steps` | `approval_step` rows (order in `.seq`) |
| `Request.comments` | `approval_comment` rows |
| `ApprovalKind`, `RequestStatus` | CHECK on `approval_request.kind` / `.status` (and `approval_part.kind`) |
| `DiffRow.kind` / `.label` / `.before` / `.after` / `.section` | inside `approval_request.diff` (JSONB array) |
| `Part.kind` / `.id` / `.label` / `.version` / `.change` | `approval_part.kind` / `.doc_key` / `.label` / `.version_label` / `.change_kind` |
| `StepDef.roleId` / `.action` / `.people` / `.all` / `.n` / `.name` | `approval_step.role_id` / `.action` / `.people` / `.sign_all` / `.sign_n` / `.name` |
| `StepDef.skipSelf` / `.onlyIf` / `.due` / `.backTo` / `.with` | `approval_step.skip_self` / `.only_if` / `.due` / `.back_to` / `.with_roles` |
| `Step.status` / `.byId` / `.at` / `.note` / `.signed` / `.signedRoles` / `.dueAt` / `.escalated` | `approval_step.status` / `.acted_by` / `.acted_at` / `.note` / `.signed` / `.signed_roles` / `.due_at` / `.escalated` |
| `StepStatus` | CHECK on `approval_step.status` |
| `Comment.id` / `.by` / `.at` / `.text` | `approval_comment.id` / `created_by` / `created_at` / `.body` |
| `DEFAULT_CHAINS` | seed only (demo requests) |

## store/notices.ts

| Type.field | Table.column |
|---|---|
| `Notice.id` / `.shopId` / `.kind` / `.title` / `.sub` / `.to` / `.at` / `.by` / `.key` | `notice.id` / `.shop_id` / `.kind` / `.title` / `.sub` / `.link_to` / `created_at` / `.sent_by` / `.paper_key` |
| `Notice.people` | `notice_recipient` rows |
| `Notice.read` | `notice_recipient.read_at` (set = read) |
| paper request closing when the paper is live | `notice.closed_at` |

## store/stations.ts

| Type.field | Table.column |
|---|---|
| `Seat` (SeatRow + empId) | `seat`; `empId` → `seat.employee_id` |
| `State.skills[empId][code]` | `employee_skill.employee_id` / `.station_id` / `.level` |
| `AllocEvent.id` / `.at` / `.by` / `.empId` / `.seatId` / `.code` / `.group` / `.how` | `alloc_event.id` / `created_at` / `created_by` / `.employee_id` / `.seat_id` / `.code` / `.group_code` / `.how` |
| `LevelEvent.id` / `.at` / `.by` / `.empId` / `.code` / `.from` / `.to` / `.source` / `.ref` / `.note` | `level_event.id` / `created_at` / `created_by` / `.employee_id` / `.station_id` / `.from_level` / `.to_level` / `.source` / `.ref` / `.note` |
| `Placement.id` / `.empId` / `.code` / `.group` / `.mentorId` / `.startedAt` | `placement.id` / `.employee_id` / `.station_id` / `.group_code` / `.mentor_id` / `.started_at` |
| `Placement.batchId` / `.status` / `.endedAt` / `.note` | `placement.batch_id` / `.status` / `.ended_at` / `.note` |
| `State.checks` / `.confirmed` / `.imported` | latest `station_import` row: `.checks` / `.confirmed`; `imported` = a row exists for the shop |
| `State.leads` / `.roleLeads` / `.offline` | `station_lead` (by `origin`) / `station_offline_staff` |
| `State.pendingArea`, `AreaPending.upsert` / `.retire` | `approval_part.payload` of a request with `kind = 'area'` |
| `State.pendingLevel[...].reason` | `approval_part.payload` of a request with `kind = 'level'` |
| `Ctx`, `Mentor`, `Verdict`, `Fill`, `Left`, `Proposal`, `SeatRowInfo`, `Gap` | derived |
| `COVER_MIN`, `AREA_GATE`, `FLOOR_CATEGORIES` | constants in the backend |
