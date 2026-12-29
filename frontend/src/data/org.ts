/* Organisation masters: plants, shops, people, roles, stations. Seeded from the v4 prototype.
   Roles, categories, outcomes, triggers, stations and permissions are editable on the Masters
   screen, so screens read them from useMasters (store/masters.ts); the arrays here are the seed. */

export type Plant = { id: string; name: string; location: string };
/* Every list below is the prototype's demo data: local mode only. The api build folds `__LOCAL_DATA__` to false, so
   it starts with empty lists (the org and masters slices fill them from the server) and ships no demo values. */
export const PLANTS: Plant[] = !__LOCAL_DATA__ ? [] : [
  { id: "PA", name: "Plant A", location: "Manesar" },
  { id: "PB", name: "Plant B", location: "Gurgaon" },
  { id: "PC", name: "Plant C", location: "Kharkhoda" },
];

export type Shop = { id: string; plantId: string; group: string; name: string; vertical: "Production" | "QA"; short: string };
export const SHOPS: Shop[] = !__LOCAL_DATA__ ? [] : [
  { id: "PA-AS1", plantId: "PA", group: "Assembly", name: "Assembly Shop 1", vertical: "Production", short: "A1" },
  { id: "PA-AS2", plantId: "PA", group: "Assembly", name: "Assembly Shop 2", vertical: "Production", short: "A2" },
  { id: "PA-WE1", plantId: "PA", group: "Weld", name: "Weld Shop 1", vertical: "Production", short: "W1" },
  { id: "PB-AS1", plantId: "PB", group: "Assembly", name: "Assembly Shop 1", vertical: "Production", short: "A1" },
  { id: "PC-AS1", plantId: "PC", group: "Assembly", name: "Assembly Shop 1", vertical: "Production", short: "A1" },
];
export const shopById = (id: string) => SHOPS.find((s) => s.id === id)!;
export const plantOf = (s: Shop) => PLANTS.find((p) => p.id === s.plantId)!;
export const shopLabel = (s: Shop) => `${plantOf(s).name} · ${s.name}`;
/** Location · Plant · Shop, the order every IoTSPACE module uses. */
export const fullShopLabel = (s: Shop) => `${plantOf(s).location} · ${plantOf(s).name} · ${s.name}`;
export const LOCATIONS = [...new Set(PLANTS.map((p) => p.location))];

/* Roles are what a stage, a paper or an approval step is assigned to. People hold roles. */
export type RoleScope = "Enterprise" | "Plant" | "Shop" | "External" | "Trainee";
export type Role = { id: string; name: string; scope: RoleScope };
export const ROLES: Role[] = !__LOCAL_DATA__ ? [] : [
  { id: "central", name: "Central team", scope: "Enterprise" },
  { id: "pctl", name: "Plant control", scope: "Plant" },
  { id: "vic", name: "VI control", scope: "Plant" },
  { id: "sadmin", name: "Shop admin", scope: "Shop" },
  { id: "hr", name: "HR team", scope: "Enterprise" },
  { id: "emr", name: "EMR team", scope: "Plant" },
  { id: "cc", name: "Classroom coordinator", scope: "Shop" },
  { id: "ct", name: "Classroom trainer", scope: "Shop" },
  { id: "sic", name: "Shift in-charge", scope: "Shop" },
  { id: "lic", name: "Line incharge", scope: "Shop" },
  { id: "sup", name: "Supervisor", scope: "Shop" },
  { id: "mgr", name: "Shop manager", scope: "Shop" },
  { id: "qic", name: "Quality in-charge", scope: "Shop" },
  { id: "qaqs", name: "QA-QS team", scope: "Enterprise" },
  { id: "safety", name: "Safety in-charge", scope: "Plant" },
  { id: "dpm", name: "DPM", scope: "Plant" },
  { id: "tm", name: "Training manager", scope: "Plant" },
  { id: "idtr", name: "IDTR (Government)", scope: "External" },
  { id: "self", name: "Trainee (self)", scope: "Trainee" },
];

/* People who can sign in to the prototype. The user switcher changes who you are, so you can see
   what each persona can and cannot do, and approve what someone else submitted. */
export type Person = { id: string; name: string; title: string; roleIds: string[]; shopIds: string[] };
const ALL = SHOPS.map((s) => s.id);
import { AREA_ROWS, DEPLOYMENT_ROWS, INCHARGE_ROWS, SKILL_ROWS, SUPERVISOR_ROWS } from "./stationFiles";
import { fourMStep, nameFor, parseFiles, type Parsed, type StationRow } from "@/store/stationData";
const NO_FILES: Parsed = { stations: [], seats: [], skills: [], leads: [], roleLeads: [], offline: [], checks: [] };
export const STATION_FILES: Parsed = !__LOCAL_DATA__ ? NO_FILES : parseFiles({ area: AREA_ROWS, deployment: DEPLOYMENT_ROWS, skill: SKILL_ROWS, supervisor: SUPERVISOR_ROWS, incharge: INCHARGE_ROWS });
/* Line incharges from the role master: the default evaluator and approver of station OJT. The first one can sign in. */
const LINE_INCHARGES: Person[] = !__LOCAL_DATA__ ? [] : [...new Map(STATION_FILES.roleLeads.filter((l) => l.role === "Line incharge").map((l) => [l.staffId, l])).values()]
  .map((l) => ({ id: `lic-${l.staffId}`, name: nameFor(l.staffId), title: `Line incharge, group ${l.group}`, roleIds: ["lic"], shopIds: ["PA-AS1"] }));
export const PEOPLE: Person[] = !__LOCAL_DATA__ ? [] : [
  { id: "anil", name: "Anil Kumar", title: "Shop admin · Supervisor", roleIds: ["sadmin", "sup"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "ravi", name: "Ravi Singh", title: "Classroom trainer", roleIds: ["ct"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "meena", name: "Meena Joshi", title: "Classroom coordinator", roleIds: ["cc"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "neha", name: "Neha Verma", title: "Quality in-charge", roleIds: ["qic"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "sanjay", name: "Sanjay Kumar", title: "Shop manager", roleIds: ["mgr"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "priya", name: "Priya Mehta", title: "Training manager", roleIds: ["tm"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "vikram", name: "Vikram Rao", title: "Plant control · Plant A", roleIds: ["pctl"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "kavita", name: "Kavita Iyer", title: "Central team", roleIds: ["central"], shopIds: ALL },
  ...LINE_INCHARGES.slice(0, 1),
];
/* Staff who hold roles but do not sign in to the prototype. Pathways resolve a training's
   evaluator and approver roles to these named people per shop (v4 "assignees"). */
export const STAFF: Person[] = !__LOCAL_DATA__ ? [] : [
  ...LINE_INCHARGES.slice(1),
  { id: "rakesh", name: "Rakesh Yadav", title: "Supervisor", roleIds: ["sup"], shopIds: ["PA-AS1"] },
  { id: "sunil", name: "Sunil Mehra", title: "Supervisor", roleIds: ["sup"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "arun", name: "Arun Pal", title: "Classroom trainer", roleIds: ["ct"], shopIds: ["PA-AS1"] },
  { id: "gopal", name: "Gopal Das", title: "Shift in-charge", roleIds: ["sic"], shopIds: ["PA-AS1", "PA-AS2"] },
  { id: "imran", name: "Imran Khan", title: "Classroom trainer", roleIds: ["ct", "sadmin"], shopIds: ["PA-WE1"] },
  { id: "hari", name: "Hari Prasad", title: "Safety in-charge", roleIds: ["safety"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "deepa", name: "Deepa Nair", title: "HR team", roleIds: ["hr"], shopIds: ALL },
  { id: "mahesh", name: "Mahesh Gupta", title: "EMR team", roleIds: ["emr"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "rajiv", name: "Rajiv Bhatt", title: "DPM", roleIds: ["dpm"], shopIds: ["PA-AS1", "PA-AS2", "PA-WE1"] },
  { id: "kavitar", name: "Kavita Rao", title: "Classroom trainer", roleIds: ["ct", "sadmin"], shopIds: ["PB-AS1"] },
  { id: "spatel", name: "S. Patel", title: "Shop admin", roleIds: ["sadmin"], shopIds: ["PC-AS1"] },
];
/* Who holds which role in which shop. A person can be a Supervisor in one shop and not in another,
   so roles are held per shop. Roles & permissions edits this list (store/roster.ts). */
export type Assignment = { personId: string; roleId: string; shopId: string };
export const DIRECTORY: Person[] = [...PEOPLE, ...STAFF];
export const ASSIGNMENTS: Assignment[] = DIRECTORY.flatMap((p) => p.roleIds.flatMap((r) => p.shopIds.map((s) => ({ personId: p.id, roleId: r, shopId: s }))));
export const personById = (id: string) => DIRECTORY.find((p) => p.id === id);
const holds = (p: Person, roleId: string, shopId: string) => ASSIGNMENTS.some((a) => a.personId === p.id && a.roleId === roleId && a.shopId === shopId);
/** First person who can sign in and holds a role for a shop (approval steps). */
export const personForRole = (roleId: string, shopId: string) => PEOPLE.find((p) => holds(p, roleId, shopId));
/** Everyone who holds a role for a shop, people with fewer shops first (most specific match). */
export const peopleForRole = (roleId: string, shopId: string) =>
  DIRECTORY.filter((p) => holds(p, roleId, shopId)).sort((a, b) => a.shopIds.length - b.shopIds.length);
/** The people a workflow step names: the picked ones who still hold the role, or everyone with the role when none are picked. */
export const stepPeople = (roleId: string, shopId: string, picked?: string[]) => {
  const all = peopleForRole(roleId, shopId);
  if (!picked) return all;
  // Picked people who left the role are dropped. If none are left, nobody signs and the workflow shows a warning.
  return all.filter((p) => picked.includes(p.id));
};
/** Re-derive a person's role and shop lists from the assignments (permissions read roleIds). */
export const syncPerson = (id: string) => {
  const own = ASSIGNMENTS.filter((a) => a.personId === id);
  const next = (p: Person): Person => ({ ...p, roleIds: [...new Set(own.map((a) => a.roleId))], shopIds: [...new Set([...p.shopIds, ...own.map((a) => a.shopId)])] });
  [DIRECTORY, PEOPLE, STAFF].forEach((list) => { const i = list.findIndex((p) => p.id === id); if (i >= 0) list[i] = next(list[i]); });
};

/* Pathway applicability (v4): vertical → department come from the signed-in user's profile
   (here: the shop picked in the top bar); area of training and unique group are chosen per pathway. */
export const VERTICALS = ["Production", "QA"] as const;
export type Vertical = (typeof VERTICALS)[number];
export const AREAS = ["Functional", "Safety", "Quality", "5S"];
export const UNIQUE_GROUPS = ["Group 1", "Group 2", "Group 3", "Group 4", "Group 5"];
export const STATION_TYPES = [{ id: "op", name: "Operator" }, { id: "insp", name: "Inspector" }, { id: "drv", name: "Driver" }];

/* Stations with their WIS steps (used for OJT checklists and WIS-based suggestions). */
export type WisKind = "safety" | "quality" | "torque" | "normal";
export type WisStep = { text: string; kind: WisKind };
export type Station = { code: string; name: string; group: string; line: string; area: string; wisRev: number; wis: WisStep[]; changed?: number[];
  /** Maru A / AR mark of the station: the trainee must pass the Maru test before they sit here. */
  maru?: "" | "A" | "A/AR"; /** 4M / special checkpoint from the area master. */ fourM?: string };
const st = (code: string, name: string, line: string, area: string, wisRev: number, wis: [string, WisKind][], group = "Assembly", changed?: number[]): Station => ({
  code, name, group, line, area, wisRev, wis: wis.map(([text, kind]) => ({ text, kind })), changed,
});
/* Real stations of the Chassis line, read from the area master (D:/Skillsense/templates). Matched by CODE.
   The files carry no work instruction, so each station gets a standard four-step WIS; the 4M / special checkpoint
   is added as a step only when it says more than the station description. */
const wisFor = (s: StationRow): [string, WisKind][] => {
  const four = fourMStep(s);
  return [[`Check the parts and tools for: ${s.name}`, "quality"], [`${s.name}, in the standard sequence`, "normal"], ["Keep hands clear of moving parts and wear the PPE", "safety"], ...(four ? [[`4M check: ${four}`, "quality"] as [string, WisKind]] : []), ["Confirm quality and mark OK on the station check sheet", "quality"]];
};
const FILE_STATIONS: Station[] = STATION_FILES.stations.map((s, i) => ({ ...st(s.code, s.name, s.line, s.area, i === 0 ? 4 : 1, wisFor(s), "Assembly", i === 0 ? [2, 4] : undefined), maru: s.maru, fourM: s.fourM }));
export const STATIONS: Station[] = !__LOCAL_DATA__ ? [] : [
  ...FILE_STATIONS,
  st("W-07", "Robot cell loading", "Line W1", "Underbody", 1, [["Confirm light curtain is active", "safety"], ["Load panels in sequence", "normal"], ["Check clamps closed before cycle start", "quality"]], "Weld"),
  st("W-09", "Manual spot weld", "Line W1", "Side body", 2, [["Wear welding gloves and face shield", "safety"], ["Dress electrode tips", "normal"], ["Do a chisel test every 50 parts", "quality"]], "Weld"),
];

/* Employee categories. Each shop has one pathway per category. */
export type Category = { id: string; name: string; note: string; headcount: number; color: string };
export const CATEGORIES: Category[] = !__LOCAL_DATA__ ? [] : [
  { id: "FTE", name: "FTE", note: "Full-time employees", headcount: 1248, color: "#2563eb" },
  { id: "RA", name: "Regular Associate", note: "Shop-floor associates", headcount: 3906, color: "#0d9488" },
  { id: "SUP", name: "Supervisor", note: "Line and shift leads", headcount: 312, color: "#c2410c" },
  { id: "GET", name: "Graduate Engineer Trainee", note: "Engineers in their first year", headcount: 86, color: "#7c3aed" },
  { id: "DET", name: "Diploma Engineer Trainee", note: "Diploma holders in training", headcount: 140, color: "#0891b2" },
  { id: "APP", name: "Apprentice", note: "Apprenticeship Act trainees", headcount: 420, color: "#65a30d" },
  { id: "CW", name: "Contract Worker", note: "Workers through contractors", headcount: 980, color: "#b45309" },
];
/** Colours offered to new categories. */
export const CATEGORY_COLORS = ["#7c3aed", "#db2777", "#0891b2", "#65a30d", "#b45309", "#4f46e5"];
export const catInitials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase();

/* Levels, badges and certificates awarded on passing. */
export type Outcome = { id: string; name: string; kind: "Level" | "Badge" | "Certificate"; order: number; validityMonths: number };
export const OUTCOMES: Outcome[] = !__LOCAL_DATA__ ? [] : [
  { id: "msta", name: "MSTA certificate", kind: "Certificate", order: 0, validityMonths: 0 },
  { id: "done", name: "Completion certificate", kind: "Certificate", order: 0, validityMonths: 0 },
  { id: "l1", name: "L1", kind: "Level", order: 1, validityMonths: 12 },
  { id: "l2", name: "L2", kind: "Level", order: 2, validityMonths: 12 },
  { id: "l3", name: "L3", kind: "Level", order: 3, validityMonths: 12 },
  { id: "l4", name: "L4", kind: "Level", order: 4, validityMonths: 12 },
  { id: "lb", name: "L badge", kind: "Badge", order: 10, validityMonths: 12 },
  { id: "bd", name: "Blue D badge", kind: "Badge", order: 11, validityMonths: 12 },
  { id: "rd", name: "Red D badge", kind: "Badge", order: 12, validityMonths: 12 },
];

/* Events that start a stage or send someone back to it. */
export type TriggerSource = "HR" | "MES" | "Deployment master" | "WIS" | "Quality" | "Attendance" | "Schedule" | "Manual";
export type Trigger = { id: string; name: string; source: TriggerSource };
export const TRIGGERS: Trigger[] = !__LOCAL_DATA__ ? [] : [
  { id: "join", name: "Joined MSIL", source: "HR" },
  { id: "shop", name: "Allocated to shop", source: "HR" },
  { id: "area", name: "Allocated to area / line", source: "MES" },
  { id: "station", name: "Allocated to station", source: "Deployment master" },
  { id: "wis", name: "WIS revision", source: "WIS" },
  { id: "4m", name: "4M change", source: "MES" },
  { id: "defect", name: "Quality defect by person", source: "Quality" },
  { id: "absent", name: "Absent more than 30 days", source: "Attendance" },
  { id: "expiry", name: "Validity expiring", source: "Schedule" },
];

/* What a role may do. Paper types map to the owners the plant uses today. */
export type Cap = "trainings" | "sections" | "pathway" | "scope" | "paper.classroom" | "paper.ojt" | "paper.l4" | "paper.wis" | "paper.refresher" | "paper.msta" | "workflows" | "masters" | "people";
export const CAPS: { id: Cap; label: string; group: string }[] = [
  { id: "trainings", label: "Trainings", group: "Configure" },
  { id: "sections", label: "List sections (stages)", group: "Configure" },
  { id: "pathway", label: "Pathways", group: "Configure" },
  { id: "scope", label: "Change pathway scope (admin)", group: "Configure" },
  { id: "workflows", label: "Workflows", group: "Configure" },
  { id: "masters", label: "Masters", group: "Configure" },
  { id: "paper.classroom", label: "Classroom papers", group: "Papers" },
  { id: "paper.ojt", label: "OJT L1–L3 papers", group: "Papers" },
  { id: "paper.l4", label: "L4 papers", group: "Papers" },
  { id: "paper.wis", label: "WIS papers", group: "Papers" },
  { id: "paper.refresher", label: "Refresher papers", group: "Papers" },
  { id: "paper.msta", label: "MSTA scores", group: "Papers" },
  { id: "people", label: "People & batches", group: "Training" },
];
export const PERMISSIONS: Record<string, Cap[]> = !__LOCAL_DATA__ ? {} : {
  central: CAPS.map((c) => c.id),
  pctl: ["trainings", "sections", "pathway", "scope", "workflows", "masters", "people"],
  vic: ["trainings", "pathway", "paper.classroom"],
  sadmin: ["trainings", "sections", "pathway", "scope", "workflows", "paper.ojt", "people"],
  ct: ["paper.classroom"],
  cc: ["paper.refresher", "people"],
  qic: ["paper.l4"],
  sup: ["paper.wis", "people"],
  lic: ["paper.wis", "people"],
  hr: ["paper.msta", "people"],
  tm: ["workflows"],
  mgr: [],
};

export const FORMATS = ["Classroom", "E-learning", "On the floor", "Practical", "Drill", "Workshop"] as const;
export type Format = (typeof FORMATS)[number];
export const SKILLS = ["Tightening", "Torquing", "5S", "Safety", "Attitude", "Quality", "Others"] as const;
export type Skill = (typeof SKILLS)[number];
export const LANGS = ["Hinglish", "English", "Hindi", "Gujarati"] as const;
export type Lang = (typeof LANGS)[number];
/** Paper language by plant location. All plants (Manesar, Gurgaon, Kharkhoda) are in Haryana, so Hinglish. */
export const defaultLang = (_s: Shop): Lang => "Hinglish";
