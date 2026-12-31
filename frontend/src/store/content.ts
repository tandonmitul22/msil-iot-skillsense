import { LANGS, SKILLS, type Lang, type Skill } from "@/data/org";
import { cellText } from "@/lib/sheets";
import { uid } from "@/lib/util";
import type { ChecklistStep, QType } from "./ai";
import type { DiffRow } from "./approvals";

/* ---------- Question paper model ----------
   A paper belongs to one pathway (category + applicability) and one training (+ station for OJT,
   + refresher). Every question keeps its sub-topic and mandatory flag: the Training tab only uses
   questions on sub-topics actually delivered to a batch, and the test cannot open until the
   mandatory sub-topics are delivered.
   Scoring (v4 round-2 decision): questions are grouped (e.g. 6 : 4), each group has a weight
   (80 : 20) and its own pass mark, plus an overall pass mark on the weighted score. When the
   pathway repeats the test (e.g. monthly × 12), scores are averaged and a missed test counts 0. */

export type QInput = "Text" | "Image" | "Audio";
export type Question = {
  id: string;
  type: QType;
  input: QInput;
  text: string; // as written by the author
  lang: Lang;
  opText: string; // what the operator sees, in the paper language
  image?: string;
  audio?: string;
  options: string[];
  /** Picture / sound clip per option, same order as options (null = none). Issues 26, 27 */
  optionImages?: (string | null)[];
  optionAudio?: (string | null)[];
  correct: number[];
  okng: "OK" | "NG";
  key: string; // answer key / model answer
  written: boolean;
  voice: boolean;
  voiceEval: "OK/NG" | "Marks";
  evidence: "None" | "Optional" | "Required";
  marks: number;
  mandatory: boolean;
  skill?: Skill;
  subtopic?: string;
  group?: string; // question group id (no longer used: groups were removed on 23 Dec)
  ai?: { slide: number; slideTitle: string };
  /** Translations of the question, e.g. { Hindi: "…" }. The trainee picks the language at the test. */
  tr?: Partial<Record<Lang, string>>;
};
/** The question as a trainee sees it in a language: its own text, its translation, else what it was written in. */
export const qText = (q: Pick<Question, "text" | "lang" | "opText" | "tr">, lang: Lang = "Hinglish") =>
  lang === q.lang ? q.text : q.tr?.[lang]?.trim() || (lang === "Hinglish" && q.opText.trim()) || q.text;
/** Languages a question can be shown in (its own first). */
export const qLangs = (q: Pick<Question, "lang" | "tr">): Lang[] => [q.lang, ...(Object.keys(q.tr ?? {}) as Lang[]).filter((l) => l !== q.lang && q.tr?.[l]?.trim())];
export type QGroup = { id: string; name: string; weight: number; pass: number };
export type Settings = { attempt: "Written" | "Trainer"; shuffle: boolean; outLang: Lang };
export type Checklist = { station: string; wisRev: number; steps: ChecklistStep[] };
/** Question bank: the paper holds many questions, and each test picks some at random per sub-topic
    (e.g. 100 in the bank, 20 per test: Torquing 8, Clamping 6, …). Key "" = questions with no sub-topic.
    Must-answer questions are always asked. Each trainee gets their own random set. */
/** Issue 41: totalMarks = the marks each trainee's paper adds up to (0 or unset = no fixed total). */
export type Draw = { on: boolean; perTopic: Record<string, number>; totalMarks?: number };
/** Marks one trainee's paper can come to: [lowest, highest]. Fixed paper: every question. Bank: n per topic. */
export const marksRange = (p: PaperDoc): [number, number] => {
  if (!p.draw?.on) { const m = p.questions.reduce((s, q) => s + q.marks, 0); return [m, m]; }
  let lo = 0, hi = 0;
  for (const [topic, n] of Object.entries(p.draw.perTopic)) {
    const ms = p.questions.filter((q) => (q.subtopic ?? "") === topic).map((q) => q.marks).sort((a, b) => a - b);
    lo += ms.slice(0, n).reduce((a, b) => a + b, 0);
    hi += ms.slice(-n || ms.length).slice(0, n).reduce((a, b) => a + b, 0);
  }
  return [lo, hi];
};
export type PaperDoc = { questions: Question[]; groups: QGroup[]; overallPass: number; settings: Settings; checklist: Checklist | null; copiedFrom?: string; draw?: Draw };
export const GENERAL = "";
export const topicOf = (q: Question) => q.subtopic ?? GENERAL;
/** Questions in the test when the draw is on: the sum of the per-topic counts. */
export const drawTotal = (p: PaperDoc) => (p.draw?.on ? Object.values(p.draw.perTopic).reduce((a, n) => a + n, 0) : p.questions.length);
const seeded = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
/** The questions one person gets. `topics` = the sub-topics that may be asked (taught ones), null = all.
    Without a draw: every question on those topics. With a draw: per topic, its must-answer questions plus
    random others up to the topic's count; the same `seed` always gives the same set. */
export const drawQuestions = (p: PaperDoc | null, topics: string[] | null, seed: string, keep: (q: Question) => boolean = () => true): Question[] => {
  if (!p) return [];
  const ok = (q: Question) => keep(q) && (!q.subtopic || !topics || topics.includes(q.subtopic));
  if (!p.draw?.on) return p.questions.filter(ok);
  return Object.entries(p.draw.perTopic).flatMap(([topic, n]) => {
    if (topic !== GENERAL && topics && !topics.includes(topic)) return [];
    // Every question in a topic has the same chance (must-answer questions were removed on 23 Dec).
    const pool = p.questions.filter((q) => topicOf(q) === topic && keep(q));
    return pool.map((q) => ({ q, r: seeded(seed + q.id) })).sort((a, b) => a.r - b.r).map((x) => x.q).slice(0, n);
  });
};

/** A test is shown in sections: one per sub-topic, in the training's sub-topic order. Questions with no
    sub-topic come last, under "General". With "Shuffle questions" on, each trainee gets the questions of a
    section in their own order; the sections keep their order. */
export type TestSection = { title: string; questions: Question[] };
export const GENERAL_SECTION = "General";
export const sectionsOf = (qs: Question[], order: string[], shuffle = false, seed = "sample"): TestSection[] => {
  const mix = (list: Question[]) => (shuffle ? list.map((q) => ({ q, r: seeded(`${seed}|mix|${q.id}`) })).sort((a, b) => a.r - b.r).map((x) => x.q) : list);
  const extra = [...new Set(qs.map((q) => q.subtopic).filter((s): s is string => !!s && !order.includes(s)))];
  const out = [...order, ...extra].map((title) => ({ title, questions: mix(qs.filter((q) => q.subtopic === title)) })).filter((s) => s.questions.length);
  const general = qs.filter((q) => !q.subtopic);
  return general.length ? [...out, { title: GENERAL_SECTION, questions: mix(general) }] : out;
};

export const blankQuestion = (type: QType, lang: Lang, subtopic?: string, group?: string): Question => ({
  id: uid("q"), type, input: "Text", text: "", lang, opText: "", options: type === "single" || type === "multi" ? ["", "", "", ""] : [], correct: [], okng: "OK", key: "",
  written: true, voice: false, voiceEval: "OK/NG", evidence: "None", marks: type === "subjective" ? 5 : 2, mandatory: false, subtopic, group,
});
export const blankPaper = (lang: Lang, attempt: Settings["attempt"] = "Written", pass = 70): PaperDoc => ({ questions: [], groups: [], overallPass: pass, settings: { attempt, shuffle: true, outLang: lang }, checklist: null });
export const newGroup = (name: string, weight: number, pass: number): QGroup => ({ id: uid("g"), name, weight, pass });
export const cloneQuestions = (list: Question[], groupMap?: Map<string, string>) => list.map((q) => ({ ...structuredClone(q), id: uid("q"), group: q.group && groupMap ? groupMap.get(q.group) : q.group }));
/** Deep copy with fresh ids (used when a new category's paper starts as a copy of another's). */
export const copyPaper = (p: PaperDoc, from: string): PaperDoc => {
  const map = new Map(p.groups.map((g) => [g.id, uid("g")]));
  return { ...structuredClone(p), groups: p.groups.map((g) => ({ ...g, id: map.get(g.id)! })), questions: cloneQuestions(p.questions, map), copiedFrom: from };
};
export const totalMarks = (qs: Question[]) => qs.reduce((s, q) => s + q.marks, 0);

/* ---------- Scoring ---------- */
export const ALL_GROUP = "all";
/** The paper's groups, or one implicit group holding every question. */
export const effectiveGroups = (p: PaperDoc): QGroup[] => (p.groups.length ? p.groups : [{ id: ALL_GROUP, name: "All questions", weight: 100, pass: p.overallPass }]);
export const groupOf = (q: Question, p: PaperDoc) => (p.groups.length ? p.groups.find((g) => g.id === q.group) : effectiveGroups(p)[0]);
export const questionsIn = (p: PaperDoc, gid: string) => (p.groups.length ? p.questions.filter((q) => q.group === gid) : p.questions);
export type GroupScore = { id: string; name: string; pct: number; pass: number; ok: boolean; weight: number };
export type TestScore = { weighted: number; groups: GroupScore[]; overallOk: boolean; pass: boolean };
/** Result of one test from per-group percentages. */
export const scoreTest = (p: PaperDoc, pct: Record<string, number>): TestScore => {
  const gs = effectiveGroups(p);
  const totalW = gs.reduce((s, g) => s + g.weight, 0) || 1;
  const groups = gs.map((g) => ({ id: g.id, name: g.name, pct: pct[g.id] ?? 0, pass: g.pass, weight: g.weight, ok: (pct[g.id] ?? 0) >= g.pass }));
  const weighted = groups.reduce((s, g) => s + g.pct * g.weight, 0) / totalW;
  const overallOk = weighted >= p.overallPass;
  return { weighted, groups, overallOk, pass: overallOk && groups.every((g) => g.ok) };
};
/** Several repeats of the same test. `null` = missed, counts 0. Basis "average": averaged scores must pass; "each": every test must pass. */
export const scoreRepeats = (p: PaperDoc, runs: (Record<string, number> | null)[], basis: "each" | "average") => {
  const gs = effectiveGroups(p);
  const filled = runs.map((r) => r ?? Object.fromEntries(gs.map((g) => [g.id, 0])));
  const avg = Object.fromEntries(gs.map((g) => [g.id, filled.reduce((s, r) => s + (r[g.id] ?? 0), 0) / Math.max(1, filled.length)]));
  const each = filled.map((r) => scoreTest(p, r));
  const average = scoreTest(p, avg);
  return { avg, average, each, pass: basis === "average" ? average.pass : each.every((e) => e.pass) };
};
/** Sub-topics that had to be taught before the test opened. Must-answer questions were removed (23 Dec), so none. */
export const mandatorySubtopics = (_p: PaperDoc): string[] => [];
/** Total marks of a test paper (OK/NG papers have no marks). */
export const paperMarks = (p: PaperDoc) => totalMarks(p.questions);

/* ---------- Checks on a paper ----------
   A test paper: every question has its text, answers, marks and (when the training has sub-topics) a sub-topic.
   An OK/NG paper: check points only, no marks, sub-topics optional. */
export type CheckKey = "content" | "answers" | "weightage" | "media";
export const CHECKS: { key: CheckKey; label: string }[] = [
  { key: "content", label: "Questions & sub-topics" },
  { key: "answers", label: "Answer keys" },
  { key: "weightage", label: "Marks" },
  { key: "media", label: "Pictures & sound" },
];
export type PaperKind = "test" | "okng";
export type PaperIssue = { check: CheckKey; msg: string; qId?: string; block: boolean };
export const paperIssues = (p: PaperDoc, subtopics: string[], kind: PaperKind = "test"): PaperIssue[] => {
  const out: PaperIssue[] = [];
  const okng = kind === "okng";
  const what = okng ? "check point" : "question";
  if (!p.questions.length) out.push({ check: "content", msg: `Add at least one ${what}`, block: true });
  const total = p.draw?.totalMarks ?? 0;
  if (!okng && total > 0 && p.questions.length) {
    const [lo, hi] = marksRange(p);
    if (lo !== total || hi !== total) out.push({ check: "content", msg: lo === hi ? `Questions add up to ${lo} marks, not the total of ${total}` : `Each trainee's paper can be ${lo} to ${hi} marks, not always ${total}. Give a topic's questions the same marks, or change the counts`, block: true });
  }
  p.questions.forEach((q, i) => {
    const n = `${okng ? "P" : "Q"}${i + 1}`;
    if (!q.text.trim() && q.input === "Text") out.push({ check: "content", qId: q.id, msg: `${n}: write the ${what}`, block: true });
    if (!okng && (q.type === "single" || q.type === "multi")) {
      // An option is its text, its picture or both (issue 26; same rule as the server).
      const filled = q.options.map((o, k) => (o.trim() || q.optionImages?.[k] ? `${o.trim().toLowerCase()}|${q.optionImages?.[k] ?? ""}` : "")).filter(Boolean);
      if (filled.length < 2) out.push({ check: "answers", qId: q.id, msg: `${n}: add 2 options`, block: true });
      else if (new Set(filled).size < filled.length) out.push({ check: "answers", qId: q.id, msg: `${n}: two options are the same`, block: true });
      if (!q.correct.length) out.push({ check: "answers", qId: q.id, msg: `${n}: tick the right answer`, block: true });
    }
    if (!okng && q.type === "subjective" && !q.key.trim()) out.push({ check: "answers", qId: q.id, msg: `${n}: add the answer key`, block: true });
    if (!okng && q.marks <= 0) out.push({ check: "weightage", qId: q.id, msg: `${n}: give at least 1 mark`, block: true });
    if (q.input === "Image" && !q.image) out.push({ check: "media", qId: q.id, msg: `${n}: add the picture`, block: true });
    if (q.input === "Audio" && !q.audio) out.push({ check: "media", qId: q.id, msg: `${n}: add the sound`, block: true });
    // A test question belongs to a sub-topic (when the training has them): results and re-training go by sub-topic.
    if (!okng && subtopics.length && !q.subtopic) out.push({ check: "content", qId: q.id, msg: `${n}: pick its sub-topic`, block: true });
    // Questions are linked to sub-topics by name: a renamed or removed sub-topic would leave the question
    // out of every test, so it has to be re-linked.
    if (q.subtopic && subtopics.length && !subtopics.includes(q.subtopic)) out.push({ check: "content", qId: q.id, msg: `${n}: sub-topic "${q.subtopic}" is no longer in the training, pick its new sub-topic`, block: true });
  });
  if (!okng) subtopics.filter((st) => p.questions.length && !p.questions.some((q) => q.subtopic === st)).forEach((st) => out.push({ check: "content", msg: `No question on "${st}"`, block: false }));
  // Random questions: each topic's count must fit what the bank has.
  if (!okng && p.draw?.on) {
    if (!drawTotal(p)) out.push({ check: "content", msg: "Set how many questions each test asks", block: true });
    Object.entries(p.draw.perTopic).forEach(([topic, n]) => {
      const pool = p.questions.filter((q) => topicOf(q) === topic);
      const name = topic || "No sub-topic";
      if (n > pool.length) out.push({ check: "content", msg: `${name}: ${n} per test, but the bank has only ${pool.length}`, block: true });
    });
  }
  const seen = new Map<string, number>();
  p.questions.forEach((q, i) => {
    const k = q.text.trim().toLowerCase();
    if (!k) return;
    if (seen.has(k)) out.push({ check: "content", qId: q.id, msg: `${okng ? "P" : "Q"}${i + 1} repeats ${okng ? "P" : "Q"}${seen.get(k)! + 1}`, block: false });
    else seen.set(k, i);
  });
  return out;
};
export const checklistIssues = (c: Checklist | null): PaperIssue[] =>
  !c ? [{ check: "content", msg: "Build the checklist from WIS", block: true }] : c.steps.length ? c.steps.filter((s) => !s.title.trim()).map(() => ({ check: "content" as const, msg: "A step has no text", block: true })) : [{ check: "content", msg: "Add at least one step", block: true }];

/* ---------- Excel / CSV import (v4 template + a Group column) ---------- */
export const TEMPLATE_HEADERS = ["Question", "Language", "Hinglish text", "Hindi text", "Question Input", "Question Type", "Option A", "Option B", "Option C", "Option D", "Correct Option", "Correct Answer", "Answer Input", "Marks", "Sub-topic"];
export const TEMPLATE_ROWS = [
  ["Torque wrench ka calibration kab check karte hain?", "Hinglish", "", "", "Text", "Subjective", "", "", "", "", "", "Har shift ki shuruaat mein, sticker ki validity dekh kar", "Both", "5", "Torquing"],
  ["What is the torque for the wheel hub nut?", "English", "Wheel hub nut ka torque kitna hai?", "", "Text", "Single", "90 Nm", "110 Nm", "130 Nm", "150 Nm", "B", "", "", "5", "Torquing"],
  ["Kaun se PPE zaroori hain?", "Hinglish", "", "", "Text", "Multiple", "Safety shoes", "Wrist watch", "Safety glasses", "", "A,C", "", "", "3", "Safety"],
  ["Emergency exit ke saamne trolley rakhi hai.", "Hinglish", "", "", "Text", "OK/NG", "", "", "", "", "NG", "", "", "2", "Safety"],
];
const LETTERS = "ABCDEF";
/** Parses template rows. `skipped` lists skipped rows and values corrected on import; `groupNames` are the groups named in the file. */
export const rowsToQuestions = (rows: unknown[][], defaultLang: Lang, subtopics: string[] = []): { questions: (Question & { groupName?: string })[]; skipped: string[]; groupNames: string[] } => {
  const [header, ...body] = rows;
  if (!header) return { questions: [], skipped: ["The file is empty."], groupNames: [] };
  const idx = (name: string) => header.findIndex((h) => cellText(h).toLowerCase() === name);
  const pick = (...names: string[]) => names.map(idx).find((i) => i >= 0) ?? -1;
  const col = { question: idx("question"), op: pick("hinglish text", "operator text", "hinglish"), hindi: pick("hindi text", "hindi"), language: idx("language"), input: idx("question input"), qtype: idx("question type"), correct: idx("correct option"), key: pick("correct answer", "answer key"), answerInput: idx("answer input"), marks: idx("marks"), mandatory: idx("mandatory"), skills: idx("skills"), sub: idx("sub-topic"), group: idx("group") };
  if (col.question < 0) return { questions: [], skipped: ['No "Question" column found. Use the template.'], groupNames: [] };
  const optionCols = [...LETTERS].map((l) => idx(`option ${l.toLowerCase()}`));
  const questions: (Question & { groupName?: string })[] = [];
  const skipped: string[] = [];
  body.forEach((row, r) => {
    const get = (i: number) => (i >= 0 ? cellText(row[i]) : "");
    const text = get(col.question);
    const rowNo = `Row ${r + 2}`;
    if (!text) { if (row.some((c) => cellText(c))) skipped.push(`${rowNo}: question is empty, skipped`); return; }
    const lang = LANGS.find((l) => l.toLowerCase() === get(col.language).toLowerCase()) ?? defaultLang;
    const inp = get(col.input).toLowerCase();
    const input: QInput = inp.startsWith("image") ? "Image" : /^(audio|sound|voice)/.test(inp) ? "Audio" : "Text";
    const raw = optionCols.map(get);
    const options = raw.filter(Boolean);
    const qt = get(col.qtype).toLowerCase().replace(/\s/g, "");
    const correctRaw = get(col.correct).toUpperCase();
    const type: QType = qt.startsWith("multi") ? "multi" : qt.startsWith("ok") ? "okng" : qt.startsWith("sub") ? "subjective" : qt.startsWith("single") || qt === "mcq" ? "single" : options.length >= 2 ? "single" : "subjective";
    const position = (i: number) => raw.slice(0, i).filter(Boolean).length;
    const correct = correctRaw.split(/[,;/ ]+/).map((c) => LETTERS.indexOf(c.charAt(0))).filter((i) => i >= 0 && raw[i]).map(position);
    const ai = get(col.answerInput).toLowerCase();
    const marks = Number(get(col.marks));
    const sub = get(col.sub);
    const skill = SKILLS.find((k) => k.toLowerCase() === get(col.skills).split(/[,;/]/)[0]?.trim().toLowerCase());
    if (get(col.skills) && !skill) skipped.push(`${rowNo}: skill "${get(col.skills)}" not recognised, left empty`);
    if (get(col.marks) && !(Number.isFinite(marks) && marks > 0)) skipped.push(`${rowNo}: marks "${get(col.marks)}" not a number, set to 2`);
    if ((type === "single" || type === "multi") && !correct.length) skipped.push(`${rowNo}: correct option missing, tick it in the app`);
    if (sub && !subtopics.includes(sub)) skipped.push(`${rowNo}: sub-topic "${sub}" is not in this training, left empty`);
    const op = get(col.op);
    const tr: Partial<Record<Lang, string>> = { ...(op && lang !== "Hinglish" ? { Hinglish: op } : {}), ...(get(col.hindi) && lang !== "Hindi" ? { Hindi: get(col.hindi) } : {}) };
    questions.push({
      ...blankQuestion(type, lang, sub && subtopics.includes(sub) ? sub : undefined),
      text, opText: "", input, tr: Object.keys(tr).length ? tr : undefined,
      options: type === "single" || type === "multi" ? (options.length ? options : ["", "", "", ""]) : [],
      correct: type === "single" ? correct.slice(0, 1) : type === "multi" ? correct : [],
      okng: correctRaw.startsWith("NG") ? "NG" : "OK",
      key: get(col.key),
      written: !ai || ai.includes("both") || ai.includes("writ"),
      voice: ai.includes("both") || ai.includes("voice"),
      marks: Number.isFinite(marks) && marks > 0 ? marks : 2,
      mandatory: false,
      skill,
    });
  });
  return { questions, skipped, groupNames: [] };
};

/* ---------- Diff ---------- */
const qLabel = (q: Question, i: number) => `Q${i + 1} · ${(q.opText || q.text).slice(0, 44) || "(empty)"}`;
export const paperDiff = (a: PaperDoc | null, b: PaperDoc | null, section = "Paper"): DiffRow[] => {
  if (!b) return [];
  const rows: DiffRow[] = [];
  if (b.checklist || a?.checklist) {
    const c = b.checklist;
    const o = a?.checklist;
    if (c && !o) rows.push({ kind: "added", section, label: `Checklist ${c.station}`, after: `${c.steps.length} steps · WIS Rev ${c.wisRev}` });
    else if (c && o && (o.wisRev !== c.wisRev || JSON.stringify(o.steps) !== JSON.stringify(c.steps))) rows.push({ kind: "changed", section, label: `Checklist ${c.station}`, before: `${o.steps.length} steps · Rev ${o.wisRev}`, after: `${c.steps.length} steps · Rev ${c.wisRev}` });
    return rows;
  }
  if (!a) {
    if (b.questions.length) rows.push({ kind: "added", section, label: "New paper", after: `${b.questions.length} questions${b.groups.length ? ` · groups ${b.groups.map((g) => `${g.name} ${g.weight}%`).join(" : ")}` : ""}${b.copiedFrom ? ` · copied from ${b.copiedFrom}` : ""}` });
    return rows;
  }
  b.questions.forEach((q, i) => {
    const o = a.questions.find((x) => x.id === q.id);
    if (!o) rows.push({ kind: "added", section, label: qLabel(q, i), after: `${q.type === "okng" ? "OK / NG" : q.type} · ${q.marks} marks${q.ai ? ` · AI, slide ${q.ai.slide}` : ""}` });
    else {
      if (o.text !== q.text || o.opText !== q.opText) rows.push({ kind: "changed", section, label: `Q${i + 1} text`, before: o.opText || o.text, after: q.opText || q.text });
      if (o.options.join("|") !== q.options.join("|") || o.correct.join() !== q.correct.join() || o.okng !== q.okng) rows.push({ kind: "changed", section, label: `Q${i + 1} answers`, before: o.options.filter(Boolean).join(", ") || o.okng, after: q.options.filter(Boolean).join(", ") || q.okng });
      if (o.marks !== q.marks) rows.push({ kind: "changed", section, label: `Q${i + 1} marks`, before: String(o.marks), after: String(q.marks) });
      if (o.mandatory !== q.mandatory) rows.push({ kind: "changed", section, label: `Q${i + 1} must-answer`, before: o.mandatory ? "Yes" : "No", after: q.mandatory ? "Yes" : "No" });
      const gn = (p: PaperDoc, id?: string) => p.groups.find((g) => g.id === id)?.name ?? "None";
      if (gn(a, o.group) !== gn(b, q.group)) rows.push({ kind: "changed", section, label: `Q${i + 1} group`, before: gn(a, o.group), after: gn(b, q.group) });
    }
  });
  a.questions.filter((o) => !b.questions.some((q) => q.id === o.id)).forEach((o, i) => rows.push({ kind: "removed", section, label: qLabel(o, i), before: o.type }));
  const gs = (p: PaperDoc) => (p.groups.length ? p.groups.map((g) => `${g.name} ${g.weight}% (pass ${g.pass}%)`).join(" : ") : "No groups");
  if (gs(a) !== gs(b)) rows.push({ kind: "changed", section, label: "Question groups", before: gs(a), after: gs(b) });
  if (a.overallPass !== b.overallPass) rows.push({ kind: "changed", section, label: "Overall pass", before: `${a.overallPass}%`, after: `${b.overallPass}%` });
  if (a.settings.attempt !== b.settings.attempt) rows.push({ kind: "changed", section, label: "Answered by", before: a.settings.attempt === "Written" ? "Operator" : "Trainer", after: b.settings.attempt === "Written" ? "Operator" : "Trainer" });
  if (a.settings.outLang !== b.settings.outLang) rows.push({ kind: "changed", section, label: "Paper language", before: a.settings.outLang, after: b.settings.outLang });
  if (a.settings.shuffle !== b.settings.shuffle) rows.push({ kind: "changed", section, label: "Shuffle", before: a.settings.shuffle ? "Yes" : "No", after: b.settings.shuffle ? "Yes" : "No" });
  return rows;
};
