import { create } from "zustand";
import { hoursAgo, now, uid } from "@/lib/util";
import { getShopId, logActivity, toast } from "./core";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadPeople, remotePeople } from "@/api/slices/people";
import { registerApprovalHandler, useApprovals } from "./approvals";
import { flowSteps } from "./workflows";

/* ---------- People & batches ----------
   Employees come from the HR database, which can lag, so they can also be uploaded from
   CSV / Excel or added by hand. Per person (or per batch) a training can be marked as already
   completed or skipped, and people can be moved between batches. */

export type Override = { status: "done" | "skip"; reason: string; by: string; at: string };
/** shift "": not set yet (HR has no shift; the shop sets it). */
export type Employee = { id: string; empId: string; name: string; shopId: string; categoryId: string; shift: "A" | "B" | "C" | ""; batchId?: string; source: "HR" | "Upload" | "Manual"; joined: string; overrides: Record<string, Override>;
  /** Re-train triggers (new station, line change, back after leave, WIS change...): training id -> why and when.
      The person must pass the training again after `at`; until then it counts as not done. */
  retrain?: Record<string, { reason: string; at: string; by: string }>;
  /** Their pathway was deleted: they sit on a placeholder ("Temporary pathway") until the central team gives them one. */
  pathwayHold?: { from: string; at: string };
  /** Workflows › Adding an employee: the approval request the new person waits for (cannot join batches yet). */
  pending?: string };
export type Batch = { id: string; name: string; shopId: string; categoryId: string; start: string; shift: "A" | "B" | "C" };

const E = (empId: string, name: string, categoryId: string, shift: Employee["shift"], batchId?: string, source: Employee["source"] = "HR", days = 10): Employee => ({ id: uid("emp"), empId, name, shopId: __LOCAL_DATA__ ? "PA-AS1" : "", categoryId, shift, batchId, source, joined: hoursAgo(24 * days), overrides: {} });
// Demo people and intake batches: local mode only (the api build drops them; both come from the server).
const BATCHES: Batch[] = !__LOCAL_DATA__ ? [] : [
  { id: "B-1207", name: "B-1207 · FTE December", shopId: "PA-AS1", categoryId: "FTE", start: "2026-12-07", shift: "A" },
  { id: "B-1214", name: "B-1214 · RA December", shopId: "PA-AS1", categoryId: "RA", start: "2026-12-14", shift: "B" },
  { id: "B-0105", name: "B-0105 · FTE January", shopId: "PA-AS1", categoryId: "FTE", start: "2027-01-05", shift: "A" },
];
const PEOPLE: Employee[] = !__LOCAL_DATA__ ? [] : [
  E("EMP-4101", "Ajay Verma", "FTE", "A", "B-1207"), E("EMP-4102", "Lalita Kumari", "FTE", "A", "B-1207"), E("EMP-4103", "Rohit Saini", "FTE", "A", "B-1207"),
  E("EMP-4104", "Pooja Yadav", "FTE", "A", "B-1207"), E("EMP-4105", "Deepak Chauhan", "FTE", "A", "B-1207", "Upload"), E("EMP-4106", "Manish Rawat", "FTE", "A", "B-1207"),
  E("EMP-4210", "Sonu Prajapati", "RA", "B", "B-1214"), E("EMP-4211", "Kiran Bisht", "RA", "B", "B-1214"), E("EMP-4212", "Arjun Mehra", "RA", "B", "B-1214", "Manual", 2),
  E("EMP-4213", "Neeraj Tomar", "RA", "B", "B-1214"), E("EMP-4301", "Vivek Negi", "FTE", "A", undefined, "HR", 1), E("EMP-4302", "Asha Rani", "FTE", "B", undefined, "HR", 1),
  E("TMP-0007", "Imran Ali", "RA", "C", undefined, "Manual", 0),
  // People who joined a year or more ago: they have results and refreshers coming up.
  E("EMP-2011", "Neha Gupta", "FTE", "A", undefined, "HR", 420), E("EMP-2019", "Arjun Mehta", "FTE", "A", undefined, "HR", 400), E("EMP-2034", "Kavita Joshi", "FTE", "B", undefined, "HR", 395),
  E("EMP-1057", "Sunita Devi", "RA", "A", undefined, "HR", 410), E("EMP-1063", "Mohit Yadav", "RA", "A", undefined, "HR", 405), E("EMP-1088", "Imran Khan", "RA", "B", undefined, "HR", 390), E("EMP-1094", "Deepak Kumar", "RA", "B", undefined, "HR", 385),
  E("EMP-3005", "Suresh Pal", "SUP", "A", undefined, "HR", 700), E("EMP-3012", "Rekha Nair", "SUP", "B", undefined, "HR", 650),
];
// Deepak worked at Plant B and already did Basic Safety and MSTA.
if (__LOCAL_DATA__) {
PEOPLE[4].overrides = { "PA-AS1:ENT-01": { status: "done", reason: "Completed at Plant B in Oct 2026", by: "Anil Kumar", at: hoursAgo(30) }, "PA-AS1:ENT-03": { status: "done", reason: "MSTA done at Plant B", by: "Anil Kumar", at: hoursAgo(30) } };
PEOPLE[1].overrides = { "PA-AS1:TR-045": { status: "skip", reason: "Does not operate plant vehicles", by: "Anil Kumar", at: hoursAgo(50) } };
}

// People on the station seats (deployment master). The files hold staff IDs only; names are placeholders.
// They joined long ago, and the results seed gives them their earlier trainings.
import { STATION_FILES } from "@/data/org";
import { nameFor } from "./stationData";
if (__LOCAL_DATA__) PEOPLE.push(...[...new Map(STATION_FILES.seats.filter((s) => s.staffId).map((s) => [s.staffId!, s])).values()].map((s): Employee => ({
  id: `emp-${s.staffId}`, empId: s.staffId!, name: nameFor(s.staffId!), shopId: __LOCAL_DATA__ ? "PA-AS1" : "", categoryId: "RA", shift: s.group, source: "HR", joined: hoursAgo(24 * 400), overrides: {},
})));

type State = {
  people: Employee[];
  batches: Batch[];
  lastSync: string;
  pendingHr: number;
  add: (e: Omit<Employee, "id" | "overrides" | "joined">) => void;
  update: (id: string, p: Partial<Employee>) => void;
  remove: (ids: string[]) => void;
  move: (ids: string[], batchId?: string) => void;
  override: (ids: string[], trainingIds: string[], o: Override | null) => void;
  /** Marks trainings to be done again because of a re-train trigger. */
  markRetrain: (id: string, trainingIds: string[], reason: string, by: string) => void;
  addBatch: (b: Omit<Batch, "id">) => string;
  importRows: (rows: Omit<Employee, "id" | "overrides" | "joined">[]) => void;
  sync: () => void;
};
export const usePeople = create<State>((set, get) => ({
  people: PEOPLE,
  batches: BATCHES,
  lastSync: __LOCAL_DATA__ ? hoursAgo(11) : "",
  pendingHr: __LOCAL_DATA__ ? 2 : 0,
  add: (e) => { const id = uid("emp"); set((s) => ({ people: [...s.people, { ...e, id, joined: now(), overrides: {} }] })); logActivity({ verb: "added", what: `${e.name} to People`, to: "/training" }); askToAdd([id]); if (isApi()) remotePeople.add(id, e); },
  update: (id, p) => { set((s) => ({ people: s.people.map((x) => (x.id === id ? { ...x, ...p } : x)) })); if (isApi()) remotePeople.update(id, p); },
  remove: (ids) => { set((s) => ({ people: s.people.filter((x) => !ids.includes(x.id)) })); logActivity({ verb: "removed", what: `${ids.length} people`, to: "/training" }); if (isApi()) remotePeople.remove(ids); },
  move: (ids, batchId) => { set((s) => ({ people: s.people.map((x) => (ids.includes(x.id) ? { ...x, batchId } : x)) })); if (isApi()) remotePeople.move(ids, batchId); },
  override: (ids, tids, o) => { set((s) => ({ people: s.people.map((x) => { if (!ids.includes(x.id)) return x; const ov = { ...x.overrides }; tids.forEach((t) => { if (o) ov[t] = o; else delete ov[t]; }); return { ...x, overrides: ov }; }) })); if (isApi()) remotePeople.override(ids, tids, o); },
  markRetrain: (id, tids, reason, by) => { set((s) => ({ people: s.people.map((x) => (x.id === id ? { ...x, retrain: { ...(x.retrain ?? {}), ...Object.fromEntries(tids.map((t) => [t, { reason, at: new Date().toISOString(), by }])) } } : x)) })); if (isApi()) remotePeople.markRetrain(id, tids, reason); },
  addBatch: (b) => { const id = `B-${String(Math.floor(1000 + Math.random() * 8999))}`; set((s) => ({ batches: [...s.batches, { ...b, id, name: `${id} · ${b.name}` }] })); if (isApi()) remotePeople.addBatch(id, b); return id; },
  importRows: (rows) => { const fresh = rows.map((r) => ({ ...r, id: uid("emp"), joined: now(), overrides: {} })); set((s) => ({ people: [...s.people.filter((p) => !rows.some((r) => r.empId === p.empId)), ...fresh] })); logActivity({ verb: "imported", what: `${rows.length} people from a file`, to: "/training" }); askToAdd(fresh.map((x) => x.id)); if (isApi()) remotePeople.importRows(rows); },
  sync: () => {
    // api mode: the server pulls the joiners (hr-sync job); the reload shows them.
    if (isApi()) { remotePeople.sync(getShopId()); toast("Syncing new joiners from HR", { tone: "info" }); return; }
    const n = get().pendingHr;
    const demo: [string, string][] = __LOCAL_DATA__ ? [["EMP-4303", "Harish Joshi"], ["EMP-4304", "Nisha Gupta"]] : [];
    const add: Employee[] = demo.slice(0, n).map(([empId, name]) => ({ ...E(empId, name, "FTE", "A", undefined, "HR", 0) }));
    set((s) => ({ people: [...s.people, ...add], lastSync: now(), pendingHr: 0 }));
    toast(n ? `${n} new joiners synced from HR` : "Already up to date with HR");
  },
}));
/* ---------- Workflows › Adding an employee ----------
   With a workflow, people added by hand or from a file wait for approval: they show "Waiting for approval" and
   cannot join a batch. Approved: they are in. Sent back or withdrawn: they are not added. HR sync is not asked. */
const askToAdd = (ids: string[]) => {
  const list = usePeople.getState().people.filter((p) => ids.includes(p.id));
  if (!list.length) return;
  const shopId = list[0].shopId;
  const steps = flowSteps("employee", shopId);
  if (!steps) return;
  const one = list.length === 1;
  const rid = useApprovals.getState().submit({
    kind: "employee", shopId, parts: list.map((p) => ({ kind: "employee" as const, id: p.id, label: `${p.name} (${p.empId})`, version: "New" })),
    title: one ? list[0].name : `${list.length} new employees`, version: "new", link: one ? `/training/people/${encodeURIComponent(list[0].id)}` : "/training/people", note: "",
    diff: list.map((p) => ({ kind: "added" as const, section: "People", label: p.name, after: `${p.empId} · ${p.categoryId} · Shift ${p.shift}` })), steps,
  });
  if (useApprovals.getState().list.find((r) => r.id === rid)?.status === "pending") usePeople.setState((s) => ({ people: s.people.map((p) => (ids.includes(p.id) ? { ...p, pending: rid } : p)) }));
};
if (isApi()) registerSlice("people", async () => usePeople.setState(await loadPeople()));
registerApprovalHandler("employee", {
  onApproved: (ids) => usePeople.setState((s) => ({ people: s.people.map((p) => (ids.includes(p.id) ? { ...p, pending: undefined } : p)) })),
  onSentBack: (ids) => { usePeople.setState((s) => ({ people: s.people.filter((p) => !ids.includes(p.id)) })); toast(`${ids.length === 1 ? "1 person was" : `${ids.length} people were`} not added`, { tone: "info" }); },
  onWithdrawn: (ids) => usePeople.setState((s) => ({ people: s.people.filter((p) => !ids.includes(p.id)) })),
});
