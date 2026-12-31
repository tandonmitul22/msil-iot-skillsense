import { useMemo } from "react";
import { create } from "zustand";
import { SHOPS, defaultLang, peopleForRole, stepPeople, shopById, shopLabel, type Cap, type Format, type Shop } from "@/data/org";
import { clone, fmtHours, hoursAgo, now, uid } from "@/lib/util";
import { getMe, logActivity, toast } from "./core";
import { isOpenRequest, mergeChains, registerApprovalHandler, seedRequest, useApprovals, type DiffRow, type Part, type StepDef } from "./approvals";
import { makeSlides, type Slide } from "./ai";
import { can, outcomeById, roleName, stationsForShop, useMasters } from "./masters";
import { flowSteps, templateMaker, templatesOf, useWorkflows } from "./workflows";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadTrainings, remoteTrainings } from "@/api/slices/trainings";
import { discardDraft, docState, editDoc, markApproved, markSentBack, markSubmitted, markWithdrawn, newDoc, restoreDraft, same, stateBadge, working, type Versioned } from "./versioned";
const templateName = (id?: string) => { const d = id ? useWorkflows.getState().docs[id] : undefined; return (d?.live ?? d?.draft)?.name ?? "None"; };

/* ---------- Trainings: what we teach (v4 "Training topics") ----------
   Per shop, published to the shop-group library. A training holds its identity (format, duration,
   sub-topics each with its own pass rule, stations, PPT), the DEFAULT rules a pathway starts from
   (evaluation method, pass, tests, reward, repeat, refresher, expiry, retrigger), who evaluates it
   and who approves results in order (roles, resolved to people per shop), and its paper type.
   Every change is an Add, Edit or Close request with a required reason and its own log. */

export type Source = "Enterprise" | "Shop" | "Similar shop" | "WIS engine" | "Standard catalogue" | "New in pathway";
/** A list section (v4 "main head"): a group in the shop's training list. Editable by anyone who may create trainings. */
export type MainHead = { id: string; name: string; stationBased: boolean; system: boolean; note?: string };
/** How a course (and each sub-topic) is passed (23 Dec): by the test or check marks, or with no evaluation at all.
    "Evaluator marks" became the OK/NG check (a way of testing), and "Attendance" was removed. */
export type CritType = "Score" | "None";
export type Criterion = { type: CritType; score: number };
/** Asked as "Will there be an evaluation?" (24 Dec): Yes = passing criteria from the test, No = attending is the pass. */
export const CRIT_TYPES: { value: CritType; label: string; note: string }[] = [
  { value: "Score", label: "Yes", note: "From the test or OK/NG check the trainee takes." },
  { value: "None", label: "No", note: "Passed when the trainee attends. No test." },
];
/** OK/NG checks pass only when every point is OK. */
export const OKNG_PASS = 100;
/** Default one-line notes for the built-in list sections. */
export const HEAD_NOTES: Record<string, string> = {
  common: "Everyone in the shop does it",
  station: "Learned at a station (OJT). Pick the stations",
  additional: "Extra trainings for some categories",
};
export const headNote = (h: MainHead) => h.note ?? HEAD_NOTES[h.id] ?? (h.stationBased ? "Learned at a station. Pick the stations" : "");
/** Format is no longer chosen by the user; it follows the list section (station sections = on the floor). */
export const formatForHead = (h?: Pick<MainHead, "stationBased">): Format => (h?.stationBased ? "On the floor" : "Classroom");
/** How the training is delivered. Hands-on formats start with a "Practical" pass rule. */
export const FORMAT_NOTES: Record<Format, string> = {
  Classroom: "A trainer teaches a group in a room.",
  "E-learning": "Self-study on a computer or phone.",
  "On the floor": "Taught at the line, at the person's station (OJT).",
  Practical: "Hands-on exercise; the trainer watches.",
  Drill: "Emergency practice, e.g. fire or evacuation.",
  Workshop: "Group discussion and exercises.",
};
export const TEST_PLANS: { value: "post" | "prepost"; label: string; note: string }[] = [
  { value: "post", label: "Post-test only", note: "One test after the training decides the result." },
  { value: "prepost", label: "Pre-test + post-test", note: "A pre-test before the training shows what people already know. Only the post-test decides pass." },
];
export const critLabel = (c: Criterion, method?: EvalMethod) => (c.type === "None" ? "No evaluation" : method === "OkNg" ? "All points OK" : `Score ≥ ${c.score}%`);
/** A sub-topic's own rule: a minimum %, or no criteria (only the course total counts for it). */
export const subCritLabel = (c: Criterion, method?: EvalMethod) => (c.type === "None" ? "No criteria" : method === "OkNg" ? "All points OK" : `Score ≥ ${c.score}%`);
export type SubTopic = { id: string; title: string; criterion: Criterion };
/** Sub-topic rules (24 Dec): each sub-topic has its own minimum % or no criteria at all (then only the course total
    counts for it). They are kept as they are when the course rule changes; with no evaluation they are not used.
    Only the two known kinds are kept: anything older becomes a minimum % again. */
export const linkSubtopics = (subs: SubTopic[], _course?: Criterion): SubTopic[] =>
  subs.map((s) => (s.criterion.type === "Score" || s.criterion.type === "None" ? s : { ...s, criterion: { type: "Score", score: s.criterion.score } }));

export type PaperType = "classroom" | "ojt" | "l4" | "wis" | "msta";
export const PAPER_TYPES: { value: PaperType; label: string; cap: Cap; owner: string }[] = [
  { value: "classroom", label: "Classroom", cap: "paper.classroom", owner: "Classroom trainer" },
  { value: "ojt", label: "OJT L1–L3", cap: "paper.ojt", owner: "Central team / Shop admin" },
  { value: "l4", label: "L4", cap: "paper.l4", owner: "Quality in-charge / Central team" },
  { value: "wis", label: "WIS", cap: "paper.wis", owner: "Supervisor" },
  { value: "msta", label: "MSTA", cap: "paper.msta", owner: "HR" },
];
export const paperTypeOf = (t: PaperType) => PAPER_TYPES.find((p) => p.value === t)!;

/** A step's deadline: after `days`, remind, pass it to another role, or approve it automatically. */
export type Due = { days: number; then: "remind" | "escalate" | "auto"; to?: string };
/** How many people of a step must sign: any one, all of them, or at least `n`. */
export type SignRule = "any" | "all" | "n";
/** When an extra step runs (if / else on the batch's results): always, only when someone fails, only when everyone
    passes, or only when someone scores below `low` %. */
export type StepWhen = "always" | "anyFail" | "allPass" | "low";
export const WHEN_LABEL: Record<StepWhen, string> = { always: "Every batch", anyFail: "If someone fails", allPass: "If everyone passes", low: "If someone scores below" };
/** One approval step of a result workflow: a role, and who inside it may sign (unset = everyone with the role).
    `with`: roles that sign at the same time. `inform`: only told when results are final (no signing). */
export type FlowStep = { id: string; roleId: string; people?: string[]; sign?: SignRule; n?: number; when?: StepWhen; low?: number; due?: Due; with?: { roleId: string; people?: string[] }[]; inform?: boolean };
/** When a trainee does not pass (item 9): re-train only the failed sub-topics or the whole training, retest only
    those sub-topics or all of them, how many re-training rounds, and what happens after the last one. */
export type FailRule = { retrain: "failed" | "all"; retest: "failed" | "all"; tries: number; after: "decide" | "whole" | "stop"; decideRole?: string };
export const DEFAULT_FAIL: FailRule = { retrain: "failed", retest: "failed", tries: 2, after: "decide" }; // decideRole: picked from the roles (no built-in role code)
export const failRuleOf = (t: Pick<Training, "flow">): FailRule => ({ ...DEFAULT_FAIL, ...t.flow?.onFail });
/** Each training's own result workflow. Two approval paths, each edited on its own:
    `normal` signs a batch that had no 2nd test; `retest` signs a batch after a 2nd test.
    Any approver on the normal path may order the 2nd test (once per batch) when `secondTest` is on. */
export type ResultFlow = { conductRole: string; conductPeople?: string[]; normal: FlowStep[]; secondTest: boolean; retest: FlowStep[]; onFail?: FailRule; due?: Due };
/** The training has a result workflow (its own, or the corporate one of an Enterprise training).
    Without one, batch results are approved at once (23 Dec: no workflow = auto-approved). */
export const hasResultFlow = (t: Pick<Training, "flow" | "source">) => !!t.flow || t.source === "Enterprise";
/** Workflows: the test paper template a training follows. Pathways, Topics and Content have one workflow per shop. */
export type TemplateUse = "paper";
export type TrainingTemplates = Partial<Record<TemplateUse, string>>;
/** The role behind each paper type (who sets the paper); a test paper template's maker sets the paper type. */
export const WRITER_ROLE: Partial<Record<PaperType, string>> = {}; // no built-in roles: the paper type is picked, not guessed from a role
/** The test template a training follows: the one picked for it, else the first template whose "used by default for"
    rule matches its list section or way of scoring. None = its papers need no approval (auto-approved). */
export const templateOf = (t: Pick<Training, "templates" | "id"> & Partial<Pick<Training, "headId" | "rules">>, use: TemplateUse = "paper") =>
  t.templates?.[use] ?? templatesOf(use, shopOf(t.id)).find(({ w }) => !!w.defaultFor && ((!!t.headId && !!w.defaultFor.heads?.includes(t.headId)) || (!!t.rules && !!w.defaultFor.methods?.includes(t.rules.method))))?.id;
export const withTemplate = (t: Training, use: TemplateUse, id: string): Training => {
  const next: Training = { ...t, templates: { ...t.templates, [use]: id } };
  const maker = templateMaker(id);
  const pt = maker ? (Object.keys(WRITER_ROLE) as PaperType[]).find((p) => WRITER_ROLE[p] === maker) : undefined;
  return pt ? { ...next, paperType: pt } : next;
};
/** Approval steps for a training's papers, or for a change to the training (Topics) and its slides (Content).
    `null` = the shop needs no approval for that screen. */
export const paperSteps = (t: Training) => flowSteps("paper", shopOf(t.id), templateOf(t));
export const changeSteps = (t: Training, slidesChanged: boolean) => mergeChains(flowSteps("configuration", shopOf(t.id)), slidesChanged ? flowSteps("content", shopOf(t.id)) : null);
/** The people who sign a step in a shop (all role holders unless some are picked). First one, for a single name. */
export const stepPerson = (roleId: string, shopId: string, picked?: string[]) => stepPeople(roleId, shopId, picked)[0];

const fs = (roleId: string): FlowStep => ({ id: uid("fs"), roleId });
export const flowOf = (t: Pick<Training, "flow" | "evaluatorRole" | "approverRoles">): ResultFlow => t.flow ?? {
  conductRole: t.evaluatorRole, normal: t.approverRoles.slice(0, 2).map(fs), secondTest: false, // no 2nd test in the batch (24 Dec)
  retest: [fs(t.approverRoles[t.approverRoles.length - 1] ?? "")].filter((x) => x.roleId),
};
/** Approval steps of a batch, in order: the normal path, or the retest path after a 2nd test. Each role once. */
export const flowApproverSteps = (f: ResultFlow, afterRetest = false): FlowStep[] => {
  const all = (afterRetest ? f.retest : f.normal).filter((s) => s.roleId && !s.inform);
  return all.filter((s, i) => all.findIndex((x) => x.roleId === s.roleId && (x.when ?? "always") === (s.when ?? "always")) === i);
};
/** Roles told when the results are final (no signing). */
export const flowInformed = (f: ResultFlow) => f.normal.filter((s) => s.inform && s.roleId).map((s) => s.roleId);
export const flowApprovers = (f: ResultFlow, afterRetest = false) => flowApproverSteps(f, afterRetest).map((s) => s.roleId);
/** Set a training's workflow; the evaluator and approvers follow it, so every screen reads the same roles. */
export const withFlow = (t: Training, f: ResultFlow): Training => ({ ...t, flow: f, evaluatorRole: f.conductRole, approverRoles: flowApprovers(f) });
export const flowText = (f: ResultFlow) => [f.conductRole, ...f.normal.filter((m) => !m.inform).map((m) => m.roleId)].filter(Boolean).map(roleName).join(" → ") +
  (f.secondTest && f.retest.length ? ` · after a 2nd test: ${f.retest.map((m) => roleName(m.roleId)).join(" → ")}` : "");

/* ---------- Multi-day trainings: when each day runs ----------
   "together": day after day. "every": one day each N days / weeks / months (e.g. 12 days, one a month).
   "custom": the configurator sets the gap before each day. */
export type DayGapUnit = "days" | "weeks" | "months";
export type DaySpacing = { mode: "together" | "every" | "custom"; n?: number; unit?: DayGapUnit; gaps?: { n: number; unit: DayGapUnit }[] };
const addGap = (iso: string, n: number, unit: DayGapUnit) => { const d = new Date(iso); if (unit === "months") d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + n * (unit === "weeks" ? 7 : 1)); return d.toISOString().slice(0, 10); };
/** The date of day `day` (1-based) of a training that starts on `start`. */
export const dayDate = (start: string, day: number, sp?: DaySpacing) => {
  let d = start;
  for (let k = 2; k <= day; k++) {
    if (!sp || sp.mode === "together") d = addGap(d, 1, "days");
    else if (sp.mode === "every") d = addGap(d, Math.max(1, sp.n ?? 1), sp.unit ?? "months");
    else { const g = sp.gaps?.[k - 2] ?? { n: 1, unit: "days" as const }; d = addGap(d, Math.max(1, g.n), g.unit); }
  }
  return d;
};
export const spacingLabel = (sp?: DaySpacing) => !sp || sp.mode === "together" ? "Continuous" : sp.mode === "every" ? `One day every ${sp.n ?? 1} ${(sp.n ?? 1) === 1 ? (sp.unit ?? "months").replace(/s$/, "") : sp.unit ?? "months"}` : "Custom dates";
/** Whole days a training needs from its hours (8 h a day). */
export const trainingDays = (t: Pick<Training, "hours">) => Math.max(1, Math.ceil(t.hours / 8));
/** The fewest days a batch of this training runs: its own "Minimum days", else from the hours. */
export const minDaysOf = (t: Pick<Training, "hours" | "minDays">) => Math.max(1, t.minDays ?? trainingDays(t));
/** Three ways of scoring (24 Dec). "Test with marks": the evaluator runs the test in the app (scored by itself), or
    types the marks, or uploads them from Excel. "Trainer scores" and "Excel upload" are no longer ways of their own. */
export type EvalMethod = "Assessment" | "OkNg" | "API";
export const EVAL_METHODS: { value: EvalMethod; label: string; note: string }[] = [
  { value: "Assessment", label: "Test with marks", note: "In app, typed in or Excel" },
  { value: "API", label: "From a system", note: "Scores fetched by API" },
  { value: "OkNg", label: "OK/NG check", note: "Evaluator marks each point" },
];
export const API_SYSTEMS = ["SAP SuccessFactors LMS", "Driving simulator", "MES / shop-floor system", "Custom REST API"];
export const SYNC_FREQ = ["Real-time (webhook)", "Every hour", "Daily at 06:00", "Manual sync"];
export type ApiConfig = { system: string; endpoint: string; scoreField: string; frequency: string; status: "idle" | "ok" | "error"; message?: string };
export type Frequency = "One time" | "Monthly" | "Quarterly" | "Half-yearly" | "Yearly";
export const FREQUENCIES: Frequency[] = ["One time", "Monthly", "Quarterly", "Half-yearly", "Yearly"];
export const FREQ_SHORT: Record<Frequency, string> = { "One time": "Once", Monthly: "Monthly", Quarterly: "Quarterly", "Half-yearly": "Half-yearly", Yearly: "Yearly" };
export type ResultBasis = "each" | "average";
export type PeriodUnit = "days" | "months" | "years";
export const PERIOD_UNITS: PeriodUnit[] = ["days", "months", "years"];
export type Period = { n: number; unit: PeriodUnit };
export const periodLabel = (p?: Period) => (p ? `Every ${p.n} ${p.n === 1 ? p.unit.replace(/s$/, "") : p.unit}` : "None");
export type Retrigger = { newStation: boolean; lineChange: boolean; returnAfter: boolean; awayDays: number };

/** Rules a pathway item starts from. Each one can be changed per pathway (per category). */
export type Rules = {
  method: EvalMethod;
  api: ApiConfig;
  testPlan: "post" | "prepost";
  criterion: Criterion;
  /** Levels / badges / certificates the course gives when passed (Masters › Outcomes). */
  rewardIds?: string[];
  freq: Frequency; // how often the test is held, e.g. Monthly
  count: number; // how many times, e.g. 12; scores are averaged, a missed test counts 0
  resultBasis: ResultBasis;
  refresher?: Period; // re-train after this period, with the training's own refresher training
  /** Not used since 24 Dec: the refresher is a training of its own, with its own paper. Kept for older data. */
  refresherPaper: boolean;
  expiry?: Period; // the qualification expires (only on a training with a reward, and without a refresher)
  /** What happens when it expires (25 Dec): retest or retrain + retest, and whether to deskill. Asked when the expiry is set. */
  expiryPlan?: ExpiryPlan;
  retrigger?: Retrigger; // station-specific: re-train when the allocation changes
};
/** After the expiry date: "retest" = a test only, "retrain" = teaching and a test. Deskill (optional): take rewards away
    when the retest is `failed`, `missed` (not sat by the expiry date, no grace) or `both`. `rewards` = per pathway
    (category id) the rewards to take away; a pathway not listed takes away the training's own rewards. */
export type DeskillWhen = "failed" | "missed" | "both";
export type ExpiryPlan = { action: "retest" | "retrain"; deskill?: { when: DeskillWhen; rewards?: Record<string, string[]> } };
export const DESKILL_WHEN: { value: DeskillWhen; label: string }[] = [{ value: "missed", label: "Not attended" }, { value: "failed", label: "Failed" }, { value: "both", label: "Both" }];
export const rewardsOf = (r: Pick<Rules, "rewardIds">) => r.rewardIds ?? [];
/** The expiry only counts on a training with a reward and no refresher (a refresher already ends the qualification). */
export const expiryOn = (r: Pick<Rules, "rewardIds" | "expiry" | "refresher">) => !!r.expiry && !r.refresher && rewardsOf(r).length > 0;
/** The expiry plan in force: the chosen one, or (older trainings with an expiry and no plan) retest, and deskill on both. */
export const expiryPlanOf = (r: Pick<Rules, "rewardIds" | "expiry" | "refresher" | "expiryPlan">): ExpiryPlan | undefined => (expiryOn(r) ? r.expiryPlan ?? { action: "retest", deskill: { when: "both" } } : undefined);
/** Rewards taken away from someone of this category when they are deskilled on this training. */
export const deskillRewards = (r: Pick<Rules, "rewardIds" | "expiryPlan">, categoryId: string) => r.expiryPlan?.deskill?.rewards?.[categoryId] ?? rewardsOf(r);
/** One line for the expiry rule, e.g. "Retest only · deskill if not attended". */
export const expiryPlanLabel = (r: Pick<Rules, "expiryPlan">) => {
  const p: ExpiryPlan = r.expiryPlan ?? { action: "retest" };
  return `${p.action === "retest" ? "Retest only" : "Retrain and retest"} · ${p.deskill ? `deskill if ${DESKILL_WHEN.find((w) => w.value === p.deskill!.when)!.label.toLowerCase()}` : "no deskilling"}`;
};
/** Reward names joined, e.g. "L3 · Forklift licence" ("" when none). */
export const rewardNames = (r: Pick<Rules, "rewardIds">) => rewardsOf(r).map((id) => outcomeById(id)?.name ?? id).join(" · ");
export const repeatLabel = (r: Pick<Rules, "freq" | "count">) => (r.freq === "One time" ? "Once" : `${r.freq} × ${r.count}`);
export const methodLabel = (r: Pick<Rules, "method" | "api">) => (r.method === "API" ? `API · ${r.api.system}` : EVAL_METHODS.find((m) => m.value === r.method)!.label);
/** The training's slides (PPT). Each upload is a new slide version; older ones are kept to view or bring back.
    A new slide version is part of the training's draft, so it goes live with the training's next approval. */
/** `url`: the server's copy of the file (api build; it has no slide pictures, the viewer shows the file itself).
    `blob`: a file picked before the training exists on the server; it is uploaded right after the create. */
export type MaterialVersion = { v: number; file: string; slides: Slide[]; at: string; by: string; note?: string; url?: string; blob?: File };
export type Material = MaterialVersion & { older: MaterialVersion[] };

export type Training = {
  id: string;
  code: string;
  name: string;
  headId: string;
  format: Format;
  hours: number;
  subtopics: SubTopic[];
  stations: string[];
  material: Material | null;
  paperType: PaperType;
  rules: Rules;
  evaluatorRole: string;
  approverRoles: string[];
  /** This training's own result workflow (Workflows › Evaluate & approve). Unset: built from the roles above (flowOf). */
  flow?: ResultFlow;
  /** Content & topics templates this training follows (Workflows). */
  templates?: TrainingTemplates;
  source: Source;
  sourceDetail?: string;
  closed?: boolean;
  /** Employee categories this training applies to. Its rules are the same for every one of them.
      A category's pathway contains exactly the trainings that apply to it. */
  categories: string[];
  /** Multi-day trainings: when each day runs. Not used since 24 Dec: the trainer sets each batch's days. */
  spacing?: DaySpacing;
  /** At least this many days (24 Dec). A batch may run longer; it has a start date and no end date. Unset = from the hours. */
  minDays?: number;
  /** Learned at a station (OJT-like). Asked per training; which stations is defined later. */
  stationSpecific?: boolean;
  /** "For all": no employee category is picked; any pathway (also a new one) can add it from its Trainings step. */
  forAll?: boolean;
  /** "Enterprise training (required for everyone)": set in Add training and Edit training, only by people with the
      Enterprise trainings switch. When it goes live, the server gives every other shop of the plant a linked copy. */
  enterprise?: boolean;
  /** This shop's linked copy of an Enterprise training of another shop (server: source_training_id). */
  enterpriseCopy?: boolean;
  /** A refresher training (24 Dec): a training of its own (sub-topics, rules, slides, paper) that refreshes this
      main training. It is in no pathway; passing it renews the main training's qualification. */
  refresherFor?: string;
};

/** List sections group the Trainings list (no order meaning). Editable by people with the "List sections"
    permission. The journey's stages ("functional heads") are set per pathway instead. */
export const DEFAULT_HEADS: MainHead[] = !__LOCAL_DATA__ ? [] : [ // the app starts with no list sections (30 Dec)
  { id: "common", name: "Common Mandatory", stationBased: false, system: true },
  { id: "additional", name: "Additional Training", stationBased: false, system: true },
];
/** "Station specific" is no longer a list section: the seed's station trainings go to Additional Training
    and carry the per-training stationSpecific flag instead. */
const headFor = (headId: string, _enterprise: boolean) => (headId === "station" ? "additional" : headId);
export const isPractical = (f: Format) => f === "Practical" || f === "On the floor" || f === "Drill";
export const defaultCriterion = (f: Format): Criterion => (isPractical(f) ? { type: "Score", score: OKNG_PASS } : { type: "Score", score: 70 });
/** Hands-on formats are judged with an OK/NG check by default; classroom ones with an in-app test. */
export const defaultRules = (f: Format, p: Partial<Rules> = {}): Rules => ({
  method: isPractical(f) ? "OkNg" : "Assessment", api: { system: API_SYSTEMS[0], endpoint: "", scoreField: "score", frequency: SYNC_FREQ[2], status: "idle" },
  testPlan: "post", criterion: defaultCriterion(f), freq: "One time", count: 1, resultBasis: "average", refresherPaper: false, ...p,
});
/** OJT trainings are judged with a checklist per station instead of a question paper. */
export const isOjt = (t: Pick<Training, "headId" | "format" | "stations">) => t.format === "On the floor" && t.stations.length > 0;
/** Lowest passing mark a rule may have. 0% is allowed: the test is held and everyone who sat it passes (an absent trainee has no score and still does not pass). Different from "No evaluation", where there is no test. One place so assessments can reuse it. */
export const PASS_MIN = 0;
/** A score meets a pass mark. `sat` = the person took the test (absent never passes, even at 0%). */
export const meetsMark = (pct: number, mark: number, sat = true) => sat && pct >= Math.max(PASS_MIN, mark);

/** Judged with an OK/NG check (OJT station checklists are OK/NG too). Passes only when every point is OK. */
export const isOkNg = (t: Pick<Training, "rules">) => t.rules.method === "OkNg" && t.rules.criterion.type !== "None";
/** "No evaluation": passed by attending, no test or check. */
export const noEval = (t: Pick<Training, "rules">) => t.rules.criterion.type === "None";
export const shopOf = (trainingId: string) => trainingId.split(":")[0];

/* ---------- Seed ---------- */
const subs = (list: (string | [string, Criterion])[], f: Format): SubTopic[] => list.map((x) => (typeof x === "string" ? { id: uid("sub"), title: x, criterion: defaultCriterion(f) } : { id: uid("sub"), title: x[0], criterion: x[1] }));
const S = (score: number): Criterion => ({ type: "Score", score });
const P: Criterion = { type: "Score", score: 80 }; // was "Evaluator marks": now judged in the OK/NG check
const SO: Criterion = P;
type Seed = Partial<Omit<Training, "rules" | "subtopics">> & { rules?: Partial<Rules> };
export const makeTraining = (shopId: string, code: string, name: string, headId: string, format: Format, hours: number, subtopics: (string | [string, Criterion])[], p: Seed = {}): Training => {
  const { rules, ...rest } = p;
  const r0 = defaultRules(format, rules);
  // OJT is checked at the station, step by step, OK or NG: it passes only when every step is OK.
  const r = format === "On the floor" && (rest.stations ?? []).length ? { ...r0, method: "OkNg" as const, criterion: { type: "Score" as const, score: OKNG_PASS } } : r0;
  return {
    id: `${shopId}:${code}`, code, name, headId: headFor(headId, p.source === "Enterprise"), format, hours, subtopics: linkSubtopics(subs(subtopics, format), r.criterion), stations: [], material: null, paperType: "classroom",
    stationSpecific: headId === "station" || undefined,
    rules: r, evaluatorRole: "", approverRoles: [], source: "Shop", categories: [], ...rest,
  };
};
const yearly: Period = { n: 1, unit: "years" };
// The 7 stations of the Chassis line (area master). Matched by code.
const AS1_ST = ["24R", "24RA", "24RB", "24L", "24C", "25R", "25RB"];
const enterprise = (s: string): Training[] => [
  makeTraining(s, "ENT-01", "Basic Safety", "common", "Classroom", 2, [["PPE usage", S(80)], ["Fire safety", S(80)], ["Emergency exits", S(70)]], { source: "Enterprise", enterprise: true, sourceDetail: "Corporate L&D", approverRoles: ["tm"], rules: { refresher: yearly, refresherPaper: true, criterion: S(75) } }),
  makeTraining(s, "ENT-02", "Code of Conduct", "common", "E-learning", 0.5, [], { source: "Enterprise", enterprise: true, sourceDetail: "Corporate L&D", evaluatorRole: "tm", approverRoles: [], rules: { criterion: S(80), refresher: { n: 2, unit: "years" } } }),
  makeTraining(s, "ENT-03", "MSTA Common Training", "common", "E-learning", 0.75, ["Company values", "Shop-floor discipline"], { source: "Enterprise", enterprise: true, sourceDetail: "Corporate L&D", paperType: "msta", evaluatorRole: "hr", approverRoles: [], rules: { method: "Assessment", rewardIds: ["msta"] } }),
];
const ojt = (s: string, code: string, stations: string[], reward = "l3"): Training =>
  makeTraining(s, code, "On-the-Job Training", "station", "On the floor", 24, [["Line walk with trainer", SO], ["Station work under supervision", P], ["Independent station operation", P]], { stations, paperType: "ojt", evaluatorRole: s === "PA-AS1" ? "lic" : "sup", approverRoles: s === "PA-AS1" ? ["lic", "mgr"] : ["sic", "mgr"], rules: { criterion: S(80), rewardIds: [reward], expiry: { n: 12, unit: "months" }, retrigger: { newStation: true, lineChange: false, returnAfter: true, awayDays: 30 }, refresher: yearly } });

// Demo trainings: local mode only (the api build drops them; trainings come from the server).
const SEED: Training[] = !__LOCAL_DATA__ ? [] : [
  ...enterprise("PA-AS1"),
  makeTraining("PA-AS1", "TR-014", "Safety Orientation", "common", "Classroom", 2, [["PPE usage", S(80)], ["Fire safety & extinguishers", S(80)], ["Emergency exits & assembly points", S(70)]], { rules: { criterion: S(80), refresher: yearly } }),
  makeTraining("PA-AS1", "TR-022", "Classroom Training", "common", "Classroom", 4, [["Torquing", S(80)], ["Clamping", S(80)], ["Safety for torquing", S(90)], ["Maru A checks", SO]], { rules: { criterion: S(80), testPlan: "prepost", refresher: yearly, refresherPaper: true } }),
  // Maru A / AR operator test (classroom file). Needed before a trainee sits at a Maru A or A/AR station.
  makeTraining("PA-AS1", "AS1-TE-022", "Maru A / AR operator test", "additional", "Classroom", 1, [["Maru A and AR checks", S(80)]], { rules: { criterion: S(80) } }),
  // L4 multiskilling area test (file L4TestMaster, control AS3-TRN-021). Its pass mark is not known yet (the file says "1"): left empty, to be set by the shop before use.
  makeTraining("PA-AS1", "AS3-TRN-021", "L4 multiskilling area test", "additional", "Classroom", 1, [["L4 area questions", { type: "None", score: 0 }]], { rules: { criterion: { type: "None", score: 0 } } }),
  makeTraining("PA-AS1", "TR-063", "5S Workplace Basics", "common", "Classroom", 1.5, ["Sort & set in order", "Shine & standardise", "Sustain audits"]),
  makeTraining("PA-AS1", "AS1-02", "Line Walk Orientation", "common", "On the floor", 2, ["Line layout", "Andon & stop points"], { rules: { method: "Assessment", criterion: S(70) } }),
  ojt("PA-AS1", "TR-031", AS1_ST),
  makeTraining("PA-AS1", "AS1-12", "OJT L4 Assessment", "station", "On the floor", 4, [["Abnormality handling", P], ["Teaching others", SO]], { stations: ["24R", "25R"], paperType: "l4", evaluatorRole: "qic", approverRoles: ["mgr"], rules: { criterion: S(85), rewardIds: ["l4"], retrigger: { newStation: true, lineChange: false, returnAfter: false, awayDays: 30 } } }),
  makeTraining("PA-AS1", "PA-202", "WIS Training", "station", "Classroom", 1, [], { stations: AS1_ST, paperType: "wis", evaluatorRole: "sup", approverRoles: ["mgr"], rules: { criterion: S(80), retrigger: { newStation: true, lineChange: true, returnAfter: false, awayDays: 30 } } }),
  makeTraining("PA-AS1", "AS1-11", "Bolt Assembly", "station", "On the floor", 4, [["Bolt selection", S(80)], ["Run-down sequence", P], ["Torque check", P]], { stations: ["24R", "25R"], paperType: "ojt" }),
  makeTraining("PA-AS1", "TR-045", "Driving Skill", "additional", "Practical", 1.5, [], { evaluatorRole: "safety", approverRoles: ["sic"] }),
  makeTraining("PA-AS1", "TR-071", "Forklift Operation", "additional", "Practical", 3, [["Pre-use inspection", SO], ["Load handling", P], ["Safe parking", P]], { rules: { method: "API", criterion: S(80), api: { system: "Driving simulator", endpoint: "https://sim.msil.local/api/scores", scoreField: "score", frequency: "Daily at 06:00", status: "ok" } } }),
  makeTraining("PA-AS1", "AS1-21", "Equipment Handling", "additional", "Practical", 2, ["Lift assist", "Trolley handling"]),
  makeTraining("PA-AS1", "TR-084", "Quality Fundamentals", "additional", "E-learning", 1, [["Defect types", S(70)], ["Quality gates", S(80)]], { evaluatorRole: "qic", approverRoles: ["mgr"] }),
  ...enterprise("PA-AS2"),
  makeTraining("PA-AS2", "TR-014", "Safety Orientation", "common", "Classroom", 2, ["PPE usage", "Fire safety & extinguishers"], { rules: { criterion: S(80) } }),
  makeTraining("PA-AS2", "TR-022", "Classroom Training", "common", "Classroom", 4, ["Torquing", "Clamping", "Maru A checks"]),
  ojt("PA-AS2", "TR-031", ["25R", "25RB"], "l2"),
  makeTraining("PA-AS2", "AS2-21", "Torque Tool Handling", "additional", "Practical", 2, [["DC tool operation", P], ["Click wrench usage", P], ["Torque audit recording", S(90)]]),
  ...enterprise("PA-WE1"),
  makeTraining("PA-WE1", "WE1-01", "Weld Shop Safety", "common", "Classroom", 1.5, ["Spark hazards", "Welding PPE"], { rules: { criterion: S(80) } }),
  makeTraining("PA-WE1", "WE1-21", "Spot Welding Basics", "additional", "Practical", 3, ["Tip dressing", "Weld parameters", "Chisel test"]),
  makeTraining("PA-WE1", "WE1-31", "On-the-Job Training", "station", "On the floor", 16, ["Station work under supervision"], { stations: ["W-07", "W-09"], paperType: "ojt" }),
  ...enterprise("PB-AS1"),
  makeTraining("PB-AS1", "PB1-01", "5S", "common", "Classroom", 1.5, ["Sort", "Set in order", "Shine"]),
  makeTraining("PB-AS1", "TR-022", "Classroom Training", "common", "Classroom", 3, [["Torquing", S(80)], ["Clamping", S(80)], ["Maru A checks", SO]]),
  makeTraining("PB-AS1", "PB1-11", "Hose Fitment", "station", "On the floor", 4, [["Hose alignment", P], ["Clamp and check", S(80)]], { stations: ["24L"], paperType: "ojt" }),
  makeTraining("PB-AS1", "PB1-21", "Quality Awareness", "additional", "Classroom", 2, [["Defect types", S(70)], ["Customer impact", S(70)], ["Quality gates", S(80)]], { evaluatorRole: "qic", approverRoles: ["mgr"] }),
  makeTraining("PB-AS1", "PB1-22", "Torque Tool Handling", "additional", "Practical", 2, [["DC tool operation", P], ["Click wrench usage", P]]),
  makeTraining("PB-AS1", "PB1-23", "Ergonomics at Workstation", "additional", "Classroom", 1, ["Posture", "Lifting limits"]),
  ...enterprise("PC-AS1"),
  makeTraining("PC-AS1", "PC1-21", "Quality Awareness", "additional", "Classroom", 2, ["Defect types", "Quality gates"], { evaluatorRole: "qic", approverRoles: ["mgr"] }),
  makeTraining("PC-AS1", "PC1-22", "Final Inspection Basics", "additional", "On the floor", 3, [["Visual checks", S(80)], ["Water leak test", P]], { evaluatorRole: "qic" }),
  makeTraining("PC-AS1", "PC1-11", "Socket Fitment", "station", "On the floor", 3, ["Socket placement", "Socket tightening"], { stations: ["25R"], paperType: "ojt" }),
];
// Training material (PPT) for the classroom trainings that have one.
const withPpt: Record<string, [string, number, string]> = {
  "PA-AS1:TR-022": ["Classroom_Training_Torquing_v2.pptx", 24 * 30, "R. Sharma"],
  "PA-AS1:TR-014": ["Safety_Orientation.pptx", 24 * 50, "R. Sharma"],
  "PA-AS1:AS1-02": ["Line_Walk_Orientation.pptx", 30, "Anil Kumar"],
  "PA-AS1:TR-063": ["5S_Workplace_Basics.pptx", 24 * 9, "Anil Kumar"],
  "PA-AS1:ENT-01": ["Basic_Safety_Corporate.pptx", 24 * 90, "Corporate L&D"],
  "PA-AS2:TR-022": ["Classroom_Training_AS2.pptx", 24 * 20, "Sanjay Kumar"],
};
if (__LOCAL_DATA__) SEED.forEach((t) => {
  const m = withPpt[t.id];
  if (!m) return;
  const slides = makeSlides(t);
  // Classroom Training has two earlier slide versions, the others one.
  const olderVersions: MaterialVersion[] = t.code === "TR-022" && t.id.startsWith("PA-AS1")
    ? [{ v: 2, file: "Classroom_Training_Torquing.pptx", slides: slides.slice(0, -1), at: hoursAgo(24 * 120), by: "R. Sharma", note: "Clamping slides added" }, { v: 1, file: "Classroom_Training.pptx", slides: slides.slice(0, -3), at: hoursAgo(24 * 300), by: "R. Sharma", note: "First upload" }]
    : [{ v: 1, file: m[0].replace(/(_v\d)?\.pptx$/, "_old.pptx"), slides: slides.slice(0, -1), at: hoursAgo(m[1] + 24 * 60), by: m[2], note: "First upload" }];
  t.material = { v: olderVersions[0].v + 1, file: m[0], slides, at: hoursAgo(m[1]), by: m[2], note: "Updated slides", older: olderVersions };
});

/** A refresher training made from its main training (24 Dec): the same sub-topics, rules, slides and roles, code
    "<main>-R", name "<main> Refresher". No categories (it is in no pathway), no refresher or expiry of its own. */
export const refresherDraft = (m: Training): Training => {
  const c: Training = structuredClone(m);
  return {
    ...c, id: `${shopOf(m.id)}:${m.code}-R`, code: `${m.code}-R`, name: `${m.name} Refresher`, refresherFor: m.id, categories: [], forAll: undefined, enterprise: undefined, closed: undefined,
    source: "Shop", sourceDetail: undefined, subtopics: c.subtopics.map((s) => ({ ...s, id: uid("sub") })), rules: { ...c.rules, refresher: undefined, refresherPaper: false, expiry: undefined, expiryPlan: undefined },
  };
};
// Demo: every Assembly Shop 1 training with a refresher already has its refresher training (so the refresher
// workflow only sends batch notices when the app opens).
if (__LOCAL_DATA__) ["PA-AS1:ENT-01", "PA-AS1:ENT-02", "PA-AS1:TR-014", "PA-AS1:TR-022"].forEach((id) => { const m = SEED.find((t) => t.id === id); if (m) SEED.push(refresherDraft(m)); });

/** Earlier seeded version: lower pass mark, one sub-topic fewer. */
const older = (t: Training, step: number): Training => ({ ...t, rules: { ...t.rules, criterion: { ...t.rules.criterion, score: Math.max(50, t.rules.criterion.score - 10) } }, subtopics: step > 1 ? t.subtopics.slice(0, -1) : t.subtopics });
export type LogEntry = { at: string; by: string; action: string; note?: string };
const docs: Record<string, Versioned<Training>> = {};
const logs: Record<string, LogEntry[]> = {};
if (__LOCAL_DATA__) SEED.forEach((t) => {
  const versions = t.source === "Enterprise" ? 2 : t.code === "TR-022" ? 3 : 1;
  const by = t.source === "Enterprise" ? "Corporate L&D" : t.id.startsWith("PA-AS2") ? "Sanjay Kumar" : t.id.startsWith("PB") ? "Kavita Rao" : t.id.startsWith("PC") ? "S. Patel" : "R. Sharma";
  const notes = ["Pass marks updated after audit", "Sub-topics revised", "First release"].slice(3 - versions);
  const at = (i: number) => hoursAgo(24 * (20 + i * 45 + (t.code.charCodeAt(4) % 9)));
  docs[t.id] = newDoc<Training>(t, versions, notes.map((note, i) => ({ at: at(i), by, note })), older);
  logs[t.id] = notes.map((note, i) => ({ at: at(i), by, action: i === notes.length - 1 ? "Add live" : "Edit live", note }));
});

/* ---------- Standard catalogue (v4) ---------- */
export type StandardEntry = { code: string; name: string; format: Format; hours: number; subtopics: string[] };
export const STANDARD: StandardEntry[] = !__LOCAL_DATA__ ? [] : [
  { code: "TR-058", name: "Emergency Response Drill", format: "Drill", hours: 1, subtopics: ["Alarm types", "Evacuation route"] },
  { code: "TR-063", name: "5S Workplace Basics", format: "Classroom", hours: 1.5, subtopics: ["Sort & set in order", "Shine & standardise", "Sustain audits"] },
  { code: "TR-071", name: "Forklift Operation", format: "Practical", hours: 3, subtopics: ["Pre-use inspection", "Load handling", "Safe parking"] },
  { code: "TR-084", name: "Quality Fundamentals", format: "E-learning", hours: 1, subtopics: ["Defect types", "Quality gates"] },
  { code: "TR-090", name: "People Leadership Essentials", format: "Workshop", hours: 6, subtopics: ["Giving feedback", "Shift handover", "Conflict"] },
  { code: "TR-092", name: "Problem Solving (Why-Why)", format: "Workshop", hours: 3, subtopics: ["Why-why analysis", "Countermeasure"] },
];

/* ---------- Name rules (v4) ---------- */
export const norm = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
/** Spelling-insensitive key: "5 S", "5s" and "5-S" match. */
export const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const looksAlike = (a: string, b: string) => { const ka = nameKey(a), kb = nameKey(b); return ka === kb || (ka.length >= 4 && kb.length >= 4 && (ka.includes(kb) || kb.includes(ka))); };
export type GroupName = { name: string; where: string };
/** Training names other shops of the same shop group already use (the common names). */
export const groupNames = (shop: Shop, all: Record<string, Versioned<Training>>): GroupName[] => {
  const seen = new Map<string, GroupName>();
  SHOPS.filter((s) => s.group === shop.group && s.id !== shop.id).forEach((s) =>
    Object.entries(all).filter(([id, d]) => shopOf(id) === s.id && d.live && !d.live.closed && d.live.source !== "Enterprise").forEach(([, d]) => { const t = d.live!; if (!seen.has(norm(t.name))) seen.set(norm(t.name), { name: t.name, where: shopLabel(s) }); }));
  return [...seen.values()];
};
export const nameProblems = (name: string, ownNames: string[], group: GroupName[]) => {
  const blocking: string[] = [];
  const warnings: string[] = [];
  let suggestion: GroupName | undefined;
  if (!name.trim()) return { blocking: ["Give it a name"], warnings, suggestion };
  const dup = ownNames.find((n) => nameKey(n) === nameKey(name));
  if (dup) blocking.push(`"${dup}" already exists in this shop`);
  const same = group.find((g) => nameKey(g.name) === nameKey(name) && g.name !== name.trim());
  if (same) { blocking.push(`Use the shop-group name "${same.name}" (${same.where})`); suggestion = same; }
  else {
    const alike = group.find((g) => g.name !== name.trim() && looksAlike(g.name, name));
    if (alike) { warnings.push(`Similar to "${alike.name}" at ${alike.where}. Use that name if it is the same training.`); suggestion = alike; }
  }
  return { blocking, warnings, suggestion };
};

/* ---------- Checks ---------- */
export type ChangeKind = "Add" | "Edit" | "Close";
export const changeKind = (d: Versioned<Training>): ChangeKind => (!d.live ? "Add" : d.draft?.closed && !d.live.closed ? "Close" : "Edit");
const shopWorking = (shopId: string, all: Record<string, Versioned<Training>>) => Object.entries(all).filter(([id]) => shopOf(id) === shopId).map(([, d]) => working(d)!).filter((t) => t && !t.closed);
/** Problems that block sending one training. */
export const trainingIssues = (t: Training, heads: MainHead[], all: Record<string, Versioned<Training>>): string[] => {
  const shop = shopById(shopOf(t.id));
  const out: string[] = [];
  if (t.closed) return out;
  const own = shopWorking(shop.id, all).filter((x) => x.id !== t.id).map((x) => x.name);
  if (t.source !== "Enterprise") out.push(...nameProblems(t.name, own, groupNames(shop, all)).blocking);
  const h = heads.find((x) => x.id === t.headId);
  const codes = new Set(stationsForShop(shop).map((s) => s.code));
  // A refresher training is in no pathway: the people due for the main training take it.
  if (!t.refresherFor && !t.categories.length && !t.forAll) out.push("Choose the employee categories it applies to, or For all");
  if (!h) out.push("Choose a list section");
  void codes; // which stations a station-specific training covers is defined later, so no station checks here
  if (t.rules.method === "API" && !t.rules.api.endpoint.trim()) out.push("Add the API address");
  // Who runs and evaluates comes from the training's workflow (30 Dec), so no evaluator check here.
  t.subtopics.filter((s) => !s.title.trim()).forEach(() => out.push("A sub-topic has no name"));
  return out;
};
/** Library-wide checks (v4 validateDraft): common names, heads. */
export const libraryChecks = (shop: Shop, all: Record<string, Versioned<Training>>, heads: MainHead[]) => {
  const list = shopWorking(shop.id, all);
  const group = groupNames(shop, all);
  const keys = new Map<string, number>();
  list.forEach((t) => keys.set(nameKey(t.name), (keys.get(nameKey(t.name)) ?? 0) + 1));
  return [
    // No Enterprise coverage check (30 Dec): the server copies every live Enterprise training into each shop.
    { id: "names", label: "Common names", issues: [
      ...[...keys.entries()].filter(([, n]) => n > 1).map(([k]) => `"${list.find((t) => nameKey(t.name) === k)?.name}" is in the shop twice`),
      ...list.filter((t) => t.source !== "Enterprise").flatMap((t) => { const g = group.find((x) => nameKey(x.name) === nameKey(t.name) && x.name !== t.name); return g ? [`"${t.name}" should be "${g.name}"`] : []; }),
    ] },
    { id: "heads", label: "List sections", issues: list.flatMap((t) => { const h = heads.find((x) => x.id === t.headId); return !h ? [`${t.name} has no list section`] : []; }) },
  ];
};

/* ---------- Diff ---------- */
export const rulesFields = (r: Rules): [string, string][] => [
  ["Tests scored by", methodLabel(r)], ["Tests", r.testPlan === "prepost" ? "Pre-test + post-test" : "Post-test only"], ["Evaluation", r.criterion.type === "None" ? "No · passed when the trainee attends" : "Yes"], ["Passing criteria", critLabel(r.criterion, r.method)], ["Reward", rewardsOf(r).map((id) => outcomeById(id)?.name ?? id).join(", ") || "None"],
  ["Refresher", r.refresher ? periodLabel(r.refresher) : "None"], ["Qualification expires", r.refresher ? "On the refresher date" : expiryOn(r) ? `${periodLabel(r.expiry)} · ${expiryPlanLabel(r)}` : "Never"],
];
const fields = (t: Training, heads: MainHead[]): [string, string][] => [
  ["Name", t.name], ["List section", heads.find((h) => h.id === t.headId)?.name ?? t.headId], ["Applies to", t.forAll ? "For all" : t.categories.map((c) => categoryName(c)).join(", ") || "No category"], ["Enterprise training", t.enterprise ? "Yes (required for everyone)" : "No"], ["Duration", fmtHours(t.hours)],
  ["Sub-topics", t.subtopics.map((s) => `${s.title} (${subCritLabel(s.criterion, t.rules.method)})`).join(", ") || "None"], ["Stations", t.stations.join(", ") || "None"],
  ["Slides", t.material ? `${t.material.file} · v${t.material.v}` : "None"], ["Paper type", paperTypeOf(t.paperType).label], ["Evaluator", roleName(t.evaluatorRole)], ["Approvers", t.approverRoles.map(roleName).join(" → ") || "None"], ["Result workflow", flowText(flowOf(t)) || "None"], ["Test workflow", templateName(templateOf(t))], ["Days run", spacingLabel(t.spacing)],
  ...rulesFields(t.rules),
];
export const trainingDiff = (a: Training | null, b: Training | null, heads: MainHead[]): DiffRow[] => {
  if (!b) return [];
  const section = b.name || b.code;
  if (!a) return [{ kind: "added", section, label: "Add", after: `${fmtHours(b.hours)} · ${b.subtopics.length} sub-topics · for ${b.categories.map(categoryName).join(", ") || "no category yet"}` }];
  if (b.closed && !a.closed) return [{ kind: "removed", section, label: "Close", before: "Retired from the library" }];
  const fa = fields(a, heads);
  return fields(b, heads).flatMap(([label, v], i) => (v !== fa[i][1] ? [{ kind: "changed" as const, section, label, before: fa[i][1], after: v }] : []));
};
const categoryName = (id: string) => useMasters.getState().categories.find((c) => c.id === id)?.name ?? id;
/** Seed helper: marks a seeded training as applying to a category (live, draft and history). */
export const seedCategory = (trainingId: string, categoryId: string) => {
  const add = <T extends Training | null | undefined>(t: T): T => (t && !t.categories.includes(categoryId) ? { ...t, categories: [...t.categories, categoryId] } : t);
  useTrainings.setState((s) => { const d = s.docs[trainingId]; return d ? { docs: { ...s.docs, [trainingId]: { ...d, live: add(d.live), draft: add(d.draft), history: d.history.map((h) => ({ ...h, snapshot: add(h.snapshot) })) } } } : s; });
};
/** Adds or removes a category on a training (a training edit; it goes with the pathway's approval when sent from there). */
export const setTrainingCategory = (id: string, categoryId: string, on: boolean) => {
  const d = useTrainings.getState().docs[id];
  const t = d ? d.draft ?? d.live : null;
  // "For all" trainings need no category: a pathway adds or removes them without changing the training.
  if (!t || d.requestId || t.forAll || t.categories.includes(categoryId) === on) return;
  if (isApi()) remoteTrainings.setCategory(id, categoryId, on);
  useTrainings.getState().edit(id, (x) => ({ ...x, categories: on ? [...x.categories, categoryId] : x.categories.filter((c) => c !== categoryId) }));
};
/** Working copy (draft, else live) applies to the category. */
export const appliesTo = (t: Pick<Training, "categories">, categoryId: string) => t.categories.includes(categoryId);

/* ---------- Store ---------- */
type State = {
  docs: Record<string, Versioned<Training>>;
  logs: Record<string, LogEntry[]>;
  heads: Record<string, MainHead[]>;
  dismissed: Record<string, string[]>;
  edit: (id: string, fn: (t: Training) => Training) => void;
  /** Workflow choices (result workflow, templates) are not versioned: they apply to the live training (and any draft) at once. */
  setWorkflow: (id: string, fn: (t: Training) => Training) => void;
  create: (shopId: string, t: Partial<Training> & Pick<Training, "name" | "headId" | "format">, note?: string) => string;
  close: (id: string) => void;
  discard: (id: string) => void;
  restore: (id: string, snap: Training) => void;
  submit: (ids: string[], reason: string) => void;
  setHeads: (shopId: string, fn: (h: MainHead[]) => MainHead[], now?: boolean) => void;
  dismiss: (shopId: string, sugId: string) => void;
  log: (id: string, action: string, note?: string) => void;
};

export const nextCode = (shopId: string, headId: string) => {
  const s = shopById(shopId);
  const prefix = `${s.group.slice(0, 2).toUpperCase()}${s.name.match(/\d+/)?.[0] ?? "1"}`;
  const used = Object.keys(useTrainings.getState().docs).filter((k) => k.startsWith(`${shopId}:${prefix}`)).map((k) => Number(k.split("-").pop()) || 0);
  let n = headId === "common" ? 1 : headId === "station" ? 11 : 21;
  while (used.includes(n)) n++;
  return `${prefix}-${String(n).padStart(2, "0")}`;
};
const addLog = (logs: Record<string, LogEntry[]>, id: string, action: string, note?: string, by = getMe().name) => ({ ...logs, [id]: [{ at: now(), by, action, note }, ...(logs[id] ?? [])] });

// Demo: live trainings already have a result workflow; new (Add) drafts and a few others still need one.
const NO_FLOW_YET = ["AS1-11", "TR-071"];
if (__LOCAL_DATA__) Object.values(docs).forEach((d) => {
  const set1 = (t: Training | null) => (t && t.source !== "Enterprise" && !NO_FLOW_YET.includes(t.code) ? { ...t, flow: flowOf(t) } : t);
  if (d.live) { d.live = set1(d.live); if (d.draft) d.draft = set1(d.draft); }
});
/** 30 Dec: an Enterprise trainings holder's Enterprise changes go live at once, with no workflow (same rule as the
    server): every training sent has the flag (draft or live) or is the refresher of one sent with it. */
const entAtOnce = (ids: string[], all: Record<string, Versioned<Training>>) => {
  const ent = new Set(ids.filter((id) => all[id]?.draft?.enterprise || all[id]?.live?.enterprise));
  if (!ent.size || !can("fn:trainings.enterprise" as Parameters<typeof can>[0])) return false;
  return ids.every((id) => ent.has(id) || ent.has(working(all[id])?.refresherFor ?? ""));
};
/** A training still needs a result workflow (Workflows › Evaluate & approve). Enterprise trainings come with theirs. */
export const needsFlow = (t: Training) => !t.flow && !t.closed;

export const useTrainings = create<State>((set, get) => ({
  docs,
  logs,
  heads: Object.fromEntries(SHOPS.map((s) => [s.id, DEFAULT_HEADS])),
  dismissed: {},
  setWorkflow: (id, fn) => set((s) => {
    const d = s.docs[id];
    if (!d) return s;
    const apply = (t: Training | null) => (t ? fn(t) : t);
    const after = apply(d.live ?? d.draft);
    return { docs: { ...s.docs, [id]: { ...d, live: apply(d.live), draft: apply(d.draft) } }, logs: addLog(s.logs, id, "Workflow changed", after ? flowText(flowOf(after)) : undefined) };
  }),
  edit: (id, fn) => set((s) => {
    const d = s.docs[id];
    const started = !d.draft && !d.requestId;
    return { docs: { ...s.docs, [id]: editDoc(d, fn) }, logs: started ? addLog(s.logs, id, `${d.live ? "Edit" : "Add"} started`) : s.logs };
  }),
  create: (shopId, p, note) => {
    const { subtopics, rules, ...rest } = p;
    const code = p.code ?? nextCode(shopId, p.headId);
    const t = makeTraining(shopId, code, p.name, p.headId, p.format, p.hours ?? 1, [], { ...rest, code, id: `${shopId}:${code}` });
    t.subtopics = subtopics ?? [];
    if (rules) t.rules = rules;
    set((s) => ({ docs: { ...s.docs, [t.id]: { ...newDoc<Training>(null), draft: t } }, logs: addLog(s.logs, t.id, "Add started", note) }));
    if (isApi()) remoteTrainings.create(t.id, shopId, t, note);
    logActivity({ verb: "added", what: `${t.name || code} as a new training`, to: `/trainings/${encodeURIComponent(t.id)}`, shopId });
    return t.id;
  },
  close: (id) => {
    // Every path that closes a training comes here: closing a refresher training raises the error once.
    const w = refresherCloseWarning(id);
    set((s) => ({ docs: { ...s.docs, [id]: editDoc(s.docs[id], (t) => ({ ...t, closed: true })) }, logs: addLog(s.logs, id, "Close started", w ?? undefined) }));
    if (w) toast(w, { tone: "bad" });
    if (isApi()) remoteTrainings.close(id);
  },
  discard: (id) => set((s) => {
    const d = s.docs[id];
    if (!d.live) { const n = { ...s.docs }; delete n[id]; return { docs: n }; }
    return { docs: { ...s.docs, [id]: discardDraft(d) }, logs: addLog(s.logs, id, "Draft discarded") };
  }),
  restore: (id, snap) => set((s) => ({ docs: { ...s.docs, [id]: restoreDraft(s.docs[id], snap) }, logs: addLog(s.logs, id, "Earlier version restored as draft") })),
  submit: (ids, reason) => {
    const b = trainingBundle(ids);
    const shopId = shopOf(ids[0]);
    const one = get().docs[ids[0]];
    const title = ids.length === 1 ? (one.draft ?? one.live)!.name || ids[0] : `${ids.length} trainings`;
    const steps = entAtOnce(ids, get().docs) ? null : b.chain;
    const rid = useApprovals.getState().submit({ kind: "training", shopId, parts: b.parts, title, version: ids.length === 1 ? b.parts[0].version : `${ids.length} changes`, link: ids.length === 1 ? `/trainings/${encodeURIComponent(ids[0])}` : "/trainings", diff: b.diff, note: reason, steps });
    markTrainingsSubmitted(ids, rid, reason);
    if (isApi()) remoteTrainings.submit(ids, reason);
  },
  setHeads: (shopId, fn, now) => { set((s) => ({ heads: { ...s.heads, [shopId]: fn(s.heads[shopId] ?? DEFAULT_HEADS) } })); if (isApi()) remoteTrainings.setHeads(shopId, get().heads[shopId] ?? DEFAULT_HEADS, now); },
  dismiss: (shopId, sugId) => { set((s) => ({ dismissed: { ...s.dismissed, [shopId]: [...(s.dismissed[shopId] ?? []), sugId] } })); if (isApi()) remoteTrainings.dismiss(shopId, sugId); },
  log: (id, action, note) => set((s) => ({ logs: addLog(s.logs, id, action, note) })),
}));

/* api mode: setWorkflow, edit, discard and restore keep the local code above and also send their endpoint. */
if (isApi()) {
  const local = useTrainings.getState();
  const docOf = (id: string) => useTrainings.getState().docs[id];
  useTrainings.setState({
    setWorkflow: (id, fn) => { local.setWorkflow(id, fn); const d = docOf(id); remoteTrainings.setWorkflow(id, d ? d.live ?? d.draft : null); },
    edit: (id, fn) => { const before = docOf(id); local.edit(id, fn); const d = docOf(id); if (d && d !== before) remoteTrainings.edit(id, d.draft); },
    discard: (id) => { local.discard(id); remoteTrainings.discard(id); },
    restore: (id, snap) => { const d = docOf(id); local.restore(id, snap); remoteTrainings.restore(id, d, snap); },
  });
  registerSlice("trainings", async () => useTrainings.setState(await loadTrainings()));
}

/** Parts, diff and chain for sending trainings, alone or together with a pathway. */
export const trainingBundle = (ids: string[]) => {
  const { docs: all, heads } = useTrainings.getState();
  const parts: Part[] = ids.map((id) => { const d = all[id]; const k = changeKind(d); return { kind: "training", id, label: `${k} · ${(d.draft ?? d.live)!.name}`, version: k === "Add" ? "v1" : `v${d.version + 1}`, change: k }; });
  const diff = ids.flatMap((id) => trainingDiff(all[id].live, all[id].draft, heads[shopOf(id)] ?? DEFAULT_HEADS));
  // Each training's own content workflow approves its changes; several trainings together: each role once.
  const own = mergeChains(...ids.map((id) => { const d = all[id]; const t = d.draft ?? d.live; return t ? changeSteps(t, (d.draft?.material?.v ?? 0) !== (d.live?.material?.v ?? 0)) : []; }));
  // No workflow (or one with no approval steps) = the change goes live at once.
  const chain: StepDef[] | null = own === null || !own.length ? null : own;
  return { parts, diff, chain };
};
export const markTrainingsSubmitted = (ids: string[], rid: string, reason: string) =>
  useTrainings.setState((s) => {
    let logs = s.logs;
    ids.forEach((id) => { logs = addLog(logs, id, `${changeKind(s.docs[id])} requested`, reason); });
    // Approved at once (no workflow): the trainings are live already, so they are not marked "in review".
    const open = isOpenRequest(rid);
    return { docs: { ...s.docs, ...Object.fromEntries(ids.map((id) => [id, open ? markSubmitted(s.docs[id], rid) : s.docs[id]])) }, logs };
  });

registerApprovalHandler("training", {
  onStep: (ids, _r, st) => useTrainings.setState((s) => { let logs = s.logs; ids.forEach((id) => { logs = addLog(logs, id, `${st.action === "Approve" ? "Approved" : st.action === "Check" ? "Checked" : "Reviewed"} · ${roleName(st.roleId)}`, st.note); }); return { logs }; }),
  onApproved: (ids, r) => useTrainings.setState((s) => {
    let logs = s.logs;
    ids.forEach((id) => { logs = addLog(logs, id, `${changeKind(s.docs[id])} live`, r.note); });
    return { docs: { ...s.docs, ...Object.fromEntries(ids.map((id) => [id, markApproved(s.docs[id], getMe().name, r.note || "Training updated", r.id)])) }, logs };
  }),
  onSentBack: (ids, _r, note) => useTrainings.setState((s) => { let logs = s.logs; ids.forEach((id) => { logs = addLog(logs, id, "Returned", note); }); return { docs: { ...s.docs, ...Object.fromEntries(ids.map((id) => [id, markSentBack(s.docs[id], getMe().name, note)])) }, logs }; }),
  onWithdrawn: (ids) => useTrainings.setState((s) => { let logs = s.logs; ids.forEach((id) => { logs = addLog(logs, id, "Withdrawn"); }); return { docs: { ...s.docs, ...Object.fromEntries(ids.map((id) => [id, markWithdrawn(s.docs[id])])) }, logs }; }),
});

/* ---------- Seeded changes ---------- */
const CHAIN: StepDef[] = [{ roleId: "mgr", action: "Review" }, { roleId: "tm", action: "Approve" }];
const seedChange = (id: string, fn: (t: Training) => Training, by: string, byName: string, reason: string, opts: { sentBack?: string; hoursAgo: number }) => {
  const d = docs[id];
  const draft = fn(clone(d.live!));
  const kind = draft.closed ? "Close" : "Edit";
  const diff = trainingDiff(d.live, draft, DEFAULT_HEADS);
  const rid = seedRequest({ kind: "training", shopId: shopOf(id), parts: [{ kind: "training", id, label: `${kind} · ${draft.name}`, version: `v${d.version + 1}`, change: kind }], title: draft.name, version: `v${d.version + 1}`, link: `/trainings/${encodeURIComponent(id)}`, submittedBy: by, submittedAt: hoursAgo(opts.hoursAgo), note: reason, diff, chain: CHAIN, status: opts.sentBack ? "sent-back" : "pending", sentBackBy: "sanjay", sentBackNote: opts.sentBack, comments: opts.sentBack ? [{ id: uid("c"), by: "sanjay", at: hoursAgo(5), text: opts.sentBack }] : [] });
  docs[id] = opts.sentBack ? { ...d, draft, sentBack: { by: "Sanjay Kumar", at: hoursAgo(5), note: opts.sentBack } } : { ...d, draft, requestId: rid };
  logs[id] = [...(opts.sentBack ? [{ at: hoursAgo(5), by: "Sanjay Kumar", action: "Returned", note: opts.sentBack }] : []), { at: hoursAgo(opts.hoursAgo), by: byName, action: `${kind} requested`, note: reason }, ...(logs[id] ?? [])];
};
if (__LOCAL_DATA__) {
seedChange("PA-AS1:TR-014", (t) => ({ ...t, rules: { ...t.rules, criterion: S(85) } }), "anil", "Anil Kumar", "Pass mark raised to 85% after the March safety audit.", { hoursAgo: 3 });
seedChange("PA-AS1:TR-063", (t) => ({ ...t, subtopics: [...t.subtopics, { id: uid("sub"), title: "Red tag area", criterion: S(90) }] }), "anil", "Anil Kumar", "Red tag area added; audits found it is not understood.", { hoursAgo: 28, sentBack: "Keep the new sub-topic at 70%, 90% is too strict for new joiners." });
seedChange("PA-AS1:AS1-21", (t) => ({ ...t, closed: true }), "anil", "Anil Kumar", "Covered by Torque Tool Handling and the OJT now.", { hoursAgo: 20 });
// A training added from a similar shop, still a draft.
const ttId = "PA-AS1:AS1-22";
const tt = makeTraining("PA-AS1", "AS1-22", "Torque Tool Handling", "additional", "Practical", 2, [["DC tool operation", P], ["Click wrench usage", P], ["Torque audit recording", S(90)]], { source: "Similar shop", sourceDetail: "Plant A · Assembly Shop 2" });
docs[ttId] = { ...newDoc<Training>(null), draft: tt };
logs[ttId] = [{ at: hoursAgo(1), by: "Anil Kumar", action: "Add started", note: "Copied from Plant A · Assembly Shop 2" }];
}

/* ---------- Suggestions: similar shops + WIS engine (v4) ---------- */
export type Suggestion = Training & { sugId: string; reason: string };
export const useSuggestions = (shopId: string, ai: boolean) => {
  const all = useTrainings((s) => s.docs);
  const dismissed = useTrainings((s) => s.dismissed[shopId]);
  const stations = useMasters((s) => s.stations);
  return useMemo(() => {
    const shop = shopById(shopId);
    const own = new Set(shopWorking(shopId, all).map((t) => nameKey(t.name)));
    const byName = new Map<string, Suggestion>();
    SHOPS.filter((s) => s.group === shop.group && s.id !== shopId).forEach((s) =>
      Object.entries(all).filter(([id, d]) => shopOf(id) === s.id && d.live && !d.live.closed && d.live.source !== "Enterprise").forEach(([, d]) => {
        const t = d.live!;
        const k = nameKey(t.name);
        if (own.has(k)) return;
        const ex = byName.get(k);
        if (ex) { ex.reason = "Used by 2+ shops"; ex.sourceDetail = `${ex.sourceDetail}, ${shopLabel(s)}`; return; }
        byName.set(k, { ...clone(t), stations: t.stations.filter((c) => stations.some((x) => x.code === c && x.group === shop.group)), sugId: `sim-${k}`, reason: `Used at ${shopLabel(s)}`, source: "Similar shop", sourceDetail: shopLabel(s) });
      }));
    const wis: Suggestion[] = !ai ? [] : ([["torque", "Torque Tightening", "WIS has torque steps"], ["safety", "Station Safety Points", "WIS has safety-critical steps"]] as const).flatMap(([kind, name, reason]) => {
      const matching = stations.filter((x) => x.group === shop.group && x.wis.some((w) => w.kind === kind));
      if (!matching.length || own.has(nameKey(name))) return [];
      const t = makeTraining(shopId, `WIS-${kind.slice(0, 3).toUpperCase()}`, name, "station", "On the floor", 2, [...new Set(matching.flatMap((x) => x.wis.filter((w) => w.kind === kind).map((w) => w.text)))].slice(0, 4), { stations: matching.map((x) => x.code), paperType: "ojt", source: "WIS engine", sourceDetail: `AI WIS engine · ${matching.length} stations` });
      return [{ ...t, sugId: `wis-${kind}`, reason: `${reason} at ${matching.length} stations` }];
    });
    return [...byName.values(), ...wis].filter((x) => !(dismissed ?? []).includes(x.sugId));
  }, [all, dismissed, stations, shopId, ai]);
};
/** Copies a training from elsewhere into this shop as an Add draft. */
export const adoptTraining = (shopId: string, src: Training, note: string, source?: Pick<Training, "source" | "sourceDetail">) => {
  const valid = stationsForShop(shopById(shopId)).map((x) => x.code);
  const c = clone(src);
  return useTrainings.getState().create(shopId, {
    name: c.name, headId: c.headId, format: c.format, hours: c.hours, rules: c.rules, paperType: c.paperType, evaluatorRole: c.evaluatorRole, approverRoles: c.approverRoles, categories: [...(c.categories ?? [])], material: c.material,
    stations: c.stations.filter((x) => valid.includes(x)), subtopics: c.subtopics.map((s) => ({ ...s, id: uid("sub") })),
    source: source?.source ?? c.source, sourceDetail: source?.sourceDetail ?? c.sourceDetail,
  }, note);
};

/* ---------- Selectors ---------- */
const EMPTY: Training[] = [];
export const useHeads = (shopId: string) => useTrainings((s) => s.heads[shopId]) ?? DEFAULT_HEADS;
export const useTrainingDoc = (id: string) => useTrainings((s) => s.docs[id]);
export const useShopDocs = (shopId: string) => {
  const all = useTrainings((s) => s.docs);
  return useMemo(() => Object.entries(all).filter(([id]) => shopOf(id) === shopId), [all, shopId]);
};
/** Approved, open trainings: what pathways can use. */
export const useLiveTrainings = (shopId: string) => {
  const all = useTrainings((s) => s.docs);
  return useMemo(() => { const out = Object.entries(all).filter(([id, d]) => shopOf(id) === shopId && d.live && !d.live.closed).map(([, d]) => d.live!); return out.length ? out : EMPTY; }, [all, shopId]);
};
export const getLiveTrainings = (shopId: string) => Object.entries(useTrainings.getState().docs).filter(([id, d]) => shopOf(id) === shopId && d.live && !d.live.closed).map(([, d]) => d.live!);
/** Live version if there is one, else the draft (a new training added from a pathway). */
export const trainingById = (id: string) => { const d = useTrainings.getState().docs[id]; return d?.live ?? d?.draft ?? undefined; };
export const liveTrainingById = (id: string) => useTrainings.getState().docs[id]?.live ?? undefined;
/** The refresher training of a main training (live, or a draft / in review), or undefined when none is made yet. */
export const refresherTrainingOf = (mainId: string): Training | undefined => {
  for (const d of Object.values(useTrainings.getState().docs)) { const t = d.live ?? d.draft; if (t?.refresherFor === mainId && !t.closed) return t; }
  return undefined;
};
/** Ready to use: the refresher training is live. */
export const liveRefresherOf = (mainId: string) => { const r = refresherTrainingOf(mainId); return r ? liveTrainingById(r.id) : undefined; };
/** Makes the refresher training as a copy of the main training. By hand it stays a draft to check and send;
    made automatically (the refresher workflow) it is sent at once (Topics approval, when the shop has one). */
export const makeRefresherTraining = (mainId: string, auto = false): string | null => {
  const have = refresherTrainingOf(mainId);
  if (have) return have.id;
  const m = liveTrainingById(mainId) ?? trainingById(mainId);
  if (!m) return null;
  const t = refresherDraft(m);
  const shopId = shopOf(m.id);
  useTrainings.setState((s) => ({ docs: { ...s.docs, [t.id]: { ...newDoc<Training>(null), draft: t } }, logs: addLog(s.logs, t.id, auto ? "Made automatically" : "Add started", `Refresher of ${m.name}`, auto ? "Skillsense" : undefined) }));
  logActivity({ verb: "added", what: `${t.name} as the refresher of ${m.name}`, to: `/trainings/${encodeURIComponent(t.id)}`, shopId });
  if (isApi()) remoteTrainings.makeRefresher(t.id, mainId);
  if (auto) useTrainings.getState().submit([t.id], `Refresher of ${m.name}. Made automatically: it was not made by the refresher date.`);
  return t.id;
};
/** Closing a refresher training whose standard training still has a refresher: a new one is needed as soon as possible. */
export const refresherCloseWarning = (id: string): string | null => {
  const t = workingOf(id); const m = t?.refresherFor ? workingOf(t.refresherFor) : undefined;
  return t?.refresherFor && m && !m.closed && m.rules.refresher ? `${t.name} is the refresher training of ${m.name}. Add a new refresher training as soon as possible.` : null;
};
const workingOf = (id: string) => { const d = useTrainings.getState().docs[id]; return d ? working(d) : null; };
/** Settings a refresher shares with its standard training. "Update to latest version" copies these. */
const SHARED: [keyof Training, string][] = [["hours", "Duration"], ["format", "Format"], ["subtopics", "Sub-topics"], ["rules", "Rules"], ["evaluatorRole", "Who evaluates"], ["approverRoles", "Who approves"], ["paperType", "Paper type"], ["stations", "Stations"], ["stationSpecific", "Station specific"], ["minDays", "Minimum days"], ["material", "Slides"]];
const sharedView = (k: keyof Training, t: Training) => (k === "subtopics" ? t.subtopics.map(({ title, criterion }) => ({ title, criterion })) : t[k]);
/** What "Update to latest version" would overwrite on the refresher (names of the settings that differ). */
export const refresherOverwrites = (mainId: string): string[] => {
  const m = workingOf(mainId); const r = refresherTrainingOf(mainId); const rw = r && workingOf(r.id);
  if (!m || !rw) return [];
  const fresh = refresherDraft(m);
  return SHARED.filter(([k]) => !same(sharedView(k, fresh), sharedView(k, rw))).map(([, l]) => l);
};
/** Copies the standard training's shared settings to its refresher (as a draft). Returns what it overwrote. */
export const updateRefresher = (mainId: string): string[] => {
  const m = workingOf(mainId); const r = refresherTrainingOf(mainId);
  const labels = refresherOverwrites(mainId);
  if (!m || !r || !labels.length) return [];
  const fresh = refresherDraft(m);
  useTrainings.getState().edit(r.id, (x) => ({ ...x, ...Object.fromEntries(SHARED.map(([k]) => [k, k === "subtopics" ? fresh.subtopics.map((s) => ({ ...s, id: x.subtopics.find((y) => y.title === s.title)?.id ?? s.id })) : fresh[k]])) }));
  return labels;
};
export const useTrainingSummary = (shopId: string) => {
  const list = useShopDocs(shopId);
  return useMemo(() => {
    const st = list.map(([, d]) => docState(d));
    return { total: list.filter(([, d]) => d.live && !d.live.closed).length, drafts: st.filter((x) => x === "draft" || x === "changes").length, review: st.filter((x) => x === "review").length, changes: st.filter((x) => x === "changes").length };
  }, [list]);
};
/** Badge for a training: Add / Edit / Close state on top of the version. */
export const trainingBadge = (d: Versioned<Training>) => {
  const s = docState(d);
  if (s === "live" || s === "new") return d.live?.closed ? { label: "Closed", tone: "neutral" as const } : stateBadge(d);
  const k = changeKind(d);
  return { label: s === "review" ? `${k} · in review` : s === "changes" ? `${k} · returned` : `${k} · draft`, tone: (s === "review" ? "info" : s === "changes" ? "warn" : k === "Close" ? "bad" : k === "Add" ? "ok" : "neutral") as "info" | "warn" | "bad" | "ok" | "neutral" };
};
/** Named people for the evaluator and each approver of a training in a shop (v4 assignees). */
export const resolveChain = (t: Pick<Training, "evaluatorRole" | "approverRoles">, shopId: string) =>
  [{ label: "Evaluator", roleId: t.evaluatorRole }, ...t.approverRoles.map((r, i) => ({ label: `Approver ${i + 1}`, roleId: r }))].map((s) => ({ ...s, people: peopleForRole(s.roleId, shopId) }));
export const paperLang = (shopId: string) => defaultLang(shopById(shopId));
