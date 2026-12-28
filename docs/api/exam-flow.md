# Exam session flow (W1-B)

Date: 28 Dec 2026. Contract: `D:\Skillsense\skillsense\docs\api\openapi.yaml`, tag `Exam`.
Paths are relative to `/api/v1`. The same flow serves a batch pre-test, a batch test, a retest and an
assessment run test; only the call that opens the session differs.

## Rules the server enforces

| Rule | How |
|---|---|
| The answer key never leaves the server | Attempts carry `AttemptQuestion` (no `correct`). Only authors, evaluators and approvers read papers. Scoring runs on the server at submit. |
| One paper version per batch | The first open pins `paper_id` + `version` on the batch. Later approvals of the paper do not change its questions or scores. |
| The server clock is the only clock | `started_at` is set by the server when the attempt starts. `deadline_at = started_at + limit_min`. Every response carries `server_time` and `remaining_seconds`; the device shows a countdown from those and never from its own clock. |
| Grace for slow Wi-Fi | The device stops input when its countdown reaches zero. A save that reaches the server up to 30 s after `deadline_at` is still accepted (network grace); `client_time` is stored for audit only, never trusted. Later saves get 409 `attempt-time-up`. |
| Time up without the device | A server sweeper (every 15 s) submits attempts past `deadline_at` + 30 s with `submit_reason: time_up`. Closing the session submits everyone still answering with `submit_reason: session_closed`. |
| Safe retries | `PUT .../answers/{question_key}` and `POST .../submit` need `Idempotency-Key` (uuid per logical write, kept for retries). Same key + same body returns the stored response with `Idempotent-Replayed: true`. Same key + other body is 422 `idempotency-key-reuse`. |
| Out-of-order saves | Each save sends `client_seq`, rising per attempt. The server keeps the answer with the highest `client_seq`; an older save returns 200 with `applied: false`. |
| Resume | `POST .../attempts` again returns the same attempt (200) with the saved answers and the remaining time. A Wi-Fi drop or app restart loses nothing that was saved. |
| Who may act | Trainee token (role `self`) acts only on its own attempt. In desk mode the trainer's token starts and submits for a named `employee_id`. |

## Calls in order

| Step | Who | Call | Result |
|---|---|---|---|
| 1 Open the test | Evaluator (desktop) | `POST /plants/{plant_id}/batches/{batch_id}/exam-sessions` (assessment: `POST /plants/{plant_id}/assessment-runs/{run_id}/exam-sessions`) | 201 `ExamSession`: `status: open`, `share_mode`, `limit_min`, pinned `paper`, `join_url`. 409 `paper-missing` or `topics-not-taught`. |
| 2 Show the QR | Evaluator | `GET /plants/{plant_id}/exam-sessions/{session_id}/join-code` | Short-lived `qr_token` for the tablets. |
| 3 Sign in | Trainee tablet | `POST /auth/employee-login` (with `qr_token` or OTP from `POST /auth/employee-otps`) | Token with role `self`, the trainee's `employee_id`, `plant_ids`. |
| 4 Start (server timer starts) | Trainee | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts` | 201 `Attempt`: drawn questions, `started_at`, `deadline_at`, `server_time`. 200 on resume. |
| 5 Save each answer | Trainee | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}` + `Idempotency-Key` | 200 `SavedAnswer` with `remaining_seconds`. Retried on network error with the same key. |
| 6 Read back (resume, clock) | Trainee | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}` | Saved answers, `remaining_seconds`. |
| 7 Watch | Evaluator | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts` | One row per trainee: answering or submitted, answered of total. Polled every 5 s. |
| 8 Submit | Trainee | `POST /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/submit` + `Idempotency-Key` | 200 `AttemptReceipt`. The server scores objective questions now. |
| 9 Close | Evaluator | `POST /plants/{plant_id}/exam-sessions/{session_id}/close` | Everyone still answering is submitted. Batch goes to `scoring` (pre-test: to `training`). |
| 10 Mark written answers | Evaluator | `PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}/marks` | `AttemptResult` with `pending_marks` going down. |
| 11 Read the score | Evaluator | `GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/result` | `pct`, `pass`, `subs`, `groups`. Trainees see it only once results are final. |
| 12 Save the test | Evaluator | `POST /plants/{plant_id}/batches/{batch_id}/taken-tests` (assessment: `POST /plants/{plant_id}/assessment-runs/{run_id}/finished-tests`) | Scores fixed per trainee; no result = absent = 0. Next planned test, or scoring. |
| 13 Send results | Evaluator | `POST /plants/{plant_id}/batches/{batch_id}/result-approvals` | Approval chain from the training's result workflow, or final at once. |
| 14 Approve | Approver | `POST /plants/{plant_id}/batches/{batch_id}/result-approvals/approve` | Last step: results go to profiles (`GET /plants/{plant_id}/results`), notices go out. |

Paper and screen modes skip steps 2 to 8: the session opens straight into scoring and the evaluator types
marks (`PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}`) or uploads a sheet
(`POST /plants/{plant_id}/batches/{batch_id}/score-imports`).

## Sequence

```mermaid
sequenceDiagram
    autonumber
    actor EV as Evaluator (desktop)
    actor TR as Trainee (tablet)
    participant API as Backend API
    participant DB as PostgreSQL
    participant SW as Deadline sweeper (every 15 s)

    EV->>API: POST /batches/{batch_id}/exam-sessions {share_mode: devices, limit_min: 30}
    API->>DB: check live paper and taught topics, pin paper version, insert session
    API-->>EV: 201 ExamSession (status open, join_url)
    EV->>API: GET /exam-sessions/{session_id}/join-code
    API-->>EV: qr_token (shown as QR)

    TR->>API: POST /auth/employee-login {emp_no, qr_token}
    API-->>TR: 200 TokenPair (role self)
    TR->>API: POST /exam-sessions/{session_id}/attempts
    API->>DB: insert attempt, started_at = now(), draw questions per person
    API-->>TR: 201 Attempt (questions without key, deadline_at, server_time)

    loop each answer
        TR->>API: PUT /attempts/{attempt_id}/answers/{question_key} + Idempotency-Key {choice, client_seq}
        alt before deadline_at + 30 s
            API->>DB: upsert answer if client_seq is higher, store key and response
            API-->>TR: 200 SavedAnswer (remaining_seconds)
        else time is up
            API-->>TR: 409 attempt-time-up (problem+json)
        end
    end

    Note over TR,API: Wi-Fi drop: the tablet retries with the same Idempotency-Key and gets the stored reply (Idempotent-Replayed true)

    par trainee submits
        TR->>API: POST /attempts/{attempt_id}/submit + Idempotency-Key
        API->>DB: status submitted, score objective answers with the server-side key
        API-->>TR: 200 AttemptReceipt
    and server timer
        SW->>DB: submit attempts past deadline_at + 30 s (submit_reason time_up)
    end

    EV->>API: GET /exam-sessions/{session_id}/attempts (poll)
    API-->>EV: AttemptSummary rows
    EV->>API: POST /exam-sessions/{session_id}/close
    API->>DB: submit open attempts (session_closed), batch status scoring
    API-->>EV: 200 ExamSession (status closed)

    EV->>API: PUT /attempts/{attempt_id}/answers/{question_key}/marks {marks}
    API-->>EV: 200 AttemptResult (pending_marks 0)
    EV->>API: POST /batches/{batch_id}/taken-tests
    API->>DB: fix scores, absent = 0
    EV->>API: POST /batches/{batch_id}/result-approvals
    API-->>EV: 200 Batch (status approval, or done when no workflow)
```

## Load note (200 tablets, W3-4)

Per trainee the hot path is one start, one save per question and one submit. A 30-question test is about
32 writes per trainee, so 200 trainees make about 6,400 writes in a 30 minute window, roughly 4 per second on
average with bursts at the start. Saves are single-row upserts keyed by `(attempt_id, question_key)` plus one
idempotency row, which fits the 256 MiB backend and Postgres budgets on the dev EC2. The p95 < 500 ms target
applies to steps 4, 5 and 8.
