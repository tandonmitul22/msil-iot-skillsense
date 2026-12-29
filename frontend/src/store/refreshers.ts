import { create } from "zustand";
import { uid } from "@/lib/util";
import { stepPeople } from "@/data/org";
import { getShopId, logActivity } from "./core";
import { addDays, batchPath, refreshersDue, today, useEvaluation, type RefresherDue } from "./evaluation";
import { usePeople } from "./people";
import { liveRefresherOf, refresherTrainingOf, useTrainings, type Training } from "./trainings";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadRefreshers, remoteRefreshers } from "@/api/slices/refreshers";

/* ---------- "Refresher training" action (Workflows › Setup approvals › Actions) ----------
   A refresher is a training of its own, and it is made together with its standard training (Add training with a
   refresher on makes both and sends both). So the workflow no longer asks anyone to make it (25 Dec). Per shop:
   1 Check for updates: a chosen person is notified `before` the refresher date (never before the first day of the
     batch the people passed in) to check the refresher training for updates. The batch notice follows after `wait`
     (earlier when they confirm). If the refresher training does not exist, nobody waits: the person who forms the
     batch is told it is missing and which role to ask to create it.
   2 Form the refresher batch: a chosen person is notified once the check is done or its wait is over. No batch
     after `wait`: it is formed automatically with the people who are due.
   Without this workflow nothing happens by itself: the Training Evaluator lists the refreshers due. */

export type LeadUnit = "days" | "weeks" | "months";
export type Lead = { n: number; unit: LeadUnit };
export const LEAD_UNITS: LeadUnit[] = ["days", "weeks", "months"];
export type RefresherFlow = {
  check: { roleId: string; people?: string[]; before: Lead; wait?: Lead };
  batch: { roleId: string; people?: string[]; wait?: Lead };
};
export const DEFAULT_REFRESHER_FLOW: RefresherFlow = { check: { roleId: "", before: { n: 1, unit: "months" }, wait: { n: 7, unit: "days" } }, batch: { roleId: "", wait: { n: 7, unit: "days" } } };
/** Saved flows from before 25 Dec have a "make" step: it becomes the check (same person, same lead and wait). */
export const normFlow = (f: RefresherFlow | { make: { roleId: string; people?: string[]; before: Lead; wait?: Lead }; batch: RefresherFlow["batch"] }): RefresherFlow =>
  "check" in f ? f : { check: { roleId: f.make.roleId, people: f.make.people, before: f.make.before, wait: f.make.wait }, batch: f.batch };
/** One notice: check the refresher training ("review"), form the refresher batch of group `groupKey`, or tell that the
    refresher training is missing ("missing", to whoever forms the batch). `ask` = the role to ask to create it. */
export type RefresherTask = {
  id: string; shopId: string; step: "review" | "batch" | "missing"; trainingId: string; groupKey?: string; name: string; due: string;
  /** Notified on. */ at: string; /** Done by itself on this date when still open. */ autoOn?: string;
  people: string[]; status: "open" | "done" | "auto"; closedOn?: string; /** The training or batch made. */ made?: string; ask?: string;
};

export const leadLabel = (l: Lead) => `${l.n} ${l.n === 1 ? l.unit.replace(/s$/, "") : l.unit}`;
export const addLead = (iso: string, l: Lead, sign: 1 | -1 = 1) => {
  if (l.unit !== "months") return addDays(iso, sign * l.n * (l.unit === "weeks" ? 7 : 1));
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + sign * l.n);
  return d.toISOString().slice(0, 10);
};
/** When the check notice goes out for one group of people: `before` the refresher date, not before their batch started. */
export const notifyOn = (g: Pick<RefresherDue, "due" | "start">, f: RefresherFlow) => { const d = addLead(g.due, f.check.before, -1); return d < g.start ? g.start : d; };
export const flowIssues = (f: RefresherFlow) => [!f.check.roleId && "Pick who checks the refresher training for updates", !f.batch.roleId && "Pick who forms the refresher batch"].filter((x): x is string => !!x);

type State = {
  flows: Record<string, RefresherFlow>;
  tasks: RefresherTask[];
  setFlow: (shopId: string, f: RefresherFlow | null) => void;
  /** The person checked the refresher training: "No changes needed" (or they changed it). */
  reviewed: (taskId: string, note?: string) => void;
};
// Demo shop: the shop admin checks refresher trainings (a month early), the classroom trainer forms the batches.
export const useRefreshers = create<State>((set) => ({
  flows: !__LOCAL_DATA__ ? ({} as Record<string, RefresherFlow>) : { "PA-AS1": { check: { roleId: "sadmin", before: { n: 1, unit: "months" }, wait: { n: 7, unit: "days" } }, batch: { roleId: "ct", wait: { n: 7, unit: "days" } } } },
  tasks: [],
  setFlow: (shopId, f) => { set((s) => { const flows = { ...s.flows }; if (f) flows[shopId] = normFlow(f); else delete flows[shopId]; return { flows, tasks: f ? s.tasks : s.tasks.filter((t) => t.shopId !== shopId || t.status !== "open") }; }); if (isApi()) remoteRefreshers.setFlow(shopId, f && normFlow(f)); },
  reviewed: (taskId, note = "No changes needed") => { set((s) => ({ tasks: s.tasks.map((t) => (t.id === taskId && t.status === "open" ? { ...t, status: "done", closedOn: today(), made: note } : t)) })); if (isApi()) remoteRefreshers.reviewed(taskId, note); },
}));
if (isApi()) registerSlice("refreshers", async () => useRefreshers.setState(await loadRefreshers()));
export const refresherFlowOf = (shopId: string) => { const f = useRefreshers.getState().flows[shopId]; return f ? normFlow(f) : undefined; };

const idsOf = (roleId: string, shopId: string, people?: string[]) => (roleId ? stepPeople(roleId, shopId, people).map((p) => p.id) : []);
const FAR = "9999-12-31";

/** Moves the refresher workflow on for a shop, as of `now`: sends notices, closes the ones that are done, and forms
    the batch when its time has come. Runs when the app opens and when the Training Evaluator, Home or Workflows
    open (`now` is given by the checks). Returns what it did. */
export const runRefreshers = (shopId = getShopId(), now = today()): string[] => {
  if (isApi()) return []; // the server's refresher-run job does this
  const f = refresherFlowOf(shopId);
  if (!f || flowIssues(f).length) return [];
  const did: string[] = [];
  const { batches, results } = useEvaluation.getState();
  const groups = refreshersDue(shopId, usePeople.getState().people, batches, results, FAR);
  const tasks = [...useRefreshers.getState().tasks];
  const close = (t: RefresherTask, status: RefresherTask["status"], made?: string) => { const i = tasks.indexOf(t); tasks[i] = { ...t, status, closedOn: now, made }; };
  const mains = [...new Set(groups.map((g) => g.trainingId))].map((id) => useTrainings.getState().docs[id]?.live).filter((t): t is Training => !!t?.rules.refresher);
  // Notices of the removed "make the refresher training" step (saved before 25 Dec) are closed.
  tasks.filter((x) => x.shopId === shopId && x.status === "open" && (x.step as string) === "make").forEach((x) => close(x, "done"));
  // A round that has started (its people are in a batch now) closes its notices, also for trainings with nothing due any more.
  tasks.filter((x) => x.shopId === shopId && x.status === "open" && !groups.some((g) => g.key === x.groupKey && g.trainingId === x.trainingId))
    .forEach((x) => close(x, "done", x.step === "review" ? "Round started without a check" : undefined));
  for (const t of mains) {
    const gs = groups.filter((g) => g.trainingId === t.id && notifyOn(g, f) <= now);
    const have = refresherTrainingOf(t.id);
    const live = liveRefresherOf(t.id);
    // No refresher training at all: nobody waits. The person who forms the batch is told, and whom to ask.
    const miss = tasks.find((x) => x.step === "missing" && x.trainingId === t.id && x.status === "open");
    if (miss && have) close(miss, "done", have.id);
    else if (!miss && !have && gs.length) {
      tasks.push({ id: uid("rft"), shopId, step: "missing", trainingId: t.id, groupKey: gs[0].key, name: t.name, due: gs[0].due, at: now, ask: f.check.roleId, people: idsOf(f.batch.roleId, shopId, f.batch.people), status: "open" });
      did.push(`Notified: ${t.name} has no refresher training`);
    }
    // One in the making (a draft or in review) is not usable yet: nothing to check or form until it is live.
    if (!live) continue;
    // Check for updates, once per round. Closed when the person changed it (a draft or a request is open).
    const rv = tasks.find((x) => x.step === "review" && x.trainingId === t.id && x.status === "open");
    const rdoc = useTrainings.getState().docs[live.id];
    if (rv && (rdoc?.draft || rdoc?.requestId)) close(rv, "done", "Changed");
    if (gs.length && !tasks.some((x) => x.step === "review" && x.trainingId === t.id && x.groupKey === gs[0].key)) {
      const g = gs[0];
      tasks.push({ id: uid("rft"), shopId, step: "review", trainingId: t.id, groupKey: g.key, name: live.name, due: g.due, at: now, people: idsOf(f.check.roleId, shopId, f.check.people), status: "open" });
      did.push(`Notified: check ${live.name} for updates`);
    }
    // Form the refresher batch: after the check is done, or its wait is over.
    for (const g of gs) {
      const chk = tasks.find((x) => x.step === "review" && x.trainingId === t.id && x.groupKey === g.key);
      if (chk && chk.status === "open" && f.check.wait && addLead(chk.at, f.check.wait) > now) continue;
      const open = tasks.find((x) => x.step === "batch" && x.groupKey === g.key && x.status === "open");
      if (!open) {
        tasks.push({ id: uid("rft"), shopId, step: "batch", trainingId: t.id, groupKey: g.key, name: g.name, due: g.due, at: now, autoOn: f.batch.wait ? addLead(now, f.batch.wait) : undefined, people: idsOf(f.batch.roleId, shopId, f.batch.people), status: "open" });
        did.push(`Notified: form the refresher batch for ${g.name}`);
      } else if (open.autoOn && open.autoOn <= now) {
        const bid = useEvaluation.getState().create({ shopId, trainingId: live.id, categoryIds: [], employeeIds: g.empIds, date: g.due > now ? g.due : now, shift: "A", venue: __LOCAL_DATA__ ? "Training room 2" : "", kind: "refresher" });
        close(open, "auto", bid);
        logActivity({ verb: "formed", what: `refresher batch of ${live.name} automatically (${g.empIds.length} people)`, to: batchPath({ id: bid }), shopId, by: "Skillsense" });
        did.push(`Formed automatically: ${live.name} batch for ${g.empIds.length} people`);
      }
    }
  }
  useRefreshers.setState({ tasks });
  return did;
};
/** Open notices for one person (the bell). */
export const useMyRefresherTasks = (personId: string, shopId: string) => useRefreshers((s) => s.tasks).filter((t) => t.status === "open" && t.shopId === shopId && t.people.includes(personId));
