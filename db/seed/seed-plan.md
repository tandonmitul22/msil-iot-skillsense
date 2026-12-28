# Seed plan: template file and column to table and column

Chunk W1-A, 28 Dec 2026. Headers read with openpyxl 3.1.5 from `D:\Skillsense\templates\*.xlsx`
(the copies in `D:\Skillsense\templates\templates\` have the same names and sizes; the lock file `~$deployment_master_template.xlsx` is skipped).
"not stored" = the prototype does not use the column; the seed reads past it.
Every row written also gets `plant_id` of the target plant and `created_by = NULL`.

## Lookups the seed needs (config.yaml, W2)

| Key | Example | Why |
|---|---|---|
| Department → shop code | `AS3` → `PA-AS1` | The files say `AS3`; the prototype loads them into Plant A Assembly Shop 1. Needs confirming. |
| Applicable workforce → category codes | `Operators` → `RA`, `FTE`; `Supervisors & above` → `SUP` | `training_version_category` |
| Training type → start trigger | `New joinee` → `join`; `Department change` → `shop`; `Refresher` → refresher training | pathway placement |

## 1. area_master_template.xlsx, sheet "Area Master"

Row 1 is a note ("Production volume per group per ..." = 375): not stored. Header is row 3; data from row 4.
One `station` per distinct Station code (the same station appears once per group).

| Column | Table.column | Notes |
|---|---|---|
| Department | `station.shop_id` | via the department → shop map |
| Online/Offline | not stored | |
| Sub-Category | not stored | |
| Group | not stored on `station` | seats come from the deployment master |
| Line | `station.line` | |
| Area | `station.area` | |
| Station | `station.code` | business key, match by code |
| Station Description | `station.name` | |
| Maru A/AR | `station.maru` | `''`, `A` or `A/AR` |
| Special checkpoint (4M) | `station.four_m` | |
| (derived) | `station_wis_step` | the standard steps from `wisFor()` in `data/org.ts`; a 4M step only when it says more than the description |
| (derived) | `station.group_name = 'Assembly'`, `station.wis_rev = 1` | as the prototype seed |

## 2. deployment_master_template.xlsx, sheet "Deployment Master"

Header row 1; data from row 2. The Station column holds station codes plus special rows.

| Column | Table.column | Notes |
|---|---|---|
| Department | `seat.shop_id` | |
| Online/Offline, Sub-Category | not stored | |
| Group | `seat.group_code` (`A` / `B`) | also `station_lead.group_code` |
| Line, Area, Station Description, Maru A/AR, Special checkpoint (4M) | not stored | already on `station`; a mismatch with the area master becomes a `station_import.checks` entry |
| Station = a station code | `seat` with `kind='station'`, `code`, `station_id`, `seat_key = '<group>-<code>'` | |
| Station = `Surplus` / `RELIEVER` / `ABSENTEEISM` | `seat` with `kind='cover'`, `code` = `surplus` / `reliever` / `absentee`, `seat_key = '<group>-<code>'`, `station_id` NULL | |
| Station = `Shift Incharge` / `Line Incharge` / `Supervisor` | `station_lead` with `origin='deployment'`, `role` | not a seat |
| Station = `DPM` / `No2` / `Attrition` | `station_offline_staff.label`, `.staff_no` | not a seat |
| Employee ID | `seat.import_staff_no`; `seat.employee_id` = `employee` with that `emp_no` | creates the employee when missing: `category_id` = `RA`, `shift` = the group, `source` = `HR`, name placeholder from `nameFor()` |
| Station code not in the area master | `station_import.checks` | prototype check `dep-st-<code>` |

## 3. skill_matrix_template.xlsx, sheet "Skill Matrix"

Header row 1; data from row 2.

| Column | Table.column | Notes |
|---|---|---|
| staff_id | `employee_skill.employee_id` (via `employee.emp_no`) | creates the employee when missing, as above |
| station_name | `employee_skill.station_id` (via `station.code`) | match by code |
| current_level | `employee_skill.level` (0 to 4), `source = 'import'` | |
| current_level = 3 or 4 | also one `level_event` (`from_level = 0`, `to_level`, `source = 'import'`) | the prototype keeps events for levels 3 and 4 only |
| shop_name | check only (must match the target shop) | |
| online_offline, sub_category, group_name, line_name, area_name, description, maru_a_ar | not stored | already on `station` / `seat` |

## 4. role_master_template.xlsx

### Sheet "Supervisor master" (header row 1)

| Column | Table.column |
|---|---|
| Online/Offline, Sub-category, Line, Area | not stored |
| Group | `station_lead.group_code` |
| Supervisor Staff ID | `station_lead.staff_no`, `role = 'Supervisor'`, `origin = 'role_master'` |

### Sheet "Incharge master" (row 1 is a note; header row 2)

| Column | Table.column | Notes |
|---|---|---|
| Groups | `station_lead.group_code` | |
| Group Shift Incharge | `station_lead.staff_no`, `role = 'Shift incharge'`, `origin = 'role_master'` | one row per staff ID and group |
| Lines | not stored | |
| Line Incharge | `station_lead.staff_no`, `role = 'Line incharge'`, `origin = 'role_master'`; also `app_user` (`login = lic-<staff_id>`) and `user_role` (`lic`, the shop) | the prototype makes line incharges sign-in users |
| Shop Safety Incharge, Shop Quality Incharge | not stored | the prototype ignores them; open question whether they become `user_role` `safety` / `qic` |
| Deployment and role master name different people | `station_import.checks` | prototype check `lead-<role>-<group>` |

## 5. classroom_template.xlsx

### Sheet "Classroom training master" (header row 1)

One `training` + `training_version` (version 1, `kind = 'direct'`) per Control Number, and one `paper` + `paper_version` for it.

| Column | Table.column | Notes |
|---|---|---|
| Control Number | `training.code`; `paper.paper_key = '<shop>#<code>##first'` (`'#refresher'` when Training type = Refresher) | |
| Training topic | `training_version.name` | |
| Training type | start trigger of the pathway item (lookup), `paper.variant` | `New joinee`, `Refresher`, `Department change` |
| Topic sequence (day) | `pathway_item.start_day` when demo pathways are seeded | |
| Planned months, Planned year | not stored | the schedule is per batch; open question |
| Applicable workforce | `training_version_category` (lookup) | |
| Training test name | `paper_version.note` | |
| Revision no. | `paper.version` and `paper_version.version` | |
| Document classification | not stored | always "Internal" in the file |
| Test Paper Description | `paper_question.marks` when it reads "N marks per question" | e.g. "10 marks per question" → 10 |
| Evaluation | `training_version.test_plan`: `Post` → `post`, `Pre+Post` → `prepost` | |
| Filled by | `paper_version.attempt_mode`: `Trainee` → `Written`, otherwise `Trainer` | |
| Passing threshold | `training_version.criterion_score`, `paper_version.overall_pass` | the file says `1`; unclear whether 1 = 100 %, 1 mark, or a placeholder. The prototype leaves it unset. Open question |
| (defaults) | `head_id` = `common`, `format` = `Classroom`, `paper_type` = `classroom`, `eval_method` = `Assessment`, `source` = `Shop` | as `makeTraining()` |

### Sheet "Classroom tests master" (header row 1; columns K and L are empty)

| Column | Table.column | Notes |
|---|---|---|
| Control No. | `paper_question.paper_version_id` (via the paper of that training code) | |
| Test Paper type | not stored | filled by a formula in the file |
| Sequence | `paper_question.seq`; `question_key = 'q<seq>'` | |
| Type | `paper_question.q_type`: `Multiple Choice` → `single`, `Subjective` → `subjective` | |
| Question | `paper_question.question_text`, `op_text` | `lang` = `Hindi` when the text is Devanagari, else `Hinglish` |
| Answer Option1 .. Answer Option4 | `paper_question.options` (JSONB array, empty cells dropped) | |
| Correct option | `paper_question.correct = {n - 1}` | the file is 1-based, the schema 0-based like the prototype |

## 6. L4TestMaster_template.xlsx

### Sheet "Area test master" (header row 1)

One `training` per Control Number (`AS3-TRN-021` in the file), `head_id` = `additional`, `paper_type` = `l4`, plus its `paper` and `paper_version`.

| Column | Table.column | Notes |
|---|---|---|
| Department | `training.shop_id` | via the department map |
| Online/Offline, Sub-Category, Line, Area | not stored | |
| Group | not stored | the file repeats the row per group |
| Control Number | `training.code`, `paper.paper_key` | |
| Training test name | `training_version.name` | the prototype names it "L4 multiskilling area test" |
| Revision no. | `paper_version.version` | |
| Document classification | not stored | |
| Test Paper Description | `paper_question.marks` ("5 marks per question" → 5) | |
| Passing threshold | `criterion_type = 'None'` until the shop sets it | same open question as the classroom file |

### Sheet "Questions"

Same columns and mapping as "Classroom tests master".

## 7. Expected row counts (validation gate)

The seed report lists, per file: rows read, rows skipped (empty, note rows), and rows written per table.
The gate passes when rows read = rows written + rows skipped for each sheet, and every skipped row has a reason.
