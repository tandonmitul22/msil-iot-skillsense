import { create } from "zustand";
import { PEOPLE, peopleForRole, personById, personForRole, stepPeople, type Person } from "@/data/org";
import { hoursAgo, now, uid } from "@/lib/util";
import { getMe, logActivity, toast, useMe } from "./core";
import { roleName, rolesIn } from "./masters";
import { TOUCHES } from "./workflows";
import { notifyRoles } from "./notices";
import { isApi } from "@/api/mode";
import { registerSlice, run } from "@/api/remote";
import { loadApprovals, remoteApprovals } from "@/api/slices/approvals";

/* ---------- Approvals ----------
   One queue for every configuration change. A request carries one or more parts (documents), and
   each part keeps its own version: e.g. a pathway's rule changes and the question papers changed
   with them go as ONE request (one approval), or a training Add created inside a pathway rides
   along with the pathway. When the last step approves, each part's store makes its draft live. */

export type ApprovalKind = "training" | "pathway" | "paper" | "workflow" | "batch" | "employee" | "pathwayDelete" | "assessment" | "area" | "level";
export const KIND_LABEL: Record<ApprovalKind, string> = { assessment: "Assessment", training: "Training", pathway: "Pathway", paper: "Question paper", workflow: "Workflow", batch: "New batch", employee: "New employee", pathwayDelete: "Delete pathway", area: "Station change", level: "Level change" };

export type DiffRow = { kind: "added" | "removed" | "changed"; label: string; before?: string; after?: string; section?: string };
export type StepStatus = "waiting" | "pending" | "approved" | "sent-back";
/** `people`: who inside the role may act (unset = everyone holding the role in the shop). */
/** A step of a request. `all` = everyone signs; `n` = at least n sign. `skipSelf` = skipped when the sender holds the
    role. `onlyIf` = only when the change touches these parts (workflows.ts TOUCHES). `due` = deadline. `backTo` =
    sending back returns to the sender or to the step before. "Inform" steps only tell the people. */
export type StepDef = { roleId: string; action: "Review" | "Check" | "Approve" | "Inform"; people?: string[]; all?: boolean; n?: number; name?: string; skipSelf?: boolean; onlyIf?: string[]; due?: { days: number; then: "remind" | "escalate" | "auto"; to?: string }; backTo?: "sender" | "previous"; with?: { roleId: string; people?: string[] }[] };
/** `signed`: people who already signed an "All must sign" step that is still open.
    `signedRoles`: for a step signed by several roles at the same time, the roles that already signed. */
export type Step = StepDef & { status: StepStatus; byId?: string; at?: string; note?: string; signed?: string[]; signedRoles?: string[]; dueAt?: string; escalated?: boolean };
/** The roles of a step: its own and the ones signing at the same time. */
export const stepRoles = (s: Pick<StepDef, "roleId" | "with">) => [s.roleId, ...(s.with ?? []).map((x) => x.roleId)].filter(Boolean);
/** A role of an open step that this person may still sign for (null = none). */
const openRoleFor = (s: Step, p: Person, shopId: string) => {
  const left = stepRoles(s).filter((r) => !s.signedRoles?.includes(r));
  if (p.roleIds.includes("central")) return left[0] ?? null;
  return left.find((r) => { const people = r === s.roleId ? s.people : s.with?.find((x) => x.roleId === r)?.people; return peopleForRole(r, shopId).some((x) => x.id === p.id) && (!people?.length || people.includes(p.id)); }) ?? null;
};
export type Comment = { id: string; by: string; at: string; text: string };
export type RequestStatus = "pending" | "approved" | "sent-back" | "withdrawn";
/** One document inside a request. `change` is the training change kind (v4 Add / Edit / Close). */
export type Part = { kind: ApprovalKind; id: string; label: string; version: string; change?: "Add" | "Edit" | "Close" };
export type Request = {
  id: string;
  kind: ApprovalKind; // main kind, for the icon
  shopId: string;
  parts: Part[];
  title: string;
  version: string;
  link: string;
  submittedBy: string; // person id, or a display name for seed data
  submittedAt: string;
  note: string;
  diff: DiffRow[];
  steps: Step[];
  status: RequestStatus;
  comments: Comment[];
  /** "Notify someone" steps of its workflow: these roles are notified once it is live. */
  inform?: string[];
  /** api mode: the server says whether the signed-in person may act on the open step now. */
  canAct?: boolean;
};

/** Chains used by seed (demo) requests only. A real request with no workflow is approved at once. */
export const DEFAULT_CHAINS: Partial<Record<ApprovalKind, StepDef[]>> = {
  training: [{ roleId: "mgr", action: "Review" }, { roleId: "tm", action: "Approve" }],
  pathway: [{ roleId: "mgr", action: "Review" }, { roleId: "tm", action: "Approve" }],
  paper: [{ roleId: "qic", action: "Check" }, { roleId: "tm", action: "Approve" }],
  workflow: [{ roleId: "tm", action: "Approve" }],
  /* A manual level change: the line incharge asks, the shop manager approves (28 Dec). */
  level: [{ roleId: "mgr", action: "Approve" }],
};
/** One line for a send dialog: who signs, in order, or that the change goes live at once (no workflow). */
export const chainText = (steps: StepDef[] | null | undefined) =>
  !steps?.length ? "No workflow: it goes live at once" : `Signed by ${steps.map((s) => s.name || roleName(s.roleId)).join(" → ")}`;
/** The approval line of a send screen (28 Dec): who signs (from the workflow), what they check, when it goes live,
    and what happens when it is returned. */
export const approvalLine = (steps: StepDef[] | null | undefined) => {
  const signers = (steps ?? []).filter((s) => s.action !== "Inform");
  if (!signers.length) return "No approval needed: it goes live at once.";
  return `Approval: ${signers.map((s) => `${s.name || roleName(s.roleId)} ${s.action === "Approve" ? "approves" : s.action === "Check" ? "checks" : "reviews"}`).join(", then ")}. They check the change. It goes live after the last one approves. If it is returned, it comes back to you as a draft with their note.`;
};
/** Union of several chains, each role once, Review → Check → Approve. A `null` chain = that screen needs no approval.
    All null → null (no approval at all). */
export function mergeChains(...chains: StepDef[][]): StepDef[];
export function mergeChains(...chains: (StepDef[] | null)[]): StepDef[] | null;
export function mergeChains(...chains: (StepDef[] | null)[]): StepDef[] | null {
  if (chains.length && chains.every((c) => c === null)) return null;
  // One screen's own workflow keeps the order it was drawn in (an approver can sit between reviewers).
  const real = chains.filter((c): c is StepDef[] => !!c && c.length > 0);
  if (real.length === 1) return real[0].filter((s, i, a) => a.findIndex((x) => x.roleId === s.roleId) === i).map((s) => ({ ...s }));
  const out: StepDef[] = [];
  chains.flatMap((c) => c ?? []).forEach((s) => {
    const same = out.find((x) => x.roleId === s.roleId);
    if (!same) out.push({ ...s });
    else if (same.people && s.people) same.people = [...new Set([...same.people, ...s.people])];
    else same.people = undefined;
  });
  const rank = { Review: 0, Check: 1, Inform: 2, Approve: 3 };
  return out.sort((a, b) => rank[a.action] - rank[b.action]);
}

type Handler = { onApproved: (ids: string[], r: Request) => void; onSentBack: (ids: string[], r: Request, note: string) => void; onWithdrawn: (ids: string[], r: Request) => void; onStep?: (ids: string[], r: Request, s: Step) => void };
const handlers: Partial<Record<ApprovalKind, Handler>> = {};
export const registerApprovalHandler = (kind: ApprovalKind, h: Handler) => { handlers[kind] = h; };
const each = (r: Request, fn: (h: Handler, ids: string[]) => void) => {
  const kinds = [...new Set(r.parts.map((p) => p.kind))];
  kinds.forEach((k) => { const h = handlers[k]; if (h) fn(h, r.parts.filter((p) => p.kind === k).map((p) => p.id)); });
};

export const currentStep = (r: Request) => r.steps.find((s) => s.status === "pending");
/** The step's role holder may act; the central team may act on any step. Nobody approves their own change. */
export const canAct = (r: Request, p: Person) => {
  const s = currentStep(r);
  if (r.status !== "pending" || !s) return false;
  // api mode: the server decides for the signed-in person (role switches, people, all-sign, own change).
  if (isApi() && r.canAct !== undefined && p.id === getMe().id) return r.canAct;
  // Nobody approves their own change, unless nobody else could act on this step
  // (e.g. the central team sent it and the step is the central team's): then the request would be stuck.
  if (p.id === r.submittedBy) {
    const others = [...peopleForRole(s.roleId, r.shopId), ...PEOPLE.filter((x) => x.roleIds.includes("central"))].filter((x) => x.id !== p.id && !s.signed?.includes(x.id) && (!s.people?.length || s.people.includes(x.id) || x.roleIds.includes("central")));
    if (others.length) return false;
  }
  if (s.with?.length) return !!openRoleFor(s, p, r.shopId);
  if (p.roleIds.includes("central")) return true;
  if (s.signed?.includes(p.id)) return false;
  return peopleForRole(s.roleId, r.shopId).some((x) => x.id === p.id) && (!s.people?.length || s.people.includes(p.id));
};
export const stepPerson = (s: Step, shopId: string) => (s.byId ? personById(s.byId) : s.people?.length ? personById(s.people[0]) : personForRole(s.roleId, shopId));
/** Who may act on a step: one name, or "Role (n people)". */
export const stepWho = (s: Step, shopId: string) => {
  if (s.byId) return personById(s.byId)?.name ?? s.byId;
  if (s.with?.length) return stepRoles(s).map(roleName).join(" + ");
  const ps = stepPeople(s.roleId, shopId, s.people);
  return ps.length === 1 ? ps[0].name : ps.length ? `${roleName(s.roleId)} (${ps.length} people)` : roleName(s.roleId);
};
export const stepLabel = (s: Step, shopId: string) => `${s.name || s.action} · ${stepWho(s, shopId)}${s.all ? " (all sign)" : ""}`;
export const submitterName = (r: Request) => personById(r.submittedBy)?.name ?? r.submittedBy;

/** `steps: null` = the shop needs no approval for this screen: the change goes live at once. */
type SubmitInput = Pick<Request, "kind" | "shopId" | "parts" | "title" | "version" | "link" | "diff" | "note"> & { steps?: StepDef[] | null };
type State = {
  list: Request[];
  submit: (r: SubmitInput) => string;
  approve: (id: string, note?: string) => void;
  sendBack: (id: string, note: string) => void;
  withdraw: (id: string) => void;
  comment: (id: string, text: string) => void;
};
const update = (list: Request[], id: string, fn: (r: Request) => Request) => list.map((r) => (r.id === id ? fn(r) : r));
/** When a step that just became pending is due (its workflow deadline), or undefined. */
const dueFrom = (s: StepDef) => (s.due ? new Date(Date.now() + s.due.days * 86_400_000).toISOString() : undefined);
/** The request still waits for someone. False when it was approved at once (no workflow): then the sender must
    not mark its documents "in review", because they are already live. */
export const isOpenRequest = (rid: string) => useApprovals.getState().list.find((x) => x.id === rid)?.status === "pending";

export const useApprovals = create<State>((set, get) => ({
  list: [],
  submit: ({ steps: defs, ...r }) => {
    const id = uid("req");
    const me = getMe();
    // Steps that apply to this change: "only when it touches …" must match the diff, and a step whose role the
    // sender holds is skipped when the workflow says so. "Inform" steps only tell people.
    const held = rolesIn(me.id, r.shopId);
    const touches = (s: StepDef) => !s.onlyIf?.length || r.diff.some((row) => s.onlyIf!.some((k) => TOUCHES.find((x) => x.value === k)?.test(row)));
    const apply = (defs ?? []).filter((s) => touches(s) && !(s.skipSelf && held.includes(s.roleId)));
    const inform = [...new Set(apply.filter((s) => s.action === "Inform").map((s) => s.roleId))];
    const chain = apply.filter((s) => s.action !== "Inform");
    if (!chain.length) {
      // No workflow (or no step applies): live straight away, still logged as a request (23 Dec: auto-approved).
      const done: Request = { ...r, id, steps: [], status: "approved", submittedBy: me.id, submittedAt: now(), comments: [], inform };
      set((s) => ({ list: [done, ...s.list] }));
      each(done, (h, ids) => h.onApproved(ids, done));
      informLive(done);
      logActivity({ verb: "published", what: `${r.title} ${r.version} (auto-approved: no workflow)`, to: r.link, shopId: r.shopId });
      toast(`${r.title} is live. No workflow, so it was approved at once.`, { tone: "ok" });
      return id;
    }
    const steps: Step[] = chain.map((s, i) => ({ ...s, status: i === 0 ? "pending" : "waiting", dueAt: i === 0 ? dueFrom(s) : undefined }));
    set((s) => ({ list: [{ ...r, id, steps, status: "pending", submittedBy: me.id, submittedAt: now(), comments: [], inform }, ...s.list] }));
    logActivity({ verb: "submitted", what: `${r.title} ${r.version} for approval`, to: `/approvals/${id}`, shopId: r.shopId });
    toast(`Sent to ${stepLabel(steps[0], r.shopId)}`, { tone: "ok" });
    return id;
  },
  approve: (id, note) => {
    const me = getMe();
    const r = get().list.find((x) => x.id === id)!;
    const idx = r.steps.findIndex((s) => s.status === "pending");
    const cur = r.steps[idx];
    // Several roles sign at the same time: the step stays open until each of them has signed (in any order).
    if (cur?.with?.length) {
      const role = openRoleFor(cur, me, r.shopId) ?? cur.roleId;
      const signedRoles = [...new Set([...(cur.signedRoles ?? []), role])];
      const left = stepRoles(cur).filter((x) => !signedRoles.includes(x));
      if (left.length) {
        const part: Request = { ...r, steps: r.steps.map((s, i) => (i === idx ? { ...s, signedRoles } : s)), comments: note ? [...r.comments, { id: uid("c"), by: me.id, at: now(), text: note }] : r.comments };
        set((s) => ({ list: update(s.list, id, () => part) }));
        toast(`Signed. Waiting for ${left.map(roleName).join(" and ")}`, { tone: "ok" });
        return;
      }
    }
    // "All must sign" / "At least N sign": the step stays open until enough of the people named on it have signed.
    if (cur?.all || (cur?.n ?? 1) > 1) {
      const need = stepPeople(cur.roleId, r.shopId, cur.people).map((x) => x.id);
      const signed = [...new Set([...(cur.signed ?? []), me.id])];
      const want = cur.all ? need.length : Math.min(need.length, cur.n ?? 1);
      const got = signed.filter((x) => need.includes(x)).length;
      if (got < want) {
        const part: Request = { ...r, steps: r.steps.map((s, i) => (i === idx ? { ...s, signed } : s)), comments: note ? [...r.comments, { id: uid("c"), by: me.id, at: now(), text: note }] : r.comments };
        set((s) => ({ list: update(s.list, id, () => part) }));
        toast(`Signed. Waiting for ${want - got} more`, { tone: "ok" });
        return;
      }
    }
    const steps = r.steps.map((s, i) => (i === idx ? { ...s, status: "approved" as const, byId: me.id, at: now(), note } : i === idx + 1 ? { ...s, status: "pending" as const, dueAt: dueFrom(s) } : s));
    const done = idx === r.steps.length - 1;
    const next: Request = { ...r, steps, status: done ? "approved" : "pending", comments: note ? [...r.comments, { id: uid("c"), by: me.id, at: now(), text: note }] : r.comments };
    set((s) => ({ list: update(s.list, id, () => next) }));
    each(next, (h, ids) => h.onStep?.(ids, next, steps[idx]));
    if (done) {
      each(next, (h, ids) => h.onApproved(ids, next));
      informLive(next);
      logActivity({ verb: "approved", what: `${r.title} ${r.version}, now live`, to: r.link, shopId: r.shopId });
      toast(`${r.title} ${r.version} is live`, { tone: "ok" });
    } else {
      logActivity({ verb: "reviewed", what: `${r.title} ${r.version}`, to: `/approvals/${id}`, shopId: r.shopId });
      toast(`Passed to ${stepLabel(steps[idx + 1], r.shopId)}`, { tone: "ok" });
    }
  },
  sendBack: (id, note) => {
    const me = getMe();
    const r = get().list.find((x) => x.id === id)!;
    const idx = r.steps.findIndex((s) => s.status === "pending");
    // The workflow can send it back one step (that step looks again) instead of to the sender.
    if (r.steps[idx]?.backTo === "previous" && idx > 0) {
      const back = r.steps.map((s, i) => (i === idx ? { ...s, status: "waiting" as const, signed: undefined } : i === idx - 1 ? { ...s, status: "pending" as const, byId: undefined, at: undefined, signed: undefined, dueAt: dueFrom(s) } : s));
      set((s) => ({ list: update(s.list, id, (x) => ({ ...x, steps: back, comments: [...x.comments, { id: uid("c"), by: me.id, at: now(), text: note }] })) }));
      logActivity({ verb: "sent back", what: `${r.title} ${r.version} to ${stepLabel(back[idx - 1], r.shopId)}`, to: `/approvals/${id}`, shopId: r.shopId });
      toast(`Sent back to ${stepLabel(back[idx - 1], r.shopId)}`, { tone: "info" });
      return;
    }
    const steps = r.steps.map((s) => (s.status === "pending" ? { ...s, status: "sent-back" as const, byId: me.id, at: now(), note } : s));
    const next: Request = { ...r, steps, status: "sent-back", comments: [...r.comments, { id: uid("c"), by: me.id, at: now(), text: note }] };
    set((s) => ({ list: update(s.list, id, () => next) }));
    each(next, (h, ids) => h.onSentBack(ids, next, note));
    logActivity({ verb: "sent back", what: `${r.title} ${r.version}`, to: r.link, shopId: r.shopId });
    toast(`Sent back to ${submitterName(r)}`, { tone: "info" });
  },
  withdraw: (id) => {
    const r = get().list.find((x) => x.id === id)!;
    set((s) => ({ list: update(s.list, id, (x) => ({ ...x, status: "withdrawn" })) }));
    each(r, (h, ids) => h.onWithdrawn(ids, r));
    toast("Withdrawn. The draft is editable again.");
  },
  comment: (id, text) => set((s) => ({ list: update(s.list, id, (r) => ({ ...r, comments: [...r.comments, { id: uid("c"), by: getMe().id, at: now(), text }] })) })),
}));
/* api mode: approve, send back, withdraw and comment keep the local code above (the part handlers run at once) and
   also send their endpoint. submit() sends nothing: the submit endpoints of each document create the request. */
if (isApi()) {
  const local = useApprovals.getState();
  useApprovals.setState({
    // run(): what the part handlers change locally is the server's side effect, so they send nothing themselves.
    approve: (id, note) => run(() => local.approve(id, note), () => remoteApprovals.approve(id, note)),
    sendBack: (id, note) => run(() => local.sendBack(id, note), () => remoteApprovals.sendBack(id, note)),
    withdraw: (id) => run(() => local.withdraw(id), () => remoteApprovals.withdraw(id)),
    comment: (id, text) => { local.comment(id, text); remoteApprovals.comment(id, text); },
  });
  registerSlice("approvals", async () => useApprovals.setState(await loadApprovals()));
}

/** "Notify someone" steps: the roles are told once the change is live (a notice in their Notifications). */
const informLive = (r: Request) => {
  if (!r.inform?.length) return;
  logActivity({ verb: "told", what: `${r.inform.map(roleName).join(", ")} about ${r.title} ${r.version}`, to: r.link, shopId: r.shopId });
  notifyRoles(r.shopId, r.inform, `${r.title} ${r.version} is live`, r.link, `${KIND_LABEL[r.kind]} · sent by ${submitterName(r)}`);
};

/** Workflow deadlines: a pending step past its due time is approved by the system, passed to another role, or
    reminded once, as its workflow says. Run when the Approvals screen opens (the prototype has no clock job). */
export const checkDeadlines = () => {
  if (isApi()) return; // the server's approval-deadlines job does this
  const late = useApprovals.getState().list.filter((r) => r.status === "pending" && r.steps.some((s) => s.status === "pending" && s.due && s.dueAt && !s.escalated && s.dueAt < now()));
  late.forEach((r) => {
    const idx = r.steps.findIndex((s) => s.status === "pending");
    const s = r.steps[idx];
    if (s.due!.then === "auto") {
      const steps = r.steps.map((x, i) => (i === idx ? { ...x, status: "approved" as const, byId: "System", at: now(), note: "Approved automatically: past the deadline" } : i === idx + 1 ? { ...x, status: "pending" as const, dueAt: dueFrom(x) } : x));
      const done = idx === r.steps.length - 1;
      const next: Request = { ...r, steps, status: done ? "approved" : "pending" };
      useApprovals.setState((st) => ({ list: update(st.list, r.id, () => next) }));
      if (done) { each(next, (h, ids) => h.onApproved(ids, next)); informLive(next); }
    } else {
      const to = s.due!.then === "escalate" ? s.due!.to ?? s.roleId : s.roleId;
      useApprovals.setState((st) => ({ list: update(st.list, r.id, (x) => ({ ...x, steps: x.steps.map((y, i) => (i === idx ? { ...y, roleId: to, people: to === y.roleId ? y.people : undefined, escalated: true } : y)) })) }));
    }
    logActivity({ verb: s.due!.then === "auto" ? "auto-approved" : s.due!.then === "escalate" ? "escalated" : "reminded", what: `${r.title} ${r.version} (step past its deadline)`, to: `/approvals/${r.id}`, shopId: r.shopId });
  });
};

/** Adds a request submitted in the past (seed data). Returns its id. */
export const seedRequest = (r: Omit<Request, "id" | "steps" | "status" | "comments"> & { chain?: StepDef[]; approvedSteps?: number; comments?: Comment[]; status?: RequestStatus; sentBackNote?: string; sentBackBy?: string }) => {
  const id = uid("req");
  const steps: Step[] = (r.chain ?? DEFAULT_CHAINS[r.kind] ?? []).map((s, i) => {
    const done = r.approvedSteps ?? 0;
    if (i < done) return { ...s, status: "approved", byId: personForRole(s.roleId, r.shopId)?.id, at: hoursAgo(3) };
    if (i === done) return r.status === "sent-back" ? { ...s, status: "sent-back", byId: r.sentBackBy, at: hoursAgo(5), note: r.sentBackNote } : r.status === "approved" ? { ...s, status: "approved", byId: personForRole(s.roleId, r.shopId)?.id, at: hoursAgo(2) } : { ...s, status: "pending" };
    return { ...s, status: r.status === "approved" ? "approved" : "waiting", byId: r.status === "approved" ? personForRole(s.roleId, r.shopId)?.id : undefined };
  });
  const { approvedSteps: _a, sentBackNote: _n, sentBackBy: _b, chain: _c, ...rest } = r;
  useApprovals.setState((s) => ({ list: [...s.list, { ...rest, id, steps, status: r.status ?? "pending", comments: r.comments ?? [] }] }));
  return id;
};

/** Requests that need the signed-in person's decision. */
export const useWaitingForMe = () => {
  const list = useApprovals((s) => s.list);
  const me = useMe();
  return list.filter((r) => canAct(r, me));
};
