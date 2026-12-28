import type { Row } from "@/data/stationFiles";

/* ---------- Station files: parse the template rows, build stations / seats / skills, and find mismatches ----------
   Pure functions (no stores), so the seed and the upload on the Stations screen use the same code.
   Rule: a station is matched by its CODE, never by its name. */

export type Files = { area: Row[]; deployment: Row[]; skill: Row[]; supervisor: Row[]; incharge: Row[] };
export type Group = "A" | "B";
export type Maru = "" | "A" | "A/AR";
export type StationRow = { code: string; name: string; line: string; area: string; maru: Maru; fourM: string };
/** A seat is one station of one crew, or one cover seat (Surplus, Reliever, Absenteeism). */
export type CoverKind = "surplus" | "reliever" | "absentee";
export type SeatRow = { id: string; group: Group; kind: "station" | "cover"; code: string; staffId: string | null };
export type SkillRow = { staffId: string; code: string; level: number; group: string };
export type LeadRow = { group: Group | ""; role: "Shift incharge" | "Line incharge" | "Supervisor"; staffId: string };
export type Check = { id: string; text: string };
export type Parsed = { stations: StationRow[]; seats: SeatRow[]; skills: SkillRow[]; leads: LeadRow[]; roleLeads: LeadRow[]; offline: { label: string; staffId: string | null }[]; checks: Check[] };

export const COVER_CODES: Record<string, CoverKind> = { surplus: "surplus", reliever: "reliever", absenteeism: "absentee" };
export const COVER_LABEL: Record<CoverKind, string> = { surplus: "Surplus", reliever: "Reliever", absentee: "Absenteeism" };
const LEAD_CODES: Record<string, LeadRow["role"]> = { "shift incharge": "Shift incharge", "line incharge": "Line incharge", supervisor: "Supervisor" };
const OFFLINE_CODES = ["attrition", "dpm", "no2"];

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const txt = (v: unknown) => (v == null ? "" : String(v).trim());
const table = (rows: Row[]) => {
  const [head = [], ...body] = rows;
  const keys = head.map(norm);
  return body.filter((r) => r.some((c) => c != null && txt(c) !== "")).map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? null])) as Record<string, string | number | null>);
};
const grp = (v: unknown): Group | "" => { const g = txt(v).toUpperCase(); return g === "A" || g === "B" ? g : ""; };
const maruOf = (v: unknown): Maru => { const m = txt(v).toUpperCase().replace(/\s/g, ""); return m === "A/AR" ? "A/AR" : m === "A" ? "A" : ""; };
/** shortcut: line names are compared ignoring case, spaces and a stray "s" before "line"; upgrade to a line master when one exists. */
const lineKey = (s: string) => s.toLowerCase().replace(/\bsline$/, "line").replace(/\s+/g, "");

export function parseFiles(f: Files): Parsed {
  const area = table(f.area), dep = table(f.deployment), skill = table(f.skill), sup = table(f.supervisor);
  // The incharge sheet has a note row above its header in the original file; drop rows until the header is found.
  const hi = f.incharge.findIndex((r) => r.some((c) => norm(c) === "lineincharge"));
  const inc = table(hi < 0 ? f.incharge : f.incharge.slice(hi));

  const stations: StationRow[] = [];
  const seats: SeatRow[] = [];
  const leads: LeadRow[] = [];
  const offline: Parsed["offline"] = [];
  // Seats come from the area master; the deployment master says who sits on them.
  const who = new Map<string, string>();
  dep.forEach((r) => { const g = grp(r.group), c = norm(r.station); if (g && c && r.employeeid != null) who.set(`${g}|${c}`, txt(r.employeeid)); });
  area.forEach((r) => {
    const code = txt(r.station), c = norm(code), g = grp(r.group);
    if (!code) return;
    if (OFFLINE_CODES.includes(c)) { if (!offline.some((o) => norm(o.label) === c)) offline.push({ label: code, staffId: null }); return; }
    if (LEAD_CODES[code.toLowerCase()]) return;
    if (COVER_CODES[c]) { if (g) seats.push({ id: `${g}-${COVER_CODES[c]}`, group: g, kind: "cover", code: COVER_CODES[c], staffId: who.get(`${g}|${c}`) ?? null }); return; }
    // A station row: one station for both crews.
    if (!stations.some((s) => s.code === code)) {
      const name = txt(r.stationdescription), fourM = txt(r.specialcheckpoint4m);
      stations.push({ code, name, line: txt(r.line), area: txt(r.area), maru: maruOf(r.maruaar), fourM });
    }
    if (g) seats.push({ id: `${g}-${code}`, group: g, kind: "station", code, staffId: who.get(`${g}|${c}`) ?? null });
  });
  // Lead rows are roles. Offline staff are kept as a note.
  dep.forEach((r) => {
    const c = txt(r.station).toLowerCase(), g = grp(r.group);
    if (LEAD_CODES[c] && r.employeeid != null) leads.push({ group: g, role: LEAD_CODES[c], staffId: txt(r.employeeid) });
    if (OFFLINE_CODES.includes(norm(r.station)) && r.employeeid != null) { const o = offline.find((x) => norm(x.label) === norm(r.station)); if (o) o.staffId = txt(r.employeeid); else offline.push({ label: txt(r.station), staffId: txt(r.employeeid) }); }
  });
  const roleLeads: LeadRow[] = [];
  sup.forEach((r) => { if (r.supervisorstaffid != null) roleLeads.push({ group: grp(r.group), role: "Supervisor", staffId: txt(r.supervisorstaffid) }); });
  inc.forEach((r) => {
    if (r.lineincharge != null) roleLeads.push({ group: grp(r.groups), role: "Line incharge", staffId: txt(r.lineincharge) });
    if (r.groupshiftincharge != null && !roleLeads.some((x) => x.role === "Shift incharge" && x.staffId === txt(r.groupshiftincharge))) roleLeads.push({ group: grp(r.groups), role: "Shift incharge", staffId: txt(r.groupshiftincharge) });
  });
  const skills: SkillRow[] = skill.filter((r) => r.staffid != null && r.stationname != null).map((r) => ({ staffId: txt(r.staffid), code: txt(r.stationname), level: Number(r.currentlevel) || 0, group: grp(r.groupname) }));

  // ---------- Checks: flagged for the shop to confirm, nothing is dropped ----------
  const checks: Check[] = [];
  const add = (id: string, text: string) => { if (!checks.some((c) => c.id === id)) checks.push({ id, text }); };
  // 1. The same person in two groups.
  const groupOf = new Map<string, Group>();
  seats.forEach((s) => { if (s.staffId) groupOf.set(s.staffId, s.group); });
  skills.forEach((s) => { const g = groupOf.get(s.staffId); if (g && s.group && s.group !== g) add(`group-${s.staffId}`, `${s.staffId}: group ${g} in deployment, group ${s.group} in the skill matrix`); });
  // 2. One line written several ways.
  const lines = new Map<string, Set<string>>();
  const addLine = (v: unknown) => { const t = txt(v); if (t) { const k = lineKey(t); lines.set(k, (lines.get(k) ?? new Set()).add(t)); } };
  [...area, ...dep].forEach((r) => addLine(r.line));
  skill.forEach((r) => addLine(r.linename));
  sup.forEach((r) => addLine(r.line));
  inc.forEach((r) => addLine(r.lines));
  lines.forEach((set) => { if (set.size > 1) add(`line-${[...set].join("|")}`, `Line name written ${set.size} ways: ${[...set].join(", ")}`); });
  // 3. One station code with two names.
  const names = new Map<string, Map<string, string>>();
  const addName = (code: unknown, name: unknown) => { const c = txt(code), n = txt(name); if (c && n && !COVER_CODES[norm(c)]) { const m = names.get(c) ?? new Map<string, string>(); m.set(n.toLowerCase(), n); names.set(c, m); } };
  area.forEach((r) => addName(r.station, r.stationdescription));
  dep.forEach((r) => addName(r.station, r.stationdescription));
  skill.forEach((r) => addName(r.stationname, r.description));
  names.forEach((m, c) => { const list = [...m.values()]; if (list.length > 1) add(`name-${c}`, `Station ${c} has ${list.length} names: ${list.join(", ")}`); });
  // 4. Stations in deployment or skill matrix that are not in the area master.
  const known = new Set(stations.map((s) => s.code));
  dep.forEach((r) => { const c = txt(r.station); if (c && !known.has(c) && !COVER_CODES[norm(c)] && !LEAD_CODES[c.toLowerCase()] && !OFFLINE_CODES.includes(norm(c))) add(`dep-st-${c}`, `Station ${c} is in the deployment master but not in the area master`); });
  skill.forEach((r) => { const c = txt(r.stationname); if (c && !known.has(c)) add(`skill-st-${c}`, `Station ${c} is in the skill matrix but not in the area master`); });
  // 5. Lead rows: the deployment master and the role master name different people.
  (["Line incharge", "Shift incharge", "Supervisor"] as const).forEach((role) => (["A", "B"] as const).forEach((g) => {
    const d = leads.filter((l) => l.role === role && l.group === g).map((l) => l.staffId);
    const m = roleLeads.filter((l) => l.role === role && (l.group === g || l.group === "")).map((l) => l.staffId);
    if (d.length && m.length && !d.some((x) => m.includes(x))) add(`lead-${role}-${g}`, `${role} group ${g}: deployment ${d.join(", ")}, role master ${m.join(", ")}`);
  }));
  // 6. People on seats with no skill rows.
  const skilled = new Set(skills.map((s) => s.staffId));
  const seated = seats.filter((s) => s.staffId);
  const none = seated.filter((s) => !skilled.has(s.staffId!)).length;
  if (none) add("skill-none", `${none} of ${seated.length} people on seats have no skill matrix rows. Demo levels were added for them`);
  // 7. Station and Maru value disagree between files.
  skill.forEach((r) => { const s = stations.find((x) => x.code === txt(r.stationname)); if (s && maruOf(r.maruaar) !== s.maru) add(`maru-${s.code}`, `Station ${s.code}: Maru ${s.maru || "none"} in area master, ${maruOf(r.maruaar) || "none"} in skill matrix`); });
  // 8. A station with no one on it in a crew.
  seats.filter((s) => s.kind === "station" && !s.staffId).forEach((s) => add(`empty-${s.id}`, `Group ${s.group} station ${s.code} has nobody in the deployment master`));
  // 9. The department is not a shop in this prototype.
  const dept = new Set(area.map((r) => txt(r.department)).filter(Boolean));
  if (dept.size) add("dept", `Department ${[...dept].join(", ")} is loaded into Assembly Shop 1`);
  // 10. Surplus is a cover seat but the file gives it a station description and a Maru value.
  const sur = area.find((r) => norm(r.station) === "surplus" && txt(r.stationdescription));
  if (sur) add("surplus", `Surplus has a station description (${txt(sur.stationdescription)}). It is treated as a cover seat`);
  return { stations, seats, skills, leads, roleLeads, offline, checks };
}

const FIRST = ["Rajesh", "Sumit", "Amit", "Vijay", "Manoj", "Dilip", "Naveen", "Pankaj", "Rahul", "Sandeep", "Mukesh", "Ashok", "Ravi", "Dinesh", "Suresh", "Mahesh", "Anand", "Vikas", "Ramesh", "Sachin", "Pradeep", "Mohit", "Arvind", "Harish", "Kamal", "Lokesh", "Naresh", "Yogesh", "Bharat", "Gaurav"];
const LAST = ["Tyagi", "Dahiya", "Sharma", "Singh", "Gupta", "Rawat", "Chauhan", "Tomar", "Negi", "Bisht", "Pal", "Meena", "Saini", "Joshi", "Verma", "Mishra", "Thakur", "Rana", "Bhatt", "Dagar", "Nagar", "Kashyap"];
/** The files hold staff IDs only. Names are placeholders made from the ID, the same every time. */
export const nameFor = (staffId: string) => { const n = Number(String(staffId).replace(/\D/g, "")) || 0; return `${FIRST[n % FIRST.length]} ${LAST[(n + Math.floor(n / FIRST.length)) % LAST.length]}`; };

/** The 4M / special checkpoint becomes one extra point on the station's OK/NG sheet, only when it says more than the description. */
export const fourMStep = (s: { name: string; fourM?: string }) => (s.fourM && s.fourM.trim() && s.fourM.trim().toLowerCase() !== s.name.trim().toLowerCase() ? s.fourM.trim() : "");
