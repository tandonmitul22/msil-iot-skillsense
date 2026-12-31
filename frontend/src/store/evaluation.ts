import { useMasters } from "@/store/masters";
import { useMemo } from "react";
import { create } from "zustand";
import { STATION_FILES, peopleForRole, personById, personForRole, shopById, stepPeople, type Lang } from "@/data/org";
import { plural, uid } from "@/lib/util";
import { getMe, logActivity, toast } from "./core";
import { drawQuestions, qText, sectionsOf, type PaperDoc, type Question } from "./content";
import { roleName, rolesIn } from "./masters";
import { trainingPaperKey, usePapers } from "./papers";
import { isGate, liveViewItems, pathwayKey, scopeFor, usePathways, type Stage } from "./pathways";
import { gatePassed, useGates, type GatePass } from "./gates";
import { usePeople, type Employee } from "./people";
import { deskillRewards, expiryOn, expiryPlanOf, rewardsOf, dayDate, failRuleOf, flowApprovers, flowApproverSteps, flowInformed, flowOf, hasResultFlow, isOjt, isOkNg, liveTrainingById, meetsMark, minDaysOf, noEval, OKNG_PASS, refresherTrainingOf, stepPerson, trainingById, useTrainings, type Due, type FlowStep, type Frequency, type Period, type ResultFlow, type Training } from "./trainings";
import { registerApprovalHandler, useApprovals } from "./approvals";
import { notifyRoles } from "./notices";
import { flowSteps } from "./workflows";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { busy, loadEvaluation, remoteEvaluation, run } from "@/api/slices/evaluation";

/* ---------- Training tab: batches, tests, results (v4 Training Evaluator) ----------
   A batch = one training course for a set of trainees, who can come from several employee categories.
   Only eligible people go in: the training is in their category's pathway, they have not passed it,
   they are not in another open batch of the same training, and the earlier journey stages are done.
   Each batch goes Teach → Test → Evaluate → Approve. Attendance is the test: whoever has no result
   when the test closes was absent, and the absentees can be moved to a new batch in one step.
   The paper is the training's (one per training per shop), shared by every category.
   Approved results go to each employee's profile; refresher batches are formed from them when due. */

export type BatchStatus = "Planned" | "Pre-test open" | "Training" | "Test open" | "Scoring" | "Approval" | "Done" | "Cancelled";
export const STATUS_TONE: Record<BatchStatus, "neutral" | "info" | "accent" | "warn" | "primary" | "ok"> = {
  Planned: "neutral", "Pre-test open": "info", Training: "accent", "Test open": "info", Scoring: "warn", Approval: "primary", Done: "ok", Cancelled: "neutral",
};
export const STATUS_LABEL: Record<BatchStatus, string> = {
  Planned: "Not started", "Pre-test open": "Pre-test open", Training: "Teaching", "Test open": "Test open", Scoring: "To evaluate", Approval: "Waiting for approval", Done: "Completed", Cancelled: "Cancelled",
};
/** How a test is given. Trainees' phones (QR) and this desktop are scored by themselves (written answers wait for the
    evaluator). A printed paper or a paper shown on the screen is marked by the evaluator: typed in or from Excel. */
export type ShareMode = "devices" | "desk" | "paper" | "screen";
export const isManualMode = (m?: ShareMode) => m === "paper" || m === "screen";
/** One test of a batch (24 Dec): the whole course (no topics) or one or more sub-topics, on a day of the batch. */
export type BatchTest = { id: string; name: string; topics: string[]; day: number };
/** A test that was held and saved: every trainee's score, or absent (counts 0). */
export type TakenTest = { testId: string; name: string; topics: string[]; at: string; mode: ShareMode; limitMin?: number; /** The evaluator's roll call (issue 22); undefined = none. */ presentIds?: string[]; scores: Record<string, { pct: number; subs: Record<string, number>; absent?: boolean; edited?: boolean }> };
/** What decides the batch: the average of all its tests (a missed test counts 0) or its final test. */
export type FinalBy = "average" | "final";
/** `marks`: the evaluator's marks for a written answer. `override`: the evaluator changed the marks of an answer the
    app scored by itself (an objective question); `marks` then counts instead. */
export type Answer = { choice?: number[]; okng?: "OK" | "NG"; text?: string; marks?: number; override?: boolean };
/** `seeded` holds results for demo batches that have no stored answers. */
export type Attempt = { status: "Answering" | "Submitted"; answers: Record<string, Answer>; at?: string; startedAt?: string; seeded?: { pct: number; subs: Record<string, number>; pending?: number; marksGot?: number; marksTotal?: number } };
/** Issue 42: where a trainee is on the test being given (from the server). */
export type TestState = "not_joined" | "waiting" | "present" | "answering" | "submitted" | "scored" | "to_mark" | "not_submitted" | "absent";
/** `forId`: the person the training's workflow names for this step (when the role has several people). */
/** `need` = how many people of the step must sign (workflow "who must sign"); `signed` = who already did. */
export type ApprovalStep = { roleId: string; status: "waiting" | "pending" | "approved"; byId?: string; forId?: string; forIds?: string[]; at?: string; note?: string; need?: number; signed?: string[];
  /** Roles that sign at the same time, and the ones that already did. */
  with?: string[]; signedRoles?: string[];
  /** Time limit: the rule, when it runs out, and whether it was already acted on. */
  due?: Due; dueAt?: string; late?: boolean };
/** One batch: one training, its trainees (any categories), teach → test → evaluate → approve. */
export type Batch = {
  id: string; name: string; shopId: string; trainingId: string; categoryIds: string[]; kind: "new" | "refresher";
  employeeIds: string[]; date: string; days: number; shift: string; venue: string; evaluatorId: string; status: BatchStatus;
  delivered: string[]; // sub-topic titles taught
  /** Multi-day batches: the days each sub-topic is taught on (sub-topic title -> days 1..days). One sub-topic can
      run over several days (24 Dec). Older batches hold one number. Read it with `topicDays`. */
  plan?: Record<string, number | number[]>;
  /** The calendar date of each batch day as days after the start date (offsets[0] = 0), so days can be weeks or
      months apart (24 Dec). Without it the days run day after day. Read the dates with `batchDay`. */
  offsets?: number[];
  share: ShareMode;
  /** Time limit of the test (or pre-test) that is open now, in minutes. Chosen by the evaluator at Start test; the clock runs per person. */
  limit?: { min: number };
  attempts: Record<string, Attempt>; preAttempts?: Record<string, Attempt>; earlier?: Record<string, Attempt[]>;
  manual?: Record<string, number>; // results typed in for trainings judged without a question paper (%); -1 = absent
  /** "Evaluator marks" with sub-topics: marks per sub-topic per trainee (%). The trainee's result is their average. */
  manualSubs?: Record<string, Record<string, number>>;
  /** OJT: the station each trainee is checked at, and each checklist step marked OK / NG by the supervisor. */
  stationOf?: Record<string, string>;
  checks?: Record<string, Record<string, "OK" | "NG">>;
  /** Pre-test for trainings without a question paper: typed scores (%; -1 = absent) and OK/NG pre-checks. */
  manualPre?: Record<string, number>;
  preChecks?: Record<string, Record<string, "OK" | "NG">>;
  /** Re-training batch: the sub-topics it re-teaches (empty = the whole training), and per trainee the
      sub-topics their retest asks when the workflow says "retest failed sub-topics only". */
  focus?: string[];
  retestOnly?: Record<string, string[]>;
  /** Re-training batch: does the retest ask only the failed sub-topics or all of them, and which round it is. */
  retestScope?: "failed" | "all";
  retrainRound?: number;
  /** Workflows › Forming a batch: the batch waits for approval before teaching starts (or was sent back). */
  hold?: { requestId: string; status: "pending" | "returned"; note?: string };
  checkNotes?: Record<string, string>;
  approvals: ApprovalStep[]; secondTest?: boolean; history: { at: string; by: string; what: string }[];
  /** Absentees moved out to a new batch, and the batch absentees came from. */
  moved?: { empIds: string[]; to: string; at: string }[];
  from?: string;
  /** The question paper version the test was opened with. Kept for the whole batch (pre-test, test, retests),
      so a paper approved while the batch runs does not change its questions or scores. */
  paper?: { key: string; version: number; doc: PaperDoc };
  /** Out of attempts and the journey stage says "escalate": what the deciding role chose per trainee. */
  decisions?: Record<string, { choice: string; roleId: string; by: string; at: string }>;
  /** The tests the trainer planned (set when forming the batch, editable until it is sent for approval), the ones
      already held, and what decides the result. No `tests` = one test of the whole course (older batches). */
  tests?: BatchTest[];
  taken?: TakenTest[];
  finalBy?: FinalBy;
  /** Scores the evaluator typed over the automatic ones (current test), so the row can say "changed". */
  edited?: string[];
  /** Issue 42 (api): the evaluator's roll call of the shown test, and each trainee's place in the test. */
  present?: Record<string, boolean>;
  testState?: Record<string, TestState>;
  createdAt: string;
};
/** The batch's tests: its own, or one test of the whole course on the last day. */
export const testsOf = (b: Pick<Batch, "tests" | "days">): BatchTest[] => (b.tests?.length ? b.tests : [{ id: "t1", name: "Test", topics: [], day: Math.max(1, b.days) }]);
/** The test being given now: the first one not saved yet (undefined = every test is saved). */
export const currentTest = (b: Pick<Batch, "tests" | "days" | "taken">) => testsOf(b).find((x) => !(b.taken ?? []).some((y) => y.testId === x.id));
/** "Test 2 of 3 · Clamping" style label of the current test. */
export const testLabel = (b: Pick<Batch, "tests" | "days" | "taken">, t?: BatchTest) => {
  const all = testsOf(b);
  const x = t ?? currentTest(b);
  if (!x) return "All tests done";
  return all.length > 1 ? `${x.name} (${all.indexOf(x) + 1} of ${all.length})` : x.name;
};
export const topicsLabel = (x: Pick<BatchTest, "topics">) => (x.topics.length ? x.topics.join(", ") : "Whole course");
/** Default when forming a batch: one test of the whole course on the last day, decided by that test. */
export const defaultTests = (days: number): BatchTest[] => [{ id: uid("tst"), name: "Final test", topics: [], day: Math.max(1, days) }];
/** One approved result, kept on the employee's profile. */
export type Result = { id: string; empId: string; shopId: string; trainingId: string; batchId?: string; date: string; kind: "new" | "refresher"; pct: number; pass: boolean; pre?: number; subs: Record<string, number>; attempts: number;
  /** Level / badge / certificate the training awards (Masters › Outcomes), set when the person passed. */
  rewardIds?: string[];
  /** Decision taken after the last attempt (journey stage "escalate"), e.g. "Move to another station". */
  decision?: string;
  /** From a re-training batch: which round, and the sub-topics re-taught (empty = the whole training). */
  retrain?: { round: number; focus: string[] } };

const DAY = 86_400_000;
/** The local calendar day (YYYY-MM-DD) of this computer's clock, so "today" in IST is IST's today (not UTC's). */
export const isoDay = (d: Date | number) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
/** Testing only (the test menu): days added to the real date, so "today" can be moved forward or back. */
let clockShift = 0;
export const setClockShift = (days: number) => { clockShift = days; };
export const getClockShift = () => clockShift;
export const today = () => isoDay(Date.now() + clockShift * DAY);
export const daysFrom = (n: number) => isoDay(Date.now() + (clockShift + n) * DAY);
const addPeriod = (iso: string, p: Period) => { const d = new Date(iso); if (p.unit === "days") d.setDate(d.getDate() + p.n); else if (p.unit === "months") d.setMonth(d.getMonth() + p.n); else d.setFullYear(d.getFullYear() + p.n); return isoDay(d); };
/** Small stable hash, so simulated answers and seed data look the same on every load. */
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };

/* ---------- Paper and questions for a batch ---------- */
/** The training's paper in the shop (shared by every category); the refresher paper for refresher batches when it is live. */
export const batchPaperKey = (b: Pick<Batch, "shopId" | "trainingId" | "kind">) => {
  const t = trainingById(b.trainingId);
  const docs = usePapers.getState().docs;
  // A refresher training has its own paper only (25 Dec): while it is missing, the batch's test waits for it.
  if (t?.refresherFor) return trainingPaperKey(b.shopId, t.code);
  const refresher = b.kind === "refresher" && t?.rules.refresherPaper;
  const want = trainingPaperKey(b.shopId, t?.code ?? "", undefined, refresher ? "refresher" : "first");
  return docs[want]?.live ? want : trainingPaperKey(b.shopId, t?.code ?? "");
};
export const batchPaper = (b: Pick<Batch, "shopId" | "trainingId" | "kind"> & { paper?: Batch["paper"] }): { paper: PaperDoc | null; version: number; key: string } => {
  if (b.paper) return { paper: b.paper.doc, version: b.paper.version, key: b.paper.key };
  const key = batchPaperKey(b);
  const d = usePapers.getState().docs[key];
  return { paper: d?.live ?? null, version: d?.version ?? 0, key };
};
/** Judged with a question paper (in-app test). Otherwise an OK/NG check, or the evaluator / a system types each result. */
export const usesPaper = (t: Training) => t.rules.method === "Assessment" && !isOjt(t) && !noEval(t);
/** Judged with an OK/NG check (not OJT, which checks at the station): the evaluator marks each point OK or NG. */
export const usesOkNg = (t: Training) => isOkNg(t) && !isOjt(t);
/** The paper a training's tests need (25 Dec): its question bank (in-app test) or its OK/NG paper. Null when none is
    needed: no evaluation, a system, typed marks, or OJT (station checklists). */
export const neededPaperKey = (t: Training, shopId: string) => (usesPaper(t) || usesOkNg(t) ? trainingPaperKey(shopId, t.code) : null);
/** The needed paper is not live yet: a batch can still be formed, but its test waits for the paper. */
export const missingPaperFor = (t: Training, shopId: string) => { const k = neededPaperKey(t, shopId); return k && !usePapers.getState().docs[k]?.live ? k : null; };
/** The same for a batch: null once the paper is live (or fixed for the batch when its test opened). */
export const batchMissingPaper = (b: Batch) => {
  const t = trainingById(b.trainingId);
  if (!t || b.paper || !neededPaperKey(t, b.shopId) || ["Scoring", "Approval", "Done"].includes(b.status)) return null;
  return usePapers.getState().docs[batchPaperKey(b)]?.live ? null : missingPaperFor(t, b.shopId) ?? batchPaperKey(b);
};
/* ---------- OJT: checked at the station against that station's checklist (made from its WIS) ---------- */
export const KIND_LABEL: Record<string, string> = { safety: "Safety steps", torque: "Torque steps", quality: "Quality checks", normal: "Work sequence" };
/** The live checklist for one station of an OJT training in the batch's shop. OK/NG: passes only with every step OK. */
export const stationChecklist = (b: Pick<Batch, "shopId" | "trainingId">, station: string) => {
  const t = trainingById(b.trainingId);
  const key = trainingPaperKey(b.shopId, t?.code ?? "", station);
  const d = usePapers.getState().docs[key];
  return { key, checklist: d?.live?.checklist ?? null, pass: OKNG_PASS, version: d?.version ?? 0 };
};
/** Stations of the training that have a live checklist (the ones a trainee can be checked at). */
export const checkableStations = (b: Pick<Batch, "shopId" | "trainingId">) => (trainingById(b.trainingId)?.stations ?? []).filter((s) => !!stationChecklist(b, s).checklist);
export const stationFor = (b: Batch, empId: string) => b.stationOf?.[empId] ?? checkableStations(b)[0];
/** OJT result: share of steps marked OK; null until every step is marked. Passed only when every step is OK.
    Strengths group the steps by kind. `pre` reads the pre-check (before teaching). */
const ojtScore = (b: Batch, empId: string, pre = false): Score | null => {
  const st = stationFor(b, empId);
  const c = st ? stationChecklist(b, st) : null;
  const marks = (pre ? b.preChecks : b.checks)?.[empId] ?? {};
  if (!c?.checklist || !c.checklist.steps.length) return null;
  const steps = c.checklist.steps;
  const marked = steps.filter((s) => marks[s.id]).length;
  if (!marked) return null;
  const ok = steps.filter((s) => marks[s.id] === "OK").length;
  const pct = Math.round((ok / steps.length) * 100);
  const kinds = [...new Set(steps.map((s) => s.kind))];
  const subs = Object.fromEntries(kinds.map((k) => { const ks = steps.filter((s) => s.kind === k); return [KIND_LABEL[k] ?? k, Math.round((ks.filter((s) => marks[s.id] === "OK").length / ks.length) * 100)]; }));
  const pending = steps.length - marked;
  return { pct, pass: pending ? null : ok === steps.length, pending, groups: [], subs };
};
/* ---------- OK/NG check (not OJT): the points come from the training's OK/NG paper ----------
   Without a live OK/NG paper each sub-topic is one point (or the training itself when it has none),
   so a batch can always be checked. A point may belong to a sub-topic; a sub-topic passes when all its points are OK. */
export type OkNgPoint = { id: string; title: string; subtopic?: string; q?: Question };
export const okngPoints = (b: Pick<Batch, "shopId" | "trainingId" | "kind"> & Partial<Pick<Batch, "paper" | "focus" | "retestScope" | "retestOnly" | "tests" | "taken" | "days">>, lang?: Lang, empId?: string): OkNgPoint[] => {
  const t = trainingById(b.trainingId);
  if (!t) return [];
  const paper = batchPaper(b).paper;
  const all: OkNgPoint[] = paper?.questions.length ? paper.questions.map((q) => ({ id: q.id, title: qText(q, lang), subtopic: q.subtopic, q }))
    : t.subtopics.length ? t.subtopics.map((s) => ({ id: `sub:${s.title}`, title: s.title, subtopic: s.title })) : [{ id: "all", title: t.name }];
  // A re-training batch checks only the points of the sub-topics it re-teaches (unless the retest covers all),
  // and per trainee only their own failed ones; a check of some sub-topics only their points (points without a
  // sub-topic always).
  const curTopics = b.tests?.length ? currentTest({ tests: b.tests, taken: b.taken, days: b.days ?? 1 })?.topics ?? [] : [];
  if (!curTopics.length && (b.retestScope === "all" || (!b.focus?.length && !b.retestOnly))) return all;
  const keep = judgedTopicsOf(b, t, empId);
  return all.filter((p) => !p.subtopic || keep.includes(p.subtopic));
};
const okngScore = (b: Batch, empId: string, pre = false): Score | null => {
  if (b.manual?.[empId] === -1 && !pre) return null; // absent
  const pts = okngPoints(b, undefined, empId);
  const marks = (pre ? b.preChecks : b.checks)?.[empId] ?? {};
  if (!pts.length) return null;
  const marked = pts.filter((p) => marks[p.id]).length;
  if (!marked) return null;
  const ok = pts.filter((p) => marks[p.id] === "OK").length;
  const pct = Math.round((ok / pts.length) * 100);
  const titles = [...new Set(pts.map((p) => p.subtopic).filter((s): s is string => !!s))];
  const subs = Object.fromEntries(titles.map((s) => { const ps = pts.filter((p) => p.subtopic === s); return [s, Math.round((ps.filter((p) => marks[p.id] === "OK").length / ps.length) * 100)]; }));
  const pending = pts.length - marked;
  const t = trainingById(b.trainingId)!;
  const fails = pre ? [] : subFails(t, subs);
  return { pct, pass: pending ? null : ok === pts.length, pending, groups: [], subs, subFails: fails };
};
/** Test questions on the taught sub-topics. With a question bank each trainee gets their own random set: the
    seed is batch + trainee + attempt, so a retest gives new questions. Without a seed: a sample set (counts). */
export const batchQuestions = (paper: PaperDoc | null, delivered: string[], seed = "sample"): Question[] => drawQuestions(paper, delivered, seed);
/** Pre-test: objective questions only, from the whole paper (nothing is taught yet). */
export const preTestQuestions = (paper: PaperDoc | null, seed = "sample"): Question[] => drawQuestions(paper, null, `${seed}|pre`, (q) => q.type !== "subjective");
/** The seed for one trainee's set in a batch. */
/** From the second test of a batch on, each test draws its own set (the first test keeps the older seed). */
export const seedOf = (b: Pick<Batch, "id" | "earlier"> & Partial<Pick<Batch, "taken">>, empId: string) => `${b.id}|${empId}|${b.earlier?.[empId]?.length ?? 0}${b.taken?.length ? `|t${b.taken.length}` : ""}`;
/** The sub-topics of the test being given now (empty = the whole course). */
const curTopicsOf = (b: Partial<Pick<Batch, "tests" | "taken" | "days">>) => (b.tests?.length ? currentTest({ tests: b.tests, taken: b.taken, days: b.days ?? 1 })?.topics ?? [] : []);
const onlyCur = (b: Partial<Pick<Batch, "tests" | "taken" | "days">>, list: string[]) => { const c = curTopicsOf(b); return c.length ? list.filter((s) => c.includes(s)) : list; };
/** The sub-topics one trainee is tested on: a re-training batch with "retest failed sub-topics only" asks only
    the ones that trainee failed; otherwise everything taught. A test of some sub-topics asks only those. */
export const testTopicsOf = (b: Batch, empId?: string) => {
  if (b.focus?.length && b.retestScope === "all") return onlyCur(b, trainingById(b.trainingId)?.subtopics.map((s) => s.title) ?? b.delivered);
  if (empId && b.retestOnly?.[empId]?.length) return onlyCur(b, b.retestOnly[empId].filter((s) => b.delivered.includes(s)));
  return onlyCur(b, b.delivered);
};
/** Sub-topics the test being given now covers that are not taught yet (24 Dec): the test cannot open until they are.
    A whole-course test needs everything the batch teaches (a re-training batch teaches only its focus). */
export const untaughtFor = (b: Batch, t: Pick<Training, "subtopics">) => onlyCur(b, b.focus?.length ? b.focus : t.subtopics.map((s) => s.title)).filter((s) => !b.delivered.includes(s));
/** The sub-topics a trainee is judged on in this batch (all, the batch's re-training focus, or their own failed ones),
    and only those of the test being given now. */
export const judgedTopicsOf = (b: Pick<Batch, "focus" | "retestScope" | "retestOnly"> & Partial<Pick<Batch, "tests" | "taken" | "days">>, t: Pick<Training, "subtopics">, empId?: string) => {
  const all = t.subtopics.map((s) => s.title);
  if (b.retestScope === "all") return onlyCur(b, all);
  const own = empId ? b.retestOnly?.[empId] : undefined;
  const keep = own?.length ? own : b.focus?.length ? b.focus : null;
  return onlyCur(b, keep ? keep.filter((s) => all.includes(s)) : all);
};
/** The trainee's retest covers only some sub-topics (re-trained only those, or retest "failed sub-topics only"
    even after re-training the whole training). Their result then keeps the earlier marks of the other sub-topics. */
export const partialRetest = (b: Pick<Batch, "focus" | "retestScope" | "retestOnly">, empId?: string) =>
  b.retestScope !== "all" && (!!b.focus?.length || !!(empId && b.retestOnly?.[empId]?.length));
/** The open test (or pre-test) of one trainee, in sections: one per sub-topic, in the training's order. */
export const openSections = (b: Batch, paper: PaperDoc | null, empId?: string) => {
  const seed = empId ? seedOf(b, empId) : "sample";
  const qs = b.status === "Pre-test open" ? preTestQuestions(paper, seed) : batchQuestions(paper, testTopicsOf(b, empId), seed);
  return sectionsOf(qs, trainingById(b.trainingId)?.subtopics.map((s) => s.title) ?? [], !!paper?.settings.shuffle, seed);
};
/** The same questions in one list, section by section (the order the trainee answers them). */
export const openQuestions = (b: Batch, paper: PaperDoc | null, empId?: string) => openSections(b, paper, empId).flatMap((s) => s.questions);
/** Sub-topics that had to be taught before the test. Must-answer questions were removed (23 Dec): none. */
export const mustTopics = (_paper: PaperDoc | null, _t?: Pick<Training, "subtopics">): string[] => [];
/** Overall pass mark, from the training's rule only (papers no longer have their own pass mark):
    no evaluation = 0 (being there is the pass), OK/NG = 100 (every point OK), else the rule's %. */
export const passMark = (t: Training, _paper?: PaperDoc | null) => (noEval(t) ? 0 : isOkNg(t) ? OKNG_PASS : t.rules.criterion.score);
/** Sub-topics below their own minimum: the sub-topic's own % for test marks, all OK for an OK/NG check,
    none without evaluation. */
export const subFails = (t: Pick<Training, "subtopics" | "rules">, subs: Record<string, number>) =>
  noEval(t) ? [] : t.subtopics.filter((s) => subs[s.title] !== undefined && subs[s.title] < subMarkOf(t, s.title)).map((s) => s.title);

/** A sub-topic's own pass mark. "No criteria" = 0: the sub-topic never fails by itself (only the course total
    counts, and it is never re-trained on its own). OK/NG checks still need every point OK. Questions on a
    sub-topic the training does not list use the training's mark. */
export function subMarkOf(t: Pick<Training, "subtopics" | "rules">, title: string) {
  if (noEval(t)) return 0;
  if (isOkNg(t)) return OKNG_PASS;
  const s = t.subtopics.find((x) => x.title === title);
  if (s?.criterion.type === "None") return 0;
  return s?.criterion.score ?? t.rules.criterion.score;
}
/** The sub-topic has its own minimum (not "No criteria", not without evaluation). */
export const hasSubMark = (t: Pick<Training, "subtopics" | "rules">, title: string) => subMarkOf(t, title) > 0;
/** Why a result is "Not yet" even though its total reached the mark: the sub-topics below their own mark.
    One rule for every screen (batch, Overview matrices, employee profile, exports). */
export type Miss = { title: string; got: number; mark: number };
export const missesOf = (t: Pick<Training, "subtopics" | "rules"> | undefined | null, subs: Record<string, number> | undefined): Miss[] =>
  !t || !subs || noEval(t) ? [] : subFails(t, subs).map((title) => ({ title, got: subs[title], mark: subMarkOf(t, title) }));
/** Short reason, e.g. "PPE usage < 80%" or "PPE usage < 80% +1". */
export const missLabel = (m: Miss[]) => (m.length ? `${m[0].title} < ${m[0].mark}%${m.length > 1 ? ` +${m.length - 1}` : ""}` : "");
/** Full reason for tooltips and exports, e.g. "PPE usage 73% (needs 80%), Fire safety 76% (needs 80%)". */
export const missText = (m: Miss[]) => m.map((x) => `${x.title} ${x.got}% (needs ${x.mark}%)`).join(", ");

/** The marks the app gives an objective answer by itself (before any change by the evaluator). */
export const autoMarks = (q: Question, a?: Answer) => answerMarks(q, a ? { ...a, override: undefined } : a);
/** One trainee's answer sheet for the test being marked: the questions they were asked, in the order they are scored. */
export const sheetQuestions = (b: Batch, empId: string) => batchQuestions(batchPaper(b).paper, testTopicsOf(b, empId), seedOf(b, empId));
/** Marks for one answer, or null while a written answer waits for the evaluator. */
export const answerMarks = (q: Question, a?: Answer): number | null => {
  if (!a) return 0;
  if (a.override && a.marks !== undefined) return Math.max(0, Math.min(q.marks, a.marks));
  if (q.type === "single" || q.type === "multi") return [...(a.choice ?? [])].sort().join(",") === [...q.correct].sort().join(",") ? q.marks : 0;
  if (q.type === "okng") return a.okng === q.okng ? q.marks : 0;
  if (!a.text?.trim()) return 0;
  return a.marks ?? null;
};
/** `subFails` = sub-topics below their own pass mark; any one of them means Not yet, even with a good total. */
export type Score = { pct: number; pass: boolean | null; pending: number; groups: { name: string; pct: number; ok: boolean }[]; subs: Record<string, number>; subFails?: string[] };
/** Result of one trainee in a batch (the test, or the pre-test with `pre`). Null = did not take it.
    Test marks = marks got / marks possible over the questions they were asked (no question groups any more). */
export const scoreOf = (b: Batch, empId: string, pre = false): Score | null => {
  const t = trainingById(b.trainingId);
  if (!t) return null;
  const { paper } = batchPaper(b);
  const a0 = (pre ? b.preAttempts : b.attempts)?.[empId];
  const typed = pre ? b.manualPre : b.manual;
  // Server scores (api) and demo batches keep results without answers; a score the evaluator typed wins over them.
  if (typed?.[empId] === undefined && a0?.status === "Submitted" && a0.seeded) { const pending = a0.seeded.pending ?? 0; const fails = pre ? [] : subFails(t, a0.seeded.subs); return { pct: a0.seeded.pct, pass: pre || pending ? null : meetsMark(a0.seeded.pct, passMark(t)) && !fails.length, pending, groups: [], subs: a0.seeded.subs, subFails: fails }; }
  if (isOjt(t)) return ojtScore(b, empId, pre);
  if (usesOkNg(t)) return okngScore(b, empId, pre);
  if (typed?.[empId] !== undefined) {
    const pct = typed[empId];
    if (pct < 0) return null;
    if (pre) return { pct, pass: null, pending: 0, groups: [], subs: {} };
    const titles = partialRetest(b, empId) || curTopicsOf(b).length ? judgedTopicsOf(b, t, empId) : b.delivered.length ? b.delivered : t.subtopics.map((s) => s.title);
    const own = b.manualSubs?.[empId];
    const subs = Object.fromEntries(titles.map((s) => [s, own?.[s] ?? pct]));
    const fails = subFails(t, subs);
    return { pct, pass: meetsMark(pct, passMark(t)) && !fails.length, pending: 0, groups: [], subs, subFails: fails };
  }
  const a = a0;
  if (!a || a.status !== "Submitted") return null;
  const qs = pre ? preTestQuestions(paper, seedOf(b, empId)) : batchQuestions(paper, testTopicsOf(b, empId), seedOf(b, empId));
  let pending = 0, got = 0, total = 0;
  const sub = new Map<string, [number, number]>();
  qs.forEach((q) => {
    const m = answerMarks(q, a.answers[q.id]);
    if (m === null) pending++;
    got += m ?? 0; total += q.marks;
    if (q.subtopic) { const s = sub.get(q.subtopic) ?? [0, 0]; sub.set(q.subtopic, [s[0] + (m ?? 0), s[1] + q.marks]); }
  });
  const pct = Math.round(total ? (got / total) * 100 : 0);
  const subs = Object.fromEntries([...sub.entries()].map(([s, [g, tot]]) => [s, Math.round(tot ? (g / tot) * 100 : 0)]));
  const fails = pre ? [] : subFails(t, subs);
  return { pct, pass: pending ? null : meetsMark(pct, passMark(t)) && !fails.length, pending, groups: [], subs, subFails: fails };
};

/* ---------- Several tests in one batch (24 Dec) ----------
   `scoreOf` is the test being given now. When a test is saved, every trainee's score goes into `taken` (no score =
   absent, counted as 0 on the test's sub-topics) and the next test starts clean. The batch result combines the saved
   tests: the average of all of them, or the final one. Older batches without saved tests use `scoreOf` as before. */
/** One trainee's score on the current test as it will be saved: their score, or absent (0 on the test's sub-topics). */
export const testRowOf = (b: Batch, empId: string): TakenTest["scores"][string] => {
  const s = scoreOf(b, empId);
  if (s) return { pct: s.pct, subs: s.subs, edited: b.edited?.includes(empId) || undefined };
  const t = trainingById(b.trainingId);
  const topics = t ? judgedTopicsOf(b, t, empId) : [];
  // Marked present but nothing submitted: 0, "Not submitted", never absent (issue 42).
  return { pct: 0, subs: Object.fromEntries(topics.map((x) => [x, 0])), absent: b.present?.[empId] ? undefined : true };
};
/** The batch result of one trainee: the saved tests combined (average, or the final test). Null = absent in every
    test (no result at all). Pass stays open (null) until every planned test is saved. */
export const finalScoreOf = (b: Batch, empId: string): Score | null => {
  const taken = b.taken ?? [];
  if (!taken.length) return scoreOf(b, empId);
  const t = trainingById(b.trainingId);
  if (!t) return null;
  const rows = taken.map((x) => x.scores[empId]).filter((x): x is NonNullable<typeof x> => !!x);
  if (!rows.length || rows.every((r) => r.absent)) return null;
  const final = (b.finalBy ?? "final") === "final";
  const last = rows[rows.length - 1];
  const pct = final ? last.pct : Math.round(rows.reduce((a, r) => a + r.pct, 0) / rows.length);
  // Sub-topic marks: the final test's, or the average over the tests that covered each sub-topic (missed = 0).
  const subs: Record<string, number> = final ? { ...last.subs } : {};
  if (!final) {
    const titles = [...new Set(rows.flatMap((r) => Object.keys(r.subs)))];
    titles.forEach((s) => { const v = rows.filter((r) => r.subs[s] !== undefined).map((r) => r.subs[s]); subs[s] = Math.round(v.reduce((a, x) => a + x, 0) / v.length); });
  }
  const fails = subFails(t, subs);
  const complete = !currentTest(b);
  return { pct, pass: complete ? meetsMark(pct, passMark(t)) && !fails.length : null, pending: 0, groups: [], subs, subFails: fails };
};
/** Attendance, one rule everywhere (28 Dec): attended = sat a test, and the pre-test is a test. One column per test held:
    the pre-test first (once anyone sat it), then each saved test; the current test counts once scored. */
export const attendanceOf = (b: Batch) => {
  const taken = b.taken ?? [];
  const cols: { name: string; at: string; present: (e: string) => boolean }[] = [];
  if (preCount(b) > 0) cols.push({ name: "Pre-test", at: [...b.history].reverse().find((h) => /^Pre-test (closed|entered)/.test(h.what))?.at ?? b.date, present: (e) => !!scoreOf(b, e, true) });
  // Issue 22: present = the evaluator's roll call when the test had one, or anyone who sat it.
  cols.push(...taken.map((x) => ({ name: x.name, at: x.at, present: (e: string) => (!!x.scores[e] && !x.scores[e].absent) || !!x.presentIds?.includes(e) })));
  const cur = currentTest(b);
  if (cur && ["Scoring", "Approval", "Done"].includes(b.status)) cols.push({ name: cur.name, at: new Date().toISOString(), present: (e: string) => !!scoreOf(b, e) || !!b.present?.[e] });
  return cols;
};

/** Answers a trainee might give (prototype "Simulate answers"): steadier people get more right. Written answers wait for scoring. */
const simulate = (qs: Question[], seed: string): Record<string, Answer> => {
  const skill = 0.5 + hash(seed) * 0.45;
  return Object.fromEntries(qs.map((q) => {
    const right = hash(seed + q.id) < skill;
    if (q.type === "single" || q.type === "multi") return [q.id, { choice: right ? [...q.correct] : [(q.correct[0] + 1) % Math.max(2, q.options.length)] }];
    if (q.type === "okng") return [q.id, { okng: right ? q.okng : q.okng === "OK" ? "NG" : "OK" }];
    return [q.id, { text: right ? "Answer as taught in class." : "Not sure." }];
  }));
};


/* ---------- Store ---------- */
export type NewBatch = Pick<Batch, "shopId" | "trainingId" | "categoryIds" | "employeeIds" | "date" | "shift" | "venue" | "kind"> & { name?: string; evaluatorId?: string; from?: string; days?: number; plan?: Record<string, number[]>; offsets?: number[] } & Partial<Pick<Batch, "focus" | "retestOnly" | "retestScope" | "retrainRound" | "tests" | "finalBy">>;
type State = {
  batches: Batch[];
  results: Result[];
  create: (b: NewBatch) => string;
  addPeople: (id: string, empIds: string[]) => void;
  removePerson: (id: string, empId: string) => void;
  /** Gap 7: any status before Done; the reason goes to the history. */
  cancel: (id: string, reason: string) => void;
  /** Gap 7: only a batch that has not started. */
  remove: (id: string) => void;
  /** Moves everyone with no result after the test to a new batch of the same training. Returns the new batch id. */
  moveAbsentees: (id: string, date: string) => string;
  update: (id: string, fn: (b: Batch) => Batch, what?: string) => void;
  /** Sets the batch days (their dates as days after the start) and which sub-topics are taught on which days. */
  setPlan: (id: string, days: number, plan: Record<string, number[]>, offsets?: number[]) => void;
  openTest: (id: string, share: ShareMode, limitMin?: number) => void;
  /** Saves the current test (every trainee's score, absent = 0) and moves on to the next test, or to the result. */
  saveTest: (id: string) => void;
  /** The batch's tests and what decides the result. Tests already held cannot be changed. */
  setTests: (id: string, tests: BatchTest[], finalBy: FinalBy) => void;
  closeTest: (id: string) => void;
  answer: (id: string, empId: string, qid: string, a: Answer) => void;
  submit: (id: string, empId: string) => void;
  simulateAll: (id: string) => void;
  setMarks: (id: string, empId: string, qid: string, marks: number) => void;
  /** The evaluator changes the marks of an answer the app scored by itself; undefined goes back to the app's marks. */
  changeMarks: (id: string, empId: string, qid: string, marks: number | undefined) => void;
  setManual: (id: string, empId: string, pct: number | undefined) => void;
  /** Pre-test score typed in for trainings without a question paper (-1 = absent, undefined = clear). */
  setManualPre: (id: string, empId: string, pct: number | undefined) => void;
  /** One OK/NG mark for a trainee: a point of the OK/NG check or a step of the station checklist. */
  setCheck: (id: string, empId: string, pointId: string, v: "OK" | "NG", pre?: boolean) => void;
  /** The pre-test (typed or OK/NG) is entered: teaching starts. */
  endPre: (id: string) => void;
  /** One sub-topic's marks for one trainee; their overall result becomes the average of their sub-topic marks. */
  setManualSub: (id: string, empId: string, title: string, pct: number) => void;
  retest: (id: string, empIds: string[]) => void;
  sendForApproval: (id: string) => void;
  approve: (id: string, note?: string) => void;
  orderSecondTest: (id: string, note: string) => void;
  /** Out of attempts: the deciding role records its choice for one trainee. */
  decide: (id: string, empId: string, choice: string) => void;
};
export const editable = (b: Batch) => !["Scoring", "Approval", "Done"].includes(b.status);
export const batchPath = (b: Pick<Batch, "id">) => `/training/batch/${encodeURIComponent(b.id)}`;
/** @deprecated name kept for callers: same as batchPath. */
export const sessionPath = batchPath;
/** Day `n` (1-based) of a batch from its start date: one calendar day after another. A day that falls on a
    Sunday is not skipped; the day plan marks it as Sunday. */
export const workDay = (start: string, day: number) => { const d = new Date(start); d.setDate(d.getDate() + day - 1); return isoDay(d); };
/** A date `n` days after `iso` (dates only, no time zone shifts). */
export const addDays = (iso: string, n: number) => { const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Whole days from `a` to `b`. */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / DAY);
/** Date of a batch's day. The trainer picks the dates on the schedule calendar (24 Dec), so days can be weeks apart;
    older batches run day after day from the start date. */
export const batchDay = (b: Pick<Batch, "date"> & { offsets?: number[]; trainingId?: string }, day: number) => {
  const o = b.offsets?.[day - 1];
  return o !== undefined ? addDays(b.date, o) : dayDate(b.date, day);
};
export const endDay = (b: Pick<Batch, "date" | "days" | "offsets"> & { trainingId?: string }) => batchDay(b, b.days);
/** The batch runs on this day (its first day through its last). */
export const runsOn = (b: Pick<Batch, "date" | "days" | "offsets"> & { trainingId?: string }, day: string) => dayOfBatch(b, day) > 0;
export const isCompleted = (b: Batch) => b.status === "Done";
/** Usual number of days for a training (8 teaching hours a day). */
export const daysFor = (t: Pick<Training, "hours">) => Math.max(1, Math.ceil(t.hours / 8));
/** Sub-topics spread evenly over the days, in order. */
export const defaultPlan = (subs: string[], days: number): Record<string, number> => Object.fromEntries(subs.map((s, i) => [s, Math.min(days, Math.floor((i * days) / Math.max(1, subs.length)) + 1)]));
/** Which day of the batch a date is (1-based), or 0 when the batch does not run that day. */
export const dayOfBatch = (b: Pick<Batch, "date" | "days" | "offsets"> & { trainingId?: string }, iso: string) => { for (let d = 1; d <= b.days; d++) if (batchDay(b, d) === iso) return d; return 0; };
/** The days a sub-topic is taught on, in order ([1] for single-day batches). */
export const topicDays = (b: Pick<Batch, "plan" | "days">, sub: string): number[] => {
  if (b.days <= 1) return [1];
  const v = b.plan?.[sub];
  const list = [...new Set((Array.isArray(v) ? v : [v ?? 1]).map((d) => Math.max(1, Math.min(b.days, d))))].sort((x, y) => x - y);
  return list.length ? list : [1];
};
const stamp = (b: Batch, what: string): Batch => ({ ...b, history: [{ at: new Date().toISOString(), by: getMe().name, what }, ...b.history] });
const tName = (b: Pick<Batch, "trainingId">) => trainingById(b.trainingId)?.name ?? b.trainingId;
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(new Date(iso).getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
/** The training's name (the date has its own column, so it is not repeated here). */
export const defaultBatchName = (trainingId: string, kind: Batch["kind"]) => { const t = trainingById(trainingId); return `${t?.name ?? trainingId}${kind === "refresher" && !t?.refresherFor ? " refresher" : ""}`; };
export const approvalChain = (t: Training): ApprovalStep[] => t.approverRoles.map((r, i) => ({ roleId: r, status: i === 0 ? "pending" : "waiting" }));
export const currentApproval = (b: Batch) => b.approvals.find((s) => s.status === "pending");
/** The step's role holder may act; the central team may act on any step. */
export const canApprove = (b: Batch, roleIds: string[], meId?: string) => {
  const s = currentApproval(b);
  if (!s || b.status !== "Approval") return false;
  const held = meId ? rolesIn(meId, b.shopId) : roleIds;
  if (held.includes("central")) return true;
  if (meId && s.signed?.includes(meId)) return false;
  // Roles signing at the same time: any role of the step that has not signed yet.
  if (s.with?.length) return [s.roleId, ...s.with].some((r) => !s.signedRoles?.includes(r) && held.includes(r));
  return held.includes(s.roleId) && (!meId || !s.forIds?.length || s.forIds.includes(meId));
};
/** When a step that just became pending is due (from its time limit). */
const dueAt = (d?: Due) => (d ? new Date(Date.now() + d.days * DAY).toISOString() : undefined);
/** An extra step runs only when its "if" holds for this batch's results. */
export const stepApplies = (b: Batch, s: Pick<FlowStep, "when" | "low">) => {
  const sc = b.employeeIds.map((e) => finalScoreOf(b, e)).filter((x): x is Score => !!x);
  if (s.when === "anyFail") return sc.some((x) => x.pass === false);
  if (s.when === "allPass") return sc.length > 0 && sc.every((x) => x.pass);
  if (s.when === "low") return sc.some((x) => x.pct < (s.low ?? 60));
  return true;
};
/** Results are final: tell the roles the workflow names ("Tell someone"). */
const tellInformed = (b: Batch) => {
  const f = batchWorkflowOf(b);
  const t = trainingById(b.trainingId);
  if (!f || !t || !hasResultFlow(t)) return;
  flowInformed(f).forEach((r) => logActivity({ verb: "told", what: `${roleName(r)}: ${tName(b)} results are final`, to: batchPath(b), shopId: b.shopId }));
  // The same as a notice in their Notifications.
  const done = useEvaluation.getState().batches.find((x) => x.id === b.id) ?? b;
  const passed = done.employeeIds.filter((e) => finalScoreOf(done, e)?.pass).length;
  if (flowInformed(f).length) notifyRoles(b.shopId, flowInformed(f), `${b.name}: results are final`, batchPath(b), `${tName(b)} · ${passed} of ${done.employeeIds.length} passed`);
};
/** Time limits on result approvals: a step past its time is approved by the system, passed to another role, or
    reminded once. Run when the Evaluator or Approvals screen opens (the prototype has no clock job). */
export const checkBatchDeadlines = () => {
  if (isApi()) return; // the server's batch-deadlines job does this
  const late = useEvaluation.getState().batches.filter((b) => b.status === "Approval" && b.approvals.some((s) => s.status === "pending" && s.due && s.dueAt && !s.late && s.dueAt < new Date().toISOString()));
  late.forEach((b) => {
    const i = b.approvals.findIndex((s) => s.status === "pending");
    const s = b.approvals[i];
    if (s.due!.then === "auto") {
      const approvals = b.approvals.map((x, k) => (k === i ? { ...x, status: "approved" as const, byId: "System", at: new Date().toISOString(), note: "Approved automatically: past the time limit" } : k === i + 1 ? { ...x, status: "pending" as const, dueAt: dueAt(x.due) } : x));
      const done = i === b.approvals.length - 1;
      useEvaluation.getState().update(b.id, (x) => ({ ...x, approvals, status: done ? "Done" : "Approval" }), "Step approved automatically (past its time limit)");
      if (done) { useEvaluation.setState((st) => ({ results: [...resultsFrom({ ...b, approvals, status: "Done" }), ...st.results] })); tellInformed(b); }
    } else {
      const to = s.due!.then === "escalate" ? s.due!.to ?? s.roleId : s.roleId;
      useEvaluation.getState().update(b.id, (x) => ({ ...x, approvals: x.approvals.map((y, k) => (k === i ? { ...y, roleId: to, forIds: to === y.roleId ? y.forIds : undefined, late: true } : y)) }), s.due!.then === "escalate" ? `Past its time limit: passed to ${roleName(to)}` : `Past its time limit: ${roleName(s.roleId)} reminded`);
    }
  });
};
export const approverName = (s: ApprovalStep, shopId: string) => {
  if (s.byId) return personById(s.byId)?.name ?? s.byId;
  const ids = s.forIds ?? (s.forId ? [s.forId] : []);
  if (ids.length === 1) return personById(ids[0])?.name ?? ids[0];
  if (ids.length > 1) return `${roleName(s.roleId)} (any of ${ids.length})`;
  return personForRole(s.roleId, shopId)?.name ?? roleName(s.roleId);
};
/** After the test: everyone without a result was absent (with several tests: absent from every one of them). */
export const absenteesOf = (b: Batch) => (["Scoring", "Approval", "Done"].includes(b.status) ? b.employeeIds.filter((e) => !(b.taken?.length && !currentTest(b) ? finalScoreOf(b, e) : scoreOf(b, e))) : []);
/** The batch still has its pre-test ahead (pre-test + post-test, any way of scoring; not with no evaluation). */
export const prePending = (b: Pick<Batch, "status" | "retrainRound">, t: Training) => t.rules.testPlan === "prepost" && !noEval(t) && b.status === "Planned" && !b.retrainRound; // re-training: no pre-test
/** How many trainees have a pre-test result. */
export const preCount = (b: Batch) => b.employeeIds.filter((e) => scoreOf(b, e, true)).length;
/* ---------- The pathway journey drives batches: attempts, escalation, batch result workflow, de-skill ---------- */
/** The live journey stage that holds this training in a category's pathway. */
export const stageOf = (shopId: string, categoryId: string, trainingId: string): Stage | undefined =>
  usePathways.getState().docs[pathwayKey(scopeFor(shopById(shopId), categoryId))]?.live?.journey.stages.find((s) => s.trainingIds.includes(trainingId));
/** A batch's stage: the first of its categories whose journey holds the training. */
export const batchStage = (b: Pick<Batch, "shopId" | "trainingId" | "categoryIds">) => b.categoryIds.map((c) => stageOf(b.shopId, c, b.trainingId)).find(Boolean);
/** The batch's result workflow: its training's own workflow (Workflows › Evaluate & approve). */
export const batchWorkflowOf = (b: Pick<Batch, "trainingId">): ResultFlow | undefined => { const t = trainingById(b.trainingId); return t ? flowOf(t) : undefined; };
/** Role that conducts the test. */
export const conductRole = (b: Pick<Batch, "shopId" | "trainingId" | "categoryIds">) => batchWorkflowOf(b)?.conductRole ?? "";
/** Roles that approve the results, in order: the reviewer (and the final role when it signs every batch);
    after a second test only the final role (e.g. DPM). */
export const resultRoles = (b: Pick<Batch, "shopId" | "trainingId" | "categoryIds" | "secondTest">): string[] => {
  const w = batchWorkflowOf(b);
  if (!w) return [];
  return flowApprovers(w, !!b.secondTest);
};
/** A second test may be ordered once per batch, when the training's workflow allows one. */
/** Not any more (24 Dec): a retest is only held after re-training, in its own re-training batch. */
export const secondTestAllowed = (_b: Batch) => false;
/** Attempts a trainee may take (the stage's "Attempts"), how many they used, and what happens after the last one. */
export const attemptsOf = (b: Batch, empId: string) => {
  const st = batchStage(b);
  const max = st?.attempts ?? Infinity;
  const used = (b.earlier?.[empId]?.length ?? 0) + 1;
  return { max, used, left: max - used, escalate: st?.onFail === "Escalate" ? { roleId: st.escalateTo ?? "", choices: st.decisions } : undefined };
};
/** Who may teach, test and score a batch: its evaluator, anyone with the conducting role, the shop admin and the central team. */
export const canRun = (b: Batch, me: { id: string; roleIds: string[] }) => !b.hold && (me.id === b.evaluatorId || rolesIn(me.id, b.shopId).some((r) => r === conductRole(b) || r === "central" || !!(useMasters.getState().perms[r] as string[] | undefined)?.includes("fn:evaluator.scores")));
const catsOf = (empIds: string[]) => { const ps = usePeople.getState().people; return [...new Set(empIds.map((e) => ps.find((p) => p.id === e)?.categoryId).filter((c): c is string => !!c))]; };

/** The person's latest result on a training (any kind), or undefined. */
export const latestResult = (results: Result[], empId: string, trainingId: string) =>
  results.filter((r) => r.empId === empId && r.trainingId === trainingId).sort((a, z) => z.date.localeCompare(a.date))[0];
const resultsFrom = (b: Batch): Result[] => b.employeeIds.flatMap((e) => {
  const s = finalScoreOf(b, e);
  if (!s) return [];
  const pre = scoreOf(b, e, true);
  const t = trainingById(b.trainingId);
  // A re-training batch that retested only the failed sub-topics keeps the sub-topics passed before:
  // the result is the latest mark of every sub-topic, and it passes when all of them pass.
  let { pct, subs } = s;
  let pass = !!s.pass;
  if (t && partialRetest(b, e)) {
    const prev = latestResult(useEvaluation.getState().results, e, b.trainingId);
    if (prev) {
      subs = { ...prev.subs, ...s.subs };
      const vals = Object.values(subs);
      pct = vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : pct;
      pass = !subFails(t, subs).length && (isOkNg(t) ? vals.every((v) => v >= OKNG_PASS) : meetsMark(pct, passMark(t)));
    }
  }
  return [{ id: uid("res"), empId: e, shopId: b.shopId, trainingId: b.trainingId, batchId: b.id, date: b.date, kind: b.kind, pct, pass, pre: pre?.pct, subs, attempts: (b.earlier?.[e]?.length ?? 0) + 1,
    rewardIds: pass ? t?.rules.rewardIds : undefined, decision: b.decisions?.[e]?.choice, retrain: b.retrainRound ? { round: b.retrainRound, focus: b.focus ?? [] } : undefined }];
});

/* ---------- Workflows › Forming a batch ----------
   With a workflow, a new batch is sent for approval and cannot start teaching until it is approved.
   Sent back: it stays on hold with the note; "Send again" asks once more. No workflow: it can start at once. */
export const askToStart = (id: string) => {
  const b = useEvaluation.getState().batches.find((x) => x.id === id);
  if (!b) return;
  // api mode: BatchPage "Send again"; inside create the server asks by itself.
  if (isApi() && !busy()) remoteEvaluation.askToStart(id);
  const steps = flowSteps("batch", b.shopId);
  if (!steps) { if (b.hold) useEvaluation.getState().update(id, (x) => ({ ...x, hold: undefined })); return; }
  const rid = useApprovals.getState().submit({
    kind: "batch", shopId: b.shopId, parts: [{ kind: "batch", id, label: b.name, version: "New" }], title: b.name, version: "new batch", link: batchPath(b), note: "",
    diff: [{ kind: "added", section: "Batch", label: "Training", after: tName(b) }, { kind: "added", section: "Batch", label: "Trainees", after: String(b.employeeIds.length) }, { kind: "added", section: "Batch", label: "Starts", after: b.date }], steps,
  });
  const r = useApprovals.getState().list.find((x) => x.id === rid);
  if (r && r.status === "pending") useEvaluation.getState().update(id, (x) => ({ ...x, hold: { requestId: rid, status: "pending" } }), "Sent for approval to start");
};
registerApprovalHandler("batch", {
  onApproved: (ids) => ids.forEach((id) => useEvaluation.getState().update(id, (x) => ({ ...x, hold: undefined }), "Approved: the batch can start")),
  onSentBack: (ids, _r, note) => ids.forEach((id) => useEvaluation.getState().update(id, (x) => ({ ...x, hold: x.hold && { ...x.hold, status: "returned", note } }), `Sent back: ${note}`)),
  onWithdrawn: (ids) => ids.forEach((id) => useEvaluation.getState().update(id, (x) => ({ ...x, hold: x.hold && { ...x.hold, status: "returned", note: "Withdrawn" } }))),
});

/* ---------- Re-training (item 9): who failed, and what they re-train ----------
   Each failed result (not yet in an open batch of the same training) is due for re-training, following the training's
   workflow: only the failed sub-topics or the whole training, up to N rounds; after the last round someone decides,
   the whole training starts again, or it stops (Not passed). */
/** `focus` = what is re-taught (empty = the whole training); `retest` = what their retest asks (empty = everything). */
export type RetrainDue = { trainingId: string; empId: string; focus: string[]; retest: string[]; round: number; last: boolean; decideRole?: string; date: string };
export const retrainDueOf = (shopId: string, batches: Batch[], results: Result[]): RetrainDue[] => {
  const latest = new Map<string, Result>();
  results.filter((r) => r.shopId === shopId && r.kind === "new").forEach((r) => { const k = `${r.empId}|${r.trainingId}`; const cur = latest.get(k); if (!cur || r.date > cur.date || (r.date === cur.date && (r.retrain?.round ?? 0) > (cur.retrain?.round ?? 0))) latest.set(k, r); });
  return [...latest.values()].flatMap((r): RetrainDue[] => {
    if (r.pass) return [];
    const t = trainingById(r.trainingId);
    if (!t || t.closed || noEval(t)) return [];
    if (batches.some((b) => b.status !== "Done" && b.trainingId === r.trainingId && b.employeeIds.includes(r.empId))) return [];
    const rule = failRuleOf(t);
    const round = r.retrain?.round ?? 0;
    const failed = subFails(t, r.subs);
    const base = { trainingId: r.trainingId, empId: r.empId, round: round + 1, date: r.date };
    const retest = rule.retest === "failed" ? failed : [];
    if (round >= rule.tries) {
      if (rule.after === "stop") return [];
      // "Whole training again" after the last round: re-taught and retested in full.
      return [{ ...base, focus: rule.after === "whole" ? [] : failed, retest: rule.after === "whole" ? [] : retest, last: true, decideRole: rule.after === "decide" ? rule.decideRole : undefined }];
    }
    return [{ ...base, focus: rule.retrain === "failed" ? failed : [], retest, last: false }];
  });
};
export const useRetrainDue = (shopId: string) => {
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  return useMemo(() => retrainDueOf(shopId, batches, results), [shopId, batches, results]);
};
/** Forms the re-training batch for some people of one training: it re-teaches the union of their failed
    sub-topics (or the whole training), and each retest asks what the workflow says. Returns the batch id. */
export const formRetrain = (shopId: string, trainingId: string, due: RetrainDue[], date: string) => {
  const t = trainingById(trainingId)!;
  const rule = failRuleOf(t);
  const whole = due.some((d) => !d.focus.length);
  const focus = whole ? [] : [...new Set(due.flatMap((d) => d.focus))];
  const last = useEvaluation.getState().batches.find((b) => b.trainingId === trainingId);
  return run(() => useEvaluation.getState().create({
    shopId, trainingId, categoryIds: [], employeeIds: due.map((d) => d.empId), date, shift: last?.shift ?? "A", venue: last?.venue ?? (__LOCAL_DATA__ ? "Training room 2" : ""), kind: "new",
    name: `${t.name} · re-training${focus.length ? `: ${focus.join(", ")}` : ""}`,
    // Each person's retest: their own failed sub-topics when the workflow says so, even if the whole training is re-taught.
    focus, retestScope: rule.retest, retestOnly: due.some((d) => d.retest.length) ? Object.fromEntries(due.filter((d) => d.retest.length).map((d) => [d.empId, d.retest])) : undefined,
    retrainRound: Math.max(...due.map((d) => d.round)), days: focus.length ? 1 : undefined,
    tests: [{ id: uid("tst"), name: "Retest", topics: [], day: 1 }], finalBy: "final",
  }), (id) => { if (isApi() && id) remoteEvaluation.formRetrain(id, shopId, trainingId, due.map((d) => d.empId), date); });
};
const newId = (code: string, date: string, taken: Batch[]) => {
  const d = new Date(date);
  const base = `B-${code.replace(/[^A-Z0-9]/gi, "")}-${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  let id = base, n = 2;
  while (taken.some((b) => b.id === id)) id = `${base}-${n++}`;
  return id;
};

export const useEvaluation = create<State>((set, get) => ({
  batches: [],
  results: [],
  create: (p) => {
    const t = trainingById(p.trainingId)!;
    const id = newId(t.code, p.date, get().batches);
    const cats = p.categoryIds.length ? p.categoryIds : catsOf(p.employeeIds);
    const flow = flowOf(t);
    const evaluatorId = p.evaluatorId ?? stepPerson(flow.conductRole, p.shopId, flow.conductPeople)?.id ?? personForRole(conductRole({ shopId: p.shopId, trainingId: t.id, categoryIds: cats }), p.shopId)?.id ?? personForRole(t.evaluatorRole, p.shopId)?.id ?? getMe().id;
    const name = p.name?.trim() || defaultBatchName(t.id, p.kind);
    const b: Batch = {
      id, name, shopId: p.shopId, trainingId: t.id, categoryIds: p.categoryIds.length ? p.categoryIds : catsOf(p.employeeIds), kind: p.kind, employeeIds: p.employeeIds, date: p.date,
      days: Math.max(1, p.days ?? pathwayDays(p.shopId, t.id, cats)), plan: p.plan, offsets: p.offsets, shift: p.shift, venue: p.venue, evaluatorId, status: "Planned", delivered: [], share: "devices", attempts: {}, approvals: [], from: p.from,
      focus: p.focus?.length ? p.focus : undefined, retestOnly: p.retestOnly, retestScope: p.retestScope, retrainRound: p.retrainRound,
      // The trainer's tests (one test of the whole course on the last day unless they planned more).
      tests: p.tests?.length ? p.tests : defaultTests(Math.max(1, p.days ?? pathwayDays(p.shopId, t.id, cats))), finalBy: p.finalBy ?? (p.tests && p.tests.length > 1 ? "average" : "final"), taken: [],
      history: [{ at: new Date().toISOString(), by: getMe().name, what: p.from ? `Formed from the absentees of ${get().batches.find((x) => x.id === p.from)?.name ?? p.from}` : p.retrainRound ? `Re-training round ${p.retrainRound}${p.focus?.length ? `: ${p.focus.join(", ")}` : ": whole training"}` : "Batch formed" }], createdAt: new Date().toISOString(),
    };
    set((s) => ({ batches: [b, ...s.batches] }));
    logActivity({ verb: "formed", what: `batch ${name} (${p.employeeIds.length} people)`, to: batchPath(b), shopId: p.shopId });
    askToStart(id);
    return id;
  },
  addPeople: (id, empIds) => get().update(id, (b) => { const all = [...new Set([...b.employeeIds, ...empIds])]; return { ...b, employeeIds: all, categoryIds: [...new Set([...b.categoryIds, ...catsOf(empIds)])] }; }, `Added ${empIds.length === 1 ? "1 person" : `${empIds.length} people`}`),
  removePerson: (id, empId) => get().update(id, (b) => ({ ...b, employeeIds: b.employeeIds.filter((e) => e !== empId) }), "Removed a person"),
  cancel: (id, reason) => get().update(id, (b) => ({ ...b, status: "Cancelled" }), `Cancelled: ${reason}`),
  remove: (id) => set((s) => ({ batches: s.batches.filter((b) => b.id !== id) })),
  moveAbsentees: (id, date) => {
    const b = get().batches.find((x) => x.id === id)!;
    const abs = absenteesOf(b);
    if (!abs.length) return "";
    const nid = get().create({ shopId: b.shopId, trainingId: b.trainingId, categoryIds: catsOf(abs), employeeIds: abs, date, shift: b.shift, venue: b.venue, kind: b.kind, from: b.id });
    get().update(id, (x) => ({ ...x, employeeIds: x.employeeIds.filter((e) => !abs.includes(e)), moved: [...(x.moved ?? []), { empIds: abs, to: nid, at: new Date().toISOString() }] }), `${abs.length === 1 ? "1 absentee" : `${abs.length} absentees`} moved to a new batch`);
    toast(`${abs.length === 1 ? "1 absentee" : `${abs.length} absentees`} moved to a new batch on ${shortDay(date)}`, { tone: "ok" });
    return nid;
  },
  update: (id, fn, what) => set((s) => ({ batches: s.batches.map((b) => (b.id === id ? (what ? stamp(fn(b), what) : fn(b)) : b)) })),
  setPlan: (id, days, plan, offsets) => get().update(id, (b) => ({ ...b, days: Math.max(1, days), plan, offsets }), `Schedule set: ${days === 1 ? "1 day" : `${days} days`}`),
  openTest: (id, share, limitMin) => {
    const b = get().batches.find((x) => x.id === id)!;
    const t = trainingById(b.trainingId)!;
    const pre = prePending(b, t);
    // No test (or pre-test) without its paper.
    if (batchMissingPaper(b)) { toast(`No paper for ${t.name} yet: the test waits for it`, { tone: "bad" }); return; }
    // A test cannot open while a sub-topic it covers is not taught (the pre-test comes before teaching).
    const missing = pre ? [] : untaughtFor(b, t);
    if (missing.length) { toast(`Teach ${missing.join(", ")} first`, { tone: "bad" }); return; }
    // Fix the paper version for the whole batch the first time a test opens.
    const cur = batchPaper(b);
    const pin = !b.paper && cur.paper ? { key: cur.key, version: cur.version, doc: cur.paper } : b.paper;
    // A printed paper or one shown on the screen has no answers in the app: the evaluator types the marks (or uploads them).
    const manual = !pre && isManualMode(share);
    const name = testLabel(b);
    get().update(id, (x) => ({ ...x, status: pre ? "Pre-test open" : manual ? "Scoring" : "Test open", share, attempts: pre ? {} : x.attempts, paper: pin, limit: limitMin && limitMin > 0 ? { min: Math.min(240, Math.round(limitMin)) } : undefined }), `${pre ? "Pre-test opened" : `${name} opened${manual ? (share === "paper" ? " on paper" : " on the screen") : ""}`}${pin && !b.paper ? ` (paper v${pin.version})` : ""}`);
    toast(pre ? "Pre-test is open" : manual ? `${name}: enter the marks` : "Test is open", { tone: "ok" });
  },
  saveTest: (id) => {
    const b = get().batches.find((x) => x.id === id)!;
    const cur = currentTest(b);
    if (!cur) return;
    const scores = Object.fromEntries(b.employeeIds.map((e) => [e, testRowOf(b, e)]));
    const taken: TakenTest = { testId: cur.id, name: cur.name, topics: cur.topics, at: new Date().toISOString(), mode: b.share, limitMin: b.limit?.min, scores };
    const next = currentTest({ ...b, taken: [...(b.taken ?? []), taken] });
    const absent = Object.values(scores).filter((s) => s.absent).length;
    // The next test starts clean; the batch goes back to teaching. After the last test the batch result is ready.
    get().update(id, (x) => ({ ...x, taken: [...(x.taken ?? []), taken], tests: testsOf(x), attempts: {}, limit: undefined, earlier: {}, manual: {}, manualSubs: {}, checks: {}, edited: [], secondTest: false, status: next ? "Training" : "Scoring" }),
      `${cur.name} saved${absent ? ` (${absent} absent, counted 0)` : ""}`);
  },
  setTests: (id, tests, finalBy) => get().update(id, (b) => {
    // Tests already held stay as they were; the rest can be changed until the batch is sent for approval.
    // Their day number follows the new schedule (a date added before them moves them to a later day number).
    const kept = (b.taken ?? []).map((x) => testsOf(b).find((y) => y.id === x.testId)).filter((x): x is BatchTest => !!x)
      .map((k) => ({ ...k, day: tests.find((x) => x.id === k.id)?.day ?? k.day }));
    const rest = tests.filter((x) => !kept.some((k) => k.id === x.id));
    return { ...b, tests: [...kept, ...rest], finalBy };
  }, `Tests set: ${plural(tests.length, "test")}, passed by ${finalBy === "average" ? "the average" : "the final test"}`),
  closeTest: (id) => {
    const b = get().batches.find((x) => x.id === id)!;
    // Anyone still answering is submitted with what they have (same as time up).
    const stop = (at: Record<string, Attempt>) => Object.fromEntries(Object.entries(at).map(([e, a]) => [e, a.status === "Answering" && Object.keys(a.answers).length ? { ...a, status: "Submitted" as const, at: new Date().toISOString() } : a]));
    if (b.status === "Pre-test open") get().update(id, (x) => ({ ...x, status: "Training", preAttempts: stop(x.attempts), attempts: {}, limit: undefined }), "Pre-test closed");
    else get().update(id, (x) => ({ ...x, status: "Scoring", attempts: stop(x.attempts) }), "Test closed");
  },
  answer: (id, empId, qid, a) => get().update(id, (b) => ({ ...b, attempts: { ...b.attempts, [empId]: { ...b.attempts[empId], status: b.attempts[empId]?.status ?? "Answering", answers: { ...(b.attempts[empId]?.answers ?? {}), [qid]: a } } } })),
  submit: (id, empId) => get().update(id, (b) => ({ ...b, attempts: { ...b.attempts, [empId]: { ...b.attempts[empId], answers: b.attempts[empId]?.answers ?? {}, status: "Submitted", at: new Date().toISOString() } } })),
  simulateAll: (id) => {
    const b = get().batches.find((x) => x.id === id)!;
    const paper = batchPaper(b).paper;
    // Everyone but the last trainee answers, so the demo always has one absentee to move.
    const who = b.employeeIds.filter((e) => b.attempts[e]?.status !== "Submitted").slice(0, Math.max(1, b.employeeIds.length - (b.employeeIds.length > 2 && b.status === "Test open" ? 1 : 0)));
    get().update(id, (x) => ({ ...x, attempts: { ...x.attempts, ...Object.fromEntries(who.map((e) => [e, { status: "Submitted" as const, answers: simulate(openQuestions(x, paper, e), `${x.id}${e}${x.status}${x.earlier?.[e]?.length ?? 0}`), at: new Date().toISOString() }])) } }), "Answers came in");
  },
  setMarks: (id, empId, qid, marks) => get().update(id, (b) => ({ ...b, attempts: { ...b.attempts, [empId]: { ...b.attempts[empId], answers: { ...b.attempts[empId].answers, [qid]: { ...b.attempts[empId].answers[qid], marks } } } } })),
  changeMarks: (id, empId, qid, marks) => get().update(id, (b) => {
    const at = b.attempts[empId] ?? { status: "Submitted" as const, answers: {} };
    const a = at.answers[qid] ?? {};
    const next = marks === undefined ? { ...a, override: undefined, marks: undefined } : { ...a, override: true, marks };
    const answers = { ...at.answers, [qid]: next };
    // "Changed" on the trainee while any of their answers carries the evaluator's marks.
    const changed = Object.values(answers).some((x) => x.override);
    const edited = changed ? [...new Set([...(b.edited ?? []), empId])] : (b.edited ?? []).filter((e) => e !== empId || b.manual?.[e] !== undefined);
    return { ...b, attempts: { ...b.attempts, [empId]: { ...at, answers } }, edited };
  }),
  // A typed score replaces the automatic one (it is marked "changed" when the trainee also has answers or checks).
  setManual: (id, empId, pct) => get().update(id, (b) => {
    const m = { ...(b.manual ?? {}) };
    if (pct === undefined) delete m[empId]; else m[empId] = pct;
    const auto = !!b.attempts[empId] || !!b.checks?.[empId];
    const edited = (b.edited ?? []).filter((x) => x !== empId).concat(pct !== undefined && auto ? [empId] : []);
    const manualSubs = pct === undefined && b.manualSubs?.[empId] ? Object.fromEntries(Object.entries(b.manualSubs).filter(([k]) => k !== empId)) : b.manualSubs;
    return { ...b, manual: m, edited, manualSubs };
  }),
  setManualPre: (id, empId, pct) => get().update(id, (b) => { const m = { ...(b.manualPre ?? {}) }; if (pct === undefined) delete m[empId]; else m[empId] = pct; return { ...b, manualPre: m }; }),
  setCheck: (id, empId, pointId, v, pre) => get().update(id, (b) => {
    const key = pre ? "preChecks" : "checks";
    const all = { ...(b[key] ?? {}) };
    all[empId] = { ...(all[empId] ?? {}), [pointId]: v };
    return { ...b, [key]: all };
  }),
  endPre: (id) => get().update(id, (b) => ({ ...b, status: "Training" }), "Pre-test entered"),
  setManualSub: (id, empId, title, pct) => get().update(id, (b) => {
    const t = trainingById(b.trainingId);
    const own = { ...(b.manualSubs?.[empId] ?? {}), [title]: pct };
    const titles = t ? judgedTopicsOf(b, t, empId) : [];
    const vals = titles.map((x) => own[x] ?? 0);
    const auto = !!b.attempts[empId] || !!b.checks?.[empId];
    const edited = auto ? [...new Set([...(b.edited ?? []), empId])] : b.edited;
    return { ...b, edited, manualSubs: { ...(b.manualSubs ?? {}), [empId]: own }, manual: { ...(b.manual ?? {}), [empId]: Math.round(vals.reduce((a, v) => a + v, 0) / Math.max(1, vals.length)) } };
  }),
  retest: (id, empIds) => get().update(id, (b) => {
    const attempts = { ...b.attempts };
    const earlier = { ...(b.earlier ?? {}) };
    const manual = { ...(b.manual ?? {}) };
    const checks = { ...(b.checks ?? {}) };
    empIds.forEach((e) => {
      const prev = attempts[e] ?? (checks[e] ? { status: "Submitted" as const, answers: {}, seeded: { pct: ojtScore(b, e)?.pct ?? 0, subs: ojtScore(b, e)?.subs ?? {} } } : undefined);
      if (prev) earlier[e] = [...(earlier[e] ?? []), prev];
      delete attempts[e]; delete manual[e]; delete checks[e];
    });
    return { ...b, status: "Test open", attempts, earlier, manual, checks, approvals: [] };
  }, `Retest for ${empIds.length} ${empIds.length === 1 ? "person" : "people"}`),
  sendForApproval: (id) => {
    // The last test is saved first; with tests still to give, nothing is sent yet.
    if (currentTest(get().batches.find((x) => x.id === id)!)) get().saveTest(id);
    const b = get().batches.find((x) => x.id === id)!;
    if (currentTest(b)) { toast(`${testLabel(b)} is still to give`, { tone: "info" }); return; }
    const t = trainingById(b.trainingId);
    const f = batchWorkflowOf(b);
    // No result workflow = results are approved at once. Extra steps run only when their "if" holds (someone fails,
    // everyone passes, someone scores below X %). The named people per step, how many must sign, who signs with them.
    const steps = !f || !t || !hasResultFlow(t) ? [] : flowApproverSteps(f, !!b.secondTest).filter((s) => stepApplies(b, s));
    const chain: ApprovalStep[] = steps.map((s, i) => {
      const n = stepPeople(s.roleId, b.shopId, s.people).length;
      const need = s.sign === "all" ? n : s.sign === "n" ? Math.max(1, Math.min(n, s.n ?? 1)) : 1;
      const due = s.due ?? f?.due;
      return { roleId: s.roleId, status: i === 0 ? "pending" : "waiting", forIds: s.people?.length ? s.people : undefined, need: need > 1 ? need : undefined,
        with: s.with?.filter((x) => x.roleId).map((x) => x.roleId), due, dueAt: i === 0 ? dueAt(due) : undefined };
    });
    if (!chain.length) {
      get().update(id, (x) => ({ ...x, status: "Done" }), t && !hasResultFlow(t) ? "Auto-approved: the training has no result workflow" : "Results final (no approval step applies)");
      const res = resultsFrom(get().batches.find((x) => x.id === id)!);
      set((s) => ({ results: [...res, ...s.results] }));
      tellInformed(b);
      toast(`Results are final: ${res.filter((r) => r.pass).length} of ${res.length} passed`, { tone: "ok" });
      return;
    }
    get().update(id, (x) => ({ ...x, status: "Approval", approvals: chain }), "Sent for approval");
    toast(`Sent to ${roleName(chain[0].roleId)} for approval`, { tone: "ok" });
  },
  approve: (id, note) => {
    const me = getMe();
    const b = get().batches.find((x) => x.id === id)!;
    const i = b.approvals.findIndex((s) => s.status === "pending");
    const cur = b.approvals[i];
    // Several roles sign at the same time: the step stays open until each role has signed.
    if (cur?.with?.length) {
      const held = rolesIn(me.id, b.shopId);
      const all = [cur.roleId, ...cur.with];
      const role = all.find((r) => !cur.signedRoles?.includes(r) && (held.includes(r) || held.includes("central"))) ?? cur.roleId;
      const signedRoles = [...new Set([...(cur.signedRoles ?? []), role])];
      const left = all.filter((r) => !signedRoles.includes(r));
      if (left.length) {
        get().update(id, (x) => ({ ...x, approvals: x.approvals.map((s, k) => (k === i ? { ...s, signedRoles } : s)) }), `Signed by ${me.name} for ${roleName(role)}`);
        toast(`Signed. Waiting for ${left.map(roleName).join(" and ")}`, { tone: "ok" });
        return;
      }
    }
    // "All" / "at least N" must sign: the step stays open until enough people signed.
    if (cur?.need && cur.need > 1) {
      const signed = [...new Set([...(cur.signed ?? []), me.id])];
      if (signed.length < cur.need) {
        get().update(id, (x) => ({ ...x, approvals: x.approvals.map((s, k) => (k === i ? { ...s, signed } : s)) }), `Signed by ${me.name} (${signed.length} of ${cur.need})`);
        toast(`Signed. Waiting for ${cur.need - signed.length} more`, { tone: "ok" });
        return;
      }
    }
    const approvals = b.approvals.map((s, k) => (k === i ? { ...s, status: "approved" as const, byId: me.id, at: new Date().toISOString(), note } : k === i + 1 ? { ...s, status: "pending" as const, dueAt: dueAt(s.due) } : s));
    const done = i === b.approvals.length - 1;
    get().update(id, (x) => ({ ...x, approvals, status: done ? "Done" : "Approval" }), done ? `Approved by ${me.name}: results are final` : `Approved by ${me.name}`);
    if (done) {
      const res = resultsFrom({ ...b, approvals, status: "Done" });
      set((s) => ({ results: [...res, ...s.results] }));
      tellInformed(b);
      logActivity({ verb: "approved", what: `${tName(b)} results (${res.filter((r) => r.pass).length} of ${res.length} passed)`, to: batchPath(b), shopId: b.shopId });
      toast("Results approved and added to the employee profiles", { tone: "ok" });
    } else toast(`Passed to ${roleName(b.approvals[i + 1].roleId)}`, { tone: "ok" });
  },
  /** The approver orders a second test for the people who did not pass (once per batch). */
  orderSecondTest: (id, note) => {
    const b = get().batches.find((x) => x.id === id)!;
    if (!secondTestAllowed(b)) return;
    // Only people with an attempt left take it (the journey stage's "Attempts").
    const failed = b.employeeIds.filter((e) => scoreOf(b, e)?.pass === false && attemptsOf(b, e).left > 0);
    if (!failed.length) return;
    get().retest(id, failed);
    get().update(id, (x) => ({ ...x, secondTest: true }), `Second test ordered by ${getMe().name}: ${note}`);
    toast(`Second test opened for ${failed.length} ${failed.length === 1 ? "person" : "people"}`, { tone: "info" });
  },
  decide: (id, empId, choice) => {
    const b = get().batches.find((x) => x.id === id)!;
    const roleId = attemptsOf(b, empId).escalate?.roleId ?? "";
    const me = getMe();
    get().update(id, (x) => ({ ...x, decisions: { ...(x.decisions ?? {}), [empId]: { choice, roleId, by: me.name, at: new Date().toISOString() } } }), `${roleName(roleId)} decided: ${choice} (${usePeople.getState().people.find((p) => p.id === empId)?.name ?? empId})`);
    toast(`Decision saved: ${choice}`, { tone: "ok" });
  },
}));

/* api mode: each action keeps its local code above and sends its own endpoint once (run(): an action inside another
   sends nothing). A direct update() from a screen is diffed into the endpoint of its intent. Nothing is sent when
   the local code changed nothing (a guard said no). simulateAll is demo only and sends nothing. */
if (isApi()) {
  const local = useEvaluation.getState();
  const R = remoteEvaluation;
  const batchOf = (id: string) => useEvaluation.getState().batches.find((b) => b.id === id);
  /** Runs an action on one batch; sends only when the batch changed. */
  const act = <T,>(id: string, fn: () => T, send: (out: T) => void): T => { const before = batchOf(id); return run(fn, (out) => { if (batchOf(id) !== before) send(out); }); };
  useEvaluation.setState({
    create: (p) => run(() => local.create(p), (id) => { const b = batchOf(id); if (b) R.create(id, b, p); }),
    addPeople: (id, empIds) => act(id, () => local.addPeople(id, empIds), () => R.addPeople(id, empIds)),
    removePerson: (id, empId) => act(id, () => local.removePerson(id, empId), () => R.removePerson(id, empId)),
    cancel: (id, reason) => act(id, () => local.cancel(id, reason), () => R.cancel(id, reason)),
    remove: (id) => run(() => local.remove(id), () => R.remove(id)),
    moveAbsentees: (id, date) => run(() => local.moveAbsentees(id, date), (nid) => { if (nid) R.moveAbsentees(id, nid, date); }),
    update: (id, fn, what) => { const before = batchOf(id); local.update(id, fn, what); const after = batchOf(id); if (!busy() && before && after && after !== before) R.update(before, after); },
    setPlan: (id, days, plan, offsets) => act(id, () => local.setPlan(id, days, plan, offsets), () => R.setPlan(id, Math.max(1, days), plan, offsets)),
    openTest: (id, share, limitMin) => act(id, () => local.openTest(id, share, limitMin), () => R.openTest(id, share, limitMin)),
    saveTest: (id) => act(id, () => local.saveTest(id), () => R.saveTest(id)),
    setTests: (id, tests, finalBy) => act(id, () => local.setTests(id, tests, finalBy), () => R.setTests(id, tests, finalBy)),
    closeTest: (id) => act(id, () => local.closeTest(id), () => R.closeTest(id)),
    answer: (id, empId, qid, a) => act(id, () => local.answer(id, empId, qid, a), () => R.answer(id, empId, qid, a)),
    submit: (id, empId) => act(id, () => local.submit(id, empId), () => R.submit(id, empId)),
    simulateAll: (id) => run(() => local.simulateAll(id), () => undefined),
    setMarks: (id, empId, qid, marks) => act(id, () => local.setMarks(id, empId, qid, marks), () => R.setMarks(id, empId, qid, marks)),
    changeMarks: (id, empId, qid, marks) => act(id, () => local.changeMarks(id, empId, qid, marks), () => R.setMarks(id, empId, qid, marks ?? null)),
    setManual: (id, empId, pct) => act(id, () => local.setManual(id, empId, pct), () => R.setManual(id, empId, "test", pct)),
    setManualPre: (id, empId, pct) => act(id, () => local.setManualPre(id, empId, pct), () => R.setManual(id, empId, "pre", pct)),
    setCheck: (id, empId, pointId, v, pre) => act(id, () => local.setCheck(id, empId, pointId, v, pre), () => R.setCheck(id, empId, pointId, v, pre)),
    endPre: (id) => act(id, () => local.endPre(id), () => R.endPre(id)),
    setManualSub: (id, empId, title, pct) => act(id, () => local.setManualSub(id, empId, title, pct), () => {
      const b = batchOf(id);
      const key = b && trainingById(b.trainingId)?.subtopics.find((s) => s.title === title)?.id;
      if (key) R.setManualSub(id, empId, key, pct);
    }),
    retest: (id, empIds) => act(id, () => local.retest(id, empIds), () => R.retest(id, empIds)),
    sendForApproval: (id) => act(id, () => local.sendForApproval(id), () => R.sendForApproval(id)),
    approve: (id, note) => act(id, () => local.approve(id, note), () => R.approve(id, note)),
    orderSecondTest: (id, note) => act(id, () => local.orderSecondTest(id, note), () => R.orderSecondTest(id, note)),
    decide: (id, empId, choice) => act(id, () => local.decide(id, empId, choice), () => R.decide(id, empId, choice)),
  });
  registerSlice("evaluation", async () => useEvaluation.setState(await loadEvaluation()));
}

/* ---------- Who can go in a batch ---------- */
const activeFor = (batches: Batch[], empId: string, trainingId: string) => batches.find((b) => b.status !== "Done" && b.trainingId === trainingId && b.employeeIds.includes(empId));
/** The approved trainings of a category's live pathway in a shop (any of Mandatory / Optional / Conditional). */
export const pathwayTrainingsOf = (shopId: string, categoryId: string) => {
  const d = usePathways.getState().docs[pathwayKey(scopeFor(shopById(shopId), categoryId))];
  return liveViewItems(d?.live ?? null); // approved trainings only: drafts in review change nothing here
};

/** Days a training runs for, as set in Pathways › Schedule (duration in Days). The longest over the given
    categories' live pathways (all categories when none are given); 1 when no pathway makes it multi-day.
    Only multi-day trainings get a day plan. */
/** 24 Dec: the pathway calendar is gone. A batch runs at least the training's "Minimum days"; the trainer may plan more. */
export const pathwayDays = (_shopId: string, trainingId: string, _categoryIds?: string[]) => {
  const t = trainingById(trainingId);
  return t ? minDaysOf(t) : 1;
};

/* ---------- Where a person stands on a training: repeats, refresher, expiry, re-train, de-skill ---------- */
/** How far ahead "due soon" looks, for refreshers, expiry and the next repeat test (the same everywhere). */
export const DUE_SOON_DAYS = 45;
const PERIOD_OF: Record<Frequency, Period | null> = { "One time": null, Monthly: { n: 1, unit: "months" }, Quarterly: { n: 3, unit: "months" }, "Half-yearly": { n: 6, unit: "months" }, Yearly: { n: 1, unit: "years" } };
/** Pass mark for results kept on the profile: the shop's live paper, else the training's rule. */
const markFor = (t: Training, shopId: string) => passMark(t, usePapers.getState().docs[trainingPaperKey(shopId, t.code)]?.live ?? null);
export type Series = { total: number; taken: number; missed: number; avg: number; complete: boolean; pass: boolean | null; nextDue?: string; start: string };
/** A training tested repeatedly (e.g. Monthly × 12): test i is due `i` periods after the first one. A due date more
    than a week gone without a result is a missed test and counts 0. Average basis: the average of all tests must reach
    the pass mark; each basis: every test must pass. Once complete, a later first-time result starts a new run. */
export const seriesOf = (t: Training, rs: Result[]): Series | null => {
  const p = PERIOD_OF[t.rules.freq];
  if (!p || t.rules.count < 2) return null;
  const own = rs.filter((r) => r.trainingId === t.id && r.kind === "new").sort((a, b) => a.date.localeCompare(b.date));
  if (!own.length) return null;
  const mark = markFor(t, own[0].shopId);
  const due = (start: string, i: number) => { let d = start; for (let k = 0; k < i; k++) d = addPeriod(d, p); return d; };
  const grace = daysFrom(-7);
  let i = 0, out: Series | null = null;
  while (i < own.length) {
    const start = own[i].date;
    const run: Result[] = [];
    let missed = 0;
    // Walk the due dates of this run; each takes the next result, or is missed when it is long gone.
    for (let k = 0; k < t.rules.count; k++) {
      const next = own[i + run.length];
      const nextDue = due(start, k + 1);
      if (next && (k === 0 || next.date < nextDue)) run.push(next);
      else if (due(start, k) < grace && (!next || next.date >= nextDue)) missed++;
      else break;
    }
    const taken = run.length, complete = taken + missed >= t.rules.count;
    const sum = run.reduce((a, r) => a + r.pct, 0);
    const avg = Math.round(sum / Math.max(1, complete ? t.rules.count : taken + missed));
    const eachFail = missed > 0 || run.some((r) => !r.pass);
    // No evaluation: attending every session is the pass. Otherwise the average, or each test, must pass.
    const pass = noEval(t) ? (missed > 0 ? false : complete ? true : null)
      : t.rules.resultBasis === "each" ? (eachFail ? false : complete ? true : null) : complete ? avg >= mark : null;
    out = { total: t.rules.count, taken, missed, avg, complete, pass, nextDue: complete ? undefined : due(start, taken + missed), start };
    i += Math.max(1, taken);
    if (!complete) break;
  }
  return out;
};
export type Standing = {
  /** Counts as passed now (series complete and passed, not de-skilled, no open re-train). */
  passed: boolean;
  last?: Result;
  series?: Series | null;
  /** Refresher / expiry date of the current qualification. */
  due?: string;
  why?: "refresher" | "expiry" | "refresher failed" | "retrain";
  /** Lost the qualification: refresher failed or missed, or the qualification expired (stage "Refresher fail" decides). */
  deskilled?: { reason: string; action: string; /** Rewards taken away (expiry with a deskill plan). */ rewards?: string[] };
  retrain?: { reason: string; at: string };
};
/** The person's standing on one training, from their approved results. */
export const standingOf = (e: Employee, t: Training, results: Result[]): Standing => {
  // Results of the training's refresher training (a training of its own since 24 Dec) count as its refreshers.
  const rs = results.filter((r) => r.empId === e.id && (r.trainingId === t.id || trainingById(r.trainingId)?.refresherFor === t.id))
    .map((r) => (r.trainingId === t.id ? r : { ...r, kind: "refresher" as const })).sort((a, b) => a.date.localeCompare(b.date));
  const last = rs[rs.length - 1];
  const series = seriesOf(t, rs);
  const passes = rs.filter((r) => r.pass);
  const lastPass = passes[passes.length - 1];
  let passed = series ? !!series.complete && !!series.pass : !!lastPass;
  const rt = e.retrain?.[t.id];
  if (rt && !rs.some((r) => r.pass && r.date >= rt.at.slice(0, 10))) return { passed: false, last, series, why: "retrain", retrain: { reason: rt.reason, at: rt.at } };
  if (!passed || !last) return { passed, last, series };
  const action = stageOf(e.shopId, e.categoryId, t.id)?.onRefresherFail ?? "Remove qualification";
  // Expiry with a plan (25 Dec): the retest is a "refresher" batch of the training itself. Deskilling takes the chosen
  // rewards away when the retest was failed, or not sat by the expiry date; without deskilling nothing is lost.
  const plan = expiryPlanOf(t.rules);
  const dk = plan?.deskill;
  const lose = (reason: string): Standing => ({ passed: false, last, series, due: last.date, why: "expiry", deskilled: { reason, action: "Remove rewards", rewards: deskillRewards(t.rules, e.categoryId) } });
  if (plan && last.kind === "refresher" && !last.pass) {
    return dk && dk.when !== "missed" ? lose("Failed the retest") : { passed, last, series, due: last.date, why: "refresher failed" };
  }
  if (last.kind === "refresher" && !last.pass) {
    if (action === "No change") return { passed, last, series, due: last.date, why: "refresher failed" };
    return { passed: false, last, series, due: last.date, why: "refresher failed", deskilled: { reason: "Failed the refresher", action } };
  }
  const base = series ? last.date : lastPass!.date; // refresher and expiry run from the latest pass (or the end of the series)
  const ref = t.rules.refresher ? addPeriod(base, t.rules.refresher) : undefined;
  // With a refresher the qualification ends on the refresher date; only without one does "Qualification expires" apply.
  const exp = expiryOn(t.rules) ? addPeriod(base, t.rules.expiry!) : undefined;
  const due = ref && exp ? (ref <= exp ? ref : exp) : ref ?? exp;
  const why = due && due === exp && due !== ref ? "expiry" : due ? "refresher" : undefined;
  // Past the date: the qualification has expired. It is renewed only by passing the refresher.
  if (due && due < today() && plan && why === "expiry") {
    // Past the expiry date with no retest sat. Not attended deskills; with "failed" only (or no deskilling) the person keeps it, overdue.
    return dk && dk.when !== "failed" ? { ...lose("Retest not attended by the expiry date"), due } : { passed, last, series, due, why };
  }
  if (due && due < today()) { passed = false; return { passed, last, series, due, why, deskilled: { reason: why === "expiry" ? "Qualification expired" : "Expired, refresher not done", action: action === "No change" ? "Remove qualification" : action } }; }
  return { passed, last, series, due, why };
};
/** Rewards a person holds now: those of the trainings they stand passed on, less the ones a deskilling took away
    (a deskill can take the rewards of other trainings too). `lost` says which training took each one away. */
export const rewardsHeld = (e: Employee, results: Result[]) => {
  const got = new Set<string>();
  const lost = new Map<string, string>();
  const tids = new Set(results.filter((r) => r.empId === e.id).map((r) => trainingById(r.trainingId)?.refresherFor ?? r.trainingId));
  tids.forEach((tid) => {
    const t = trainingById(tid);
    if (!t) return;
    const s = standingOf(e, t, results);
    if (s.deskilled?.rewards) s.deskilled.rewards.forEach((r) => lost.set(r, t.name));
    else if (s.passed) rewardsOf(t.rules).forEach((r) => got.add(r));
  });
  lost.forEach((_, r) => got.delete(r));
  return { held: [...got], lost: [...lost].map(([id, by]) => ({ id, by })) };
};
/** Categories whose live pathway in the shop has this training. */
export const categoriesWith = (shopId: string, trainingId: string, categoryIds: string[]) => categoryIds.filter((c) => pathwayTrainingsOf(shopId, c).some((i) => i.trainingId === trainingId));
/** Trainings an employee must do: the Mandatory, approved trainings of their category's live pathway. */
export const requiredFor = (e: Employee) => pathwayTrainingsOf(e.shopId, e.categoryId).filter((i) => i.req === "Mandatory").map((i) => i.training);
export type Eligible = { e: Employee; failed: boolean };
/** People who can go in a new batch of a training: it is in their category's pathway, they have not passed it
    (or had it marked done / skipped), and they are not in another open batch of it. */
export const eligibleFor = (people: Employee[], batches: Batch[], results: Result[], shopId: string, trainingId: string, categoryIds?: string[]): Eligible[] => {
  const inPath = new Map<string, boolean>();
  const has = (c: string) => { if (!inPath.has(c)) inPath.set(c, pathwayTrainingsOf(shopId, c).some((i) => i.trainingId === trainingId)); return inPath.get(c)!; };
  const t = trainingById(trainingId);
  if (!t) return [];
  return people
    .filter((e) => e.shopId === shopId && !e.pending && (!categoryIds || categoryIds.includes(e.categoryId)) && has(e.categoryId) && !e.overrides[trainingId])
    .filter((e) => !activeFor(batches, e.id, trainingId) && canTakeNext(e, t, results) && !earlierStageOpen(e, trainingId, batches, results) && !earlierInHead(e, trainingId, results))
    .map((e) => ({ e, failed: results.some((r) => r.empId === e.id && r.trainingId === trainingId) && !standingOf(e, t, results).retrain }));
};
/** Journey order: a stage starts only when the stages before it are done. When the training's stage waits for
    earlier stages ("Wait for earlier stages", on by default), this is the first earlier stage that still has a
    compulsory course the person has not completed. Undefined = they may start. */
export const earlierStageOpen = (e: Employee, trainingId: string, batches: Batch[], results: Result[]): Stage | undefined => {
  const doc = usePathways.getState().docs[pathwayKey(scopeFor(shopById(e.shopId), e.categoryId))]?.live;
  const stages = doc?.journey.stages ?? [];
  const k = stages.findIndex((s) => s.trainingIds.includes(trainingId));
  if (k <= 0) return undefined; // functional heads are always in order (24 Dec)
  return stages.slice(0, k).find((s) => !stageDone(e, s, batches, results, useGates.getState().passes));
};
/** Inside a functional head set to "In order": the first compulsory training above this one that the person has not
    passed yet. Undefined = they may start it (any order, the first training, or all above are passed). */
export const earlierInHead = (e: Employee, trainingId: string, results: Result[]): Training | undefined => {
  const doc = usePathways.getState().docs[pathwayKey(scopeFor(shopById(e.shopId), e.categoryId))]?.live;
  const s = doc?.journey.stages.find((x) => x.trainingIds.includes(trainingId));
  if (!s?.inOrder) return undefined;
  const must = new Set(pathwayTrainingsOf(e.shopId, e.categoryId).filter((i) => i.req === "Mandatory").map((i) => i.trainingId));
  const above = s.trainingIds.slice(0, s.trainingIds.indexOf(trainingId)).filter((id) => must.has(id));
  return above.map((id) => trainingById(id)).find((t) => t && !e.overrides[t.id] && !standingOf(e, t, results).passed);
};
/** One stage done for one person: a gate (Allocation / Decision) when its role approved them,
    any other stage when all its compulsory trainings are passed (it is then passed on by itself). */
/* Workflows › Moving to the next stage: with a workflow, a trainee who finished a stage waits for its approvers
   (each step in order) before the next stage opens. A pass is kept per step: `<stageId>#move<step>`. */
export const moveSteps = (shopId: string) => (flowSteps("stage", shopId) ?? []).filter((s) => s.action !== "Inform");
export const moveKey = (stageId: string, step: number) => `${stageId}#move${step}`;
/** The first move step still to sign for this person after this stage (-1 = moved on, or no workflow). */
export const moveStepLeft = (e: Employee, s: Stage, passes: GatePass[]) => moveSteps(e.shopId).findIndex((_, i) => !gatePassed(passes, e.id, moveKey(s.id, i)));
/** Every compulsory training of the stage is passed. */
const trainingsDone = (e: Employee, s: Stage, batches: Batch[], results: Result[]) => {
  const must = new Map(pathwayTrainingsOf(e.shopId, e.categoryId).filter((i) => i.req === "Mandatory").map((i) => [i.trainingId, i.training]));
  return !s.trainingIds.some((id) => { const t = must.get(id); return !!t && !isDone(stateOf(e, t, batches, results).state); });
};
/** `last`: the journey's last stage needs no move approval. */
export const stageDone = (e: Employee, s: Stage, batches: Batch[], results: Result[], passes: GatePass[], last = false) => {
  if (isGate(s)) return gatePassed(passes, e.id, s.id);
  return trainingsDone(e, s, batches, results) && (last || moveStepLeft(e, s, passes) < 0);
};
/** The first stage of the person's journey that is not done yet (undefined = journey complete). */
export const currentStage = (e: Employee, batches: Batch[], results: Result[], passes: GatePass[]) => {
  const key = pathwayKey(scopeFor(shopById(e.shopId), e.categoryId));
  const stages = usePathways.getState().docs[key]?.live?.journey.stages ?? [];
  const index = stages.findIndex((s, i) => !stageDone(e, s, batches, results, passes, i === stages.length - 1));
  return index < 0 ? undefined : { key, index, stage: stages[index] };
};
/** People waiting for a decision, grouped by pathway and stage: at a gate stage, or (with a "Moving to the next
    stage" workflow) after finishing a stage. `me` = only the ones the signed-in person decides. `passId` is what
    approving stores; `decider` is the role that decides. */
export type GateGroup = { id: string; pathwayKey: string; shopId: string; categoryId: string; stage: Stage; index: number; people: Employee[]; passId: string; title: string; decider: string; move?: boolean };
export const gateQueue = (people: Employee[], batches: Batch[], results: Result[], passes: GatePass[], shopIds: string[], me?: { id: string; roleIds: string[] }): GateGroup[] => {
  const out = new Map<string, GateGroup>();
  people.filter((e) => shopIds.includes(e.shopId) && !e.pending).forEach((e) => {
    const at = currentStage(e, batches, results, passes);
    if (!at) return;
    let decider = "", passId = "", title = "", move = false;
    if (isGate(at.stage)) { decider = at.stage.decidedBy ?? ""; passId = at.stage.id; title = at.stage.name; }
    else {
      if (!trainingsDone(e, at.stage, batches, results)) return;
      const k = moveStepLeft(e, at.stage, passes);
      if (k < 0) return;
      decider = moveSteps(e.shopId)[k].roleId; passId = moveKey(at.stage.id, k); title = `${at.stage.name} done · move on`; move = true;
    }
    if (me && !me.roleIds.includes("central") && !(decider && peopleForRole(decider, e.shopId).some((p) => p.id === me.id))) return;
    const id = `${at.key}|${passId}`;
    const g = out.get(id) ?? { id, pathwayKey: at.key, shopId: e.shopId, categoryId: e.categoryId, stage: at.stage, index: at.index, people: [], passId, title, decider, move };
    g.people.push(e);
    out.set(id, g);
  });
  return [...out.values()].sort((a, b) => b.people.length - a.people.length);
};
export const useGateQueue = (shopIds: string[], me?: { id: string; roleIds: string[] }) => {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const passes = useGates((s) => s.passes);
  const pw = usePathways((s) => s.docs);
  const key = shopIds.join(",");
  return useMemo(() => { void pw; return gateQueue(people, batches, results, passes, shopIds, me); }, [people, batches, results, passes, pw, key, me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
};
/** Not passed yet (or must re-train), and for a repeat test the next one is due soon. De-skilled people go through
    a refresher batch (Refresher training due), not a first-time batch. */
const canTakeNext = (e: Employee, t: Training, results: Result[]) => {
  const s = standingOf(e, t, results);
  if (s.retrain) return true;
  if (s.passed || s.deskilled) return false;
  if (s.series && !s.series.complete && s.series.pass !== false) return !s.series.nextDue || s.series.nextDue <= daysFrom(DUE_SOON_DAYS);
  return !(s.last?.kind === "refresher");
};
/** Why someone cannot go in a batch of this training (for people added by hand or from a file), or null when they can. */
export const notEligibleReason = (e: Employee, batches: Batch[], results: Result[], shopId: string, trainingId: string) => {
  if (e.shopId !== shopId) return "Works in another shop";
  if (!pathwayTrainingsOf(shopId, e.categoryId).some((i) => i.trainingId === trainingId)) return "Not in their pathway";
  if (e.overrides[trainingId]) return e.overrides[trainingId].status === "done" ? "Marked done elsewhere" : "Marked skipped";
  const b = activeFor(batches, e.id, trainingId);
  if (b) return `Already in ${b.name}`;
  const wait = earlierStageOpen(e, trainingId, batches, results);
  if (wait) return isGate(wait) ? `Waits for ${wait.name} approval` : trainingsDone(e, wait, batches, results) ? "Waits for approval to move on" : `Finish ${wait.name} first`;
  const above = earlierInHead(e, trainingId, results);
  if (above) return `Pass ${above.name} first`;
  if (e.pending) return "Waits for approval to be added";
  const t = trainingById(trainingId);
  if (t && !canTakeNext(e, t, results)) {
    const s = standingOf(e, t, results);
    if (s.deskilled || s.last?.kind === "refresher") return "Needs a refresher batch";
    if (s.series && !s.series.complete && s.series.nextDue) return `Next test due ${shortDay(s.series.nextDue)}`;
    return "Already passed";
  }
  return null;
};
/** Per training of the shop: how many people are waiting for it (eligible and not in a batch). */
export const useWaiting = (shopId: string) => {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const pw = usePathways((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  const passes = useGates((s) => s.passes); // a gate approval opens the next stage's trainings
  return useMemo(() => {
    void pw; void tr; void passes;
    const cats = [...new Set(people.filter((p) => p.shopId === shopId).map((p) => p.categoryId))];
    const ids = [...new Set(cats.flatMap((c) => pathwayTrainingsOf(shopId, c).map((i) => i.trainingId)))];
    return ids.map((tid) => ({ trainingId: tid, training: trainingById(tid)!, people: eligibleFor(people, batches, results, shopId, tid).map((x) => x.e) })).filter((x) => x.training);
  }, [people, batches, results, pw, tr, passes, shopId]);
};

export type TrainingState = "passed" | "failed" | "in batch" | "pending" | "refresher due" | "skipped" | "done elsewhere" | "at station" | "in series" | "de-skilled" | "retrain";
/** States that count as done for must-do progress. */
export const DONE_STATES: TrainingState[] = ["passed", "refresher due", "done elsewhere", "skipped"];
export const isDone = (s: TrainingState) => DONE_STATES.includes(s);
/** Where one employee stands on one training. `note` explains the state in a few words (series progress, de-skill reason). */
export const stateOf = (e: Employee, t: Training, batches: Batch[], results: Result[]): { state: TrainingState; result?: Result; batch?: Batch; due?: string; note?: string; series?: Series | null } => {
  const ov = e.overrides[t.id];
  if (ov) return { state: ov.status === "done" ? "done elsewhere" : "skipped" };
  const refId = refresherTrainingOf(t.id)?.id;
  const batch = activeFor(batches, e.id, t.id) ?? (refId ? activeFor(batches, e.id, refId) : undefined);
  const s = standingOf(e, t, results);
  const r = s.last;
  const seriesNote = s.series ? `Test ${s.series.taken + s.series.missed} of ${s.series.total} · average ${s.series.avg}%${s.series.missed ? ` · ${s.series.missed} missed` : ""}` : undefined;
  if (batch) return { state: "in batch", batch, result: r, due: s.due, note: seriesNote, series: s.series };
  if (s.retrain) return { state: "retrain", result: r, note: s.retrain.reason };
  if (s.deskilled) return { state: "de-skilled", result: r, due: s.due, note: `${s.deskilled.reason} · ${s.deskilled.action}` };
  if (s.series && !s.series.complete && s.series.pass !== false) return { state: "in series", result: r, due: s.series.nextDue, note: seriesNote, series: s.series };
  if (r && !s.passed) return { state: "failed", result: r, note: s.why === "refresher failed" ? "Failed the refresher" : seriesNote, series: s.series };
  if (r && s.due && s.due <= daysFrom(DUE_SOON_DAYS)) return { state: "refresher due", result: r, due: s.due, note: s.why === "expiry" ? "Qualification expires" : s.why === "refresher failed" ? "Failed the refresher" : undefined };
  if (r) return { state: "passed", result: r, due: s.due, note: seriesNote, series: s.series };
  return { state: "pending" };
};

/* ---------- Refreshers ---------- */
/** `trainingId`: the main training. `refresherId`: its refresher training (a training of its own since 24 Dec), when
    one is made; `ready` when it is live. `start`: first day of the batch the people passed in (the refresher workflow
    never notifies before it). */
export type RefresherDue = { key: string; trainingId: string; fromBatchId?: string; name: string; due: string; empIds: string[]; start: string; refresherId?: string; ready: boolean;
  /** Set when the qualification expires (no refresher training): the batch is of the training itself, "retest" = test only, "retrain" = teaching and test. */
  expiry?: "retest" | "retrain" };
/** Refreshers due by `limit` (or overdue): the people of each earlier batch who passed and are not in a batch of the
    training or its refresher training yet. Results without a batch are grouped by training. */
export const refreshersDue = (shopId: string, people: Employee[], batches: Batch[], results: Result[], limit = daysFrom(DUE_SOON_DAYS)): RefresherDue[] => {
  const tr = useTrainings.getState().docs;
  const groups = new Map<string, RefresherDue>();
  people.filter((e) => e.shopId === shopId).forEach((e) => {
    const mains = new Set(results.filter((r) => r.empId === e.id).map((r) => trainingById(r.trainingId)?.refresherFor ?? r.trainingId));
    mains.forEach((tid) => {
      const t = tr[tid]?.live;
      if (!t || t.closed || t.refresherFor || e.overrides[t.id]) return;
      const ref = refresherTrainingOf(t.id);
      const xp = expiryPlanOf(t.rules); // an expiring qualification is retested in a batch of the training itself
      if (activeFor(batches, e.id, t.id) || (ref && activeFor(batches, e.id, ref.id))) return;
      // Refresher or expiry coming up, missed (de-skilled), or a refresher that was failed: all need a refresher batch.
      const s = standingOf(e, t, results);
      if (s.retrain || !s.due || !s.last || (!s.passed && !s.deskilled)) return;
      const due = s.due;
      if (due > limit) return;
      // Grouped by the batch they PASSED in (25 Dec): failed in batch 1 and passed in batch 3 = batch 3's refresher, due
      // from that pass. A refresher batch they passed counts the same. A failed refresher: grouped by training.
      const lastPass = passesOf(e.id, t.id, results).pop();
      if (!lastPass && s.why !== "refresher failed") return;
      const r = s.why === "refresher failed" || !lastPass ? { ...s.last, batchId: undefined } : lastPass;
      const src = r.batchId ? batches.find((b) => b.id === r.batchId) : undefined;
      const k = src ? src.id : `t:${t.id}`;
      const g = groups.get(k) ?? { key: k, trainingId: t.id, fromBatchId: src?.id, name: src?.name ?? t.name, due, empIds: [], start: src?.date ?? r.date, refresherId: xp ? undefined : ref?.id, ready: xp ? true : !!ref && !!liveTrainingById(ref.id), expiry: xp?.action };
      g.empIds.push(e.id);
      if (due < g.due) g.due = due;
      if (!src && r.date < g.start) g.start = r.date;
      groups.set(k, g);
    });
  });
  return [...groups.values()].sort((a, b) => a.due.localeCompare(b.due));
};
/** A person's passes of a training (or of its refresher training), oldest first. */
export const passesOf = (empId: string, mainId: string, results: Result[]) =>
  results.filter((r) => r.empId === empId && r.pass && (r.trainingId === mainId || trainingById(r.trainingId)?.refresherFor === mainId)).sort((a, b) => a.date.localeCompare(b.date));
/** Why a person cannot join a refresher batch of this (main) training, or null when they can (25 Dec). Only people who
    passed it, and only once their refresher is due: their last pass + the refresher period, shown in the next 45 days. */
export const refresherReason = (e: Employee, mainId: string, batches: Batch[], results: Result[]) => {
  const t = trainingById(mainId);
  if (!t) return "Unknown training";
  const ref = refresherTrainingOf(mainId);
  if (activeFor(batches, e.id, mainId) || (ref && activeFor(batches, e.id, ref.id))) return "Already in a batch of it";
  if (!passesOf(e.id, mainId, results).length) return `Has not passed ${t.name}`;
  const s = standingOf(e, t, results);
  if (s.retrain) return "Re-training is due first";
  if (!s.due) return `${t.name} has no refresher`;
  if (s.due > daysFrom(DUE_SOON_DAYS)) return `Refresher not due yet (due ${shortDay(s.due)})`;
  return null;
};
/** Refreshers due in the next 45 days (or overdue), or by `limit`. */
export const useRefreshersDue = (shopId: string, limit?: string) => {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const tr = useTrainings((s) => s.docs);
  return useMemo(() => { void tr; return refreshersDue(shopId, people, batches, results, limit); }, [people, batches, results, tr, shopId, limit]);
};

/* ---------- Seed (Plant A · Assembly Shop 1): local mode only, the api build drops it ---------- */
if (__LOCAL_DATA__) (() => {
  const SHOP = "PA-AS1";
  const people = usePeople.getState().people;
  const idOf = (empId: string) => people.find((p) => p.empId === empId)?.id ?? empId;
  const ids = (...e: string[]) => e.map(idOf);
  const T = (code: string) => `${SHOP}:${code}`;
  const subsOf = (code: string, base: number, seed: string) => Object.fromEntries((trainingById(T(code))?.subtopics ?? []).map((s) => [s.title, Math.max(30, Math.min(100, Math.round(base + (hash(seed + s.title) - 0.5) * 36)))]));
  const results: Result[] = [];
  const batches: Batch[] = [];
  const all = (tid: string) => (trainingById(tid)?.subtopics ?? []).map((s) => s.title);
  const mkResult = (empId: string, code: string, date: string, base: number, kind: Result["kind"], batchId?: string, pre?: number): Result => {
    const t = trainingById(T(code))!;
    // OK/NG trainings: a good base means every point OK (100%); a weak one leaves a sub-topic with an NG.
    const okng = isOkNg(t);
    const mark = okng ? 70 : passMark(t);
    // People who passed met every sub-topic's own mark too (sub-topic pass rules).
    const raw = subsOf(code, base, empId + code);
    const subs = okng ? Object.fromEntries(Object.keys(raw).map((k, i) => [k, base >= mark || i > 0 ? 100 : 50]))
      : base >= mark ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Math.max(v, subMarkOf(t, k))])) : raw;
    const vals = Object.values(subs);
    const pct = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : okng ? (base >= mark ? 100 : 50) : base;
    const pass = (okng ? pct === OKNG_PASS : meetsMark(pct, mark)) && !subFails(t, subs).length;
    return { id: uid("res"), empId, shopId: SHOP, trainingId: T(code), batchId, date, kind, pct, pass, pre, subs, attempts: 1, rewardIds: pass ? t.rules.rewardIds : undefined };
  };
  const blank = (code: string, empIds: string[], date: string, kind: Batch["kind"], set: Partial<Batch> = {}): Batch => {
    const t = trainingById(T(code))!;
    const id = newId(t.code, date, batches);
    return {
      id, name: defaultBatchName(t.id, kind), shopId: SHOP, trainingId: t.id, categoryIds: catsOf(empIds), kind, employeeIds: empIds, date, days: Math.max(1, Math.ceil(t.hours / 8)), shift: "A", venue: "Training room 2",
      evaluatorId: personForRole(t.evaluatorRole, SHOP)?.id ?? "ravi", status: "Planned", delivered: [], share: "devices", attempts: {}, approvals: [],
      history: [{ at: date, by: "Anil Kumar", what: "Batch formed" }], createdAt: date, ...set,
    };
  };
  /** A completed batch: everyone has an approved result. `base` sets each person's score. */
  const past = (code: string, empIds: string[], daysAgo: number, base: (i: number) => number, opts: { kind?: Batch["kind"]; pre?: (i: number) => number; venue?: string } = {}) => {
    const date = daysFrom(-daysAgo);
    const b = blank(code, empIds, date, opts.kind ?? "new", { venue: opts.venue ?? "Training room 2" });
    const rs = empIds.map((e, i) => mkResult(e, code, date, base(i), b.kind, b.id, opts.pre?.(i)));
    results.push(...rs);
    const t = trainingById(b.trainingId)!;
    batches.push({ ...b, status: "Done", delivered: all(t.id), attempts: Object.fromEntries(rs.map((r) => [r.empId, { status: "Submitted" as const, answers: {}, at: date, seeded: { pct: r.pct, subs: r.subs } }])),
      preAttempts: opts.pre ? Object.fromEntries(rs.map((r) => [r.empId, { status: "Submitted" as const, answers: {}, at: date, seeded: { pct: r.pre ?? 0, subs: {} } }])) : undefined,
      approvals: t.approverRoles.map((roleId) => ({ roleId, status: "approved" as const, byId: roleId === "tm" ? "priya" : "anil", at: date })) });
  };
  const seeded = (empIds: string[], code: string, around: number, salt: string) => Object.fromEntries(empIds.map((e, i) => { const subs = subsOf(code, around + ((i * 7) % 20) - 8, salt + e); const v = Object.values(subs); return [e, { status: "Submitted" as const, answers: {}, at: new Date().toISOString(), seeded: { pct: v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : around, subs } }]; }));
  const answered = (b: Batch, n: number, salt: string) => { const p = batchPaper(b).paper; const d = all(b.trainingId); return Object.fromEntries(b.employeeIds.slice(0, n).map((e) => [e, { status: "Submitted" as const, answers: simulate(batchQuestions(p, d, seedOf(b, e)), `${e}${salt}`), at: new Date().toISOString() }])); };

  // Staff who joined about a year ago (FTE and Regular Associates trained together): refreshers coming up.
  const staff = ids("EMP-2011", "EMP-2019", "EMP-2034", "EMP-1057", "EMP-1063", "EMP-1088", "EMP-1094");
  const sb = [88, 79, 93, 84, 72, 90, 66];
  past("ENT-01", staff, 372, (i) => sb[i]);
  past("ENT-02", staff, 371, (i) => sb[i] + 3);
  past("TR-014", staff, 380, (i) => sb[i] - 2);
  past("TR-022", staff, 352, (i) => sb[i] - 4, { pre: (i) => 44 + i * 2 });
  past("AS1-02", staff, 375, (i) => sb[i] + 1, { venue: "Line 1" });
  past("TR-063", staff.slice(3), 30, (i) => sb[i + 3] - 8);
  staff.forEach((e, i) => results.push(mkResult(e, "ENT-03", daysFrom(-385), 85 - i, "new"))); // MSTA: uploaded by HR, no batch
  // Staff also finished their other pathway trainings (recently enough that no refresher is due yet).
  staff.forEach((e) => {
    const emp = people.find((p) => p.id === e)!;
    pathwayTrainingsOf(SHOP, emp.categoryId).forEach((i) => { if (!results.some((r) => r.empId === e && r.trainingId === i.trainingId)) results.push({ ...mkResult(e, i.training.code, daysFrom(-200), 86, "new"), pass: true }); });
  });
  // People on the station seats (deployment master) did their pathway trainings long ago, so they show no waiting work.
  STATION_FILES.seats.filter((s) => s.staffId).forEach((s) => {
    const e = idOf(s.staffId!);
    const emp = people.find((p) => p.id === e);
    if (emp) pathwayTrainingsOf(SHOP, emp.categoryId).forEach((i) => { if (!results.some((r) => r.empId === e && r.trainingId === i.trainingId)) results.push({ ...mkResult(e, i.training.code, daysFrom(-200), 86, "new"), pass: true }); });
  });
  // Supervisors.
  const sup = ids("EMP-3005", "EMP-3012");
  past("ENT-01", sup, 300, (i) => [91, 86][i]);
  past("ENT-02", sup, 300, (i) => [91, 86][i]);
  past("TR-084", sup, 200, (i) => [85, 80][i]);
  sup.forEach((e) => results.push(mkResult(e, "ENT-03", daysFrom(-690), 88, "new")));
  // Repeat tests (e.g. Classroom Training, Monthly × 12): where the whole series is long over, the result above was
  // the last test, so the earlier tests of the series are added before it.
  [...staff, ...sup].forEach((e) => {
    const mine = results.filter((r) => r.empId === e && r.kind === "new");
    [...new Set(mine.map((r) => r.trainingId))].forEach((tid) => {
      const t = trainingById(tid);
      const p = t ? PERIOD_OF[t.rules.freq] : null;
      if (!t || !p || t.rules.count < 2) return;
      const own = mine.filter((r) => r.trainingId === tid);
      if (own.length > 1) return;
      const end = own[0];
      let last = end.date;
      for (let k = 1; k < t.rules.count; k++) last = addPeriod(last, p);
      if (last >= daysFrom(-7)) return; // the series is still running
      let d = end.date;
      for (let k = 1; k < t.rules.count; k++) { d = addPeriod(d, { n: -p.n, unit: p.unit }); results.push({ ...mkResult(e, t.code, d, end.pct - 4 + ((k * 5) % 9), "new"), pre: undefined }); }
    });
  });

  // December joiners, FTE and Regular Associates together. Deepak did Basic Safety and MSTA at Plant B.
  const fte = ids("EMP-4101", "EMP-4102", "EMP-4103", "EMP-4104", "EMP-4105", "EMP-4106");
  const ra = ids("EMP-4210", "EMP-4211", "EMP-4212", "EMP-4213");
  const joiners = [...fte, ...ra];
  past("ENT-01", joiners.filter((e) => e !== idOf("EMP-4105")), 6, (i) => 70 + ((i * 7) % 24));
  past("ENT-02", joiners, 6, (i) => 80 + (i % 3) * 5);
  joiners.filter((e) => e !== idOf("EMP-4105")).forEach((e, i) => results.push(mkResult(e, "ENT-03", daysFrom(-8), 78 + i, "new")));
  const TO = today();
  // Yesterday: Safety Orientation, results waiting for approval.
  { const b = blank("TR-014", joiners, daysFrom(-1), "new"); batches.push({ ...b, status: "Approval", delivered: all(b.trainingId), attempts: seeded(joiners, "TR-014", 76, "SO"), approvals: approvalChain(trainingById(b.trainingId)!) }); }
  // Today: Line Walk ran this morning (seven answer sheets to score, one absent).
  { const b = blank("AS1-02", [...fte, ...ra.slice(0, 2)], TO, "new", { venue: "Line 1" }); batches.push({ ...b, status: "Scoring", delivered: all(b.trainingId), attempts: answered(b, 7, "LW") }); }
  // Today: Classroom Training, not started yet (pre-test first).
  batches.push(blank("TR-022", joiners, TO, "new", { venue: "Training room 2" }));
  // Today: Safety Orientation refresher (its own refresher training) for last year's staff, test open, five have submitted.
  { const b = blank("TR-014-R", staff, TO, "refresher", { venue: "Training room 1", shift: "General" }); batches.push({ ...b, status: "Test open", delivered: all(b.trainingId), attempts: answered(b, 5, "RSO") }); }
  // Started yesterday: three-day On-the-Job Training, one sub-topic a day; today is day 2.
  { const t = trainingById(T("TR-031")); if (t) { const subs = all(t.id); const b = blank("TR-031", fte.slice(0, 4), daysFrom(-1), "new", { venue: "Line 1", days: 3, plan: defaultPlan(subs, 3) }); batches.push({ ...b, status: "Training", delivered: subs.slice(0, 1) }); } }
  // Tomorrow: 5S for the associates.
  batches.push(blank("TR-063", ra, daysFrom(1), "new", { shift: "B", venue: "Line 2 dojo" }));
  useEvaluation.setState({ batches: batches.sort((a, b) => b.date.localeCompare(a.date)), results });
  // Seed gate approvals: anyone already in a batch or with a result for a later stage was moved past the gates before it.
  const passes: GatePass[] = [];
  usePeople.getState().people.forEach((e) => {
    const stages = usePathways.getState().docs[pathwayKey(scopeFor(shopById(e.shopId), e.categoryId))]?.live?.journey.stages ?? [];
    const touched = (id: string) => results.some((r) => r.empId === e.id && r.trainingId === id) || batches.some((b) => b.trainingId === id && b.employeeIds.includes(e.id));
    stages.forEach((g, k) => {
      if (isGate(g) && stages.slice(k + 1).some((s) => s.trainingIds.some(touched))) passes.push({ empId: e.id, stageId: g.id, by: g.decidedBy === "sic" ? "gopal" : "mahesh", at: e.joined });
    });
  });
  useGates.setState({ passes });
})();

/* A batch waiting for approval follows its training's workflow while nobody has signed yet:
   when the workflow changes, the waiting steps are rebuilt from the new one. Signed steps stay as they are. */
let lastFlows = new Map<string, string>();
useTrainings.subscribe((s) => {
  const now = new Map(Object.entries(s.docs).map(([id, d]) => [id, JSON.stringify((d.live ?? d.draft)?.flow ?? null)]));
  const changed = [...now].filter(([id, v]) => lastFlows.has(id) && lastFlows.get(id) !== v).map(([id]) => id);
  lastFlows = now;
  if (!changed.length) return;
  useEvaluation.setState((st) => ({
    batches: st.batches.map((b) => {
      if (b.status !== "Approval" || !changed.includes(b.trainingId) || b.approvals.some((a) => a.status === "approved")) return b;
      const f = batchWorkflowOf(b);
      const steps = f ? flowApproverSteps(f, !!b.secondTest) : [];
      if (!steps.length) return b;
      return { ...b, approvals: steps.map((x, i) => ({ roleId: x.roleId, status: i === 0 ? "pending" as const : "waiting" as const, forIds: x.people?.length ? x.people : undefined })), history: [{ at: new Date().toISOString(), by: "System", what: "Approvers updated from the new workflow" }, ...b.history] };
    }),
  }));
});
