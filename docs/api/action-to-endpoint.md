# Store action to endpoint map (W1-B)

Date: 28 Dec 2026. Contract: `D:\Skillsense\skillsense\docs\api\openapi.yaml` (OpenAPI 3.1, base `/api/v1`).
Source: every zustand store in `D:\Skillsense\skillsense-prototype\src\store` (read only) and the exported
functions that change store state, plus the screens in `src\screens` and `src\app` that call them.

How to read the tables
- Every path below is relative to `/api/v1`. `{plant_id}` is the plant from the token.
- Kind: **API** = the screen calls this endpoint. **Side effect** = the server does it inside the named
  endpoint; the frontend never calls it alone. **Job** = a server background job (Kubernetes CronJob or
  in-process scheduler); the prototype ran it when a screen opened, the endpoint is the manual trigger.
  **UI only** = browser state, no server data. **Demo only** = prototype tool, dropped from the real app.
  **Seed** = demo seed data, moves to `db/seed` (W1-A).
- Generic setters (`update(id, fn)`, `set(key, fn)`, `edit(id, fn)`) are split into one row per call site
  intent, because a function argument cannot cross HTTP. Each row maps to one endpoint.
- Names follow `D:\Skillsense\skillsense\docs\schema\entity-names.md`. Where it has no entity yet,
  the prototype type name in snake_case is used and marked (n) in the Notes column.

Counts: 22 files in `src/store` read; 172 action rows (138 API, 21 side effect, 5 job, 3 UI only,
2 demo only, 3 seed); 0 unmapped. All 232 operations in the spec (208 + 24 admin) are named in this file or in `exam-flow.md`.

## core.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useSession.setPerson(id)` | API | `POST /auth/login` | Prototype persona switch becomes a real sign in. Trainee tablets use `POST /auth/employee-otps` then `POST /auth/employee-login`. Token renewal `POST /auth/refresh`, sign out `POST /auth/logout`. |
| `useSession.setShop(id)` | API | `PATCH /me` | Saves `preferences.current_shop_id`. The server never trusts it for access; each call names `shop_id`. |
| `useSession.setAi(on)` | API | `PATCH /me` | Saves `preferences.ai_enabled`. `features.ai` is false in release 1, so it has no effect yet. |
| `useToasts.push(t)` | UI only | none | Toast text comes from API results and problem `detail`. |
| `useToasts.dismiss(id)` | UI only | none | |
| `useActivity.log(a)` / `logActivity(a)` | Side effect | `GET /plants/{plant_id}/activity` | Every write that the prototype logged writes an `activity` row on the server. The masters screen calls of `logActivity` (category add and delete) are covered by `POST /plants/{plant_id}/categories` and `DELETE /plants/{plant_id}/categories/{category_id}`. |

## approvals.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useApprovals.submit(r)` | Side effect | `GET /plants/{plant_id}/submission-previews` | Requests are created only by the submit endpoints (trainings, pathways, papers, assessments, pathway delete, batch start, new employee, level and station change). The preview shows parts, diff and steps before sending. |
| `useApprovals.approve(id, note)` | API | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | The last step runs the part handlers (`onApproved`) on the server. |
| `useApprovals.sendBack(id, note)` | API | `POST /plants/{plant_id}/approval-requests/{request_id}/send-back` | Runs `onSentBack` per part. |
| `useApprovals.withdraw(id)` | API | `POST /plants/{plant_id}/approval-requests/{request_id}/withdraw` | Runs `onWithdrawn` per part. |
| `useApprovals.comment(id, text)` | API | `POST /plants/{plant_id}/approval-requests/{request_id}/comments` | |
| `checkDeadlines()` | Job | `POST /plants/{plant_id}/jobs/{job_name}/runs` | `job_name = approval-deadlines`: remind, escalate or auto-approve late steps. |
| `registerApprovalHandler(kind, h)` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Becomes a server-side handler registry per approval kind; also used by send-back and withdraw. |
| `seedRequest(r)` | Seed | none | Demo requests move to `db/seed`. |

## assessments.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useAssessments.create(shopId, init)` | API | `POST /plants/{plant_id}/assessments` | Server makes the next `AS-nnn` code. |
| `useAssessments.edit(id, fn)` | API | `PUT /plants/{plant_id}/assessments/{assessment_id}/draft` | Whole draft with `If-Match`. |
| `useAssessments.discard(id)` | API | `DELETE /plants/{plant_id}/assessments/{assessment_id}/draft` | |
| `useAssessments.publish(id, note)` | API | `POST /plants/{plant_id}/assessments/{assessment_id}/submissions` | Configuration workflow; live at once without one. |
| `useAssessments.startRun(assessmentId, p)` | API | `POST /plants/{plant_id}/assessment-runs` | OK/NG points are copied from the live paper on the server. |
| `useAssessments.score(runId, empId, e, test)` | API | `PUT /plants/{plant_id}/assessment-runs/{run_id}/scores/{employee_id}/{test_index}` | |
| `useAssessments.absent(runId, empId)` | API | `PUT /plants/{plant_id}/assessment-runs/{run_id}/scores/{employee_id}/{test_index}` | Body `{ "subs": null, "absent": true }`. |
| `useAssessments.reopen(runId, empId)` | API | `DELETE /plants/{plant_id}/assessment-runs/{run_id}/scores/{employee_id}/{test_index}` | |
| `useAssessments.openSitting(runId, share, paper, limitMin)` | API | `POST /plants/{plant_id}/assessment-runs/{run_id}/exam-sessions` | The server takes the paper snapshot; the client no longer sends the paper. See `exam-flow.md`. |
| `useAssessments.sittingStart(runId, empId, test)` | API | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts` | Server clock starts here. |
| `useAssessments.sittingAnswer(runId, empId, qid, a, test)` | API | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}` | Needs `Idempotency-Key`. |
| `useAssessments.sittingSubmit(runId, empId, subs, test)` | API | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/submit` | Needs `Idempotency-Key`. The server scores; `subs` is no longer sent by the client. |
| `useAssessments.sendResults(runId)` | API | `POST /plants/{plant_id}/assessment-runs/{run_id}/result-approvals` | |
| `useAssessments.approveRun(runId)` | API | `POST /plants/{plant_id}/assessment-runs/{run_id}/result-approvals/approve` | |
| `useAssessments.finishTest(runId, absentIds)` | API | `POST /plants/{plant_id}/assessment-runs/{run_id}/finished-tests` | |
| approval handler `assessment` (`onApproved`, `onSentBack`, `onWithdrawn`) | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Also send-back and withdraw. |

## evaluation.ts (batches, tests, results)

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useEvaluation.create(b)` | API | `POST /plants/{plant_id}/batches` | Runs the Forming a batch workflow (`askToStart`) on the server. |
| `useEvaluation.addPeople(id, empIds)` | API | `POST /plants/{plant_id}/batches/{batch_id}/members` | |
| `useEvaluation.removePerson(id, empId)` | API | `DELETE /plants/{plant_id}/batches/{batch_id}/members/{employee_id}` | |
| `useEvaluation.moveAbsentees(id, date)` | API | `POST /plants/{plant_id}/batches/{batch_id}/absentee-moves` | Returns the new batch. |
| `useEvaluation.update` (BatchPage: tick a sub-topic taught, tick all) | API | `PUT /plants/{plant_id}/batches/{batch_id}/delivered-topics` | |
| `useEvaluation.update` (BatchPage: attendance entered, close to scoring; OkNgChecks done; StationChecks done) | API | `POST /plants/{plant_id}/batches/{batch_id}/status-changes` | Body `status: scoring`. |
| `useEvaluation.update` (StationChecks: start station checks) | API | `POST /plants/{plant_id}/batches/{batch_id}/status-changes` | Body `status: test_open`. |
| `useEvaluation.update` (StationChecks: station of a trainee, check note) | API | `PATCH /plants/{plant_id}/batches/{batch_id}/members/{employee_id}` | `station_code`, `check_note`. |
| `useEvaluation.update` (DeskTest: trainee opens the first question) | API | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts` | Desk mode: trainer token plus `employee_id`. |
| `useEvaluation.update` (NewBatch: retest only, no teaching) | API | `POST /plants/{plant_id}/batches` | Body `no_teaching: true`. |
| `useEvaluation.update` (ScoreFiles: marks uploaded from a file) | API | `POST /plants/{plant_id}/batches/{batch_id}/score-imports` | The server parses the sheet and writes the history line. |
| `useEvaluation.update` (other fields: name, date, shift, venue, evaluator) | API | `PATCH /plants/{plant_id}/batches/{batch_id}` | No screen edits these today; kept for the batch header. |
| `useEvaluation.setPlan(id, days, plan, offsets)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/plan` | |
| `useEvaluation.openTest(id, share, limitMin)` | API | `POST /plants/{plant_id}/batches/{batch_id}/exam-sessions` | Pre-test or test, decided by the server. 409 `paper-missing`, `topics-not-taught`. |
| `useEvaluation.saveTest(id)` | API | `POST /plants/{plant_id}/batches/{batch_id}/taken-tests` | |
| `useEvaluation.setTests(id, tests, finalBy)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/tests` | |
| `useEvaluation.closeTest(id)` | API | `POST /plants/{plant_id}/exam-sessions/{session_id}/close` | |
| `useEvaluation.answer(id, empId, qid, a)` | API | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}` | Needs `Idempotency-Key`. |
| `useEvaluation.submit(id, empId)` | API | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/submit` | Needs `Idempotency-Key`. |
| `useEvaluation.simulateAll(id)` | Demo only | none | Fake answers for the demo. Load tests (W3-4) replace it. |
| `useEvaluation.setMarks(id, empId, qid, marks)` | API | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}/marks` | Written answer marks. |
| `useEvaluation.changeMarks(id, empId, qid, marks)` | API | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}/marks` | Override of app marks; `marks: null` goes back to the app's marks. |
| `useEvaluation.setManual(id, empId, pct)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}` | `phase: test`; `pct: null` clears, -1 = absent. |
| `useEvaluation.setManualPre(id, empId, pct)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}` | `phase: pre`. |
| `useEvaluation.setCheck(id, empId, pointId, v, pre)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/checks/{employee_id}/{point_key}` | `phase: pre` or `test`. |
| `useEvaluation.endPre(id)` | API | `POST /plants/{plant_id}/batches/{batch_id}/status-changes` | Body `status: training`. |
| `useEvaluation.setManualSub(id, empId, title, pct)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}/subtopics/{subtopic_key}` | Path uses `subtopic_key`, not the title. |
| `useEvaluation.retest(id, empIds)` | API | `POST /plants/{plant_id}/batches/{batch_id}/retests` | |
| `useEvaluation.sendForApproval(id)` | API | `POST /plants/{plant_id}/batches/{batch_id}/result-approvals` | Saves the last test first; 409 `tests-remaining`. |
| `useEvaluation.approve(id, note)` | API | `POST /plants/{plant_id}/batches/{batch_id}/result-approvals/approve` | Handles "all sign", "at least n" and parallel roles. |
| `useEvaluation.orderSecondTest(id, note)` | API | `POST /plants/{plant_id}/batches/{batch_id}/second-tests` | |
| `useEvaluation.decide(id, empId, choice)` | API | `PUT /plants/{plant_id}/batches/{batch_id}/decisions/{employee_id}` | |
| `askToStart(id)` | API | `POST /plants/{plant_id}/batches/{batch_id}/start-requests` | BatchPage resend after a return. On create it is a side effect of `POST /plants/{plant_id}/batches`. |
| `formRetrain(shopId, trainingId, due, date)` | API | `POST /plants/{plant_id}/retrain-batches` | |
| `checkBatchDeadlines()` | Job | `POST /plants/{plant_id}/jobs/{job_name}/runs` | `job_name = batch-deadlines`. |
| `setClockShift(days)` | Demo only | none | Test menu time travel. Server time is the only clock. |
| approval handler `batch` (`onApproved`, `onSentBack`, `onWithdrawn`) | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Clears or returns `hold`. |

## gates.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useGates.approve(empIds, stageId, stageName, note)` | API | `POST /plants/{plant_id}/gate-passes` | `stage_key` plus `pathway_id` (entity `gate_pass`). |

## masters.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useMasters.set("categories")` add (Masters screen, New pathway) | API | `POST /plants/{plant_id}/categories` | |
| `useMasters.set("categories")` rename or note (Masters screen, pathway Builder rename) | API | `PATCH /plants/{plant_id}/categories/{category_id}` | |
| `useMasters.set("categories")` delete (Masters screen) | API | `DELETE /plants/{plant_id}/categories/{category_id}` | 409 `in-use`. |
| `useMasters.set("roles")` add | API | `POST /plants/{plant_id}/roles` | |
| `useMasters.set("roles")` rename | API | `PATCH /plants/{plant_id}/roles/{role_id}` | Retire: `DELETE /plants/{plant_id}/roles/{role_id}` (no prototype button yet). |
| `useMasters.set("outcomes")` add | API | `POST /plants/{plant_id}/outcomes` | |
| `useMasters.set("outcomes")` change name, kind, validity | API | `PATCH /plants/{plant_id}/outcomes/{outcome_id}` | |
| `useMasters.set("outcomes")` delete | API | `DELETE /plants/{plant_id}/outcomes/{outcome_id}` | |
| `useMasters.set("triggers")` add | API | `POST /plants/{plant_id}/trigger-events` | Entity `trigger_event`. |
| `useMasters.set("triggers")` change name, source | API | `PATCH /plants/{plant_id}/trigger-events/{trigger_event_id}` | |
| `useMasters.set("triggers")` delete | API | `DELETE /plants/{plant_id}/trigger-events/{trigger_event_id}` | |
| `useMasters.set("stations")` WIS step edit | API | `PUT /plants/{plant_id}/stations/{station_id}/wis-steps` | Raises `wis_rev`. |
| `useMasters.set("stations")` add, edit, retire (after an approved station change) | Side effect | `POST /plants/{plant_id}/station-change-requests` | Applied by the server when the `area` request is approved. |
| `useMasters.setPerms(fn)` | API | `PUT /plants/{plant_id}/roles/{role_id}/permissions` | One role per call (the screen toggles one cap of one role). |
| `bumpRoster()` | UI only | none | Re-render tick; the client refetches `GET /plants/{plant_id}/user-roles` after a roster change. |

## notices.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useNotices.push(n)` | Side effect | `GET /plants/{plant_id}/notices` | Written by the server (Inform steps, results final, paper requests). |
| `useNotices.read(ids, personId)` | API | `POST /plants/{plant_id}/notice-read-receipts` | The person is the caller. |
| `notifyRoles(shopId, roleIds, title, to, sub)` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Inform steps fire when a request goes live (also when results go final). |
| `requestPaper(p)` | API | `POST /plants/{plant_id}/paper-requests` | One open request per paper; a second ask adds the name. |

## papers.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `usePapers.edit(key, fn)` | API | `PUT /plants/{plant_id}/papers/{paper_id}/draft` | Question editor, checklist editor, import dialogs, points import, generate dialog: all save the whole draft. Paper key becomes `paper_id`; `paper_key` stays a filter. |
| `usePapers.start(key, from)` | API | `POST /plants/{plant_id}/papers` | `copy_from_paper_id` for a copy. |
| `usePapers.discard(key)` | API | `DELETE /plants/{plant_id}/papers/{paper_id}/draft` | |
| `usePapers.restore(key, p)` | API | `POST /plants/{plant_id}/papers/{paper_id}/draft/restore` | By version number, not a client snapshot. |
| `usePapers.submit(keys, note)` | API | `POST /plants/{plant_id}/paper-submissions` | |
| approval handler `paper` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | |
| `registerPaperHook(h)` (`draftsFor`, `bundle`, `chain`, `markSubmitted`) | Side effect | `POST /plants/{plant_id}/pathways/{pathway_id}/submissions` | `paper_ids` ride along with the pathway request. |

## pathwayDelete.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `deletePathway(key)` | API | `DELETE /plants/{plant_id}/pathways/{pathway_id}` | `done` or `pending` (Deleting a pathway workflow). |
| `dropCategoryIfUnused(cid)` | API | `DELETE /plants/{plant_id}/categories/{category_id}` | Builder calls it; the server also does it inside the pathway delete. 409 `in-use` when used. |
| approval handler `pathwayDelete` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Deletes on approve. |

## pathwayGroups.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `usePathwayGroups.addGroup(shopId, name)` | API | `POST /plants/{plant_id}/pathway-groups` | |
| `usePathwayGroups.renameGroup(shopId, id, name)` | API | `PATCH /plants/{plant_id}/pathway-groups/{pathway_group_id}` | |
| `usePathwayGroups.removeGroup(shopId, id)` | API | `DELETE /plants/{plant_id}/pathway-groups/{pathway_group_id}` | |
| `usePathwayGroups.place(key, groupId)` | API | `PUT /plants/{plant_id}/pathways/{pathway_id}/group` | `pathway_group_id: null` removes it. |
| `usePathwayGroups.deleted(m)` | Side effect | `DELETE /plants/{plant_id}/pathways/{pathway_id}` | Writes `missing_pathway` and sets `pathway_hold` on the people. |
| `usePathwayGroups.assign(missingId, empIds, categoryId)` | API | `POST /plants/{plant_id}/missing-pathways/{missing_pathway_id}/assignments` | |

## pathways.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `usePathways.create(doc)` | API | `POST /plants/{plant_id}/pathways` | |
| `usePathways.sequence(key, fn, note)` | API | `POST /plants/{plant_id}/pathways/{pathway_id}/sequence-changes` | Live pathway: minor version, no approval. Never-live pathway: same call edits the draft. |
| `usePathways.edit(key, fn)` | API | `PUT /plants/{plant_id}/pathways/{pathway_id}/draft` | |
| `usePathways.put(key, d)` | API | `PUT /plants/{plant_id}/pathways/{pathway_id}/draft` | Same endpoint as `edit`. |
| `usePathways.rekey(key, scope)` | API | `PATCH /plants/{plant_id}/pathways/{pathway_id}` | Only never-live pathways; cap `scope`. |
| `usePathways.discard(key)` | API | `DELETE /plants/{plant_id}/pathways/{pathway_id}/draft` | |
| `usePathways.remove(key)` | API | `DELETE /plants/{plant_id}/pathways/{pathway_id}` | Only reached through `deletePathway`. |
| `usePathways.restore(key, d)` | API | `POST /plants/{plant_id}/pathways/{pathway_id}/draft/restore` | |
| `usePathways.submit(key, note, paperIds)` | API | `POST /plants/{plant_id}/pathways/{pathway_id}/submissions` | New trainings of the pathway and `paper_ids` go in the same request. |
| `copyPathway(fromKey, to)` | API | `POST /plants/{plant_id}/pathways/{pathway_id}/copies` | |
| approval handler `pathway` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | |
| `resyncStages()` (subscription) | Side effect | `PUT /plants/{plant_id}/pathways/{pathway_id}/draft` | The server keeps stored items in step with trainings on every training or pathway write. |
| `seedRaRequest(...)` | Seed | none | |

## people.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `usePeople.add(e)` | API | `POST /plants/{plant_id}/employees` | Adding an employee workflow runs on the server. |
| `usePeople.update(id, p)` (profile and people list: category, shift) | API | `PATCH /plants/{plant_id}/employees/{employee_id}` | |
| `usePeople.update(id, p)` (`pathwayHold`, from pathway delete and assign) | Side effect | `POST /plants/{plant_id}/missing-pathways/{missing_pathway_id}/assignments` | Set by the pathway delete, cleared by assign. |
| `usePeople.remove(ids)` | API | `POST /plants/{plant_id}/employee-removals` | Soft delete (`deleted_at`). |
| `usePeople.move(ids, batchId)` | API | `POST /plants/{plant_id}/employee-moves` | `intake_batch_id: null` moves them out. |
| `usePeople.override(ids, trainingIds, o)` | API | `PUT /plants/{plant_id}/employee-overrides` | `override: null` clears. |
| `usePeople.markRetrain(id, trainingIds, reason, by)` | API | `POST /plants/{plant_id}/employees/{employee_id}/retrains` | `by` is the caller. |
| `usePeople.addBatch(b)` | API | `POST /plants/{plant_id}/intake-batches` | Entity `intake_batch`. |
| `usePeople.importRows(rows)` | API | `POST /plants/{plant_id}/employee-imports` | The file is sent; the server parses it (the prototype parsed in the browser). |
| `usePeople.sync()` | Job | `POST /plants/{plant_id}/jobs/{job_name}/runs` | `job_name = hr-sync`. `lastSync` and `pendingHr` come from `GET /plants/{plant_id}/jobs/{job_name}`. |
| approval handler `employee` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Send-back and withdraw drop the new people. |

## profile.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `usePhotos.set(id, url)` | API | `PUT /plants/{plant_id}/employees/{employee_id}/photo` | Multipart upload; the file goes on the volume. Read with `GET /plants/{plant_id}/employees/{employee_id}/photo`. |

## refreshers.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useRefreshers.setFlow(shopId, f)` (a flow) | API | `PUT /plants/{plant_id}/shops/{shop_id}/refresher-flow` | |
| `useRefreshers.setFlow(shopId, null)` (turn off) | API | `DELETE /plants/{plant_id}/shops/{shop_id}/refresher-flow` | Open tasks are dropped. |
| `useRefreshers.reviewed(taskId, note)` | API | `POST /plants/{plant_id}/refresher-tasks/{task_id}/review` | |
| `runRefreshers(shopId, now)` | Job | `POST /plants/{plant_id}/jobs/{job_name}/runs` | `job_name = refresher-run`. Also forms the refresher batch when its wait is over. |

## roster.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useRoster.add(personId, roleId, shopId)` | API | `POST /plants/{plant_id}/user-roles` | Entity `user_role`. `canEditHolders` becomes a server check (403). |
| `useRoster.remove(personId, roleId, shopId)` | API | `DELETE /plants/{plant_id}/user-roles/{user_role_id}` | |

## stations.ts and stationData.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useStations.allocate(seatId, empId, how)` | API | `PUT /plants/{plant_id}/seats/{seat_id}/occupant` | Writes `alloc_event` and passes the area gate (`passAreaGate`) on the server. |
| `useStations.free(seatId)` | API | `DELETE /plants/{plant_id}/seats/{seat_id}/occupant` | |
| `useStations.apply(items)` | API | `POST /plants/{plant_id}/seat-allocations` | Auto allocate. |
| `useStations.confirm()` | API | `POST /plants/{plant_id}/shops/{shop_id}/seat-plan-confirmations` | (n) `seat_plan_confirmation`. |
| `useStations.load(p)` | API | `POST /plants/{plant_id}/station-imports/{import_id}/apply` | After the upload below. |
| `parseFiles(files)` (stationData.ts) | API | `POST /plants/{plant_id}/station-imports` | Parsing moves to the server; the response has checks and the station diff. |
| `diffStations(p)` | API | `GET /plants/{plant_id}/station-imports/{import_id}` | `diff` part of the import. |
| `startOjt(seatId, empId, code)` | API | `POST /plants/{plant_id}/placements` | Also forms or joins the OJT batch and sets the trainee station. |
| `stopPlacement(id, note)` | API | `POST /plants/{plant_id}/placements/{placement_id}/stop` | |
| `askLevelChange(empId, code, to, reason)` | API | `POST /plants/{plant_id}/level-change-requests` | `level` approval kind. |
| `askArea(upsert, retire, title)` | API | `POST /plants/{plant_id}/station-change-requests` | `area` approval kind; 409 `seats-occupied`. |
| `passAreaGate(empId, note)` | Side effect | `PUT /plants/{plant_id}/seats/{seat_id}/occupant` | Also inside `POST /plants/{plant_id}/seat-allocations`. |
| `syncLevels()` | Job | `POST /plants/{plant_id}/jobs/{job_name}/runs` | `job_name = level-sync`. The server also runs it when a batch result goes final. |
| approval handlers `level` and `area` | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | Write the level event, or apply the station change. |

## trainings.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useTrainings.edit(id, fn)` | API | `PUT /plants/{plant_id}/trainings/{training_id}/draft` | Includes the slide version picked in the material card. |
| `useTrainings.setWorkflow(id, fn)` | API | `PUT /plants/{plant_id}/trainings/{training_id}/workflow` | Not versioned: applies to live and draft at once. |
| `useTrainings.create(shopId, t, note)` | API | `POST /plants/{plant_id}/trainings` | Server makes the next code. |
| `useTrainings.close(id)` | API | `POST /plants/{plant_id}/trainings/{training_id}/closure` | |
| `useTrainings.discard(id)` | API | `DELETE /plants/{plant_id}/trainings/{training_id}/draft` | |
| `useTrainings.restore(id, snap)` | API | `POST /plants/{plant_id}/trainings/{training_id}/draft/restore` | By version number. |
| `useTrainings.submit(ids, reason)` | API | `POST /plants/{plant_id}/training-submissions` | |
| `useTrainings.setHeads(shopId, fn)` | API | `PUT /plants/{plant_id}/shops/{shop_id}/main-heads` | Entity `main_head`. |
| `useTrainings.dismiss(shopId, sugId)` | API | `POST /plants/{plant_id}/shops/{shop_id}/dismissed-suggestions` | (n) `dismissed_suggestion`. |
| `useTrainings.log(id, action, note)` | Side effect | `GET /plants/{plant_id}/trainings/{training_id}/log-entries` | No screen calls it; the server writes `training_log` rows inside training writes. |
| `setTrainingCategory(id, categoryId, on)` | API | `PUT /plants/{plant_id}/trainings/{training_id}/draft/categories/{category_id}` | `applies: true/false`. |
| `adoptTraining(shopId, src, note, source)` | API | `POST /plants/{plant_id}/trainings` | Body `copy_from_training_id`. |
| `makeRefresherTraining(mainId, auto)` | API | `POST /plants/{plant_id}/trainings/{training_id}/refresher` | Returns the existing refresher when there is one. |
| `updateRefresher(mainId)` | API | `POST /plants/{plant_id}/trainings/{training_id}/refresher/sync` | |
| `markTrainingsSubmitted(ids, rid, reason)` | Side effect | `POST /plants/{plant_id}/training-submissions` | Also inside `POST /plants/{plant_id}/pathways/{pathway_id}/submissions`. |
| MaterialCard upload (writes `material` through `edit`) | API | `POST /plants/{plant_id}/trainings/{training_id}/materials` | File on the volume; then the draft names `material_version`. |
| `seedCategory(trainingId, categoryId)` | Seed | none | Not called by any screen. |
| approval handler `training` (`onStep`, `onApproved`, `onSentBack`, `onWithdrawn`) | Side effect | `POST /plants/{plant_id}/approval-requests/{request_id}/approve` | `onStep` writes the training log per signed step. |

## workflows.ts

| Store action | Kind | Endpoint | Notes |
|---|---|---|---|
| `useWorkflows.edit(id, fn)` | API | `PUT /plants/{plant_id}/workflows/{workflow_id}` | Whole workflow; live at once. |
| `useWorkflows.save(id, w)` | API | `PUT /plants/{plant_id}/workflows/{workflow_id}` | Question wizard save. |
| `useWorkflows.create(w)` | API | `POST /plants/{plant_id}/workflows` | |
| `useWorkflows.remove(id)` | API | `DELETE /plants/{plant_id}/workflows/{workflow_id}` | |
| `useWorkflows.own(use, shopId)` | API | `PUT /plants/{plant_id}/shops/{shop_id}/single-workflows/{use}` | Idempotent create-if-missing. |
| `useWorkflows.setSetup(shopId, s)` | API | `PUT /plants/{plant_id}/shops/{shop_id}/workflow-setup` | |

## Modules with no store actions

| Module | Decision |
|---|---|
| `ai.ts` (`makeSlides`, `missingSubtopics`, `generateQuestions`, `translate`, `stepsFromWis`) | Pure helpers behind the AI switch. Release 1 ships without AI (`features.ai = false`), so no endpoint. A later `/plants/{plant_id}/ai/...` group can add them. |
| `content.ts` (scoring, drawing, paper checks, template rows) | `drawQuestions`, `scoreTest`, `scoreRepeats`, `autoMarks` move to the server (answer key stays server side, see `exam-flow.md`). `paperIssues`, `checklistIssues`, `paperDiff`, `rowsToQuestions` stay in the browser for instant feedback and run again on the server at save and submit. |
| `versioned.ts` | Version rules (`editDoc`, `markApproved`, ...) become the server's document service. `docState`, `stateBadge` labels stay in the browser over `meta.state`. |
| `lib/assessmentMath.ts` | Shared scoring for assessments: runs on the server; the browser copy may stay for previews. |

## Selectors (reads) to endpoints

Hooks and getters that read store state map to GET endpoints. Pure label and format helpers
(for example `STATUS_LABEL`, `versionLabel`, `leadLabel`) stay in the browser and are not listed.

| Selector | Endpoint |
|---|---|
| `useMe`, `getMe`, `useMyShops`, `useShop`, `getShopId`, `useAi` | `GET /me` |
| `useCan`, `useMyCaps`, `can`, `rolesIn`, `canEditHolders` | `GET /me` (caps per shop; the server checks again) |
| shop list in the shop picker | `GET /plants/{plant_id}/shops` |
| plant list | `GET /plants` |
| `useActivity` list | `GET /plants/{plant_id}/activity` |
| `useApprovals` list, `useWaitingForMe`, `isOpenRequest` | `GET /plants/{plant_id}/approval-requests` |
| one request (approvals screen detail) | `GET /plants/{plant_id}/approval-requests/{request_id}` |
| `chainText`, `approvalLine`, `trainingBundle`, `paperBundle`, `flowSteps`, `pathwayPaperDrafts`, `pathwayPeople` | `GET /plants/{plant_id}/submission-previews` |
| `useAssessments` docs, `useAssessmentList` | `GET /plants/{plant_id}/assessments` |
| one assessment | `GET /plants/{plant_id}/assessments/{assessment_id}` |
| `useAssessments` runs, `useRuns` | `GET /plants/{plant_id}/assessment-runs` |
| one run, `cellState`, `leftOf`, `testReady`, `finalFor` | `GET /plants/{plant_id}/assessment-runs/{run_id}` |
| `useEvaluation` batches | `GET /plants/{plant_id}/batches` |
| one batch, `batchPaper`, `absenteesOf`, `currentApproval`, `scoreOf` | `GET /plants/{plant_id}/batches/{batch_id}` |
| `useEvaluation` results, `latestResult`, `passesOf` | `GET /plants/{plant_id}/results` |
| `useRetrainDue`, `retrainDueOf` | `GET /plants/{plant_id}/retrain-due` |
| `useRefreshersDue`, `refreshersDue` | `GET /plants/{plant_id}/refreshers-due` |
| `useWaiting`, `eligibleFor`, `notEligibleReason` | `GET /plants/{plant_id}/waiting-lists` |
| `standingOf`, `stateOf`, `requiredFor`, `rewardsHeld`, `seriesOf` | `GET /plants/{plant_id}/employees/{employee_id}/standing` |
| `useGateQueue`, `gateQueue` | `GET /plants/{plant_id}/gate-queue` |
| `useGates` passes, `gatePassed` | `GET /plants/{plant_id}/gate-passes` |
| exam session state (open test, limit, share mode) | `GET /plants/{plant_id}/exam-sessions/{session_id}` |
| TestMonitor rows | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts` |
| QR shown to trainees (`QrView`) | `GET /plants/{plant_id}/exam-sessions/{session_id}/join-code` |
| Sign-in codes on the trainer's Test monitor (W2-8: no SMS in the plant) | `POST /plants/{plant_id}/exam-sessions/{session_id}/sign-in-codes` |
| trainee resume, `useTestClock` | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}` |
| attempt score | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/result` |
| `useMasters` roles, `roleName`, `holders` | `GET /plants/{plant_id}/roles` |
| `useMasters` categories, `categoryById` | `GET /plants/{plant_id}/categories` |
| `useMasters` outcomes, `outcomeById` | `GET /plants/{plant_id}/outcomes` |
| `useMasters` triggers, `triggerById` | `GET /plants/{plant_id}/trigger-events` |
| `useMasters` stations, `stationByCode`, `stationsForShop`, `useShopStations` | `GET /plants/{plant_id}/stations` |
| one station with WIS | `GET /plants/{plant_id}/stations/{station_id}` |
| `STANDARD` catalogue (adopt) | `GET /plants/{plant_id}/catalogue-trainings` |
| people per role (`peopleForRole`, `stepPeople`), user pickers | `GET /plants/{plant_id}/users` |
| roster per role and shop, `useRosterVersion` | `GET /plants/{plant_id}/user-roles` |
| `useNotices`, `useInbox` | `GET /plants/{plant_id}/notices` |
| paper requests in the inbox | `GET /plants/{plant_id}/paper-requests` |
| `usePapers` docs | `GET /plants/{plant_id}/papers` |
| `usePaperDoc`, `findCopySource` | `GET /plants/{plant_id}/papers/{paper_id}` |
| paper history | `GET /plants/{plant_id}/papers/{paper_id}/versions` |
| `usePaperRows`, `useMyPaperRows`, `useAssessmentPaperRows`, `useMyAssessmentPaperRows`, `useMyPaperTodo` | `GET /plants/{plant_id}/paper-overview` |
| `usePathways` docs | `GET /plants/{plant_id}/pathways` |
| `usePathwayDoc` | `GET /plants/{plant_id}/pathways/{pathway_id}` |
| pathway history | `GET /plants/{plant_id}/pathways/{pathway_id}/versions` |
| one old pathway version | `GET /plants/{plant_id}/pathways/{pathway_id}/versions/{version}` |
| `copyPreview` | `GET /plants/{plant_id}/pathways/{pathway_id}/copy-preview` |
| `usePathwaySummaries`, `summarize` | `GET /plants/{plant_id}/pathway-summaries` |
| `useLibrary` | `GET /plants/{plant_id}/pathway-library` |
| `usePathwayGroups` groups and placement | `GET /plants/{plant_id}/pathway-groups` |
| `usePathwayGroups` missing | `GET /plants/{plant_id}/missing-pathways` |
| `usePathwayDelete` asked | `GET /plants/{plant_id}/pathways/{pathway_id}` (`delete_request_id`) |
| `usePeople` people, `usePeopleById` | `GET /plants/{plant_id}/employees` |
| one employee | `GET /plants/{plant_id}/employees/{employee_id}` |
| `usePeople` batches (intake) | `GET /plants/{plant_id}/intake-batches` |
| `usePeople` lastSync, pendingHr | `GET /plants/{plant_id}/jobs/{job_name}` |
| `profileOf` | `GET /plants/{plant_id}/employees/{employee_id}/profile` |
| `usePhotos` | `GET /plants/{plant_id}/employees/{employee_id}/photo` |
| `useRefreshers` flows, `refresherFlowOf` | `GET /plants/{plant_id}/shops/{shop_id}/refresher-flow` |
| `useRefreshers` tasks, `useMyRefresherTasks` | `GET /plants/{plant_id}/refresher-tasks` |
| `useStations` seats, `seatOf`, `floorPeople` | `GET /plants/{plant_id}/seats` |
| `useStations` skills, `levelOf`, `l4Of`, `useCtx`, `ctxNow` | `GET /plants/{plant_id}/employee-skills` |
| `useStations` levels | `GET /plants/{plant_id}/level-events` |
| `useStations` events | `GET /plants/{plant_id}/alloc-events` |
| `useStations` placements, `traineeOf`, `mentorFor` | `GET /plants/{plant_id}/placements` |
| `propose`, `rankFor` | `GET /plants/{plant_id}/seat-allocation-proposals` |
| `gapsOf`, `seatRows` | `GET /plants/{plant_id}/station-gaps` |
| `useStations` leads, roleLeads, offline | `GET /plants/{plant_id}/station-leads` |
| `useStations` checks, imported, pendingArea | `GET /plants/{plant_id}/station-imports/{import_id}` |
| `levelRequestWaiting` | `GET /plants/{plant_id}/approval-requests` (`kind=level`) |
| `useTrainings` docs, `useShopDocs`, `useLiveTrainings`, `getLiveTrainings`, `useShopTrainings` | `GET /plants/{plant_id}/trainings` |
| `useTrainingDoc`, `trainingById`, `liveTrainingById`, `refresherTrainingOf`, `useTrainingSummary`, `trainingBadge` | `GET /plants/{plant_id}/trainings/{training_id}` |
| training history (HistorySheet) | `GET /plants/{plant_id}/trainings/{training_id}/versions` |
| one old training version | `GET /plants/{plant_id}/trainings/{training_id}/versions/{version}` |
| `useTrainings` logs | `GET /plants/{plant_id}/trainings/{training_id}/log-entries` |
| slide versions | `GET /plants/{plant_id}/trainings/{training_id}/materials` |
| slide file | `GET /plants/{plant_id}/trainings/{training_id}/materials/{material_version}/file` |
| `useHeads` | `GET /plants/{plant_id}/shops/{shop_id}/main-heads` |
| `useSuggestions` | `GET /plants/{plant_id}/shops/{shop_id}/training-suggestions` |
| `useWorkflows` docs, `templatesOf`, `useWorkflowSummaries` | `GET /plants/{plant_id}/workflows` |
| one workflow | `GET /plants/{plant_id}/workflows/{workflow_id}` |
| `getSetup`, `useSetup` | `GET /plants/{plant_id}/shops/{shop_id}/workflow-setup` |
| health probes (Kubernetes, not the UI) | `GET /healthz`, `GET /readyz` |

## Developer admin page (wave 4, `#/admin`)

Not a prototype store: the admin page writes master data the app has no screen for. Platform admin token only
(scope `platform_admin`, not plant-scoped); `{plant_id}` here is the plant being edited, not one from the token.

| Admin page action | Endpoint |
|---|---|
| sign in, keep signed in, sign out | `POST /admin/auth/login`, `POST /admin/auth/refresh`, `POST /admin/auth/logout` |
| who is signed in | `GET /admin/me` |
| Plants tab: list, add, edit, delete | `GET /admin/plants`, `POST /admin/plants`, `PATCH /admin/plants/{plant_id}`, `DELETE /admin/plants/{plant_id}` |
| Shops tab: list, add, edit, delete | `GET /admin/plants/{plant_id}/shops`, `POST /admin/plants/{plant_id}/shops`, `PATCH /admin/plants/{plant_id}/shops/{shop_id}`, `DELETE /admin/plants/{plant_id}/shops/{shop_id}` |
| Users tab: list, add, edit / deactivate / reset password | `GET /admin/plants/{plant_id}/users`, `POST /admin/plants/{plant_id}/users`, `PATCH /admin/plants/{plant_id}/users/{user_id}` |
| Users tab: roles to pick from | `GET /admin/plants/{plant_id}/roles` |
| Employees tab: HR CSV full load | `POST /admin/plants/{plant_id}/hr-imports` |
| Stations tab: station training codes of the plant (Maru test, OJT); the app reads them from `GET /me` (`station_codes`) | `GET /admin/plants/{plant_id}/station-settings`, `PUT /admin/plants/{plant_id}/station-settings` |
| Stations tab: check the area master, then load it | `POST /admin/plants/{plant_id}/station-imports`, `POST /admin/plants/{plant_id}/station-imports/{import_id}/apply` |
| Catalogue tab: list, add, edit, delete | `GET /admin/plants/{plant_id}/catalogue`, `POST /admin/plants/{plant_id}/catalogue`, `PATCH /admin/plants/{plant_id}/catalogue/{entry_id}`, `DELETE /admin/plants/{plant_id}/catalogue/{entry_id}` |
