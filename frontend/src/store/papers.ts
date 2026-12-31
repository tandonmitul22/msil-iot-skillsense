import { useMemo } from "react";
import { create } from "zustand";
import { SHOPS, peopleForRole, shopById, type Cap } from "@/data/org";
import { hoursAgo, uid } from "@/lib/util";
import type { Tone } from "@/ui";
import { getMe, logActivity } from "./core";
import { isOpenRequest, mergeChains, registerApprovalHandler, useApprovals, type Part, type StepDef } from "./approvals";
import { stepsFromWis } from "./ai";
import { MARU_QUESTIONS } from "@/data/stationFiles";
import { useAssessments, type Assessment } from "./assessments";
import { blankPaper, blankQuestion, checklistIssues, copyPaper, newGroup, paperDiff, paperIssues, type PaperDoc, type Question } from "./content";
import { categoryById, holders, stationByCode, useMasters, useMyCaps } from "./masters";
import { needsPaper, newItem, registerPaperHook, scopeFor, seedRaRequest, usePathways, viewItems, type PathwayItem, type Scope } from "./pathways";
import { isOjt, paperSteps, paperLang, paperTypeOf, refresherTrainingOf, trainingById, useTrainings, type Rules, type Training } from "./trainings";
import { discardDraft, docState, editDoc, markApproved, markSentBack, markSubmitted, markWithdrawn, newDoc, restoreDraft, stateBadge, type Versioned } from "./versioned";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadPapers, remotePapers } from "@/api/slices/papers";

/* ---------- Question papers ----------
   One paper per training in a shop, shared by every category whose pathway has the training (a
   training that needs a different paper is a different training, e.g. "Classroom Training · Supervisor").
   Plus one checklist per station for OJT and a separate refresher paper when the training asks for one.
   `pathwayKey` in a paper key holds the shop id (kept under that name for older call sites). */

export type Variant = "first" | "refresher";
export type PaperRef = { pathwayKey: string; trainingCode: string; station?: string; variant: Variant };
export const paperKey = (r: PaperRef) => `${r.pathwayKey}#${r.trainingCode}#${r.station ?? ""}#${r.variant}`;
export const parsePaperKey = (key: string): PaperRef => { const [pathwayKey, trainingCode, station, variant] = key.split("#"); return { pathwayKey, trainingCode, station: station || undefined, variant: (variant as Variant) || "first" }; };
export const shopOfKey = (k: string) => (k.includes("|") ? k.split("|")[5] : k);
/** Approval steps for papers: each paper's training's own content workflow (each role once). */
export const paperChain = (keys: string[]): StepDef[] | null => {
  const steps = mergeChains(...keys.map((k) => { const r = parsePaperKey(k); const t = trainingById(`${shopOfKey(r.pathwayKey)}:${r.trainingCode}`); return t ? paperSteps(t) : null; }));
  // No test template (or one with no approval steps) = the paper goes live at once.
  return steps === null || !steps.length ? null : steps;
};
export const ownerCap = (t: Training, v: Variant): Cap => (v === "refresher" || t.refresherFor ? "paper.refresher" : paperTypeOf(t.paperType).cap);
export const ownerLabel = (t: Training, v: Variant) => (v === "refresher" || t.refresherFor ? "Classroom coordinator" : paperTypeOf(t.paperType).owner);
/** The people in the shop who write this training's paper (their role holds its paper type). */
export const paperOwnersOf = (t: Training, shopId: string) => [...new Map(holders(ownerCap(t, "first")).flatMap((r) => peopleForRole(r.id, shopId)).map((p) => [p.id, p])).values()];

/* ---------- Seed ---------- */
const q = (p: Partial<Question> & Pick<Question, "type" | "text">): Question => ({ ...blankQuestion(p.type, p.lang ?? "Hinglish"), opText: p.lang === "English" ? "" : p.text, ...p, id: uid("q") });
const WHEEL = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140"><rect width="200" height="140" fill="#f2f4f9"/><circle cx="100" cy="70" r="52" fill="none" stroke="#16213d" stroke-width="4"/><circle cx="100" cy="70" r="12" fill="#16213d"/>' + [0, 1, 2, 3, 4].map((k) => { const a = ((k * 72 - 90) * Math.PI) / 180; const x = 100 + 32 * Math.cos(a); const y = 70 + 32 * Math.sin(a); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="#f5b301" stroke="#16213d" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10" text-anchor="middle" font-family="sans-serif">${[1, 3, 5, 2, 4][k]}</text>`; }).join("") + "</svg>")}`;
const classroomQs = (core?: string, extra?: string): Question[] => [
  q({ type: "subjective", text: "Torque wrench use karne se pehle calibration sticker kyun check karte hain?", key: "Calibration valid hone par hi tool sahi torque deta hai. Expired sticker wala tool use nahi karna.", voice: true, marks: 5, mandatory: true, skill: "Torquing", subtopic: "Torquing", group: core }),
  q({ type: "single", lang: "English", text: "What is the specified torque for the wheel hub nut on the M-line?", opText: "M-line par wheel hub nut ka specified torque kitna hai?", options: ["90 Nm", "110 Nm", "130 Nm", "150 Nm"], correct: [1], marks: 5, mandatory: true, skill: "Torquing", subtopic: "Torquing", group: core }),
  q({ type: "single", text: "Wheel nuts kis pattern mein torque kiye jaate hain?", options: ["Ek ek karke", "Star pattern", "Kisi bhi order", "Do ek saath"], correct: [1], skill: "Torquing", subtopic: "Torquing", group: core }),
  q({ type: "okng", text: "Tightening ke baad DC tool red light dikhata hai. Kya joint aage bhej sakte hain?", okng: "NG", key: "Red light = NG. Dobara tighten karein aur team leader ko batayein.", skill: "Torquing", subtopic: "Torquing", group: core }),
  q({ type: "single", text: "Clamp kab band karte hain?", options: ["Part seat hone se pehle", "Part poora seat hone ke baad", "Cycle ke beech", "Kabhi bhi"], correct: [1], skill: "Tightening", subtopic: "Clamping", group: core }),
  q({ type: "okng", text: "Part tilt hai aur clamp band kar diya. Kya yeh OK hai?", okng: "NG", key: "Part flat seat hona chahiye.", mandatory: true, skill: "Quality", subtopic: "Clamping", group: core }),
  q({ type: "subjective", input: "Image", image: WHEEL, text: "Photo mein dikhaye gaye bolt tightening sequence mein kya galti hai?", key: "Sequence star pattern mein hona chahiye: 1-3-5-2-4.", marks: 5, skill: "Tightening", subtopic: "Safety for torquing", group: extra }),
  q({ type: "okng", text: "Maru A mark torque check se pehle laga diya. Kya yeh OK hai?", okng: "NG", key: "Maru A mark sirf OK torque ke baad.", skill: "Quality", subtopic: "Maru A checks", group: extra }),
  q({ type: "single", text: "Maru A paint mark kab lagaya jaata hai?", options: ["Tightening se pehle", "OK torque check ke baad", "Shift ke end mein", "Sirf reject part par"], correct: [1], skill: "Quality", subtopic: "Maru A checks", group: extra }),
  q({ type: "single", text: "Wheel torquing station par kaunsa PPE zaroori hai?", options: ["Sirf gloves", "Safety shoes, gloves aur glasses", "Sirf cap", "Koi nahi"], correct: [1], skill: "Safety", subtopic: "Safety for torquing", group: extra }),
];
const withGroups = (pass = 55): PaperDoc => {
  const core = newGroup("Core", 80, 60);
  const extra = newGroup("Extra", 20, 70);
  return { ...blankPaper("Hinglish", "Written", pass), groups: [core, extra], questions: classroomQs(core.id, extra.id) };
};
/** More Classroom Training questions, so its paper is a question bank (28 questions, 14 asked per test). */
const bankExtras = (core?: string, extra?: string): Question[] => {
  const s = (subtopic: string, group: string | undefined, skill: Question["skill"], text: string, options: string[], right: number) => q({ type: "single", text, options, correct: [right], skill, subtopic, group });
  const o = (subtopic: string, group: string | undefined, skill: Question["skill"], text: string, okng: "OK" | "NG", key: string) => q({ type: "okng", text, okng, key, skill, subtopic, group });
  return [
    s("Torquing", core, "Torquing", "DC tool green light ka matlab kya hai?", ["Torque OK", "Tool kharab", "Battery low", "Kuch nahi"], 0),
    s("Torquing", core, "Torquing", "Torque kam lagne par kya karte hain?", ["Aage bhej dete hain", "Dobara tighten karke check", "Chhod dete hain", "Paint laga dete hain"], 1),
    o("Torquing", core, "Torquing", "Calibration sticker expire ho gaya, phir bhi tool use kar rahe hain. Kya yeh OK hai?", "NG", "Expired tool use nahi karna."),
    s("Torquing", core, "Torquing", "Nut ko haath se pehle kitna lagate hain?", ["Bilkul nahi", "2-3 thread tak", "Poora tight", "Aadha"], 1),
    o("Torquing", core, "Torquing", "Bolt cross-thread ho gaya aur tool ne OK diya. Kya yeh OK hai?", "NG", "Cross-thread = NG, team leader ko batayein."),
    s("Torquing", core, "Torquing", "Torque value kahan likhi hoti hai?", ["WIS sheet par", "Kahin nahi", "Gate par", "Canteen mein"], 0),
    s("Clamping", core, "Tightening", "Clamp kholne se pehle kya check karte hain?", ["Kuch nahi", "Cycle poora hua ya nahi", "Lunch time", "Paint"], 1),
    o("Clamping", core, "Quality", "Clamp ke beech mein glove phans gaya. Kya kaam chalu rakhein?", "NG", "Machine roko, glove nikalo."),
    s("Clamping", core, "Tightening", "Part seat sahi hai, yeh kaise pata chalta hai?", ["Sensor / locator se", "Andaaze se", "Awaaz se", "Pata nahi chalta"], 0),
    o("Clamping", core, "Quality", "Locator par chip pada hai aur part laga diya. Kya yeh OK hai?", "NG", "Locator saaf karke part lagayein."),
    s("Clamping", core, "Tightening", "Clamp pressure kam ho to kya karein?", ["Ignore karein", "Maintenance ko batayein", "Zyada zor se dabayein", "Chhutti le lein"], 1),
    s("Safety for torquing", extra, "Safety", "Torque gun chalate waqt haath kahan rakhte hain?", ["Socket ke paas", "Handle par, socket se door", "Kahin bhi", "Part ke neeche"], 1),
    o("Safety for torquing", extra, "Safety", "Loose kapde pehen kar torque gun chala rahe hain. Kya yeh OK hai?", "NG", "Loose kapde ghoomne wale tool mein phans sakte hain."),
    s("Safety for torquing", extra, "Safety", "Air hose leak ho to kya karein?", ["Chalate rahein", "Band karke report karein", "Tape laga dein", "Kuch nahi"], 1),
    s("Safety for torquing", extra, "Safety", "Reaction arm ka kaam kya hai?", ["Sajawat", "Haath ko jhatke se bachana", "Speed badhana", "Kuch nahi"], 1),
    o("Maru A checks", extra, "Quality", "Maru A mark adha laga hai. Kya yeh OK hai?", "NG", "Mark poora aur saaf hona chahiye."),
    s("Maru A checks", extra, "Quality", "Maru A mark kis rang ka hota hai?", ["Shop standard rang", "Koi bhi rang", "Sirf kaala", "Mark nahi lagta"], 0),
    s("Maru A checks", extra, "Quality", "Maru A mark na ho to agla station kya karega?", ["Aage bhej dega", "Part rok kar check karega", "Mark khud laga dega", "Kuch nahi"], 1),
  ];
};
const plain = (qs: Question[], pass = 70): PaperDoc => ({ ...blankPaper("Hinglish", "Written", pass), questions: qs });
const SAFETY_QS = () => [
  q({ type: "single", text: "Aag dikhne par pehla kadam kya hai?", options: ["Bhaag jaana", "Alarm bajana", "Paani daalna", "Kaam chalu rakhna"], correct: [1], mandatory: true, skill: "Safety", subtopic: "Fire safety & extinguishers" }),
  q({ type: "single", text: "Wheel torquing station par kaunsa PPE zaroori hai?", options: ["Sirf gloves", "Safety shoes, gloves aur glasses", "Sirf cap", "Koi nahi"], correct: [1], skill: "Safety", subtopic: "PPE usage" }),
  q({ type: "okng", text: "Emergency exit ke saamne material rakha hai. Kya yeh OK hai?", okng: "NG", key: "Exit hamesha khaali.", skill: "Safety", subtopic: "Emergency exits & assembly points" }),
];
const ENT_QS = (name: string, subs: string[] = []) => [
  q({ type: "single", text: `${name} ka main uddeshya kya hai?`, options: ["Surakshit aur sahi kaam", "Production badhana", "Chutti lena", "Kuch nahi"], correct: [0], skill: "Safety", subtopic: subs[0] }),
  q({ type: "okng", text: "Unsafe condition dikhne par team leader ko batana. Kya yeh sahi hai?", okng: "OK", key: "Hamesha report karein.", skill: "Attitude", subtopic: subs[1] ?? subs[0] }),
  ...subs.slice(2).map((s) => q({ type: "okng", text: `${s}: niyam ka paalan zaroori hai. Kya yeh sahi hai?`, okng: "OK", key: "Haan, hamesha.", skill: "Safety", subtopic: s })),
];
const LINE_QS = () => [
  q({ type: "single", text: "Andon cord kab kheenchna chahiye?", options: ["Sirf break par", "Kisi bhi abnormality par", "Kabhi nahi", "Supervisor ke kehne par"], correct: [1], skill: "Quality", subtopic: "Andon & stop points", mandatory: true }),
  q({ type: "subjective", text: "Apni line ke do stop points batayein.", key: "Line layout ke hisaab se stop points.", marks: 5, skill: "Others", subtopic: "Line layout" }),
];
const checklist = (code: string, rev?: number): PaperDoc => {
  const st = stationByCode(code)!;
  return { ...blankPaper("Hinglish", "Trainer", 80), checklist: { station: code, wisRev: rev ?? st.wisRev, steps: stepsFromWis(st) } };
};
const older = (p: PaperDoc): PaperDoc => ({ ...p, questions: p.questions.slice(0, -1) });
const docs: Record<string, Versioned<PaperDoc>> = {};
const live = (pk: string, code: string, p: PaperDoc, v = 1, by = "Ravi Singh", station?: string, variant: Variant = "first") => {
  const notes = ["Questions updated", "Groups and pass marks set", "First release"].slice(3 - v);
  docs[paperKey({ pathwayKey: pk, trainingCode: code, station, variant })] = newDoc(p, v, notes.map((note, i) => ({ at: hoursAgo(24 * (10 + i * 30)), by, note })), older);
};
// Assembly Shop 1 (one paper per training, for every category): Classroom Training with Core / Extra groups (6 : 4 questions, 80 : 20 weight).
// Demo papers: local mode only (the api build drops them; papers come from the server).
const AS1 = __LOCAL_DATA__ ? "PA-AS1" : "";
const raKey = __LOCAL_DATA__ ? paperKey({ pathwayKey: AS1, trainingCode: "TR-063", variant: "first" }) : "";
if (__LOCAL_DATA__) {
// Classroom Training is a question bank: 28 questions, each trainee gets 14 at random (5 · 4 · 3 · 2 by sub-topic).
live(AS1, "TR-022", (() => { const p = withGroups(); return { ...p, questions: [...p.questions, ...bankExtras(p.groups[0].id, p.groups[1].id)], draw: { on: true, perTopic: { Torquing: 5, Clamping: 4, "Safety for torquing": 3, "Maru A checks": 2 } } }; })(), 2);
live(AS1, "TR-014", plain(SAFETY_QS()));
live(AS1, "AS1-02", plain(LINE_QS()), 1, "Anil Kumar");
live(AS1, "ENT-01", plain(ENT_QS("Basic Safety", ["PPE usage", "Fire safety", "Emergency exits"]), 75), 2, "Corporate L&D");
live(AS1, "ENT-02", plain(ENT_QS("Code of Conduct"), 80), 1, "Corporate L&D");
// One OJT checklist per real station (from the area master). 24R's WIS is at Rev 4 now; its old checklists are Rev 3.
["24RA", "24RB", "24L", "24C", "25R", "25RB"].forEach((c) => live(AS1, "TR-031", checklist(c), 1, "Anil Kumar", c));
live(AS1, "TR-031", checklist("24R", 3), 1, "Anil Kumar", "24R");
live(AS1, "AS1-11", checklist("25R"), 1, "Anil Kumar", "25R");
live(AS1, "AS1-11", checklist("24R", 3), 1, "Anil Kumar", "24R");
docs[paperKey({ pathwayKey: AS1, trainingCode: "AS1-12", station: "24R", variant: "first" })] = { ...newDoc<PaperDoc>(null), draft: checklist("24R") };
// Maru A / AR operator test: the 20 questions of the classroom file (control AS1-TE-022), in Hindi.
live(AS1, "AS1-TE-022", { ...blankPaper("Hindi", "Written", 80), questions: MARU_QUESTIONS.map((m) => q({ type: "single", lang: "Hindi", text: m.t, options: m.o, correct: [m.c - 1], skill: "Quality", subtopic: "Maru A and AR checks", mandatory: true })) }, 1, "Ravi Singh");
const FIVE_S = () => [
  q({ type: "single", text: "Sort ka matlab kya hai?", options: ["Sab kuch rakh lena", "Zaroori aur gair-zaroori cheezein alag karna", "Safai karna", "Paint karna"], correct: [1], skill: "Quality", subtopic: "Sort & set in order", mandatory: true }),
  q({ type: "okng", text: "Tools apni marked jagah par nahi hain. Kya yeh OK hai?", okng: "NG", key: "Har tool ki fixed jagah.", skill: "Quality", subtopic: "Sort & set in order" }),
  q({ type: "single", text: "Shine mein kya aata hai?", options: ["Machine aur jagah ki safai aur check", "Sirf painting", "Overtime", "Kuch nahi"], correct: [0], skill: "Quality", subtopic: "Shine & standardise" }),
  q({ type: "okng", text: "Safai ka standard sheet line par laga hai. Kya yeh sahi hai?", okng: "OK", key: "Standard sabko dikhna chahiye.", skill: "Quality", subtopic: "Shine & standardise" }),
  q({ type: "subjective", text: "Apne area ka 5S audit kaise karenge, do steps batayein.", key: "Checklist se audit, score record, gaps par action.", marks: 5, skill: "Others", subtopic: "Sustain audits" }),
];
live(AS1, "TR-063", plain(FIVE_S(), 70), 1, "Ravi Singh");
// A regrouped 5S paper goes for approval with the RA pathway change (one request).
const raDraft: PaperDoc = (() => { const core = newGroup("Core", 70, 60), extra = newGroup("Extra", 30, 60); const base = docs[raKey].live!; return { ...base, groups: [core, extra], overallPass: 60, questions: base.questions.map((x, i) => ({ ...x, group: i < 3 ? core.id : extra.id })) }; })();
docs[raKey] = { ...docs[raKey], draft: raDraft };
// Other shops (for copies across shops).
live("PA-AS2", "TR-022", plain([q({ type: "single", text: "Wheel nuts kis pattern mein torque kiye jaate hain?", options: ["Ek ek karke", "Star pattern", "Kisi bhi order", "Do ek saath"], correct: [1], skill: "Torquing", subtopic: "Torquing" })]), 1, "Sanjay Kumar");
live("PB-AS1", "TR-022", withGroups(60), 1, "Kavita Rao");
live("PB-AS1", "TR-022", withGroups(60), 1, "Kavita Rao", undefined, "refresher"); // Assembly Shop 1 copies this for its Classroom refresher paper
// The demo's refresher trainings (trainings of their own) start with their own paper: a copy of the main training's.
Object.values(useTrainings.getState().docs).forEach((d) => {
  const t = d.live ?? d.draft;
  if (!t?.refresherFor) return;
  const m = trainingById(t.refresherFor);
  const shop = t.id.split(":")[0];
  const src = m && docs[paperKey({ pathwayKey: shop, trainingCode: m.code, variant: "first" })]?.live;
  if (src) live(shop, t.code, { ...structuredClone(src), copiedFrom: `${m.name} paper` }, 1, "Ravi Singh");
});
}
/** The assessment a paper key belongs to (assessment papers use the assessment code where a training code would be). */
export const assessmentOfKey = (key: string): Assessment | undefined => {
  const r = parsePaperKey(key);
  const d = useAssessments.getState().docs[`${shopOfKey(r.pathwayKey)}:${r.trainingCode}`];
  return d ? (d.draft ?? d.live) ?? undefined : undefined;
};
export const assessmentPaperKey = (a: { shopId: string; code: string }) => paperKey({ pathwayKey: a.shopId, trainingCode: a.code, variant: "first" });
// The demo assessment (AS-001) has a live question bank: two questions per sub-topic, each tagged with its sub-topic.
if (__LOCAL_DATA__) {
  const a = useAssessments.getState().docs[`${AS1}:AS-001`]?.live;
  if (a) live(AS1, a.code, plain(a.subtopics.flatMap((s) => [1, 2].map((n) => q({ type: "single", text: `${s.title}: question ${n}`, options: ["Option A", "Option B", "Option C", "Option D"], correct: [n - 1], subtopic: s.title, skill: "Others" }))), 60), 1, "Ravi Singh");
}
/* ---------- Store ---------- */
type State = {
  docs: Record<string, Versioned<PaperDoc>>;
  edit: (key: string, fn: (p: PaperDoc) => PaperDoc) => void;
  start: (key: string, from?: string) => void;
  discard: (key: string) => void;
  restore: (key: string, p: PaperDoc) => void;
  submit: (keys: string[], note: string) => void;
};
const EMPTY = newDoc<PaperDoc>(null);
const blankFor = (key: string): PaperDoc => {
  const r = parsePaperKey(key);
  const lang = paperLang(shopOfKey(r.pathwayKey));
  if (r.station) { const st = stationByCode(r.station); return { ...blankPaper(lang, "Trainer", 80), checklist: st ? { station: st.code, wisRev: st.wisRev, steps: [] } : null }; }
  const t = trainingById(`${shopOfKey(r.pathwayKey)}:${r.trainingCode}`);
  return blankPaper(lang, "Written", t?.rules.criterion.type === "Score" ? t.rules.criterion.score : 70);
};
export const paperLabel = (key: string) => {
  const r = parsePaperKey(key);
  const as = assessmentOfKey(key);
  if (as) return as.name || as.code;
  const t = trainingById(`${shopOfKey(r.pathwayKey)}:${r.trainingCode}`);
  return `${t?.name ?? r.trainingCode}${r.station ? ` · ${r.station}` : ""}${r.variant === "refresher" ? " · refresher" : ""}`;
};
export const paperBundle = (keys: string[]) => {
  const all = usePapers.getState().docs;
  const parts: Part[] = keys.map((k) => ({ kind: "paper", id: k, label: `Paper · ${paperLabel(k)}`, version: `v${all[k].version + 1}` }));
  const diff = keys.flatMap((k) => paperDiff(all[k].live, all[k].draft, `Paper · ${paperLabel(k)}`));
  return { parts, diff };
};
// Approved at once (no workflow): the papers are live already, so they are not marked "in review".
const markPapersSubmitted = (keys: string[], rid: string) => { if (isOpenRequest(rid)) usePapers.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(keys.map((k) => [k, markSubmitted(s.docs[k], rid)])) } })); };

export const usePapers = create<State>((set, get) => ({
  docs,
  edit: (key, fn) => set((s) => ({ docs: { ...s.docs, [key]: editDoc(s.docs[key] ?? EMPTY, fn, () => blankFor(key)) } })),
  start: (key, from) => {
    const src = from ? get().docs[from] : undefined;
    const p = src ? copyPaper((src.live ?? src.draft)!, paperLabel(from!)) : blankFor(key);
    if (src && !p.checklist && parsePaperKey(key).station) p.checklist = blankFor(key).checklist;
    set((s) => ({ docs: { ...s.docs, [key]: { ...(s.docs[key] ?? EMPTY), draft: p } } }));
    if (src) logActivity({ verb: "copied", what: `the ${paperLabel(from!)} paper to ${paperLabel(key)}`, to: `/papers/${encodeURIComponent(key)}` });
    if (isApi()) remotePapers.start(key, from, get().docs[key]?.draft ?? null);
  },
  discard: (key) => set((s) => { const d = s.docs[key]; if (!d.live) { const n = { ...s.docs }; delete n[key]; return { docs: n }; } return { docs: { ...s.docs, [key]: discardDraft(d) } }; }),
  restore: (key, p) => set((s) => ({ docs: { ...s.docs, [key]: restoreDraft(s.docs[key], p) } })),
  submit: (keys, note) => {
    const b = paperBundle(keys);
    const r = parsePaperKey(keys[0]);
    const rid = useApprovals.getState().submit({ kind: "paper", shopId: shopOfKey(r.pathwayKey), parts: b.parts, title: keys.length === 1 ? paperLabel(keys[0]) : `${keys.length} papers`, version: keys.length === 1 ? b.parts[0].version : `${keys.length} versions`, link: `/papers/${encodeURIComponent(keys[0])}`, diff: b.diff, note, steps: paperChain(keys) });
    markPapersSubmitted(keys, rid);
    if (isApi()) remotePapers.submit(keys, note);
  },
}));
/* api mode: edit, discard and restore keep the local code above and also send their endpoint. */
if (isApi()) {
  const local = usePapers.getState();
  const docOf = (key: string) => usePapers.getState().docs[key];
  usePapers.setState({
    edit: (key, fn) => { const before = docOf(key); local.edit(key, fn); const d = docOf(key); if (d && d !== before) remotePapers.edit(key, d.draft); },
    discard: (key) => { local.discard(key); remotePapers.discard(key); },
    restore: (key, p) => { const d = docOf(key); local.restore(key, p); remotePapers.restore(key, d, p); },
  });
  registerSlice("papers", async () => usePapers.setState(await loadPapers()));
}
export const usePaperDoc = (key: string) => usePapers((s) => s.docs[key]) ?? EMPTY;

registerApprovalHandler("paper", {
  onApproved: (ids, r) => usePapers.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markApproved(s.docs[k], getMe().name, r.note || "Paper updated", r.id)])) } })),
  onSentBack: (ids, _r, note) => usePapers.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markSentBack(s.docs[k], getMe().name, note)])) } })),
  onWithdrawn: (ids) => usePapers.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markWithdrawn(s.docs[k])])) } })),
});
registerPaperHook({
  chain: paperChain,
  // A pathway sends along the drafts of the papers of its trainings.
  draftsFor: (pk) => { const pd = usePathways.getState().docs[pk]; const doc = pd?.draft ?? pd?.live; if (!doc) return []; const codes = new Set(viewItems(doc).map((i) => i.training.code)); return Object.entries(usePapers.getState().docs).filter(([k, d]) => { const r = parsePaperKey(k); return shopOfKey(r.pathwayKey) === doc.scope.shopId && codes.has(r.trainingCode) && d.draft && !d.requestId; }).map(([k]) => k); },
  bundle: paperBundle,
  markSubmitted: markPapersSubmitted,
});
// The RA pathway change and its grouped Classroom paper wait for approval as ONE request.
if (__LOCAL_DATA__) {
  const b = paperBundle([raKey]);
  const rid = seedRaRequest(b.parts, b.diff);
  docs[raKey] = markSubmitted(docs[raKey], rid);
  usePapers.setState((s) => ({ docs: { ...s.docs, [raKey]: docs[raKey] } }));
}

/* ---------- Work list ---------- */
export type PaperStatus = "missing" | "copy" | "draft" | "changes" | "review" | "live" | "wis";
export const STATUS_META: Record<PaperStatus, { label: string; tone: Tone }> = {
  missing: { label: "Missing", tone: "bad" }, copy: { label: "Copy ready", tone: "accent" }, draft: { label: "Draft", tone: "neutral" }, changes: { label: "Returned", tone: "warn" },
  review: { label: "In review", tone: "info" }, live: { label: "Ready", tone: "ok" }, wis: { label: "WIS changed", tone: "d" },
};
export type PaperRow = {
  key: string; ref: PaperRef; scope: Scope; categories: string[]; pathwayState: string; training: Training; item: PathwayItem; eff: Rules; station?: string; variant: Variant;
  cap: Cap; owner: string; status: PaperStatus; badge: { label: string; tone: Tone }; questions: number; groups: string; version: number; blocking: number; copyFrom?: { key: string; label: string };
};
/** The same training's paper (+ station, + variant) in another shop of the same shop group: the starting copy. */
export const findCopySource = (key: string, all: Record<string, Versioned<PaperDoc>>, _pathways?: unknown) => {
  const r = parsePaperKey(key);
  const shopId = shopOfKey(r.pathwayKey);
  // A refresher training's own paper starts as a copy of its main training's paper (then changed where it differs).
  const self = trainingById(`${shopId}:${r.trainingCode}`);
  const main = self?.refresherFor ? trainingById(self.refresherFor) : undefined;
  if (main && !r.station) {
    const mk = paperKey({ pathwayKey: shopId, trainingCode: main.code, variant: "first" });
    if (all[mk]?.live) return { key: mk, label: `${main.name} paper` };
  }
  const group = shopById(shopId).group;
  const cands = Object.entries(all).filter(([k, d]) => {
    if (k === key || !d.live) return false;
    const o = parsePaperKey(k);
    const s = shopOfKey(o.pathwayKey);
    return s !== shopId && SHOPS.find((x) => x.id === s)?.group === group && o.trainingCode === r.trainingCode && (o.station ?? "") === (r.station ?? "") && o.variant === r.variant;
  });
  return cands[0] ? { key: cands[0][0], label: `${paperLabel(cands[0][0])} · ${shopById(shopOfKey(parsePaperKey(cands[0][0]).pathwayKey)).name}` } : undefined;
};
type PathwayUse = { item: PathwayItem; scope: Scope; cats: string[]; live: boolean };
/** Every paper the shop's trainings need: one per training that is in at least one pathway, plus OJT stations and refresher trainings. */
export const usePaperRows = (shopId: string): PaperRow[] => {
  const pathways = usePathways((s) => s.docs);
  const all = usePapers((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  const stations = useMasters((s) => s.stations);
  return useMemo(() => {
    void tr;
    // Which pathways (categories) use each training.
    const uses = new Map<string, PathwayUse>();
    Object.values(pathways).forEach((pd) => {
      const doc = pd.draft ?? pd.live;
      if (!doc || doc.scope.shopId !== shopId) return;
      viewItems(doc).forEach((i) => {
        const u = uses.get(i.trainingId) ?? { item: i, scope: doc.scope, cats: [], live: false };
        if (!u.cats.includes(doc.scope.categoryId)) u.cats.push(doc.scope.categoryId);
        u.live = u.live || !!pd.live;
        uses.set(i.trainingId, u);
      });
    });
    // A training that is in no pathway yet still needs its paper (it is listed with no category).
    const shop = shopById(shopId);
    if (shop) Object.keys(tr).forEach((tid) => {
      if (uses.has(tid) || !tid.startsWith(`${shopId}:`)) return;
      const t = trainingById(tid);
      if (t && !t.closed && !t.refresherFor) uses.set(tid, { item: newItem(t, "A"), scope: scopeFor(shop, ""), cats: [], live: true });
    });
    const out: PaperRow[] = [];
    // A refresher training (a training of its own since 24 Dec) needs its own paper: listed next to its main training.
    const rows: [string, PathwayUse][] = [...uses.entries()].flatMap(([tid, u]): [string, PathwayUse][] => { const r = refresherTrainingOf(tid); return r && trainingById(tid)?.rules.refresher ? [[tid, u], [r.id, u]] : [[tid, u]]; });
    rows.forEach(([tid, u]) => {
      const t = trainingById(tid);
      if (!t || t.closed) return;
      const eff = t.rules;
      const refs: PaperRef[] = [];
      if (needsPaper(t, eff)) { if (isOjt(t)) t.stations.forEach((st) => refs.push({ pathwayKey: shopId, trainingCode: t.code, station: st, variant: "first" })); else refs.push({ pathwayKey: shopId, trainingCode: t.code, variant: "first" }); }
      refs.forEach((ref) => {
        const key = paperKey(ref);
        const d = all[key];
        const w = d ? d.draft ?? d.live : null;
        const ds = d ? docState(d) : "new";
        const stRev = ref.station ? stations.find((s) => s.code === ref.station)?.wisRev ?? 0 : 0;
        const outdated = !!(d?.live?.checklist && stRev > d.live.checklist.wisRev && ds === "live");
        const copyFrom = !w ? findCopySource(key, all) : undefined;
        const status: PaperStatus = !w ? (copyFrom ? "copy" : "missing") : outdated ? "wis" : ds === "review" ? "review" : ds === "changes" ? "changes" : ds === "draft" ? "draft" : "live";
        const issues = w ? (w.checklist || ref.station ? checklistIssues(w.checklist) : paperIssues(w, t.subtopics.map((s) => s.title))) : [];
        out.push({
          key, ref, scope: u.scope, categories: u.cats, pathwayState: u.live ? "live" : "draft", training: t, item: u.item, eff, station: ref.station, variant: ref.variant, cap: ownerCap(t, ref.variant), owner: ownerLabel(t, ref.variant), status,
          badge: status === "live" && d ? stateBadge(d) : STATUS_META[status], questions: w?.checklist ? w.checklist.steps.length : w?.questions.length ?? 0,
          groups: w && w.groups.length ? w.groups.map((g) => g.weight).join(" : ") : "", version: d?.version ?? 0, blocking: issues.filter((i) => i.block).length, copyFrom,
        });
      });
    });
    return out;
  }, [pathways, all, tr, stations, shopId]);
};
/* ---------- Assessment papers ----------
   A test assessment has a question bank (questions tagged by sub-topic). An OK/NG assessment has one fixed sheet, the
   same for everyone: OK/NG points with marks, each under a sub-topic. Both live in this store like training papers. */
export type AssessmentPaperRow = { key: string; a: Assessment; okng: boolean; status: PaperStatus; badge: { label: string; tone: Tone }; questions: number; version: number };
export const useAssessmentPaperRows = (shopId: string): AssessmentPaperRow[] => {
  const as = useAssessments((s) => s.docs);
  const all = usePapers((s) => s.docs);
  return useMemo(() => Object.values(as).filter((d) => d.live || d.requestId).map((d) => (d.draft ?? d.live)!).filter((a) => a.shopId === shopId).map((a) => {
    const key = assessmentPaperKey(a);
    const d = all[key];
    const w = d ? d.draft ?? d.live : null;
    const ds = d ? docState(d) : "new";
    const status: PaperStatus = !w ? "missing" : ds === "review" ? "review" : ds === "changes" ? "changes" : ds === "draft" ? "draft" : "live";
    return { key, a, okng: a.mode === "okng", status, badge: status === "live" && d ? stateBadge(d) : STATUS_META[status], questions: w?.questions.length ?? 0, version: d?.version ?? 0 };
  }), [as, all, shopId]);
};
/** Assessment papers are written by the classroom paper owners. */
export const useMyAssessmentPaperRows = (shopId: string): AssessmentPaperRow[] => {
  const rows = useAssessmentPaperRows(shopId);
  const caps = useMyCaps();
  return useMemo(() => (caps.has("paper.classroom") ? rows : []), [rows, caps]);
};
/** Only the papers the signed-in person owns: their role in this shop holds the paper type. Everyone sees only these. */
export const useMyPaperRows = (shopId: string): PaperRow[] => {
  const rows = usePaperRows(shopId);
  const caps = useMyCaps();
  return useMemo(() => rows.filter((r) => caps.has(r.cap)), [rows, caps]);
};
export const pathwayTitle = (s: Scope) => categoryById(s.categoryId)?.name ?? s.categoryId;
/** Paper key for a training (and station / variant) in a shop. */
export const trainingPaperKey = (shopId: string, trainingCode: string, station?: string, variant: Variant = "first") => paperKey({ pathwayKey: shopId, trainingCode, station, variant });