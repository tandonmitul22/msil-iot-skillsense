import { useMemo } from "react";
import { create } from "zustand";
import { STATION_FILES, personById } from "@/data/org";
import { now, uid } from "@/lib/util";
import { getMe, getShopId, logActivity, toast } from "./core";
import { batchPath, currentStage, rewardsHeld, useEvaluation, type Batch, type Result } from "./evaluation";
import { DEFAULT_CHAINS, registerApprovalHandler, useApprovals, type DiffRow } from "./approvals";
import { useGates } from "./gates";
import { outcomeById, useMasters } from "./masters";
import { isGate } from "./pathways";
import { usePeople, type Employee } from "./people";
import { COVER_LABEL, nameFor, type Check, type CoverKind, type Group, type LeadRow, type Parsed, type SeatRow } from "./stationData";
import { flowSteps } from "./workflows";
import { isApi } from "@/api/mode";
import { registerSlice, run } from "@/api/remote";
import { loadStations, remoteStations } from "@/api/slices/stations";
import type { Station } from "@/data/org";

/* ---------- Stations: who sits where, who is skilled, who is the senior ----------
   Seats come from the deployment master, levels from the skill matrix. A station is matched by its CODE.
   Rule (28 Dec, updated): a station has several L4 and several L3 people but only ONE trainee. A person below level 3 may start OJT at a
   station only when it has an L4 (same group) and no trainee yet. The trainee stays the trainee until level 3 at that station. The area master is edited in the app; every change goes through the shop's "configuration" workflow. */

/** The word shown for the people who look after a station. Rename it here and every screen follows. */
export const SENIOR_LABEL = "L4";
/** The shop the Stations screens work on: the demo shop in local mode, the shop picked in the top bar in the api build. */
export const stationShop = (): string => (__LOCAL_DATA__ ? "PA-AS1" : getShopId());
/* MSIL control numbers of the Maru A / AR operator test and the station OJT training. Same values as the backend
   settings stations_maru_code / stations_ojt_code; an install sets both with VITE_STATION_MARU_CODE / VITE_STATION_OJT_CODE. */
const MARU_CODE = import.meta.env.VITE_STATION_MARU_CODE || "AS1-TE-022";
const OJT_CODE = import.meta.env.VITE_STATION_OJT_CODE || "TR-031";
export const maruId = (): string => `${stationShop()}:${MARU_CODE}`;
export const ojtId = (): string => `${stationShop()}:${OJT_CODE}`;
/** A person is skilled at a station from this level. */
export const SKILLED = 3;
/** One trainee per station (and group) at a time. */
export const MAX_TRAINEES = 1;
/** Surplus and Absenteeism seats cover several stations: the person needs this many. The Reliever needs every station. */
export const COVER_MIN = 3;
const FLOOR_CATEGORIES = ["FTE", "RA", "APP", "CW"];
/** The pathway gate that an allocation in Stations passes (found by type and name). */
export const AREA_GATE = "Area / line allocation";

export type Seat = SeatRow & { empId: string | null };
export type AllocEvent = { id: string; at: string; by: string; empId: string; seatId: string; code: string; group: Group; how: "allocated" | "auto" | "ojt" | "freed" };
/** Only levels 3 and 4 are kept as events; a drop goes to 3, or to 0 (not skilled). */
export type LevelEvent = { id: string; at: string; by: string; empId: string; code: string; from: number; to: number; source: "import" | "ojt" | "l4-test" | "manual" | "expiry" | "deskill"; ref?: string; note?: string };
export type Placement = { id: string; empId: string; code: string; group: Group; mentorId: string; startedAt: string; batchId: string; status: "ojt" | "passed" | "stopped"; endedAt?: string; note?: string };
/** A station change that waits for approval (edit, add, retire), kept until the request is decided. */
type AreaPending = { upsert: Station[]; retire: string[] };
type State = {
  seats: Seat[];
  /** Level per person per station, from the skill matrix file (and the demo). OJT passed in the app adds to it (see levelOf). */
  skills: Record<string, Record<string, number>>;
  events: AllocEvent[];
  /** Level 3 / 4 events, newest first. */
  levels: LevelEvent[];
  placements: Placement[];
  checks: Check[];
  confirmed: boolean;
  /** False until the shop loads its own files once; later imports are compared and ticked (see ImportFiles). */
  imported: boolean;
  leads: LeadRow[];
  roleLeads: LeadRow[];
  offline: Parsed["offline"];
  pendingArea: Record<string, AreaPending>;
  pendingLevel: Record<string, { reason: string }>;
  allocate: (seatId: string, empId: string, how?: AllocEvent["how"]) => void;
  free: (seatId: string) => void;
  apply: (items: { seatId: string; empId: string }[]) => void;
  confirm: () => void;
  load: (p: Parsed) => void;
};

const empOf = (staffId: string) => `emp-${staffId}`;

/* ---------- Seed ---------- */
const stationCodes = (p: Parsed) => p.stations.map((s) => s.code);
/** The person who holds the seat of station i + k (wrapping): in the demo that person is an L4 of station i. */
const seniorHolder = (p: Parsed, g: Group, i: number, k = 1) => {
  const codes = stationCodes(p);
  const seat = p.seats.find((s) => s.group === g && s.kind === "station" && s.code === codes[(i + k) % codes.length]);
  return seat?.staffId ?? null;
};
/** Demo levels (the files give levels for one person only): level 3 at their own station, a second station for
    every other person, and wider cover for the Reliever, Surplus and Absenteeism seats. Every station gets an L4: the holder of the
    next station; every second station gets a second L4 (the holder of the station three further on). */
const demoSkills = (p: Parsed, have: Set<string>) => {
  const out: Record<string, Record<string, number>> = {};
  const codes = stationCodes(p);
  const put = (staffId: string, code: string, level: number, force = false) => { if (have.has(staffId) && !force) return; const e = empOf(staffId); out[e] = { ...(out[e] ?? {}), [code]: Math.max(level, out[e]?.[code] ?? 0) }; };
  (["A", "B"] as const).forEach((g) => {
    const mine = p.seats.filter((s) => s.group === g && s.staffId);
    mine.filter((s) => s.kind === "station").forEach((s) => {
      const i = codes.indexOf(s.code);
      put(s.staffId!, s.code, 3);
      if (i % 2 === 0) put(s.staffId!, codes[(i + 1) % codes.length], 3);
    });
    codes.forEach((c, i) => { const h = seniorHolder(p, g, i); if (h) put(h, c, 4, true); if (i % 2 === 0) { const h2 = seniorHolder(p, g, i, 3); if (h2) put(h2, c, 4, true); } });
    mine.filter((s) => s.kind === "cover").forEach((s) => {
      const list = s.code === "reliever" ? codes : s.code === "surplus" ? codes.filter((_, i) => i % 2 === 0) : codes.filter((_, i) => i % 2 === 1);
      list.forEach((c) => put(s.staffId!, c, 3));
    });
  });
  return out;
};
const seedState = (p: Parsed, demo: boolean) => {
  const skills: State["skills"] = {};
  p.skills.forEach((r) => { const e = empOf(r.staffId); skills[e] = { ...(skills[e] ?? {}), [r.code]: r.level }; });
  if (__LOCAL_DATA__ && demo) {
    const d = demoSkills(p, new Set(p.skills.map((r) => r.staffId)));
    Object.entries(d).forEach(([e, m]) => { skills[e] = { ...(skills[e] ?? {}), ...m }; });
    // A few people on the bench (not on a seat) so that auto allocate has someone to place.
    const bench: Record<string, string[]> = { "EMP-2011": ["24R", "24L"], "EMP-1057": ["24C", "25R"], "EMP-1063": ["24RA"], "EMP-2019": ["24RB", "25RB"] };
    Object.entries(bench).forEach(([empId, list]) => { const e = usePeople.getState().people.find((x) => x.empId === empId); if (e) skills[e.id] = Object.fromEntries(list.map((c) => [c, 3])); });
  }
  const seats: Seat[] = p.seats.map((s) => ({ ...s, empId: s.staffId ? empOf(s.staffId) : null }));
  // Demo trainees: one person learning a station, with an L4 of that station. After a real import there are none.
  const placements: Placement[] = [];
  if (__LOCAL_DATA__ && demo) ([["EMP-4301", "24RA", "B"], ["EMP-2019", "25R", "A"]] as const).forEach(([empNo, code, g]) => {
    const e = usePeople.getState().people.find((x) => x.empId === empNo);
    const m = p.seats.find((x) => x.group === g && x.kind === "station" && x.staffId && (skills[empOf(x.staffId)]?.[code] ?? 0) >= 4);
    if (e && m?.staffId && (skills[e.id]?.[code] ?? 0) < 3) placements.push({ id: uid("pl"), empId: e.id, code, group: g, mentorId: empOf(m.staffId), startedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), batchId: "", status: "ojt" });
  });
  const checks = __LOCAL_DATA__ && demo ? p.checks.map((c) => (c.id === "skill-none" ? { ...c, text: `${c.text.split(".")[0]}. In this demo they get level 3 at their own station` } : c)) : p.checks;
  return { seats, skills, placements, checks, confirmed: false, leads: p.leads, roleLeads: p.roleLeads, offline: p.offline };
};

export const useStations = create<State>((set, get) => ({
  // Demo stations and seats (the area master files): local mode only; the api build starts empty.
  ...seedState(STATION_FILES, __LOCAL_DATA__),
  events: [],
  levels: [],
  imported: false,
  pendingArea: {},
  pendingLevel: {},
  allocate: (seatId, empId, how = "allocated") => {
    const seat = get().seats.find((s) => s.id === seatId);
    if (!seat) return;
    set((s) => ({ seats: s.seats.map((x) => (x.id === seatId ? { ...x, empId } : x.empId === empId ? { ...x, empId: null } : x)) }));
    set((s) => ({ events: [{ id: uid("al"), at: now(), by: getMe().name, empId, seatId, code: seat.code, group: seat.group, how }, ...s.events] }));
    logActivity({ verb: "allocated", what: `${nameOf(empId)} to ${seatLabel(seat)}, group ${seat.group}`, to: "/stations", shopId: stationShop() });
    passAreaGate(empId, `Allocated at station ${seatLabel(seat)}`);
  },
  free: (seatId) => {
    const seat = get().seats.find((s) => s.id === seatId);
    if (!seat?.empId) return;
    const empId = seat.empId;
    set((s) => ({ seats: s.seats.map((x) => (x.id === seatId ? { ...x, empId: null } : x)), events: [{ id: uid("al"), at: now(), by: getMe().name, empId, seatId, code: seat.code, group: seat.group, how: "freed" as const }, ...s.events] }));
  },
  apply: (items) => {
    items.forEach((i) => get().allocate(i.seatId, i.empId, "auto"));
    toast(`${items.length} ${items.length === 1 ? "seat" : "seats"} filled`);
  },
  confirm: () => set({ confirmed: true }),
  load: (p) => {
    // Stations: keep the work instruction of a station that already exists (matched by code); add the new ones.
    useMasters.getState().set("stations", (l) => [...l.filter((x) => x.group !== "Assembly"), ...p.stations.map((n): Station => {
      const old = l.find((x) => x.group === "Assembly" && x.code === n.code);
      return old ? { ...old, name: n.name, line: n.line, area: n.area, maru: n.maru, fourM: n.fourM } : newStation(n);
    })]);
    const have = new Set(usePeople.getState().people.map((e) => e.empId));
    const fresh = p.seats.filter((s) => s.staffId && !have.has(s.staffId)).map((s): Employee => ({ id: empOf(s.staffId!), empId: s.staffId!, name: personName(s.staffId!), shopId: stationShop(), categoryId: "RA", shift: s.group, source: "Upload", joined: now(), overrides: {} }));
    if (fresh.length) usePeople.setState((s) => ({ people: [...s.people, ...fresh] }));
    // People already in the app keep their own id.
    const s = seedState(p, false);
    const byStaff = new Map(usePeople.getState().people.map((e) => [e.empId, e.id]));
    const fix = (e: string) => byStaff.get(e.replace(/^emp-/, "")) ?? e;
    set({ ...s, seats: s.seats.map((x) => ({ ...x, empId: x.empId ? fix(x.empId) : null })), skills: Object.fromEntries(Object.entries(s.skills).map(([e, m]) => [fix(e), m])), events: [], levels: [], placements: [], imported: true });
  },
}));
/* api mode: allocate, free, apply and confirm keep the local code above and also send their endpoint. run(): the
   gate pass inside allocate (and the allocations inside apply) are the server's side effects, so they send nothing.
   load() (the file import) is not sent: the server needs the files, see slices/stations.ts. */
if (isApi()) {
  const local = useStations.getState();
  const seat = (id: string) => useStations.getState().seats.find((s) => s.id === id);
  useStations.setState({
    allocate: (seatId, empId, how = "allocated") => run(() => local.allocate(seatId, empId, how), () => { if (seat(seatId)) remoteStations.allocate(seatId, empId, how); }),
    free: (seatId) => { const had = !!seat(seatId)?.empId; run(() => local.free(seatId), () => { if (had) remoteStations.free(seatId); }); },
    apply: (items) => run(() => local.apply(items), () => remoteStations.apply(items)),
    confirm: () => { local.confirm(); remoteStations.confirm(stationShop()); },
  });
  registerSlice("stations", async () => useStations.setState(await loadStations()));
}
/* ---------- Names ---------- */
const personName = (staffId: string) => nameFor(staffId);
export const nameOf = (empId: string | null | undefined) => (empId ? usePeople.getState().people.find((e) => e.id === empId)?.name ?? empId : "");
export const seatLabel = (s: Pick<SeatRow, "kind" | "code">) => (s.kind === "cover" ? COVER_LABEL[s.code as CoverKind] : s.code);
export const newStation = (n: { code: string; name: string; line: string; area: string; maru: Station["maru"]; fourM: string }): Station => ({ code: n.code, name: n.name, group: "Assembly", line: n.line, area: n.area, wisRev: 1, maru: n.maru, fourM: n.fourM, wis: [{ text: `${n.name}, in the standard sequence`, kind: "normal" }, { text: "Confirm quality and mark OK on the station check sheet", kind: "quality" }] });

/* ---------- Levels and verdicts (pure: they read a context) ---------- */
export type Ctx = { people: Employee[]; results: Result[]; batches: Batch[]; skills: State["skills"]; seats: Seat[]; stations: Station[]; levels: LevelEvent[]; placements: Placement[] };
const rank = (rewardIds?: string[]) => Math.max(0, ...(rewardIds ?? []).map((id) => { const o = outcomeById(id); return o?.kind === "Level" ? o.order : 0; }));
/** Level at a station. A manual change (approved by the shop manager) counts as it was set, unless a later pass raises it.
    Otherwise the highest of: the skill matrix, the level events, and the reward of a passed OJT / L4 batch held at that station.
    A reward a deskilling took away does not count. */
export const levelOf = (c: Pick<Ctx, "skills" | "batches" | "results"> & Partial<Pick<Ctx, "levels" | "people">>, empId: string, code: string) => {
  const evs = (c.levels ?? []).filter((l) => l.empId === empId && l.code === code);
  const m = evs.findIndex((l) => l.source === "manual");
  if (m >= 0) return Math.max(evs[m].to, ...evs.slice(0, m).map((l) => l.to));
  let lvl = Math.max(c.skills[empId]?.[code] ?? 0, ...evs.map((l) => l.to));
  let lost: Set<string> | null = null;
  c.batches.forEach((b) => {
    if (b.status !== "Done" || b.stationOf?.[empId] !== code) return;
    const r = c.results.find((x) => x.empId === empId && x.batchId === b.id && x.pass);
    if (!r) return;
    if (lost === null) { const p = c.people?.find((e) => e.id === empId); lost = new Set(p ? rewardsHeld(p, c.results).lost.map((x) => x.id) : []); }
    lvl = Math.max(lvl, rank(r.rewardIds?.filter((id) => !lost!.has(id))));
  });
  return lvl;
};
export const maruPassed = (c: Pick<Ctx, "people" | "results">, empId: string) =>
  c.results.some((r) => r.empId === empId && r.trainingId === maruId() && r.pass) || c.people.find((e) => e.id === empId)?.overrides[maruId()]?.status === "done";

/** The L4 people of a station: level 4 there and on a seat of this group. Several are fine. */
export const l4Of = (c: Ctx, group: Group, code: string) => c.people.filter((e) => e.shopId === stationShop() && levelOf(c, e.id, code) >= 4 && c.seats.find((s) => s.empId === e.id)?.group === group);
/** The trainee of a station (one at a time). The trainee stays until level 3 there, then the place frees up by itself. */
export const traineeOf = (c: Ctx, group: Group, code: string) => c.placements.find((p) => p.status === "ojt" && p.group === group && p.code === code && levelOf(c, p.empId, code) < SKILLED);
/** Who may guide a trainee at a station: an L4 of that station, and the station has no trainee yet. */
export type Mentor = { id: string | null; reason: string };
export const mentorFor = (c: Ctx, group: Group, code: string, empId?: string): Mentor => {
  const t = traineeOf(c, group, code);
  if (t) return { id: null, reason: t.empId === empId ? `Already training at ${code}` : `${code} already has a trainee: ${nameOf(t.empId)}` };
  const l4 = l4Of(c, group, code);
  if (!l4.length) return { id: null, reason: `No L4 at ${code}` };
  return { id: l4[0].id, reason: "" };
};
export type Verdict = { kind: "ok" | "ojt" | "nomentor" | "maru"; level: number; missing: string[]; mentorId?: string; reason?: string };
const assemblyCodes = (c: Ctx) => [...new Set(c.seats.filter((s) => s.kind === "station").map((s) => s.code))];
/** Not skilled yet: OJT with an L4 of the station being trained, or blocked with the reason. */
const needOjt = (c: Ctx, group: Group, level: number, missing: string[], empId?: string): Verdict => {
  const m = mentorFor(c, group, missing[0], empId);
  return m.id ? { kind: "ojt", level, missing, mentorId: m.id } : { kind: "nomentor", level, missing, reason: m.reason };
};
export const verdictFor = (c: Ctx, empId: string, seat: Seat): Verdict => {
  if (seat.kind === "station") {
    const st = c.stations.find((s) => s.code === seat.code);
    const level = levelOf(c, empId, seat.code);
    if (st?.maru && !maruPassed(c, empId)) return { kind: "maru", level, missing: [seat.code] };
    return level >= SKILLED ? { kind: "ok", level, missing: [] } : needOjt(c, seat.group, level, [seat.code], empId);
  }
  const codes = assemblyCodes(c);
  const need = seat.code === "reliever" ? codes.length : COVER_MIN;
  const have = codes.filter((x) => levelOf(c, empId, x) >= SKILLED);
  const level = have.length ? Math.min(...have.map((x) => levelOf(c, empId, x))) : 0;
  const missing = codes.filter((x) => !have.includes(x));
  if (!maruPassed(c, empId)) return { kind: "maru", level, missing };
  return have.length >= need ? { kind: "ok", level, missing: [] } : needOjt(c, seat.group, level, missing, empId);
};
export const floorPeople = (c: Ctx) => c.people.filter((e) => e.shopId === stationShop() && !e.pending && !e.pathwayHold && FLOOR_CATEGORIES.includes(e.categoryId));
export const seatOf = (c: Ctx, empId: string) => c.seats.find((s) => s.empId === empId);

/** People ranked for one seat: can sit now (L4 first), then needs OJT, then no senior for OJT, then Maru test first. */
export const rankFor = (c: Ctx, seat: Seat) => {
  const order = { ok: 0, ojt: 1, nomentor: 2, maru: 3 } as const;
  return floorPeople(c).map((e) => ({ e, v: verdictFor(c, e.id, seat), at: seatOf(c, e.id) }))
    .sort((a, b) => order[a.v.kind] - order[b.v.kind] || b.v.level - a.v.level || a.e.name.localeCompare(b.e.name));
};

/* ---------- Auto allocate ---------- */
export type Fill = { seat: Seat; empId: string; level: number };
export type Left = { seat: Seat; step: "ojt" | "maru" | "nomentor"; empId?: string; code: string; reason?: string };
export type Proposal = { group: Group; fills: Fill[]; left: Left[] };
/** Fills the open seats of a group. Filled seats stay. Only qualified people (level, and Maru where the station needs it).
    Best first: highest level, then fewest other skills (all-rounders stay free for cover seats), then staff ID. */
export const propose = (c: Ctx, group: Group): Proposal => {
  const open = c.seats.filter((s) => s.group === group && !s.empId);
  const used = new Set<string>();
  const free = floorPeople(c).filter((e) => !seatOf(c, e.id));
  const codes = assemblyCodes(c);
  const skillCount = (id: string) => codes.filter((x) => levelOf(c, id, x) >= SKILLED).length;
  const qualified = (seat: Seat) => free.filter((e) => !used.has(e.id) && verdictFor(c, e.id, seat).kind === "ok");
  // Scarcest seat first; stations before cover seats.
  const order = [...open].sort((a, b) => (a.kind === b.kind ? qualified(a).length - qualified(b).length : a.kind === "station" ? -1 : 1));
  const fills: Fill[] = [], left: Left[] = [];
  order.forEach((seat) => {
    const best = qualified(seat).sort((a, b) => (verdictFor(c, b.id, seat).level - verdictFor(c, a.id, seat).level) || (skillCount(a.id) - skillCount(b.id)) || a.empId.localeCompare(b.empId))[0];
    if (best) { used.add(best.id); fills.push({ seat, empId: best.id, level: verdictFor(c, best.id, seat).level }); return; }
    const pool = free.filter((e) => !used.has(e.id));
    const byKind = (k: Verdict["kind"]) => pool.filter((e) => verdictFor(c, e.id, seat).kind === k).sort((a, b) => skillCount(b.id) - skillCount(a.id) || a.empId.localeCompare(b.empId))[0];
    const withOjt = byKind("ojt"), blocked = withOjt ? undefined : byKind("nomentor");
    const who = withOjt ?? blocked ?? pool.sort((a, b) => skillCount(b.id) - skillCount(a.id))[0];
    const v = who ? verdictFor(c, who.id, seat) : null;
    left.push({ seat, step: withOjt ? "ojt" : blocked ? "nomentor" : "maru", empId: who?.id, code: v?.missing[0] ?? seat.code, reason: v?.reason });
  });
  return { group, fills: fills.sort((a, b) => open.indexOf(a.seat) - open.indexOf(b.seat)), left: left.sort((a, b) => open.indexOf(a.seat) - open.indexOf(b.seat)) };
};

/* ---------- Gaps ---------- */
export type SeatRowInfo = { seat: Seat; occupant: string | null; verdict: Verdict | null; others: number; l4s: string[]; state: "ok" | "open" | "unskilled" };
export const seatRows = (c: Ctx, group: Group): SeatRowInfo[] => c.seats.filter((s) => s.group === group).map((seat) => {
  const verdict = seat.empId ? verdictFor(c, seat.empId, seat) : null;
  const others = floorPeople(c).filter((e) => e.id !== seat.empId && verdictFor(c, e.id, seat).kind === "ok").length;
  return { seat, occupant: seat.empId, verdict, others, l4s: seat.kind === "station" ? l4Of(c, group, seat.code).map((e) => e.id) : [], state: !seat.empId ? "open" : verdict?.kind === "ok" ? "ok" : "unskilled" };
});
export type Gap = { id: string; group: Group; seat: Seat; kind: "open" | "unskilled" | "no-l4" | "reliever"; text: string; step: "ojt" | "maru" | "allocate" | "none" };
/** Everything to fix in one group: empty seats, people not skilled at their seat, stations with no L4, a Reliever who is not ready.
    Each problem is listed once: a station with no L4 shows that gap, not a second "blocked" line. */
export const gapsOf = (c: Ctx, group: Group): Gap[] => {
  const out: Gap[] = [];
  seatRows(c, group).forEach((r) => {
    if (r.state === "open") out.push({ id: `${r.seat.id}-open`, group, seat: r.seat, kind: "open", text: "Nobody on this seat", step: "allocate" });
    else if (r.state === "unskilled") {
      const v = r.verdict!;
      const text = v.kind === "maru" ? "Has not passed the Maru test" : r.seat.code === "reliever" ? `Not ready: needs ${v.missing.join(", ")}` : "Not skilled here yet";
      out.push({ id: `${r.seat.id}-skill`, group, seat: r.seat, kind: r.seat.code === "reliever" ? "reliever" : "unskilled", text, step: v.kind === "maru" ? "maru" : v.kind === "nomentor" ? "none" : "ojt" });
    }
    if (r.seat.kind === "station") {
      if (!r.l4s.length) out.push({ id: `${r.seat.id}-l4`, group, seat: r.seat, kind: "no-l4", text: "No L4 here", step: "none" });
    }
  });
  return out;
};

/* ---------- Pathway gate ---------- */
/** An allocation in Stations also passes the pathway gate "Area / line allocation", but only when that gate is the person's current stage. */
export const passAreaGate = (empId: string, note: string) => {
  const p = usePeople.getState().people.find((e) => e.id === empId);
  if (!p) return false;
  const ev = useEvaluation.getState();
  const at = currentStage(p, ev.batches, ev.results, useGates.getState().passes);
  if (!at || !isGate(at.stage) || at.stage.type !== "Allocation" || at.stage.name !== AREA_GATE) return false;
  useGates.getState().approve([empId], at.stage.id, at.stage.name, note);
  return true;
};

/* ---------- OJT for a seat ---------- */
/** Starts a one-person OJT batch at the station with an L4 of the station (the station has no trainee yet). Returns the batch path,
    or null (with the reason shown) when the rule blocks it. The Allocation gate is passed first. */
const startOjtLocal = (seatId: string, empId: string, code?: string) => {
  const st = useStations.getState();
  const seat = st.seats.find((s) => s.id === seatId);
  const e = usePeople.getState().people.find((x) => x.id === empId);
  if (!seat || !e) return null;
  const station = code ?? seat.code;
  const m = mentorFor(ctxNow(), seat.group, station, empId);
  if (!m.id) { toast(`Cannot start training at ${station}: ${m.reason}`, { tone: "bad" }); return null; }
  if (st.placements.some((p) => p.empId === empId && p.status === "ojt")) { toast(`${e.name} is already in training`, { tone: "bad" }); return null; }
  passAreaGate(empId, `Allocated at station ${station}`);
  const lead = st.roleLeads.find((l) => l.role === "Line incharge" && l.group === seat.group) ?? st.roleLeads.find((l) => l.role === "Line incharge");
  const evaluatorId = lead && personById(`lic-${lead.staffId}`) ? `lic-${lead.staffId}` : undefined;
  const date = new Date().toISOString().slice(0, 10);
  const id = useEvaluation.getState().create({ shopId: stationShop(), trainingId: ojtId(), categoryIds: [e.categoryId], employeeIds: [e.id], date, shift: e.shift, venue: `Station ${station}`, kind: "new", evaluatorId });
  useEvaluation.getState().update(id, (b) => ({ ...b, stationOf: { ...(b.stationOf ?? {}), [e.id]: station } }), `OJT at station ${station} with ${nameOf(m.id)}`);
  // The "Allocated to station" start rule: the OJT training of this station is to be done again for the new station.
  usePeople.getState().markRetrain(e.id, [ojtId()], `Allocated to station ${station}`, getMe().name);
  useStations.setState((s) => ({
    events: [{ id: uid("al"), at: now(), by: getMe().name, empId: e.id, seatId, code: station, group: seat.group, how: "ojt" as const }, ...s.events],
    placements: [{ id: uid("pl"), empId: e.id, code: station, group: seat.group, mentorId: m.id!, startedAt: now(), batchId: id, status: "ojt" as const }, ...s.placements],
  }));
  return batchPath({ id });
};
/** api mode: one POST /placements; the batch, the re-train mark and the gate pass inside are the server's side effects. */
export const startOjt = (seatId: string, empId: string, code?: string) =>
  run(() => startOjtLocal(seatId, empId, code), (path) => {
    if (isApi() && path) remoteStations.startOjt(seatId, empId, code, useStations.getState().placements.find((p) => p.empId === empId && p.status === "ojt")?.batchId);
  });
/** The trainee leaves: the placement is stopped and the station has room for a new trainee. */
export const stopPlacement = (id: string, note = "Stopped") => {
  useStations.setState((s) => ({ placements: s.placements.map((p) => (p.id === id && p.status === "ojt" ? { ...p, status: "stopped" as const, endedAt: now(), note } : p)) }));
  if (isApi()) remoteStations.stopPlacement(id, note);
};

/** Writes the level 3 / 4 event of every passed OJT / L4 batch that has none yet and closes the placement. Safe to call again and again. */
export const syncLevels = () => {
  if (isApi()) return; // the server's level-sync job does this (also when a result goes final)
  const c = ctxNow();
  const add: LevelEvent[] = [];
  c.batches.forEach((b) => {
    if (b.status !== "Done" || !b.stationOf) return;
    Object.entries(b.stationOf).forEach(([empId, code]) => {
      const r = c.results.find((x) => x.empId === empId && x.batchId === b.id && x.pass);
      if (!r) return;
      const rk = rank(r.rewardIds), to = rk >= 4 ? 4 : rk >= 3 ? 3 : 0;
      if (!to || c.levels.some((l) => l.ref === b.id && l.empId === empId) || add.some((l) => l.ref === b.id && l.empId === empId)) return;
      add.push({ id: uid("lv"), at: r.date ? `${r.date.slice(0, 10)}T12:00:00.000Z` : now(), by: "System", empId, code, from: levelOf(c, empId, code), to, source: to === 4 ? "l4-test" : "ojt", ref: b.id });
    });
  });
  // A trainee stops being the trainee at level 3 there (a passed OJT, a level event or the matrix).
  const done = c.placements.filter((p) => p.status === "ojt" && (levelOf({ ...c, levels: [...add, ...c.levels] }, p.empId, p.code) >= SKILLED || (c.batches.find((b) => b.id === p.batchId)?.status === "Done" && c.results.some((r) => r.batchId === p.batchId && r.empId === p.empId && r.pass))));
  if (!add.length && !done.length) return;
  useStations.setState((s) => ({
    levels: [...add, ...s.levels].sort((a, b) => b.at.localeCompare(a.at)),
    placements: s.placements.map((p) => (done.some((d) => d.id === p.id) ? { ...p, status: "passed" as const, endedAt: now() } : p)),
  }));
};

/* ---------- Manual level change (line incharge asks, shop manager approves) ---------- */
export const levelPartId = (empId: string, code: string, to: number) => `${empId}|${code}|${to}`;
export const levelRequestWaiting = (empId: string, code: string) => useApprovals.getState().list.some((r) => r.kind === "level" && r.status === "pending" && r.parts.some((p) => p.id.startsWith(`${empId}|${code}|`)));
export const askLevelChange = (empId: string, code: string, to: number, reason: string) => {
  if (levelRequestWaiting(empId, code)) { toast("A change is already waiting", { tone: "bad" }); return null; }
  const from = levelOf(ctxNow(), empId, code);
  if (to === from) { toast(`Already level ${from}`, { tone: "info" }); return null; }
  if (isApi()) remoteStations.askLevelChange(empId, code, to, reason);
  const pid = levelPartId(empId, code, to);
  useStations.setState((s) => ({ pendingLevel: { ...s.pendingLevel, [pid]: { reason } } }));
  const e = usePeople.getState().people.find((x) => x.id === empId);
  return useApprovals.getState().submit({
    kind: "level", shopId: e?.shopId ?? stationShop(), parts: [{ kind: "level", id: pid, label: `${nameOf(empId)}, ${code}`, version: "New" }],
    title: `${nameOf(empId)}: ${code} to ${to ? `L${to}` : "not skilled"}`, version: "new", link: `/training/people/${encodeURIComponent(empId)}`, note: reason,
    diff: [{ kind: "changed", section: "Level", label: `${code} level`, before: from ? `L${from}` : "None", after: to ? `L${to}` : "None" }, { kind: "added", section: "Level", label: "Reason", after: reason }],
    steps: DEFAULT_CHAINS.level,
  });
};
registerApprovalHandler("level", {
  onApproved: (ids, r) => ids.forEach((pid) => {
    const [empId, code, to] = pid.split("|");
    const reason = useStations.getState().pendingLevel[pid]?.reason ?? "";
    const from = levelOf(ctxNow(), empId, code);
    useStations.setState((s) => {
      const { [pid]: _gone, ...rest } = s.pendingLevel; void _gone;
      return { pendingLevel: rest, levels: [{ id: uid("lv"), at: now(), by: r.steps.find((x) => x.byId)?.byId ?? r.submittedBy, empId, code, from, to: Number(to), source: "manual" as const, note: reason }, ...s.levels] };
    });
  }),
  onSentBack: (ids) => useStations.setState((s) => ({ pendingLevel: Object.fromEntries(Object.entries(s.pendingLevel).filter(([k]) => !ids.includes(k))) })),
  onWithdrawn: (ids) => useStations.setState((s) => ({ pendingLevel: Object.fromEntries(Object.entries(s.pendingLevel).filter(([k]) => !ids.includes(k))) })),
});

/* ---------- Area master: edit, add, retire (goes through the "configuration" workflow) ---------- */
const sameStation = (a: Station, b: Station) => a.name === b.name && a.line === b.line && a.area === b.area && a.maru === b.maru && a.fourM === b.fourM;
/** One request for any number of station changes. Retiring a station is blocked while somebody sits on it or is in OJT there. */
export const askArea = (upsert: Station[], retire: string[], title: string) => {
  const st = useStations.getState();
  const block = retire.find((code) => st.seats.some((s) => s.code === code && s.empId) || st.placements.some((p) => p.code === code && p.status === "ojt"));
  if (block) { toast(`${block} still has people on it. Free the seats and close the OJT first`, { tone: "bad" }); return null; }
  const list = useMasters.getState().stations;
  const diff: DiffRow[] = [
    ...upsert.map((n): DiffRow => { const o = list.find((x) => x.group === "Assembly" && x.code === n.code); return o ? { kind: "changed", section: "Stations", label: n.code, before: `${o.name}, ${o.line}, ${o.area}, Maru ${o.maru || "none"}`, after: `${n.name}, ${n.line}, ${n.area}, Maru ${n.maru || "none"}` } : { kind: "added", section: "Stations", label: n.code, after: `${n.name}, ${n.line}, ${n.area}, Maru ${n.maru || "none"}` }; }),
    ...retire.map((code): DiffRow => ({ kind: "removed", section: "Stations", label: code, before: list.find((x) => x.code === code)?.name })),
  ];
  if (!diff.length) return null;
  if (isApi()) remoteStations.askArea(stationShop(), upsert, retire, title);
  const pid = uid("area");
  useStations.setState((s) => ({ pendingArea: { ...s.pendingArea, [pid]: { upsert, retire } } }));
  return useApprovals.getState().submit({ kind: "area", shopId: stationShop(), parts: [{ kind: "area", id: pid, label: title, version: "New" }], title, version: "new", link: "/stations/stations", note: "", diff, steps: flowSteps("configuration", stationShop()) });
};
/** Which station rows of a parsed file differ from the app: added, changed, or in the app but not in the file. */
export const diffStations = (p: Parsed) => {
  const list = useMasters.getState().stations.filter((x) => x.group === "Assembly");
  const added = p.stations.filter((n) => !list.some((x) => x.code === n.code));
  const changed = p.stations.filter((n) => { const o = list.find((x) => x.code === n.code); return !!o && !sameStation(o, { ...o, ...n }); });
  const removed = list.filter((x) => !p.stations.some((n) => n.code === x.code));
  return { added, changed, removed };
};
const dropPending = (ids: string[]) => useStations.setState((s) => ({ pendingArea: Object.fromEntries(Object.entries(s.pendingArea).filter(([k]) => !ids.includes(k))) }));
registerApprovalHandler("area", {
  onApproved: (ids) => ids.forEach((pid) => {
    const p = useStations.getState().pendingArea[pid];
    if (!p) return;
    useMasters.getState().set("stations", (l) => {
      const kept = l.filter((x) => !(x.group === "Assembly" && p.retire.includes(x.code))).map((x) => { const n = p.upsert.find((u) => x.group === "Assembly" && u.code === x.code); return n ? { ...x, name: n.name, line: n.line, area: n.area, maru: n.maru, fourM: n.fourM } : x; });
      return [...kept, ...p.upsert.filter((n) => !l.some((x) => x.group === "Assembly" && x.code === n.code))];
    });
    useStations.setState((s) => {
      const codes = new Set(s.seats.filter((x) => x.kind === "station").map((x) => x.code));
      const seats = s.seats.filter((x) => !(x.kind === "station" && p.retire.includes(x.code)));
      const fresh = p.upsert.filter((n) => !codes.has(n.code)).flatMap((n) => (["A", "B"] as const).map((g): Seat => ({ id: `${g}-${n.code}`, group: g, kind: "station", code: n.code, staffId: null, empId: null })));
      // Station seats stay before the cover seats of their group.
      const merged = [...seats.filter((x) => x.kind === "station"), ...fresh, ...seats.filter((x) => x.kind === "cover")].sort((a, b) => (a.group === b.group ? 0 : a.group < b.group ? -1 : 1));
      return { seats: merged };
    });
    dropPending([pid]);
  }),
  onSentBack: (ids) => dropPending(ids),
  onWithdrawn: (ids) => dropPending(ids),
});

/** Hook form: re-renders when any of the stores it reads change. */
export const useCtx = (): Ctx => {
  const people = usePeople((s) => s.people);
  const results = useEvaluation((s) => s.results);
  const batches = useEvaluation((s) => s.batches);
  const skills = useStations((s) => s.skills);
  const seats = useStations((s) => s.seats);
  const levels = useStations((s) => s.levels);
  const placements = useStations((s) => s.placements);
  const stations = useMasters((s) => s.stations);
  return useMemo(() => ({ people, results, batches, skills, seats, stations, levels, placements }), [people, results, batches, skills, seats, stations, levels, placements]);
};
/** The state the screens read: raw store values only (new objects are built with useMemo in the screen). */
export const ctxNow = (): Ctx => ({ people: usePeople.getState().people, results: useEvaluation.getState().results, batches: useEvaluation.getState().batches, skills: useStations.getState().skills, seats: useStations.getState().seats, stations: useMasters.getState().stations, levels: useStations.getState().levels, placements: useStations.getState().placements });

