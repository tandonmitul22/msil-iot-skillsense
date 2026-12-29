import { create } from "zustand";
import { uid } from "@/lib/util";
import { finalOf, okngSubs, testDates, type ADef, type AGroup, type ASub, type Final, type Subs } from "@/lib/assessmentMath";
import { getMe } from "./core";
import type { PaperDoc } from "./content";
import type { Answer, Attempt, ShareMode } from "./evaluation";
import { usePeople } from "./people";
import { meetsMark, type Frequency } from "./trainings";
import { editDoc, discardDraft, markApproved, markSentBack, markSubmitted, markWithdrawn, newDoc, working, type Versioned } from "./versioned";
import { isOpenRequest, registerApprovalHandler, useApprovals } from "./approvals";
import { flowSteps } from "./workflows";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadAssessments, remoteAssessments } from "@/api/slices/assessments";

export { issuesOf, BASIS_LABEL, r2 } from "@/lib/assessmentMath";
export type { ADef, AGroup, AMode, ASub, Final, PassBasis, Subs } from "@/lib/assessmentMath";

/* Employee assessments: like a training with no teaching. A person sits several tests (monthly for a year, say). Each
   test is scored per sub-topic; sub-topics sit in groups with a weight and their own pass mark; the average of the tests
   is judged the same way. All the arithmetic is in lib/assessmentMath.ts (shared with tools/sim-assessments.mjs). */

/** One OK/NG question of an OK/NG sheet. `marks` is what OK earns; NG earns 0. */
export type Point = { id: string; subId: string; title: string; marks: number };
export type Assessment = ADef & {
  id: string; code: string; shopId: string; name: string;
  categoryIds: string[]; // who sits it
  freq: Frequency; // how often a test is held
  points: Point[]; // OK/NG sheets only
  evaluatorRole: string; approverRoles: string[];
  rewardIds?: string[];
  stationSpecific?: boolean; // tied to stations, like a station-specific training
  stations?: string[]; // station codes it covers; none picked = any station
};

/** The scoring definition of an assessment. OK/NG: a sub-topic weighs as many marks as its points add up to. */
export const defOf = (a: Assessment): ADef =>
  a.mode === "okng" ? { ...a, subtopics: a.subtopics.map((s) => ({ ...s, marks: a.points.filter((p) => p.subId === s.id).reduce((n, p) => n + p.marks, 0) })) } : a;

export const blankAssessment = (shopId: string, code: string): Assessment => {
  const s1 = { id: uid("as"), title: "" };
  return {
    id: `${shopId}:${code}`, code, shopId, name: "", categoryIds: [], mode: "marks", freq: "Monthly", count: 12,
    subtopics: [s1], groups: [{ id: uid("g"), name: "Group A", weight: 100, pass: 50, subIds: [s1.id] }], overallPass: 65, basis: "overall",
    // "evaluator" is the prototype's stand-in for the named evaluator; the server only knows real role codes.
    points: [], evaluatorRole: !__LOCAL_DATA__ ? "" : "evaluator", approverRoles: ["tm"],
  };
};

/* ---------- Dates: one test per period ---------- */
export { testDates };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/* ---------- A run: one group of people sitting an assessment ---------- */
/** `absent`: marked absent when the test was finished (counts 0, never a pass). */
export type Entry = { subs: Subs; answers?: Record<string, "OK" | "NG">; absent?: boolean };
/** One test being held in the app (Part 1, 28 Dec). The limit is chosen by the evaluator at Start test and cannot change after.
    `paper` is a snapshot of the question bank taken when the test opened; each person is drawn their own questions from it. */
export type Sitting = { share: ShareMode; status: "open" | "closed"; limitMin?: number; openedAt: string; paper: PaperDoc; attempts: Record<string, Attempt> };
/** A step of the run's result approval: the approver roles of the assessment, in order. */
export type RunStep = { roleId: string; status: "waiting" | "pending" | "approved"; byId?: string; at?: string };
export type Run = {
  id: string; name: string; shopId: string; employeeIds: string[]; evaluatorId?: string;
  def: Assessment; // the live version when the run started; later edits do not change a run
  version: number;
  dates: string[]; // one date per test
  closed: number; // tests finished so far
  scores: Record<string, Record<number, Entry>>; // empId -> test index -> entry (no entry = not scored yet)
  sittings?: Record<number, Sitting>; // test index -> the test held in the app (older saved runs have none)
  done?: boolean; // every test held
  approvals?: RunStep[]; // set when the results are sent for approval
  final?: boolean; // results approved: they are final
};

export const currentTest = (r: Run): number | null => (r.closed < r.def.count ? r.closed : null);
/** What a person scored in each finished test (null = missed). */
export const testsOf = (r: Run, empId: string): Subs[] => Array.from({ length: r.closed }, (_, i) => r.scores[empId]?.[i]?.subs ?? null);
export const finalFor = (r: Run, empId: string): Final => finalOf(defOf(r.def), testsOf(r, empId), meetsMark, r.def.count);
/** A person's result for one finished test. */
export const testResult = (r: Run, empId: string, i: number) => finalOf(defOf(r.def), [r.scores[empId]?.[i]?.subs ?? null], meetsMark, 1);
/** Scored, absent or still open in the current test. */
export const cellState = (r: Run, empId: string, i: number): "scored" | "absent" | "left" | "open" | "answering" => {
  const e = r.scores[empId]?.[i];
  if (e) return e.subs ? "scored" : "absent";
  if (i < r.closed) return "left"; // the test was finished without them: they can sit it later
  return r.sittings?.[i]?.attempts[empId]?.status === "Answering" ? "answering" : "open";
};
/** People who have not given a finished test yet. */
export const leftOf = (r: Run) => r.employeeIds.flatMap((e) => Array.from({ length: r.closed }, (_, i) => i).filter((i) => cellState(r, e, i) === "left").map((i) => ({ empId: e, test: i })));
export const testReady = (r: Run) => { const i = currentTest(r); return i !== null && r.employeeIds.every((e) => !["open", "answering"].includes(cellState(r, e, i))); };
/** Answers of an OK/NG sheet turned into sub-topic % (marks per point). */
export const subsFromSheet = (a: Assessment, answers: Record<string, "OK" | "NG">) => okngSubs(a.points.map((p) => ({ id: p.id, subId: p.subId, marks: p.marks })), answers);

/* ---------- Store ---------- */
type State = {
  docs: Record<string, Versioned<Assessment>>;
  runs: Record<string, Run>;
  create: (shopId: string, init?: Assessment) => string;
  edit: (id: string, fn: (a: Assessment) => Assessment) => void;
  discard: (id: string) => void;
  /** Sends the draft through the shop's set-up approval workflow ("configuration"); with no workflow it goes live at once. */
  publish: (id: string, note?: string) => void;
  /** `points`: the OK/NG sheet of the assessment's paper, copied into the run (later paper edits do not change a run). */
  startRun: (assessmentId: string, p: { name?: string; employeeIds: string[]; start: string; evaluatorId?: string; points?: Point[] }) => string;
  /** `test` = an earlier test that the person sits later (default: the current test). */
  score: (runId: string, empId: string, e: Entry, test?: number) => void;
  absent: (runId: string, empId: string) => void;
  reopen: (runId: string, empId: string) => void;
  /** Opens the current test in the app: snapshots the paper, stores how it is taken and the optional time limit (minutes). */
  openSitting: (runId: string, share: ShareMode, paper: PaperDoc, limitMin?: number) => boolean;
  sittingAnswer: (runId: string, empId: string, qid: string, a: Answer, test?: number) => void;
  /** First question opened: stores the start time (the clock of the time limit). */
  sittingStart: (runId: string, empId: string, test?: number) => void;
  /** The person submits (or time is up): their attempt is closed and `subs` become their score for this test. */
  sittingSubmit: (runId: string, empId: string, subs: Record<string, number>, test?: number) => void;
  /** All tests held and nobody has a test left: the results go for approval (no approver roles = final at once). */
  sendResults: (runId: string) => boolean;
  /** The pending approver signs; the last one makes the results final. */
  approveRun: (runId: string) => void;
  /** Ends the current test. `absentIds` = people with no result who count 0 ("Absent"); the others must have a result. */
  finishTest: (runId: string, absentIds?: string[]) => void;
};

const nextCode = (docs: Record<string, Versioned<Assessment>>, shopId: string) => {
  const used = Object.keys(docs).filter((k) => k.startsWith(`${shopId}:AS-`)).map((k) => Number(k.split("-").pop()) || 0);
  return `AS-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
};

/** Changes one person's attempt in the open test of a run (creates it first). */
const patchAttempt = (s: Pick<State, "runs">, runId: string, empId: string, fn: (a: Attempt) => Attempt, test?: number): Pick<State, "runs"> => {
  const r = s.runs[runId], i = r && (test ?? currentTest(r)), sit = r && i !== null && i !== undefined ? r.sittings?.[i] : undefined;
  // An earlier test stays open for a person who has no result in it ("test left").
  if (!r || i === null || i === undefined || !sit || (sit.status !== "open" && !(test !== undefined && !r.scores[empId]?.[i]))) return s;
  const at = fn(sit.attempts[empId] ?? { status: "Answering", answers: {} });
  return { runs: { ...s.runs, [runId]: { ...r, sittings: { ...r.sittings, [i]: { ...sit, attempts: { ...sit.attempts, [empId]: at } } } } } };
};

export const useAssessments = create<State>((set, get) => ({
  // Demo assessment and run: local mode only (the api build drops them).
  ...(__LOCAL_DATA__ ? seed() : { docs: {}, runs: {} }),
  create: (shopId, init) => {
    const code = nextCode(get().docs, shopId);
    const a = init ? { ...init, id: `${shopId}:${code}`, code, shopId } : blankAssessment(shopId, code);
    set((s) => ({ docs: { ...s.docs, [a.id]: { ...newDoc<Assessment>(null), draft: a } } }));
    return a.id;
  },
  edit: (id, fn) => set((s) => (s.docs[id] ? { docs: { ...s.docs, [id]: editDoc(s.docs[id], fn) } } : s)),
  discard: (id) => set((s) => {
    const d = s.docs[id];
    if (!d.live) { const n = { ...s.docs }; delete n[id]; return { docs: n }; }
    return { docs: { ...s.docs, [id]: discardDraft(d) } };
  }),
  publish: (id, note = "") => {
    const d = get().docs[id];
    if (!d?.draft || d.requestId) return;
    const a = d.draft;
    const rid = useApprovals.getState().submit({
      kind: "assessment", shopId: a.shopId, parts: [{ kind: "assessment", id, label: `${d.live ? "Edit" : "Add"} · ${a.name}`, version: `v${d.version + 1}` }],
      title: a.name, version: `v${d.version + 1}`, link: "/assessments", note,
      diff: [{ kind: d.live ? "changed" : "added", label: a.name, after: `${a.groups.map((g) => `${g.name} ${g.weight}%`).join(", ")} · total ${a.overallPass}%` }],
      steps: flowSteps("configuration", a.shopId), // the shop's set-up approval workflow; none = live at once
    });
    if (isOpenRequest(rid)) set((s) => ({ docs: { ...s.docs, [id]: markSubmitted(s.docs[id], rid) } }));
  },
  startRun: (assessmentId, p) => {
    const d = get().docs[assessmentId];
    const a = d?.live;
    if (!a) return "";
    const id = uid("run");
    const run: Run = {
      id, name: p.name?.trim() || a.name, shopId: a.shopId, employeeIds: p.employeeIds, evaluatorId: p.evaluatorId, def: { ...structuredClone(a), points: p.points ?? a.points }, version: d.version,
      dates: testDates(p.start, a.freq, a.count), closed: 0, scores: {},
    };
    set((s) => ({ runs: { ...s.runs, [id]: run } }));
    return id;
  },
  score: (runId, empId, e, test) => set((s) => {
    const r = s.runs[runId], i = r && (test ?? currentTest(r));
    if (!r || i === null || i === undefined || r.final || r.approvals) return s;
    if (test === undefined ? r.done : test >= r.closed || r.scores[empId]?.[test]?.subs) return s;
    return { runs: { ...s.runs, [runId]: { ...r, scores: { ...r.scores, [empId]: { ...r.scores[empId], [i]: e } } } } };
  }),
  absent: (runId, empId) => get().score(runId, empId, { subs: null, absent: true }),
  reopen: (runId, empId) => set((s) => {
    const r = s.runs[runId], i = r && currentTest(r);
    if (!r || i === null) return s;
    const mine = { ...r.scores[empId] };
    delete mine[i];
    // A person who sat in the app and is reopened starts their test again.
    const sit = r.sittings?.[i];
    const sittings = sit?.attempts[empId] ? { ...r.sittings, [i]: { ...sit, attempts: Object.fromEntries(Object.entries(sit.attempts).filter(([e]) => e !== empId)) } } : r.sittings;
    return { runs: { ...s.runs, [runId]: { ...r, sittings, scores: { ...r.scores, [empId]: mine } } } };
  }),
  openSitting: (runId, share, paper, limitMin) => {
    const r = get().runs[runId], i = r && currentTest(r);
    if (!r || i === null || r.done || r.def.mode !== "marks" || r.sittings?.[i]) return false;
    const sit: Sitting = { share, status: "open", limitMin: limitMin && limitMin > 0 ? Math.min(240, Math.round(limitMin)) : undefined, openedAt: new Date().toISOString(), paper: structuredClone(paper), attempts: {} };
    set((s) => ({ runs: { ...s.runs, [runId]: { ...r, sittings: { ...r.sittings, [i]: sit } } } }));
    return true;
  },
  sittingAnswer: (runId, empId, qid, a, test) => set((s) => patchAttempt(s, runId, empId, (at) => ({ ...at, status: "Answering", answers: { ...at.answers, [qid]: a } }), test)),
  sittingStart: (runId, empId, test) => set((s) => patchAttempt(s, runId, empId, (at) => (at.startedAt ? at : { ...at, startedAt: new Date().toISOString() }), test)),
  sittingSubmit: (runId, empId, subs, test) => set((s) => {
    const n = patchAttempt(s, runId, empId, (at) => ({ ...at, status: "Submitted", at: new Date().toISOString() }), test);
    const r = n.runs?.[runId], i = r && (test ?? currentTest(r));
    if (!r || i === null || i === undefined || r.scores[empId]?.[i]) return s; // already has a result
    return { runs: { ...n.runs, [runId]: { ...r, scores: { ...r.scores, [empId]: { ...r.scores[empId], [i]: { subs } } } } } };
  }),
  sendResults: (runId) => {
    const r = get().runs[runId];
    if (!r || !r.done || r.approvals || leftOf(r).length) return false;
    const chain: RunStep[] = r.def.approverRoles.filter((x, k, a) => x && a.indexOf(x) === k).map((roleId, k) => ({ roleId, status: k === 0 ? "pending" : "waiting" }));
    set((s) => ({ runs: { ...s.runs, [runId]: { ...r, approvals: chain, final: chain.length === 0 } } }));
    return true;
  },
  approveRun: (runId) => set((s) => {
    const r = s.runs[runId], i = r?.approvals?.findIndex((x) => x.status === "pending") ?? -1;
    if (!r?.approvals || i < 0) return s;
    const approvals = r.approvals.map((x, k): RunStep => (k === i ? { ...x, status: "approved", byId: getMe().id, at: new Date().toISOString() } : k === i + 1 ? { ...x, status: "pending" } : x));
    return { runs: { ...s.runs, [runId]: { ...r, approvals, final: i === approvals.length - 1 } } };
  }),
  finishTest: (runId, absentIds = []) => set((s) => {
    let r = s.runs[runId];
    const i = r && currentTest(r);
    if (!r || i === null) return s;
    // Listed people with no result are absent: they count 0.
    const scores = { ...r.scores };
    absentIds.forEach((e) => { if (r.employeeIds.includes(e) && !scores[e]?.[i]) scores[e] = { ...scores[e], [i]: { subs: null, absent: true } }; });
    r = { ...r, scores };
    // No blocking (round 4): anyone without a result stays "test left" and can sit it later.
    const closed = r.closed + 1;
    const sit = r.sittings?.[i];
    return { runs: { ...s.runs, [runId]: { ...r, closed, done: closed >= r.def.count, sittings: sit ? { ...r.sittings, [i]: { ...sit, status: "closed" } } : r.sittings } } };
  }),
}));

/* api mode: every action keeps its local code above and also sends its endpoint. The test index is read before the
   local change (it moves on when a test is finished). absent() goes through score(). */
if (isApi()) {
  const local = useAssessments.getState();
  const S0 = () => useAssessments.getState();
  const testOf = (runId: string, test?: number) => { const r = S0().runs[runId]; return test ?? (r ? currentTest(r) : null); };
  useAssessments.setState({
    create: (shopId, init) => { const id = local.create(shopId, init); const a = S0().docs[id]?.draft; if (a) remoteAssessments.create(id, a); return id; },
    edit: (id, fn) => { const before = S0().docs[id]; local.edit(id, fn); const d = S0().docs[id]; if (d && d !== before) remoteAssessments.edit(id, d.draft); },
    discard: (id) => { local.discard(id); remoteAssessments.discard(id); },
    publish: (id, note = "") => { const ok = !!S0().docs[id]?.draft && !S0().docs[id]?.requestId; local.publish(id, note); if (ok) remoteAssessments.publish(id, note); },
    startRun: (assessmentId, p) => { const id = local.startRun(assessmentId, p); if (id) remoteAssessments.startRun(id, assessmentId, p); return id; },
    score: (runId, empId, e, test) => { const i = testOf(runId, test); const before = S0().runs[runId]; local.score(runId, empId, e, test); if (i !== null && S0().runs[runId] !== before) remoteAssessments.score(runId, empId, i, e); },
    reopen: (runId, empId) => { const i = testOf(runId); local.reopen(runId, empId); if (i !== null) remoteAssessments.reopen(runId, empId, i); },
    openSitting: (runId, share, paper, limitMin) => { const i = testOf(runId); const ok = local.openSitting(runId, share, paper, limitMin); if (ok && i !== null) remoteAssessments.openSitting(runId, i, share, limitMin); return ok; },
    sittingStart: (runId, empId, test) => { const i = testOf(runId, test); local.sittingStart(runId, empId, test); if (i !== null) remoteAssessments.sittingStart(runId, empId, i); },
    sittingAnswer: (runId, empId, qid, a, test) => { const i = testOf(runId, test); local.sittingAnswer(runId, empId, qid, a, test); if (i !== null) remoteAssessments.sittingAnswer(runId, empId, i, qid, a); },
    sittingSubmit: (runId, empId, subs, test) => { const i = testOf(runId, test); local.sittingSubmit(runId, empId, subs, test); if (i !== null) remoteAssessments.sittingSubmit(runId, empId, i); },
    sendResults: (runId) => { const ok = local.sendResults(runId); if (ok) remoteAssessments.sendResults(runId); return ok; },
    approveRun: (runId) => { local.approveRun(runId); remoteAssessments.approveRun(runId); },
    finishTest: (runId, absentIds = []) => { const i = testOf(runId); local.finishTest(runId, absentIds); if (i !== null) remoteAssessments.finishTest(runId, i, absentIds); },
  });
  registerSlice("assessments", async () => useAssessments.setState(await loadAssessments()));
}

export const useAssessmentList = (shopId: string) => {
  const docs = useAssessments((s) => s.docs);
  return Object.values(docs).filter((d) => d.live?.shopId === shopId || d.draft?.shopId === shopId).map((d) => ({ id: (d.draft ?? d.live)!.id, doc: d, a: working(d)! }));
};

registerApprovalHandler("assessment", {
  onApproved: (ids, r) => useAssessments.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.filter((i) => s.docs[i]).map((i) => [i, markApproved(s.docs[i], getMe().name, r.note || "Assessment updated", r.id)])) } })),
  onSentBack: (ids, _r, note) => useAssessments.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.filter((i) => s.docs[i]).map((i) => [i, markSentBack(s.docs[i], getMe().name, note)])) } })),
  onWithdrawn: (ids) => useAssessments.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.filter((i) => s.docs[i]).map((i) => [i, markWithdrawn(s.docs[i])])) } })),
});

/* ---------- Demo data: one live assessment with a run that has three tests behind it ---------- */
function seed(): Pick<State, "docs" | "runs"> {
  const shopId = "PA-AS1";
  const subs: ASub[] = ["Torque", "Fitment", "Gauge reading", "Safety", "5S", "Tool use", "Sequence", "Quality gate", "Defect call", "Reporting"].map((title, i) => ({ id: `as-s${i}`, title }));
  const groups: AGroup[] = [
    { id: "as-gA", name: "Group A: Process", weight: 55, pass: 50, subIds: subs.slice(0, 7).map((s) => s.id) },
    { id: "as-gB", name: "Group B: Quality", weight: 45, pass: 70, subIds: subs.slice(7).map((s) => s.id) },
  ];
  const a: Assessment = {
    id: `${shopId}:AS-001`, code: "AS-001", shopId, name: "Monthly skill assessment", categoryIds: ["FTE"], mode: "marks", freq: "Monthly", count: 12,
    subtopics: subs, groups, overallPass: 65, basis: "overall", points: [], evaluatorRole: "evaluator", approverRoles: ["tm"],
  };
  const people = usePeople.getState().people.filter((p) => p.shopId === shopId).slice(0, 8);
  const today = new Date();
  const start = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 3, today.getDate()));
  const scores: Run["scores"] = {};
  people.forEach((p, i) => {
    scores[p.id] = {};
    for (let k = 0; k < 3; k++) {
      const A = 70 + ((i * 7 + k * 5) % 20), B = 76 + ((i * 3 + k * 4) % 20);
      scores[p.id][k] = { subs: Object.fromEntries(subs.map((s, j) => [s.id, Math.min(100, (j < 7 ? A : B) + ((j * 3) % 7) - 3)])) };
    }
  });
  const run: Run = { id: "run-seed-1", name: "FTE December batch", shopId, employeeIds: people.map((p) => p.id), def: a, version: 1, dates: testDates(iso(start), a.freq, a.count), closed: 3, scores };
  return { docs: { [a.id]: newDoc<Assessment>(a) }, runs: people.length ? { [run.id]: run } : {} };
}
