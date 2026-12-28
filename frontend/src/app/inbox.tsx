import { useMemo } from "react";
import { ClipboardCheck, FileText, GitBranch, Info, Layers, ListChecks, MapPin, PenLine, RotateCcw, Route, Trash2, TrendingUp, Undo2, UserPlus, UserRoundX, Users, type LucideIcon } from "lucide-react";
import { personById } from "@/data/org";
import { fmtDate } from "@/lib/util";
import { useMe, useMyShops } from "@/store/core";
import { canAct, currentStep, submitterName, useApprovals, type ApprovalKind, type Request } from "@/store/approvals";
import { batchPath, canApprove, currentApproval, useEvaluation, useGateQueue, type Batch, type GateGroup } from "@/store/evaluation";
import { roleName, useMasters } from "@/store/masters";
import { useNotices, type Notice } from "@/store/notices";
import { usePapers } from "@/store/papers";
import { usePathwayGroups, type MissingPathway } from "@/store/pathwayGroups";
import { usePathways } from "@/store/pathways";
import { useAssessments } from "@/store/assessments";
import { useRefreshers, type RefresherTask } from "@/store/refreshers";
import { refresherTrainingOf, trainingById, useTrainings } from "@/store/trainings";
import { docState } from "@/store/versioned";
import type { Tone } from "@/ui";

/* ---------- Notifications feed (25 Dec) ----------
   Everything a person can be notified about, in one list, used by the bell and by the Notifications page:
   decide  - setup requests to review / check / approve, batch results to approve, people waiting at a stage
   do      - a request returned to me, a deleted pathway's people (central), refresher steps, a paper someone asked me to write
   info    - "Notify someone" notices (a change is live, results are final)
   Each one closes by itself when its work is done (approved, paper live, batch formed ...); an info notice when it is read. */

export const KIND_ICON: Record<ApprovalKind, LucideIcon> = { training: Layers, pathway: Route, paper: FileText, workflow: GitBranch, batch: Users, employee: UserPlus, pathwayDelete: Trash2, assessment: ListChecks, area: MapPin, level: TrendingUp };
export type InboxKind = "request" | "returned" | "results" | "stage" | "pathway" | "refresher" | "paper" | "info";
export type InboxGroup = "decide" | "do" | "info";
export type InboxItem = {
  id: string; kind: InboxKind; group: InboxGroup; icon: LucideIcon; tone: Tone;
  title: string; sub: string; at: string;
  /** Where its work is done: Notifications itself (inline) or another screen. */ to: string; inline: boolean;
  /** The button that opens it. */ action: string;
  /** History and Sent: how it ended or where it stands. */ badge?: { label: string; tone: Tone };
  request?: Request; gate?: GateGroup; batch?: Batch; task?: RefresherTask; notice?: Notice; lost?: MissingPathway;
};
export const GROUP_TITLE: Record<InboxGroup, string> = { decide: "Waiting for your decision", do: "Work for you", info: "For your information" };
export const inboxPath = (id: string) => `/notifications/${encodeURIComponent(id)}`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const catName = (id: string) => useMasters.getState().categories.find((c) => c.id === id)?.name ?? id;
const verbOf = (r: Request) => { const a = currentStep(r)?.action; return a === "Approve" ? "Approve" : a === "Check" ? "Check" : "Review"; };
const lastAt = (r: Request) => r.steps.map((s) => s.at).filter((x): x is string => !!x).sort().pop() ?? r.submittedAt;
const REQ_BADGE = { approved: { label: "Approved", tone: "ok" }, "sent-back": { label: "Returned", tone: "warn" }, withdrawn: { label: "Withdrawn", tone: "neutral" }, pending: { label: "Waiting", tone: "info" } } as const;

/** A returned request stays with its sender until they send the change again or drop the draft. */
const stillReturned = (r: Request, list: Request[]) => {
  if (list.some((x) => x.link === r.link && x.submittedAt > r.submittedAt)) return false;
  const docs = (k: ApprovalKind) => (k === "training" ? useTrainings.getState().docs : k === "paper" ? usePapers.getState().docs : k === "pathway" || k === "pathwayDelete" ? usePathways.getState().docs : k === "assessment" ? useAssessments.getState().docs : null) as Record<string, { sentBack?: unknown }> | null;
  const known = r.parts.filter((p) => docs(p.kind));
  return !known.length || known.some((p) => !!docs(p.kind)![p.id]?.sentBack);
};

const refresherText = (x: RefresherTask) => (x.step === "missing" ? `${x.name} has no refresher training. Ask ${roleName(x.ask ?? "")} to create it` : x.step === "review" ? `Check ${x.name} for updates` : `Form the refresher batch for ${x.name}`);
const refresherTo = (x: RefresherTask) => (x.step === "missing" ? `/trainings/${encodeURIComponent(x.trainingId)}` : x.step === "review" ? `/trainings/${encodeURIComponent(refresherTrainingOf(x.trainingId)?.id ?? x.trainingId)}` : `/training/new?refresh=${encodeURIComponent(x.groupKey ?? "")}`);
const paperLive = (key?: string) => !!(key && usePapers.getState().docs[key]?.live);

export function useInbox() {
  const me = useMe();
  const myShops = useMyShops();
  const shopKey = myShops.map((s) => s.id).join(",");
  const shops = useMemo(() => shopKey.split(","), [shopKey]);
  const list = useApprovals((s) => s.list);
  const batches = useEvaluation((s) => s.batches);
  const gates = useGateQueue(shops, me);
  const missing = usePathwayGroups((s) => s.missing);
  const tasks = useRefreshers((s) => s.tasks);
  const notices = useNotices((s) => s.list);
  const papers = usePapers((s) => s.docs);
  const trainings = useTrainings((s) => s.docs);
  const pathways = usePathways((s) => s.docs);

  return useMemo(() => {
    void papers; void trainings; void pathways;
    const visible = list.filter((r) => shops.includes(r.shopId) || r.submittedBy === me.id);
    const central = me.roleIds.includes("central");
    const mine = <T extends { shopId: string }>(x: T) => shops.includes(x.shopId);

    const reqItem = (r: Request): InboxItem => ({ id: r.id, kind: "request", group: "decide", icon: KIND_ICON[r.kind], tone: "primary", title: `${verbOf(r)} ${r.title}`, sub: `${submitterName(r)} · ${r.version}${r.parts.length > 1 ? ` · ${r.parts.length} parts` : ""}`, at: r.submittedAt, to: inboxPath(r.id), inline: true, action: "Check", request: r });
    const returnedItem = (r: Request): InboxItem => { const s = r.steps.find((x) => x.status === "sent-back"); return { id: r.id, kind: "returned", group: "do", icon: Undo2, tone: "warn", title: `Returned: ${r.title}`, sub: `${s?.byId ? `By ${personById(s.byId)?.name ?? s.byId}` : "Sent back"}${s?.note ? ` · "${s.note}"` : ""}`, at: s?.at ?? r.submittedAt, to: inboxPath(r.id), inline: true, action: "Check", request: r }; };
    const resultsItem = (b: Batch): InboxItem => { const s = currentApproval(b); return { id: b.id, kind: "results", group: "decide", icon: ClipboardCheck, tone: "ai", title: `Approve the results of ${b.name}`, sub: `${trainingById(b.trainingId)?.name ?? ""} · ${b.employeeIds.length} trainees · as ${s ? roleName(s.roleId) : ""}`, at: b.history[0]?.at ?? b.createdAt, to: batchPath(b), inline: false, action: "Open the batch", batch: b }; };
    const stageItem = (g: GateGroup): InboxItem => ({ id: g.id, kind: "stage", group: "decide", icon: Users, tone: "accent", title: `${g.people.length} ${g.people.length === 1 ? "person waits" : "people wait"} at ${g.stage.name}`, sub: `${catName(g.categoryId)} pathway · Stage ${g.index + 1}`, at: new Date().toISOString(), to: inboxPath(g.id), inline: true, action: "Check", gate: g });
    const lostItem = (m: MissingPathway): InboxItem => ({ id: m.id, kind: "pathway", group: "do", icon: UserRoundX, tone: "bad", title: `${m.name} deleted: ${m.empIds.length} ${m.empIds.length === 1 ? "person needs" : "people need"} a pathway`, sub: `${m.inTraining} in training · by ${m.by}`, at: m.at, to: `/pathways/assign?m=${m.id}`, inline: false, action: "Assign a pathway", lost: m });
    const taskItem = (x: RefresherTask): InboxItem => ({ id: x.id, kind: "refresher", group: "do", icon: RotateCcw, tone: "d", title: refresherText(x),
      sub: x.step === "review" ? `Refresher due ${day(x.due)} · the batch is notified after the check` : `Refresher due ${day(x.due)}${x.autoOn ? ` · formed by itself on ${day(x.autoOn)}` : ""}`,
      at: `${x.at}T08:00:00`, to: refresherTo(x), inline: false, action: x.step === "missing" ? "Open the training" : x.step === "review" ? "Check it" : "Form the batch", task: x });
    const paperItem = (n: Notice): InboxItem => { const st = n.key && papers[n.key] ? docState(papers[n.key]) : "new"; return { id: n.id, kind: "paper", group: "do", icon: PenLine, tone: "warn", title: n.title, sub: `Asked by ${n.by ?? "someone"}${n.sub ? ` · ${n.sub}` : ""}`, at: n.at, to: n.to, inline: false, action: "Write the paper", notice: n, badge: st === "review" ? { label: "In review", tone: "info" } : st === "live" ? { label: "Approved", tone: "ok" } : undefined }; };
    const infoItem = (n: Notice): InboxItem => ({ id: n.id, kind: "info", group: "info", icon: Info, tone: "info", title: n.title, sub: n.sub ?? "", at: n.at, to: n.to, inline: true, action: "Open", notice: n });

    const byAt = (a: InboxItem, b: InboxItem) => b.at.localeCompare(a.at);
    const forMe = notices.filter((n) => n.people.includes(me.id));
    const open: InboxItem[] = [
      ...visible.filter((r) => canAct(r, me)).map(reqItem),
      ...batches.filter((b) => mine(b) && canApprove(b, me.roleIds, me.id)).map(resultsItem),
      ...gates.map(stageItem),
      ...visible.filter((r) => r.submittedBy === me.id && r.status === "sent-back" && stillReturned(r, list)).map(returnedItem),
      ...(central ? missing.filter((m) => m.empIds.length) : []).map(lostItem),
      ...tasks.filter((x) => x.status === "open" && mine(x) && x.people.includes(me.id)).map(taskItem),
      ...forMe.filter((n) => n.kind === "paper" && !paperLive(n.key)).map(paperItem),
      ...forMe.filter((n) => n.kind === "info" && !n.read.includes(me.id)).map(infoItem),
    ].sort(byAt);

    const sent: InboxItem[] = [
      ...visible.filter((r) => r.submittedBy === me.id && r.status !== "withdrawn").map((r) => ({ ...reqItem(r), title: r.title, sub: `${r.version}${r.parts.length > 1 ? ` · ${r.parts.length} parts` : ""}`, badge: REQ_BADGE[r.status] })),
      ...notices.filter((n) => n.kind === "paper" && (n.by ?? "").split(", ").includes(me.name)).map((n) => ({ ...paperItem(n), sub: `Asked ${n.people.length === 1 ? "1 person" : `${n.people.length} people`}${n.sub ? ` · ${n.sub}` : ""}`, inline: false, action: "Open the paper", badge: paperLive(n.key) ? { label: "Approved", tone: "ok" as Tone } : { label: "Waiting", tone: "info" as Tone } })),
    ].sort(byAt);

    const done: InboxItem[] = [
      ...visible.filter((r) => r.status !== "pending").map((r) => ({ ...reqItem(r), title: r.title, sub: `${r.version} · ${submitterName(r)}`, at: lastAt(r), badge: REQ_BADGE[r.status] })),
      ...batches.filter((b) => mine(b) && b.approvals.some((s) => s.byId === me.id && s.status === "approved")).map((b) => ({ ...resultsItem(b), title: `Results of ${b.name}`, sub: trainingById(b.trainingId)?.name ?? "", at: b.approvals.find((s) => s.byId === me.id)?.at ?? b.createdAt, badge: { label: "You approved", tone: "ok" as Tone } })),
      ...(central ? missing.filter((m) => !m.empIds.length) : []).map((m) => ({ ...lostItem(m), title: `${m.name} deleted`, badge: { label: "Everyone assigned", tone: "ok" as Tone } })),
      ...tasks.filter((x) => x.status !== "open" && mine(x) && x.people.includes(me.id)).map((x) => ({ ...taskItem(x), sub: `Refresher due ${day(x.due)}${x.closedOn ? ` · closed ${fmtDate(x.closedOn)}` : ""}`, at: `${x.closedOn ?? x.at}T08:00:00`, badge: x.status === "auto" ? { label: "Done by itself", tone: "neutral" as Tone } : { label: x.made && !x.made.includes(":") ? x.made : "Done", tone: "ok" as Tone } })),
      ...forMe.filter((n) => n.kind === "paper" && paperLive(n.key)).map((n) => ({ ...paperItem(n), badge: { label: "Approved", tone: "ok" as Tone } })),
      ...forMe.filter((n) => n.kind === "info" && n.read.includes(me.id)).map((n) => ({ ...infoItem(n), badge: { label: "Read", tone: "neutral" as Tone } })),
    ].sort(byAt);
    return { open, sent, done };
  }, [list, batches, gates, missing, tasks, notices, papers, trainings, pathways, shops, me]);
}

/** Opening a notice (or pressing "Mark as read") moves it to History. */
export const readNotice = (id: string, personId: string) => useNotices.getState().read([id], personId);
