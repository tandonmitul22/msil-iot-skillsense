/* Evaluation slice: batches (teach, test, evaluate, approve) and the results they produce.
   Batches use the server uuid as their store id. Most prototype actions are built on update(id, fn): the store
   wraps each action with run() (remote.ts) so an action sends its own endpoint once, and a direct update() from a screen is
   diffed into the endpoint of its intent (taught topics, status, station and check note per trainee, ...).
   shortcut: the pinned paper (Batch.paper) and per-question answers of open attempts are not on the batch read;
   a reloaded batch uses the current live paper and shows answer counts only (GET attempts has the detail). */

import type { Answer, ApprovalStep, Attempt, Batch, BatchStatus, BatchTest, FinalBy, NewBatch, Result, ShareMode, TakenTest } from "@/store/evaluation";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId, apiIdOpt, categoryKeys, isUuid, outcomeKeys, realId, shopKeys, trainingKeys, UnknownIdError } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { batchSessionKey, closeSession, ensureAttempt, keepAttempt, keepSession, saveAnswer, setMarks, submitAttempt } from "./exam";

/* One send per action: run() and busy() live in remote.ts (shared with the stations slice). */
export { busy, run } from "../remote";

/* ---------- wire to store ---------- */

const STATUS: Record<S.Batch["status"], BatchStatus> = {
  planned: "Planned", pre_test_open: "Pre-test open", training: "Training", test_open: "Test open", scoring: "Scoring", approval: "Approval", done: "Done", cancelled: "Cancelled",
};
const per = <T,>(members: S.BatchMember[], pick: (m: S.BatchMember) => T | null | undefined): Record<string, T> | undefined => {
  const out: Record<string, T> = {};
  members.forEach((m) => { const v = pick(m); if (v !== null && v !== undefined) out[m.employee_id] = v; });
  return Object.keys(out).length ? out : undefined;
};
const toTest = (t: S.BatchTest): BatchTest => ({ id: t.test_key, name: t.name, topics: t.topics, day: t.day });
const toTaken = (t: S.TakenTest): TakenTest => ({
  testId: t.test_key,
  name: t.name,
  topics: t.topics ?? [],
  at: t.at,
  mode: t.share_mode ?? "devices",
  limitMin: t.limit_min ?? undefined,
  presentIds: t.present_ids ?? undefined,
  scores: Object.fromEntries(t.scores.map((s) => [s.employee_id, { pct: s.pct, subs: s.subs ?? {}, absent: s.absent, edited: s.edited }])),
});
const toStep = (s: S.ResultApprovalStep): ApprovalStep => ({
  roleId: s.role_code,
  status: s.status,
  byId: s.by_id ?? undefined,
  forIds: s.for_ids,
  at: s.at ?? undefined,
  note: s.note ?? undefined,
  need: s.need ?? undefined,
  signed: s.signed,
  with: s.with_roles,
  signedRoles: s.signed_roles,
  due: s.due ? { days: s.due.days, then: s.due.then, to: s.due.to_role_code } : undefined,
  dueAt: s.due_at ?? undefined,
  late: s.late,
});

export const toBatch = (b: S.Batch): Batch => {
  keepSession(batchSessionKey(b.id), b.open_session_id);
  b.members.forEach((m) => keepAttempt(batchSessionKey(b.id), m.employee_id, m.attempt_id));
  // Issue 38: a submitted attempt carries the server's score (seeded), so it scores the same after a reload or Close test.
  const attempts: Record<string, Attempt> = per(b.members, (m) => (m.attempt_status ? {
    status: m.attempt_status === "submitted" ? "Submitted" : "Answering", answers: {},
    seeded: m.attempt_status === "submitted" && m.auto_score ? { pct: m.auto_score.pct, subs: m.auto_score.subs ?? {}, pending: m.auto_score.pending ?? 0, marksGot: m.auto_score.marks_got ?? undefined, marksTotal: m.auto_score.marks_total ?? undefined } : undefined,
  } as Attempt : null)) ?? {};
  return {
    id: b.id,
    name: b.name,
    shopId: shopKeys.fromApi(b.shop_id),
    trainingId: trainingKeys.fromApi(b.training_id),
    categoryIds: (b.category_ids ?? []).map((x) => categoryKeys.fromApi(x)),
    kind: b.kind,
    employeeIds: b.members.map((m) => m.employee_id),
    date: b.start_on,
    days: b.days,
    shift: b.shift ?? "",
    venue: b.venue ?? "",
    evaluatorId: b.evaluator_id ?? "",
    status: STATUS[b.status],
    delivered: b.delivered_topics ?? [],
    plan: b.plan,
    offsets: b.offsets,
    share: b.share_mode ?? "devices",
    attempts,
    manual: per(b.members, (m) => m.manual_pct),
    manualSubs: per(b.members, (m) => (m.manual_subs && Object.keys(m.manual_subs).length ? m.manual_subs : null)),
    stationOf: per(b.members, (m) => m.station_code),
    checks: per(b.members, (m) => (m.checks && Object.keys(m.checks).length ? m.checks : null)),
    manualPre: per(b.members, (m) => m.manual_pre_pct),
    preChecks: per(b.members, (m) => (m.pre_checks && Object.keys(m.pre_checks).length ? m.pre_checks : null)),
    focus: b.focus?.length ? b.focus : undefined,
    retestOnly: per(b.members, (m) => (m.retest_only?.length ? m.retest_only : null)),
    retestScope: b.retest_scope ?? undefined,
    retrainRound: b.retrain_round ?? undefined,
    hold: b.hold?.request_id ? { requestId: b.hold.request_id, status: b.hold.status ?? "pending", note: b.hold.note ?? undefined } : undefined,
    checkNotes: per(b.members, (m) => m.check_note),
    approvals: [...(b.approvals ?? [])].sort((x, y) => x.seq - y.seq).map(toStep),
    secondTest: b.second_test,
    history: (b.history ?? []).map((h) => ({ at: h.at ?? "", by: h.by ?? "", what: h.what ?? "" })),
    moved: b.moved?.map((m) => ({ empIds: m.employee_ids ?? [], to: m.to_batch_id ?? "", at: m.at ?? "" })),
    from: b.from_batch_id ?? undefined,
    decisions: per(b.members, (m) => (m.decision ? { choice: m.decision.choice ?? "", roleId: m.decision.role_code ?? "", by: m.decision.by ?? "", at: m.decision.at ?? "" } : null)),
    tests: b.tests?.map(toTest),
    taken: b.taken?.map(toTaken),
    finalBy: b.final_by,
    edited: b.members.filter((m) => m.edited).map((m) => m.employee_id),
    present: per(b.members, (m) => m.present),
    testState: per(b.members, (m) => m.test_state),
    createdAt: b.history?.[0]?.at ?? b.start_on,
  };
};

export const toResult = (r: S.Result): Result => ({
  id: r.id,
  empId: r.employee_id,
  shopId: shopKeys.fromApiOpt(r.shop_id) ?? "",
  trainingId: trainingKeys.fromApi(r.training_id),
  batchId: r.batch_id ?? undefined,
  date: r.date,
  kind: r.kind ?? "new",
  pct: r.pct,
  pass: r.pass,
  pre: r.pre_pct ?? undefined,
  subs: r.subs ?? {},
  attempts: r.attempts ?? 1,
  rewardIds: r.reward_ids?.map((x) => outcomeKeys.fromApi(x)),
  decision: r.decision ?? undefined,
  retrain: r.retrain ? { round: r.retrain.round ?? 1, focus: r.retrain.focus ?? [] } : undefined,
});

export async function loadEvaluation(): Promise<{ batches: Batch[]; results: Result[] }> {
  const p = plantId();
  const [batches, results] = await Promise.all([readAll((q) => api.listBatches(p, q)), readAll((q) => api.listResults(p, q))]);
  return { batches: batches.map(toBatch), results: results.map(toResult) };
}

/* ---------- store to wire ---------- */

const testBody = (t: BatchTest): S.BatchTest => ({ test_key: t.id, name: t.name, topics: t.topics, day: t.day });
const bid = (id: string) => apiId("batch", id);
const emp = (id: string) => apiId("person", id);
const reload = { reload: ["evaluation" as SliceName] };
// Result approval, retests and decisions write results, levels, notices and the people's standing.
const AFTER_RESULTS: SliceName[] = ["evaluation", "approvals", "notices", "stations", "people"];
const send = (label: string, call: () => Promise<unknown>, more: { reloadOnDone?: boolean; reload?: SliceName[] } = {}) =>
  sendWrite(label, call, { ...reload, ...more });

/** A direct update(id, fn) from a screen: one request per intent the table lists (action-to-endpoint.md). */
function sendUpdate(before: Batch, after: Batch): void {
  const p = plantId();
  if (!isUuid(realId(after.id))) {
    sendWrite("Saving the batch", () => Promise.reject(new UnknownIdError("batch", after.id)), reload);
    return;
  }
  const id = realId(after.id);
  if (JSON.stringify(before.delivered) !== JSON.stringify(after.delivered)) {
    send("Saving the taught topics", () => api.setDeliveredTopics(p, id, { topics: after.delivered }));
  }
  const header: S.BatchPatch = {};
  if (before.name !== after.name) header.name = after.name;
  if (before.date !== after.date) header.start_on = after.date;
  if (before.shift !== after.shift) header.shift = after.shift;
  if (before.venue !== after.venue) header.venue = after.venue;
  if (before.evaluatorId !== after.evaluatorId) header.evaluator_id = after.evaluatorId;
  if (Object.keys(header).length) send("Saving the batch", () => api.updateBatch(p, id, { ...header, ...(header.evaluator_id ? { evaluator_id: emp(header.evaluator_id) } : {}) }));
  for (const e of after.employeeIds) {
    const m: S.BatchMemberPatch = {};
    if (before.stationOf?.[e] !== after.stationOf?.[e]) m.station_code = after.stationOf?.[e] ?? null;
    if (before.checkNotes?.[e] !== after.checkNotes?.[e]) m.check_note = after.checkNotes?.[e] ?? null;
    if (Object.keys(m).length) sendWrite("Saving the trainee", () => api.updateBatchMember(p, id, emp(e), m), { ...reload, coalesce: `member:${after.id}:${e}` });
    // Marks uploaded from a file (ScoreFiles): the browser parsed the sheet, so each changed mark goes as a manual score.
    if (before.manual?.[e] !== after.manual?.[e]) send("Saving the marks", () => api.setManualScore(p, id, emp(e), { phase: "test", pct: after.manual?.[e] ?? null }));
    if (before.manualPre?.[e] !== after.manualPre?.[e]) send("Saving the marks", () => api.setManualScore(p, id, emp(e), { phase: "pre", pct: after.manualPre?.[e] ?? null }));
    // DeskTest: the trainee opens the first question, the server clock starts.
    if (!before.attempts[e]?.startedAt && after.attempts[e]?.startedAt) sendWrite("Starting the test", () => ensureAttempt(batchSessionKey(after.id), e));
  }
  const to = after.status !== before.status ? ({ Training: "training", "Test open": "test_open", Scoring: "scoring" } as const)[after.status as "Training"] : undefined;
  if (to) send("Moving the batch on", () => api.changeBatchStatus(p, id, { status: to }), { reload: ["evaluation"], reloadOnDone: true });
}

export const remoteEvaluation = {
  update: sendUpdate,
  /** NewBatch "retest only" marks every topic taught right after the create; that goes as its delivered-topics PUT. */
  create(localId: string, b: Batch, p: NewBatch): void {
    const body = (): S.BatchCreate => ({
      shop_id: shopKeys.toApi(b.shopId),
      training_id: trainingKeys.toApi(realId(b.trainingId)),
      name: b.name,
      kind: b.kind,
      category_ids: b.categoryIds.map((c) => categoryKeys.toApi(c)),
      employee_ids: b.employeeIds.map(emp),
      start_on: b.date,
      shift: b.shift,
      venue: b.venue,
      evaluator_id: apiIdOpt("person", p.evaluatorId) ?? undefined,
      days: b.days,
      plan: b.plan as Record<string, number[]> | undefined,
      offsets: b.offsets,
      tests: b.tests?.map(testBody),
      final_by: b.finalBy,
      focus: b.focus,
      retest_scope: b.retestScope,
      retrain_round: b.retrainRound,
      retest_only: b.retestOnly,
    });
    // Forming a batch may need approval to start (server side): approvals change too.
    sendWrite(`Forming ${b.name}`, () => api.createBatch(plantId(), body()), { reload: ["evaluation", "approvals"], reloadOnDone: true, onDone: (res) => followId(localId, res.id) });
  },
  addPeople(id: string, empIds: string[]): void {
    send("Adding people", () => api.addBatchMembers(plantId(), bid(id), { employee_ids: empIds.map(emp) }));
  },
  removePerson(id: string, empId: string): void {
    send("Removing the person", () => api.removeBatchMember(plantId(), bid(id), emp(empId)));
  },
  cancel(id: string, reason: string): void {
    sendWrite("Cancelling the batch", () => api.cancelBatch(plantId(), bid(id), { reason }), reload);
  },
  remove(id: string): void {
    sendWrite("Deleting the batch", () => api.deleteBatch(plantId(), bid(id)), reload);
  },
  moveAbsentees(id: string, localNew: string, date: string): void {
    sendWrite("Moving the absentees", () => api.moveAbsentees(plantId(), bid(id), { start_on: date }), { ...reload, reloadOnDone: true, onDone: (res) => followId(localNew, res.id) });
  },
  setPlan(id: string, days: number, plan: Record<string, number[]>, offsets?: number[]): void {
    sendWrite("Saving the schedule", () => api.setBatchPlan(plantId(), bid(id), { days, plan, offsets }), { ...reload, coalesce: `plan:${id}` });
  },
  /** Pre-test or test, decided by the server (409 paper-missing, topics-not-taught). */
  openTest(id: string, share: ShareMode, limitMin?: number): void {
    sendWrite("Opening the test", () => api.openBatchSession(plantId(), bid(id), { share_mode: share, limit_min: limitMin && limitMin > 0 ? limitMin : undefined }), {
      ...reload,
      onDone: (s) => keepSession(batchSessionKey(id), s.id),
    });
  },
  saveTest(id: string): void {
    send("Saving the test", () => api.saveBatchTest(plantId(), bid(id)), { reloadOnDone: true });
  },
  setTests(id: string, tests: BatchTest[], finalBy: FinalBy): void {
    sendWrite("Saving the tests", () => api.setBatchTests(plantId(), bid(id), { tests: tests.map(testBody), final_by: finalBy }), { ...reload, coalesce: `tests:${id}` });
  },
  /** Anyone still answering is submitted by the server with what they have. */
  closeTest(id: string): void {
    send("Closing the test", () => closeSession(batchSessionKey(id)), { reloadOnDone: true });
  },
  answer(id: string, empId: string, qid: string, a: Answer): void {
    sendWrite("Saving the answer", () => saveAnswer(batchSessionKey(id), empId, qid, a));
  },
  submit(id: string, empId: string): void {
    send("Submitting the test", () => submitAttempt(batchSessionKey(id), empId));
  },
  setMarks(id: string, empId: string, qid: string, marks: number | null): void {
    sendWrite("Saving the marks", () => setMarks(batchSessionKey(id), empId, qid, marks), { ...reload, coalesce: `marks:${id}:${empId}:${qid}` });
  },
  setManual(id: string, empId: string, phase: "pre" | "test", pct: number | undefined): void {
    sendWrite("Saving the score", () => api.setManualScore(plantId(), bid(id), emp(empId), { phase, pct: pct ?? null }), { ...reload, coalesce: `manual:${phase}:${id}:${empId}` });
  },
  setCheck(id: string, empId: string, pointId: string, v: "OK" | "NG", pre?: boolean): void {
    send("Saving the check", () => api.setCheck(plantId(), bid(id), emp(empId), pointId, { phase: pre ? "pre" : "test", value: v }));
  },
  endPre(id: string): void {
    send("Ending the pre-test", () => api.changeBatchStatus(plantId(), bid(id), { status: "training" }), { reloadOnDone: true });
  },
  /** The path names the sub-topic by its key; the store has its title. */
  setManualSub(id: string, empId: string, subtopicKey: string, pct: number): void {
    sendWrite("Saving the score", () => api.setManualSubtopicScore(plantId(), bid(id), emp(empId), subtopicKey, { pct }), { ...reload, coalesce: `sub:${id}:${empId}:${subtopicKey}` });
  },
  retest(id: string, empIds: string[]): void {
    send("Ordering the retest", () => api.retestBatchMembers(plantId(), bid(id), { employee_ids: empIds.map(emp) }), { reloadOnDone: true });
  },
  sendForApproval(id: string): void {
    send("Sending the results", () => api.sendBatchResults(plantId(), bid(id)), { reload: AFTER_RESULTS, reloadOnDone: true });
  },
  approve(id: string, note?: string): void {
    send("Approving the results", () => api.approveBatchResults(plantId(), bid(id), { note }), { reload: AFTER_RESULTS, reloadOnDone: true });
  },
  orderSecondTest(id: string, note: string): void {
    send("Ordering a second test", () => api.orderSecondTest(plantId(), bid(id), { note }), { reloadOnDone: true });
  },
  decide(id: string, empId: string, choice: string): void {
    send("Saving the decision", () => api.decideTrainee(plantId(), bid(id), emp(empId), { choice }), { reload: AFTER_RESULTS, reloadOnDone: true });
  },
  /** BatchPage "Send again" after a return (on create the server asks by itself). */
  askToStart(id: string): void {
    send("Asking to start the batch", () => api.requestBatchStart(plantId(), bid(id)), { reload: ["evaluation", "approvals"], reloadOnDone: true });
  },
  formRetrain(localId: string, shopId: string, trainingId: string, empIds: string[], date: string): void {
    sendWrite("Forming the re-training batch", () => api.formRetrainBatch(plantId(), {
      shop_id: shopKeys.toApi(shopId),
      training_id: trainingKeys.toApi(realId(trainingId)),
      employee_ids: empIds.map(emp),
      start_on: date,
    }), { reload: ["evaluation", "approvals"], reloadOnDone: true, onDone: (res) => followId(localId, res.id) });
  },
};
