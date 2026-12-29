import { useMemo } from "react";
import { create } from "zustand";
import type { Tone } from "@/ui";
import { hoursAgo, uid } from "@/lib/util";
import type { DiffRow, StepDef } from "./approvals";
import { roleName } from "./masters";
import { stepPeople } from "@/data/org";
import { getShopId } from "./core";
import { docState, newDoc, stateBadge, type DocState, type Versioned } from "./versioned";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadWorkflows, remoteWorkflows } from "@/api/slices/workflows";

/* ---------- Approval workflows for Setup changes ----------
   Four screens can need an approval: Pathways, Topics (a training's set-up and sub-topics), Content
   (slides) and Tests (question papers). Pathways, Topics and Content have ONE workflow per shop.
   Tests have templates: each training picks one, or follows the template that is "used by default" for its
   list section or way of scoring.
   A workflow is Creator → any number of Reviewer / Approver / Inform steps. Each step names a role and, inside
   it, the people who may act (all of them unless some are picked), how many must sign, an optional deadline,
   whether it is skipped when the sender holds the role, and "only when" the change touches certain parts.
   NO WORKFLOW = NO APPROVAL (23 Dec): a screen, training or paper without a workflow goes live when it is sent. */

/** What a workflow approves. "change": a change to set-up (goes live when approved). "action": something people do
    (forming a batch, adding an employee, deleting a pathway, moving a trainee to the next stage). */
export type FlowUse = "pathway" | "configuration" | "content" | "paper" | "batch" | "employee" | "pathwayDelete" | "stage";
export const FLOW_USES: { value: FlowUse; label: string; what: string; single: boolean; group: "change" | "action"; maker?: string; makes: string; end: string }[] = [
  { value: "pathway", label: "Pathways", what: "Changes to a pathway", single: true, group: "change", maker: "Who makes the change?", makes: "Makes", end: "Live" },
  { value: "configuration", label: "Topics", what: "Set-up changes: trainings, topics, stations", single: true, group: "change", maker: "Who makes the change?", makes: "Makes", end: "Live" },
  { value: "content", label: "Content", what: "Slides and study material", single: true, group: "change", maker: "Who uploads the slides?", makes: "Uploads", end: "Live" },
  { value: "paper", label: "Tests", what: "Question papers and checklists", single: false, group: "change", maker: "Who writes the paper?", makes: "Writes", end: "Live" },
  { value: "batch", label: "Forming a batch", what: "A new batch waits before teaching starts", single: true, group: "action", maker: "Who forms the batch?", makes: "Forms", end: "Batch can start" },
  { value: "employee", label: "Adding an employee", what: "A new person waits before joining batches", single: true, group: "action", maker: "Who adds the employee?", makes: "Adds", end: "Employee added" },
  { value: "pathwayDelete", label: "Deleting a pathway", what: "A pathway is deleted only after approval", single: true, group: "action", maker: "Who asks to delete?", makes: "Asks", end: "Pathway deleted" },
  { value: "stage", label: "Moving to the next stage", what: "A trainee who finished a stage waits before the next one opens", single: true, group: "action", makes: "Trainee finishes a stage", end: "Next stage opens" },
];
export const flowMeta = (u: FlowUse) => FLOW_USES.find((x) => x.value === u)!;
export const useLabel = (u: FlowUse) => FLOW_USES.find((x) => x.value === u)!.label;
/** Kept for older imports: the template kinds a training picks per use. */
export type MraUse = FlowUse;
export type MraAction = "Make" | "Review" | "Approve" | "Inform";
export const MRA_ACTIONS: MraAction[] = ["Make", "Review", "Approve", "Inform"];
export const ACTION_LABEL: Record<MraAction, string> = { Make: "Creator", Review: "Reviewer", Approve: "Approver", Inform: "Informed" };
/** Parts of a change a step can be limited to ("only when the change touches …"). Matched on the change's diff rows. */
export const TOUCHES: { value: string; label: string; test: (r: DiffRow) => boolean }[] = [
  { value: "basics", label: "Name and basics", test: (r) => /^(Name|List section|Applies to|Duration|Stations|Station specific|For all)$/i.test(r.label) },
  { value: "subtopics", label: "Sub-topics", test: (r) => /sub-topic/i.test(r.label) },
  { value: "rules", label: "Rules", test: (r) => /(pass|scored|test|repeat|refresher|expir|reward|pre-test)/i.test(r.label) },
  { value: "slides", label: "Slides", test: (r) => /slide/i.test(r.label) },
  { value: "questions", label: "Questions", test: (r) => /^(Q\d|P\d|New paper|Checklist)/.test(r.label) || r.section === "Paper" },
  { value: "items", label: "Pathway trainings and calendar", test: (r) => /(training|day|stage|head|calendar)/i.test(r.label) && r.section !== "Paper" },
];
export type Due = { days: number; then: "remind" | "escalate" | "auto"; to?: string };
/** `people`: who inside the role may act. Unset = everyone who holds the role in the shop.
    `all` (kept for older data) = everyone must sign; `sign: "n"` = at least `n` of them. */
/** `with`: other roles that sign this step at the same time (parallel); the step is done when each has signed. */
export type Together = { roleId: string; people?: string[] };
export type MraStep = { id: string; action: MraAction; roleId: string; people?: string[]; name?: string; all?: boolean; sign?: "any" | "all" | "n"; n?: number; skipSelf?: boolean; due?: Due; onlyIf?: string[]; with?: Together[] };
/** `defaultFor`: a test template used by every training of these list sections or ways of scoring (unless a
    training picks another). `backTo`: a step that sends back returns it to the sender or to the step before.
    `due` and `skipSelf` apply to every step of the workflow. */
export type MraWorkflow = { type: "mra"; name: string; use: FlowUse; steps: MraStep[]; shopId?: string; defaultFor?: { heads?: string[]; methods?: string[] }; backTo?: "sender" | "previous"; due?: Due; skipSelf?: boolean };
export type Workflow = MraWorkflow;

const st = (action: MraAction, roleId: string, p: Partial<MraStep> = {}): MraStep => ({ id: uid("ws"), action, roleId, ...p });
/** The demo shop (Plant A · Assembly Shop 1) has workflows. Every other shop starts with none, so its changes
    go live at once until it sets one up. */
const DEMO = "PA-AS1";
const SEED: Record<string, Workflow> = !__LOCAL_DATA__ ? {} : {
  [`pathway@${DEMO}`]: { type: "mra", name: "Pathway changes", use: "pathway", shopId: DEMO, steps: [st("Make", "sadmin"), st("Review", "mgr"), st("Approve", "tm")] },
  [`configuration@${DEMO}`]: { type: "mra", name: "Topic changes", use: "configuration", shopId: DEMO, steps: [st("Make", "sadmin"), st("Review", "mgr", { skipSelf: true }), st("Approve", "tm")] },
  [`content@${DEMO}`]: { type: "mra", name: "Content", use: "content", shopId: DEMO, steps: [st("Make", "ct"), st("Approve", "sup")] },
  "w-content": { type: "mra", name: "Classroom test paper", use: "paper", shopId: DEMO, defaultFor: { methods: ["Assessment"] }, steps: [st("Make", "ct"), st("Review", "qic"), st("Approve", "tm")] },
  "w-paper-ojt": { type: "mra", name: "OJT checklist", use: "paper", shopId: DEMO, defaultFor: { methods: ["OkNg"] }, steps: [st("Make", "sadmin"), st("Approve", "mgr")] },
};
const docs: Record<string, Versioned<Workflow>> = !__LOCAL_DATA__ ? {} : Object.fromEntries(
  Object.entries(SEED).map(([id, w], i) => [id, newDoc(w, 1, [{ at: hoursAgo(24 * (40 + i * 9)), by: "Priya Mehta", note: "First release" }])]),
);

/* ---------- Set-up per shop: which screens need approval ---------- */
export type Setup = { done: boolean; on: Record<FlowUse, boolean> };
const ALL_ON: Record<FlowUse, boolean> = { pathway: true, configuration: true, content: true, paper: true, batch: true, employee: true, pathwayDelete: true, stage: true };
export const DEFAULT_SETUP: Setup = { done: false, on: ALL_ON };

type State = {
  docs: Record<string, Versioned<Workflow>>;
  setup: Record<string, Setup>;
  edit: (id: string, fn: (w: Workflow) => Workflow) => void;
  /** Puts a whole workflow under an id (the question wizard saves this way). */
  save: (id: string, w: Workflow) => void;
  create: (w: Workflow) => string;
  remove: (id: string) => void;
  /** Make sure the shop has its own copy of a single workflow; returns its id. */
  own: (use: FlowUse, shopId: string) => string;
  setSetup: (shopId: string, s: Setup) => void;
};
export const singleId = (use: FlowUse, shopId: string) => `${use}@${shopId}`;
const liveOf = (d?: Versioned<Workflow>) => d?.live ?? d?.draft ?? null;

export const useWorkflows = create<State>((set, get) => ({
  docs,
  setup: {},
  // Workflows are not versioned or sent for approval: a change is live at once, everywhere it is used.
  edit: (id, fn) => set((s) => { const d = s.docs[id]; const w = liveOf(d); return w ? { docs: { ...s.docs, [id]: { ...d, live: fn(w), draft: null } } } : s; }),
  save: (id, w) => set((s) => ({ docs: { ...s.docs, [id]: { ...(s.docs[id] ?? newDoc<Workflow>(null)), live: w, draft: null } } })),
  create: (w) => {
    const id = uid("w");
    set((s) => ({ docs: { ...s.docs, [id]: { ...newDoc<Workflow>(null), live: w } } }));
    return id;
  },
  remove: (id) => set((s) => { const n = { ...s.docs }; delete n[id]; return { docs: n }; }),
  own: (use, shopId) => {
    const id = singleId(use, shopId);
    if (get().docs[id]) return id;
    // A shop's own workflow starts from scratch: an empty creator and an empty approver, no reviewers.
    const name = flowMeta(use).label;
    set((s) => ({ docs: { ...s.docs, [id]: { ...newDoc<Workflow>(null), live: { type: "mra", name, use, shopId, steps: [{ id: uid("ws"), action: "Make", roleId: "" }, { id: uid("ws"), action: "Approve", roleId: "" }] } } } }));
    return id;
  },
  setSetup: (shopId, v) => set((s) => ({ setup: { ...s.setup, [shopId]: v } })),
}));
/* api mode: every action keeps its local code above and also sends its endpoint. */
if (isApi()) {
  const local = useWorkflows.getState();
  const liveNow = (id: string) => liveOf(useWorkflows.getState().docs[id]);
  useWorkflows.setState({
    edit: (id, fn) => { local.edit(id, fn); remoteWorkflows.save(id, liveNow(id)); },
    save: (id, w) => { local.save(id, w); remoteWorkflows.save(id, w); },
    create: (w) => { const id = local.create(w); remoteWorkflows.create(id, w); return id; },
    remove: (id) => { local.remove(id); remoteWorkflows.remove(id); },
    own: (use, shopId) => { const had = !!useWorkflows.getState().docs[singleId(use, shopId)]; const id = local.own(use, shopId); if (!had) remoteWorkflows.own(id, use, shopId); return id; },
    setSetup: (shopId, v) => { local.setSetup(shopId, v); remoteWorkflows.setSetup(shopId, v); },
  });
  registerSlice("workflows", async () => useWorkflows.setState(await loadWorkflows()));
}
export const getSetup = (shopId: string) => useWorkflows.getState().setup[shopId] ?? DEFAULT_SETUP;
export const useSetup = (shopId: string) => useWorkflows((s) => s.setup[shopId]) ?? DEFAULT_SETUP;

/** The shop's one workflow for a screen, or null when the shop has none (its changes go live at once). */
export const singleFlow = (use: FlowUse, shopId: string): { id: string; w: MraWorkflow } | null => {
  const all = useWorkflows.getState().docs;
  const id = singleId(use, shopId);
  const w = liveOf(all[id]);
  return w ? { id, w } : null;
};
/** Test paper templates a shop can use: its own and the shared ones. */
export const templatesOf = (use: FlowUse = "paper", shopId?: string) => Object.entries(useWorkflows.getState().docs).flatMap(([id, d]) => {
  const w = liveOf(d);
  return w && w.use === use && !id.includes("@") && (!shopId || !w.shopId || w.shopId === shopId) ? [{ id, w }] : [];
});
/** How many must sign a step (people = everyone who may sign it). */
export const signNeed = (s: Pick<MraStep, "sign" | "all" | "n">, people: number) => (s.sign === "n" ? Math.max(1, Math.min(people, s.n ?? 1)) : s.sign === "all" || s.all ? people : 1);
const toStepDefs = (w: MraWorkflow | null | undefined): StepDef[] =>
  (w?.steps ?? []).filter((s) => s.action !== "Make" && s.roleId).map((s) => ({ roleId: s.roleId, action: s.action === "Approve" ? "Approve" : s.action === "Inform" ? "Inform" : "Review", people: s.people, all: s.sign === "all" || (!s.sign && s.all), n: s.sign === "n" ? s.n ?? 1 : undefined, name: s.name, skipSelf: s.skipSelf ?? w?.skipSelf, due: s.due ?? w?.due, onlyIf: s.onlyIf?.length ? s.onlyIf : undefined, backTo: w?.backTo, with: s.with?.filter((x) => x.roleId).length ? s.with.filter((x) => x.roleId) : undefined }));
/** A template's approval steps (after the creator). */
export const templateSteps = (id?: string): StepDef[] => toStepDefs(id ? liveOf(useWorkflows.getState().docs[id]) : null);
export const templateMaker = (id?: string) => (id ? liveOf(useWorkflows.getState().docs[id])?.steps.find((s) => s.action === "Make")?.roleId : undefined);
/** Approval steps for a change on a screen, or null when that screen needs no approval in the shop
    (turned off, or no workflow / template at all). */
export const flowSteps = (use: FlowUse, shopId: string, templateId?: string): StepDef[] | null => {
  if (!getSetup(shopId).on[use]) return null;
  const steps = use === "paper" ? (templateId ? templateSteps(templateId) : []) : toStepDefs(singleFlow(use, shopId)?.w);
  return steps.length ? steps : null;
};

/* ---------- Checks and diff ---------- */
export const workflowIssues = (w: Workflow): string[] => {
  const out: string[] = [];
  if (!w.name.trim()) out.push("Give the workflow a name");
  if (w.use !== "stage" && !w.steps.find((s) => s.action === "Make")?.roleId) out.push(`Answer "${flowMeta(w.use).maker ?? "Who makes the change?"}"`);
  if (!w.steps.some((s) => s.action === "Approve" && s.roleId)) out.push("Pick who gives the final approval");
  if (w.steps.some((s) => s.action !== "Make" && !s.roleId)) out.push("Every step needs a role");
  if (w.steps.some((s) => s.with?.some((x) => !x.roleId))) out.push("Pick who signs at the same time");
  if (w.steps.some((s) => s.roleId && s.people?.length && !stepPeople(s.roleId, w.shopId ?? getShopId(), s.people).length)) out.push("A step has nobody left to sign");
  if ([w.due, ...w.steps.map((s) => s.due)].some((d) => d?.then === "escalate" && !d.to)) out.push("Pick who a late step passes to");
  return out;
};
const describe = (w: Workflow): [string, string][] => [["Name", w.name], ["Used for", useLabel(w.use)], ["Steps", w.steps.map((s) => `${ACTION_LABEL[s.action]}: ${roleName(s.roleId)}`).join(" → ")]];
export const workflowDiff = (a: Workflow | null, b: Workflow | null): DiffRow[] => {
  if (!b) return [];
  if (!a) return describe(b).map(([label, after]) => ({ kind: "added", section: "Workflow", label, after }));
  const da = describe(a);
  return describe(b).flatMap(([label, after], i) => (da[i]?.[1] !== after ? [{ kind: "changed" as const, section: "Workflow", label, before: da[i]?.[1], after }] : []));
};

/* ---------- Summaries ---------- */
export type WorkflowSummary = { id: string; name: string; type: "mra"; state: DocState; version: number; badge: { label: string; tone: Tone }; detail: string; issues: number };
export const useWorkflowSummaries = (): WorkflowSummary[] => {
  const all = useWorkflows((s) => s.docs);
  return useMemo(() => Object.entries(all).filter(([id]) => !id.endsWith("@*")).map(([id, d]) => {
    const w = liveOf(d)!;
    return { id, name: w.name || useLabel(w.use), type: "mra" as const, state: docState(d), version: d.version, badge: stateBadge(d), detail: w.steps.map((s) => roleName(s.roleId)).join(" → "), issues: workflowIssues(w).length };
  }), [all]);
};
