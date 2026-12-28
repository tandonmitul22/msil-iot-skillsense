import type { Lang, Skill, Station, WisKind } from "@/data/org";
import { uid } from "@/lib/util";
import type { Training } from "./trainings";

/* ---------- Rule-based stand-ins for the AI features ----------
   Slides are derived from the training (the prototype does not parse PPT files), and questions
   are written from slide content with a keyword bank, so results look real and stay repeatable. */

export type Slide = { n: number; title: string; bullets: string[]; kind: "title" | "concept" | "safety" | "quality" | "summary" };
export type QType = "single" | "multi" | "okng" | "subjective";
export type Draft = { type: QType; en: string; hi: string; gu?: string; options: string[]; correct: number[]; okng?: "OK" | "NG"; key: string; skill: Skill };
export type Suggestion = Draft & { id: string; slide: number; slideTitle: string; subtopic?: string; marks: number };

type Topic = { kw: RegExp; bullets: string[]; extra?: string; qs: Draft[] };
const T = (kw: RegExp, bullets: string[], qs: Draft[], extra?: string): Topic => ({ kw, bullets, qs, extra });
const mcq = (en: string, hi: string, options: string[], correct: number, skill: Skill, key = ""): Draft => ({ type: "single", en, hi, options, correct: [correct], key, skill });
const okng = (en: string, hi: string, ans: "OK" | "NG", skill: Skill, key: string): Draft => ({ type: "okng", en, hi, options: [], correct: [], okng: ans, key, skill });
const subj = (en: string, hi: string, key: string, skill: Skill): Draft => ({ type: "subjective", en, hi, options: [], correct: [], key, skill });

const BANK: Topic[] = [
  T(/torqu|nm|tighten|bolt|run-down/i, ["Use the calibrated DC tool for every joint", "Wheel nuts: star pattern to 110 Nm", "Confirm the OK signal before moving on", "Under-torque can loosen parts in the field"], [
    mcq("What is the specified torque for the wheel hub nut on the M-line?", "M-line par wheel hub nut ka specified torque kitna hai?", ["90 Nm", "110 Nm", "130 Nm", "150 Nm"], 1, "Torquing"),
    mcq("In which pattern are wheel nuts torqued?", "Wheel nuts kis pattern mein torque kiye jaate hain?", ["Clockwise one by one", "Star pattern", "Any order", "Two at a time"], 1, "Torquing"),
    okng("DC tool shows a red light after tightening. Is the joint OK to pass?", "Tightening ke baad DC tool red light dikhata hai. Kya joint aage bhej sakte hain?", "NG", "Torquing", "Red light means NG; re-tighten and inform the team leader."),
    subj("Why must the torque wrench calibration sticker be checked before use?", "Torque wrench use karne se pehle calibration sticker kyun check karte hain?", "An expired tool gives the wrong torque. Only use tools with a valid sticker.", "Torquing"),
    subj("What can go wrong if a joint is under-torqued?", "Under-torque joint ke kya risk hote hain?", "The joint can loosen from vibration and the part can come off in the field.", "Tightening"),
  ], "Torque audit recording"),
  T(/clamp/i, ["Seat the part fully before clamping", "Close clamps in the given sequence", "Never put fingers near closing clamps"], [
    mcq("When do you close the clamps?", "Clamp kab band karte hain?", ["Before the part is seated", "After the part is fully seated", "During the cycle", "Any time"], 1, "Tightening"),
    okng("A clamp is closed with the part tilted. Is this OK?", "Part tilt hai aur clamp band kar diya. Kya yeh OK hai?", "NG", "Quality", "The part must be seated flat before clamping."),
  ]),
  T(/maru a|paint mark/i, ["Apply the Maru A mark only after an OK torque", "The mark proves the joint was checked"], [
    mcq("When is the Maru A paint mark applied?", "Maru A paint mark kab lagaya jaata hai?", ["Before tightening", "After an OK torque check", "At end of shift", "Only on rejected parts"], 1, "Quality"),
  ]),
  T(/ppe|safety|glove|shoe/i, ["Safety shoes, gloves and glasses at all times on the line", "Check PPE for damage before the shift", "Report unsafe conditions to the team leader"], [
    mcq("Which PPE is required at the wheel torquing station?", "Wheel torquing station par kaunsa PPE zaroori hai?", ["Only gloves", "Safety shoes, gloves and glasses", "Only a cap", "No PPE"], 1, "Safety"),
    subj("You see a colleague without safety glasses near the DC tool. What do you do?", "Aap dekhte hain ki saathi bina safety glasses ke DC tool ke paas hai. Aap kya karenge?", "Stop and tell them politely, then inform the team leader.", "Attitude"),
  ]),
  T(/fire|extinguish/i, ["Know the nearest extinguisher and exit", "PASS: Pull, Aim, Squeeze, Sweep", "Raise the alarm first"], [
    mcq("What is the first step when you see a fire?", "Aag dikhne par pehla kadam kya hai?", ["Run away", "Raise the alarm", "Pour water", "Continue work"], 1, "Safety"),
    mcq("What does PASS stand for when using an extinguisher?", "Extinguisher use karte samay PASS ka matlab kya hai?", ["Pull, Aim, Squeeze, Sweep", "Push, Aim, Spray, Stop", "Pull, Alarm, Spray, Sweep", "Press, Aim, Squeeze, Stop"], 0, "Safety"),
  ]),
  T(/emergency|exit|assembly point/i, ["Walk, do not run, to the assembly point", "Keep exits clear at all times"], [
    okng("Material is kept in front of an emergency exit. Is this OK?", "Emergency exit ke saamne material rakha hai. Kya yeh OK hai?", "NG", "Safety", "Exits must always be clear."),
  ]),
  T(/5s|sort|shine|sustain|standardi/i, ["Sort: remove what is not needed", "Set in order: a place for everything", "Shine: clean and inspect", "Standardise and sustain with audits"], [
    mcq("What does 'Sort' mean in 5S?", "5S mein 'Sort' ka matlab kya hai?", ["Clean the floor", "Remove items not needed", "Paint the lines", "Label the bins"], 1, "5S"),
    mcq("How is 5S sustained in the shop?", "Shop mein 5S ko sustain kaise karte hain?", ["Once a year cleaning", "Regular audits and standards", "Only when visitors come", "By the cleaning team only"], 1, "5S"),
    okng("Tools are lying on the station table after use. Is this OK?", "Use ke baad tools station table par pade hain. Kya yeh OK hai?", "NG", "5S", "Return tools to their marked place."),
  ], "Red tag area"),
  T(/line|andon|stop/i, ["Pull the andon cord for any abnormality", "Know the stop points of your line"], [
    mcq("When should you pull the andon cord?", "Andon cord kab kheenchna chahiye?", ["Only at break time", "For any abnormality", "Never", "Only if a supervisor says"], 1, "Quality"),
  ]),
  T(/forklift|load|lift|trolley/i, ["Do the pre-use inspection every shift", "Never exceed the rated load", "Park with forks lowered"], [
    mcq("What do you do before using a forklift each shift?", "Har shift forklift use karne se pehle kya karte hain?", ["Nothing", "Pre-use inspection", "Wash it", "Fill fuel only"], 1, "Safety"),
    okng("The load is above the rated capacity. Is it OK to lift?", "Load rated capacity se zyada hai. Kya utha sakte hain?", "NG", "Safety", "Never exceed the rated load."),
  ]),
  T(/quality|defect|inspection|gate/i, ["Know the A, B and C defect ranks", "Never pass a known defect", "Record every defect at the quality gate"], [
    mcq("What do you do if you find a defect at your station?", "Station par defect milne par aap kya karenge?", ["Pass it on", "Stop and report it", "Hide it", "Fix it without telling"], 1, "Quality"),
  ]),
];

const GENERIC = (title: string, bullets: string[], others: string[]): Draft[] => [
  mcq(`Which of these is part of "${title}"?`, `"${title}" mein inmein se kya sahi hai?`, [bullets[0], ...others.slice(0, 3)], 0, "Others"),
  subj(`Explain the key point of "${title}" in your own words.`, `"${title}" ka main point apne shabdon mein batayein.`, bullets.join(". "), "Others"),
];

const topicFor = (text: string) => BANK.find((t) => t.kw.test(text));

/** Believable slide deck for a training, as if read from its PPT. */
export const makeSlides = (t: Training): Slide[] => {
  const slides: Slide[] = [{ n: 1, title: t.name, bullets: [`${t.hours} h`, `${t.subtopics.length} sub-topics`], kind: "title" }];
  const push = (s: Omit<Slide, "n">) => slides.push({ ...s, n: slides.length + 1 });
  push({ title: "Why this matters", bullets: ["Every vehicle depends on this step being right", "Mistakes reach the customer", "You are the first quality gate"], kind: "concept" });
  const subs = t.subtopics.length ? t.subtopics.map((s) => s.title) : [t.name];
  subs.forEach((s) => {
    const tp = topicFor(s) ?? topicFor(t.name);
    push({ title: s, bullets: tp?.bullets.slice(0, 3) ?? [`What ${s.toLowerCase()} means at your station`, "The standard method", "Common mistakes"], kind: "concept" });
    push({ title: `${s}: do and don't`, bullets: tp?.bullets.slice(1) ?? ["Do follow the standard", "Don't skip steps", "Ask when unsure"], kind: "concept" });
  });
  const extra = topicFor(`${t.name} ${subs.join(" ")}`)?.extra;
  if (extra) push({ title: extra, bullets: ["How it is done in this shop", "Who checks it", "Where it is recorded"], kind: "concept" });
  push({ title: "Safety points", bullets: ["Wear the PPE for the station", "Keep hands clear of moving tools", "Stop and call for help if unsure"], kind: "safety" });
  push({ title: "Quality checks", bullets: ["Check against the standard", "Mark OK only after checking", "Report every defect"], kind: "quality" });
  push({ title: "Summary", bullets: subs.slice(0, 4), kind: "summary" });
  return slides;
};

/** Sub-topics present in the slides but missing from the catalogue training. */
export const missingSubtopics = (slides: Slide[], t: Training) =>
  slides.filter((s) => s.kind === "concept" && !s.title.includes(":") && s.title !== "Why this matters" && !t.subtopics.some((x) => x.title.toLowerCase() === s.title.toLowerCase()) && s.title !== t.name).map((s) => s.title);

/** Writes questions from the chosen slides. */
export const generateQuestions = (slides: Slide[], opts: { count: number; mix: QType[]; subtopics: string[]; existing: string[] }): Suggestion[] => {
  const out: Suggestion[] = [];
  const seen = new Set(opts.existing.map((x) => x.toLowerCase()));
  const content = slides.filter((s) => s.kind !== "title" && s.kind !== "summary" && s.title !== "Why this matters");
  const allBullets = content.flatMap((s) => s.bullets);
  for (const s of content) {
    const tp = topicFor(`${s.title} ${s.bullets.join(" ")}`);
    const pool = [...(tp?.qs ?? []), ...GENERIC(s.title, s.bullets, allBullets.filter((b) => !s.bullets.includes(b)))];
    for (const d of pool) {
      if (out.length >= opts.count) break;
      if (!opts.mix.includes(d.type) || seen.has(d.en.toLowerCase()) || seen.has(d.hi.toLowerCase())) continue;
      seen.add(d.en.toLowerCase());
      const sub = opts.subtopics.find((x) => s.title.toLowerCase().startsWith(x.toLowerCase())) ?? opts.subtopics.find((x) => topicFor(x) === tp);
      out.push({ ...d, id: uid("sg"), slide: s.n, slideTitle: s.title, subtopic: sub, marks: d.type === "subjective" ? 5 : 2 });
      break;
    }
    if (out.length >= opts.count) break;
  }
  // Second pass for remaining count.
  for (const s of content) {
    if (out.length >= opts.count) break;
    const tp = topicFor(`${s.title} ${s.bullets.join(" ")}`);
    for (const d of tp?.qs ?? []) {
      if (out.length >= opts.count) break;
      if (!opts.mix.includes(d.type) || seen.has(d.en.toLowerCase())) continue;
      seen.add(d.en.toLowerCase());
      out.push({ ...d, id: uid("sg"), slide: s.n, slideTitle: s.title, subtopic: opts.subtopics.find((x) => topicFor(x) === tp), marks: d.type === "subjective" ? 5 : 2 });
    }
  }
  return out;
};

/** Simulated translation (the prototype has no translate service): known bank questions translate properly,
    anything else gets a marked copy for the writer to correct. `from` = the language it is written in. */
export const translate = (text: string, to: Lang, from: Lang = "English"): string => {
  if (to === from) return text;
  for (const t of BANK) for (const q of t.qs) if (q.en === text || q.hi === text) return to === "English" ? q.en : to === "Hinglish" ? q.hi : to === "Hindi" ? `${q.hi} (हिंदी)` : `${q.hi} (ગુજરાતી)`;
  return `${text} (${to === "Hindi" ? "हिंदी में" : to === "Gujarati" ? "ગુજરાતીમાં" : to === "Hinglish" ? "Hinglish mein" : "in English"})`;
};

/* ---------- OJT checklist steps from WIS ---------- */
export type ChecklistStep = { id: string; title: string; keyPoint: string; check: string; kind: WisKind };
const KEY: Record<WisKind, [string, string]> = {
  safety: ["Stop the job if this is not in place", "Observe before the first cycle"],
  torque: ["Use the calibrated tool and wait for the OK signal", "Check the tool display for every joint"],
  quality: ["Check against the standard and record the result", "Inspect the part"],
  normal: ["Follow the WIS sequence", "Observe the sequence"],
};
export const stepsFromWis = (st: Station): ChecklistStep[] => st.wis.map((w) => ({ id: uid("cs"), title: w.text, keyPoint: KEY[w.kind][0], check: KEY[w.kind][1], kind: w.kind }));
