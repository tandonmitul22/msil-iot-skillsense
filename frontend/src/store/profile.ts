import { create } from "zustand";
import { shopById } from "@/data/org";
import type { Employee } from "./people";
import { isApi } from "@/api/mode";
import { remotePhotos } from "@/api/slices/profile";
import type { EmployeeDetails } from "@/api/schema";

/* Digital profile details that come from HR (personal, education, MSIL history). In the prototype they are
   made up from the employee ID so they look the same on every load. Photos can be uploaded (kept in memory). */

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
const pick = <T,>(seed: string, list: readonly T[]) => list[Math.floor(hash(seed) * list.length) % list.length];
const addYears = (iso: string, y: number) => { const d = new Date(iso); d.setFullYear(d.getFullYear() + y); return d.toISOString().slice(0, 10); };
const addMonths = (iso: string, m: number) => { const d = new Date(iso); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };

export type Education = { level: string; subject: string; place: string; year: number | null; score: string };
export type HistoryItem = { date: string; kind: "join" | "move" | "role" | "cert" | "award" | "level"; title: string; place?: string };
export type ProfileDetails = {
  dob: string; age: number; gender: "Male" | "Female" | ""; blood: string; mobile: string; emergency: string; home: string; languages: string[];
  designation: string; supervisor: string; supervisorEmpNo: string; line: string; station: string; contract: string; skillLevel: string;
  attendance: number | null; kaizens: number | null; safetyDays: number | null;
  education: Education[]; history: HistoryItem[];
};

const FEMALE = ["Lalita", "Pooja", "Neha", "Kavita", "Sunita", "Rekha", "Asha", "Kiran"];
const CITIES = ["Gurugram, Haryana", "Rohtak, Haryana", "Rewari, Haryana", "Jhajjar, Haryana", "Alwar, Rajasthan", "Mathura, Uttar Pradesh", "Sonipat, Haryana", "Bhiwani, Haryana"];
const TRADES = ["Fitter", "Electrician", "Mechanic Motor Vehicle", "Machinist", "Turner", "Welder"];
const ITIS = ["Govt. ITI Gurugram", "Govt. ITI Rohtak", "Govt. ITI Rewari", "Maruti Suzuki ITI Manesar", "Govt. ITI Alwar"];
const SCHOOLS = ["Govt. Sr. Sec. School", "Haryana Board", "CBSE", "Rajasthan Board"];
const SUPS = ["Suresh Pal", "Rekha Nair", "Vikram Yadav", "Anita Sharma"];
const LINES = ["Line 1 · Trim", "Line 2 · Chassis", "Line 1 · Final", "Line 2 · Door"];
const STATIONS = ["24R Right front flexible hose fitment", "24RA Break pipe S/A", "24L Left front flexible hose fitment", "25R Right rear socker fitment"];

/** `levels`: the person's level 3 / 4 events (from Stations). With events the made-up level lines are left out; without them the demo history stays. */
type LevelEvent = { at: string; code: string; to: number; source?: string };
const levelLine = (l: LevelEvent): HistoryItem => ({ date: l.at.slice(0, 10), kind: "level", title: l.to ? `Skill level L${l.to} at station ${l.code}${l.source === "manual" ? " (changed by hand)" : ""}` : `Skill level removed at station ${l.code}` });
/** HR details of a person. Local mode makes them up from the employee ID (demo). The api build shows what the server
    records: the HR fields of GET .../employees/{id}/profile (`hr`, null until it answers), the joining date and the
    level events. Empty text or null = not recorded. */
export const profileOf = (e: Employee, levels: LevelEvent[] = [], hr: EmployeeDetails | null = null): ProfileDetails => (__LOCAL_DATA__ ? madeUpProfile(e, levels) : recordedProfile(e, levels, hr ?? {}));
const ageOf = (dob: string) => {
  const b = new Date(dob), n = new Date();
  return n.getFullYear() - b.getFullYear() - (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate()) ? 1 : 0);
};
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/** education: a list of {level, subject, place, year, score}, or plain text (shown as one line). */
const educationOf = (v: EmployeeDetails["education"]): Education[] =>
  typeof v === "string" ? (v.trim() ? [{ level: v.trim(), subject: "", place: "", year: null, score: "" }] : [])
    : (v ?? []).map((x) => ({ level: str(x.level), subject: str(x.subject), place: str(x.place), year: Number(x.year) || null, score: str(x.score) })).filter((x) => x.level || x.subject || x.place);
const recordedProfile = (e: Employee, levels: LevelEvent[], d: EmployeeDetails): ProfileDetails => ({
  dob: d.dob ?? "", age: d.dob ? ageOf(d.dob) : 0, gender: d.gender ?? "", blood: d.blood_group ?? "", mobile: d.mobile ?? "",
  emergency: d.emergency_contact ?? "", home: d.home_address ?? "", languages: d.languages ?? [],
  designation: d.designation ?? "", supervisor: d.supervisor_name ?? "", supervisorEmpNo: d.supervisor_emp_no ?? "", line: d.line ?? "",
  station: d.station_text ?? "", contract: d.contract ?? "", skillLevel: d.skill_level_text ?? "",
  attendance: d.attendance_pct ?? null, kaizens: d.kaizens ?? null, safetyDays: d.safety_days ?? null, education: educationOf(d.education),
  history: [{ date: e.joined.slice(0, 10), kind: "join" as const, title: "Joined", place: shopById(e.shopId)?.name }, ...levels.map(levelLine)].sort((a, b) => b.date.localeCompare(a.date)),
});
const madeUpProfile = (e: Employee, levels: LevelEvent[]): ProfileDetails => {
  const k = e.empId;
  const first = e.name.split(" ")[0];
  const sup = e.categoryId === "SUP";
  const age = sup ? 30 + Math.floor(hash(k + "a") * 14) : 19 + Math.floor(hash(k + "a") * 9);
  const dob = `${new Date().getFullYear() - age}-${String(1 + Math.floor(hash(k + "m") * 12)).padStart(2, "0")}-${String(1 + Math.floor(hash(k + "d") * 27)).padStart(2, "0")}`;
  const joined = e.joined.slice(0, 10);
  const passY = new Date(joined).getFullYear() - 1 - Math.floor(hash(k + "y") * 2);
  const trade = pick(k + "t", TRADES);
  const education: Education[] = [
    { level: "10th", subject: "Secondary", place: pick(k + "s", SCHOOLS), year: passY - (sup ? 6 : 3), score: `${62 + Math.floor(hash(k + "p1") * 30)}%` },
    sup ? { level: "Diploma", subject: "Mechanical Engineering", place: "Govt. Polytechnic Manesar", year: passY - 1, score: `${68 + Math.floor(hash(k + "p2") * 22)}%` }
      : { level: "ITI", subject: trade, place: pick(k + "i", ITIS), year: passY, score: `${65 + Math.floor(hash(k + "p2") * 28)}%` },
  ];
  if (sup || hash(k + "12") > 0.45) education.splice(1, 0, { level: "12th", subject: pick(k + "st", ["Science", "Arts", "Commerce"]), place: pick(k + "s2", SCHOOLS), year: passY - (sup ? 4 : 1), score: `${58 + Math.floor(hash(k + "p3") * 32)}%` });

  const shop = shopById(e.shopId);
  const years = Math.floor((Date.now() - new Date(joined).getTime()) / (365 * 86_400_000));
  const history: HistoryItem[] = [{ date: joined, kind: "join", title: sup ? "Joined MSIL as Supervisor" : e.categoryId === "RA" ? "Joined MSIL as Regular Associate" : "Joined MSIL as Fixed-term Employee", place: `${shop.name} · Manesar` }];
  if (years >= 1) {
    history.push({ date: addMonths(joined, 1), kind: "cert", title: "MSTA Common Training certificate" });
    history.push({ date: addMonths(joined, 3), kind: "level", title: "Skill level L2 at the station" });
    history.push({ date: addMonths(joined, 7), kind: "level", title: "Skill level L3: works alone at the station" });
    if (hash(k + "mv") > 0.4) history.push({ date: addMonths(joined, 9), kind: "move", title: `Moved to ${pick(k + "l", LINES)}`, place: shop.name });
    if (hash(k + "aw") > 0.5) history.push({ date: addMonths(joined, 10), kind: "award", title: pick(k + "awt", ["Best Kaizen of the month", "Zero-defect award", "Safety star of the quarter"]) });
  }
  if (years >= 2) history.push({ date: addYears(joined, 2), kind: "role", title: sup ? "Shift in-charge, Shift B" : "Confirmed as Regular Associate" });
  if (levels.length) {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].kind === "level") history.splice(i, 1);
    levels.forEach((l) => history.push(levelLine(l)));
  }
  return {
    dob, age, gender: FEMALE.includes(first) ? "Female" : "Male", blood: pick(k + "b", ["B+", "O+", "A+", "AB+", "O−", "B−"]),
    mobile: `+91 9${String(Math.floor(hash(k + "ph") * 1e9)).padStart(9, "0")}`, emergency: `${pick(k + "rel", ["Father", "Mother", "Spouse", "Brother"])} · +91 8${String(Math.floor(hash(k + "eph") * 1e9)).padStart(9, "0")}`,
    home: pick(k + "c", CITIES), languages: hash(k + "lg") > 0.5 ? ["Hindi", "English"] : ["Hindi", "Haryanvi", "English"],
    designation: sup ? "Supervisor" : "Associate", supervisorEmpNo: "", supervisor: sup ? "Ravi Singh (Shop head)" : pick(k + "sup", SUPS), line: pick(k + "ln", LINES), station: pick(k + "sta", STATIONS),
    contract: e.categoryId === "FTE" ? `Fixed-term till ${addYears(joined, 2).slice(0, 7)}` : "Permanent",
    skillLevel: years >= 1 ? (sup ? "L4" : "L3") : e.categoryId === "FTE" || e.categoryId === "RA" ? "L1" : "L2",
    attendance: 88 + Math.floor(hash(k + "att") * 12), kaizens: years >= 1 ? Math.floor(hash(k + "kz") * 9) : 0, safetyDays: 30 + Math.floor(hash(k + "sd") * 400),
    education, history: history.sort((a, b) => b.date.localeCompare(a.date)),
  };
};

/** Photos uploaded in the prototype (object URLs), by employee id. */
export const usePhotos = create<{ photos: Record<string, string>; set: (id: string, url: string) => void }>((set) => ({
  photos: {},
  set: (id, url) => { set((s) => ({ photos: { ...s.photos, [id]: url } })); if (isApi()) remotePhotos.set(id, url); },
}));
