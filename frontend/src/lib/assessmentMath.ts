/* Assessment scoring: pure functions, no imports, so tools/sim-assessments.mjs can run them in plain Node.
   The pass test itself (`meets`) is injected: the app passes `meetsMark` from store/trainings.ts, so 0% pass
   and "absent never passes" are decided in one place for trainings and assessments. */

export type PassBasis = "each" | "overall" | "both";
export type AMode = "marks" | "okng";
export type ASub = { id: string; title: string; marks?: number }; // marks: weight of the sub-topic inside its group (OK/NG sheets)
export type AGroup = { id: string; name: string; weight: number; pass: number; subIds: string[] };
export type ADef = { subtopics: ASub[]; groups: AGroup[]; overallPass: number; basis: PassBasis; mode: AMode; count: number };
/** Sub-topic % for one sitting. `null` = the person did not sit (absent or missed). */
export type Subs = Record<string, number> | null;
export type Meets = (pct: number, mark: number, sat?: boolean) => boolean;

export type GroupScore = { id: string; name: string; pct: number | null; pass: number; ok: boolean };
export type SittingScore = { pct: number | null; groups: GroupScore[]; overallOk: boolean; ok: boolean; failed: string[] };

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const BASIS_LABEL: Record<PassBasis, string> = { each: "Each test", overall: "Overall", both: "Both" };

/** What is wrong with the set-up (empty list = ready to send). */
export const issuesOf = (name: string, d: ADef): string[] => {
  const out: string[] = [];
  if (!name.trim()) out.push("Name is empty");
  if (!d.subtopics.length) out.push("Add a sub-topic");
  if (d.subtopics.some((s) => !s.title.trim())) out.push("A sub-topic has no name");
  if (!d.groups.length) out.push("Add a group");
  if (d.groups.some((g) => !g.name.trim())) out.push("A group has no name");
  if (d.groups.some((g) => g.weight <= 0)) out.push("Every group needs a weight above 0");
  if (r2(d.groups.reduce((a, g) => a + g.weight, 0)) !== 100) out.push("Weights must add up to 100");
  const seen = new Map<string, number>();
  d.groups.forEach((g) => g.subIds.forEach((id) => seen.set(id, (seen.get(id) ?? 0) + 1)));
  if (d.groups.some((g) => !g.subIds.length)) out.push("A group has no sub-topic");
  if ([...seen.values()].some((n) => n > 1)) out.push("A sub-topic is in two groups");
  if (d.subtopics.some((s) => !seen.has(s.id))) out.push("A sub-topic is in no group");
  const bad = (n: number) => !(n >= 0 && n <= 100);
  if (d.groups.some((g) => bad(g.pass)) || bad(d.overallPass)) out.push("Pass marks go from 0 to 100");
  if (!(d.count >= 1)) out.push("At least one test");
  return out;
};

/** Group % = average of its sub-topics (OK/NG: weighted by the sub-topic's marks). null when nothing was scored. */
const groupPct = (d: ADef, g: AGroup, subs: Record<string, number>): number | null => {
  let sum = 0, w = 0;
  for (const id of g.subIds) {
    const v = subs[id];
    if (v === undefined) continue;
    const k = d.mode === "okng" ? Math.max(0, d.subtopics.find((s) => s.id === id)?.marks ?? 1) : 1;
    sum += v * k; w += k;
  }
  return w ? sum / w : null;
};

/** One sitting (or an average of sittings): every group must reach its own mark AND the weighted total its overall mark. */
export const scoreSubs = (d: ADef, subs: Subs, meets: Meets): SittingScore => {
  const sat = subs !== null;
  const groups: GroupScore[] = d.groups.map((g) => {
    const p = subs ? groupPct(d, g, subs) : null;
    return { id: g.id, name: g.name, pct: p === null ? null : r2(p), pass: g.pass, ok: p !== null && meets(r2(p), g.pass, sat) };
  });
  const scored = groups.every((g) => g.pct !== null);
  const pct = scored ? r2(d.groups.reduce((a, g, i) => a + (g.weight * (groups[i].pct as number)) / 100, 0)) : null;
  const overallOk = pct !== null && meets(pct, d.overallPass, sat);
  const failed = groups.filter((g) => !g.ok).map((g) => g.name);
  return { pct, groups, overallOk, ok: overallOk && failed.length === 0, failed };
};

/** Average of the sub-topic % over all tests; a test the person missed counts 0 (tests = every test held so far). */
export const averageSubs = (d: ADef, tests: Subs[]): Subs => {
  if (!tests.some((t) => t !== null)) return null;
  return Object.fromEntries(d.subtopics.map((s) => [s.id, r2(tests.reduce((a, t) => a + (t?.[s.id] ?? 0), 0) / tests.length)]));
};

export type Verdict = "pass" | "fail" | "running";
export type Final = { tests: SittingScore[]; held: number; overall: SittingScore | null; avg: number | null; each: boolean; overallPass: boolean; verdict: Verdict; why: string };

/** The result of a person's tests so far. `tests` holds one entry per test already held, in order (null = missed).
    `total` is how many tests the assessment has; until the last one is held the verdict is "running", except an early
    fail under "each test" (one failed test already decides it). */
export const finalOf = (d: ADef, tests: Subs[], meets: Meets, total = d.count): Final => {
  const scores = tests.map((t) => scoreSubs(d, t, meets));
  const held = tests.filter((t) => t !== null).length;
  const avgSubs = averageSubs(d, tests);
  const overall = avgSubs ? scoreSubs(d, avgSubs, meets) : null;
  const each = held > 0 && scores.every((s) => s.ok); // a missed test is not a pass
  const overallPass = !!overall && overall.ok;
  const useEach = d.basis !== "overall", useOverall = d.basis !== "each";
  const complete = tests.length >= total;
  let verdict: Verdict;
  let why = "";
  if (held === 0 && complete) { verdict = "fail"; why = "Did not sit any test"; }
  else if (useEach && scores.some((s) => !s.ok)) { verdict = "fail"; const i = scores.findIndex((s) => !s.ok); why = tests[i] === null ? `Missed test ${i + 1}` : `Test ${i + 1}: ${reason(scores[i])}`; }
  else if (!complete) verdict = "running";
  else if (useOverall && !overallPass) { verdict = "fail"; why = overall ? `Average: ${reason(overall)}` : "No score"; }
  else verdict = "pass";
  return { tests: scores, held, overall, avg: overall?.pct ?? null, each, overallPass, verdict, why };
};

const reason = (s: SittingScore) => (s.failed.length ? `${s.failed.join(", ")} below its mark` : s.pct !== null ? `${s.pct}% is below the overall mark` : "not scored");

/** Dates of the tests: one per period, counted in calendar months from the first test ("One time" = one test). */
const MONTHS: Record<string, number> = { "One time": 0, Monthly: 1, Quarterly: 3, "Half-yearly": 6, Yearly: 12 };
export const testDates = (start: string, freq: string, count: number): string[] =>
  Array.from({ length: Math.max(1, count) }, (_, i) => {
    const s = new Date(`${start}T00:00:00Z`);
    const d = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + (MONTHS[freq] ?? 1) * i, 1));
    d.setUTCDate(Math.min(s.getUTCDate(), new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); // 31 Jan + 1 month = 28 Feb
    return d.toISOString().slice(0, 10);
  });

/** Sub-topic % from answered questions: marks got / marks possible over the questions of each sub-topic (matched by title).
    A sub-topic with no question asked scores 0. */
export const subsFromMarks = (subs: ASub[], rows: { subtopic?: string; got: number; total: number }[]): Record<string, number> =>
  Object.fromEntries(subs.map((s) => {
    const r = rows.filter((x) => (x.subtopic ?? "").trim() === s.title.trim());
    const tot = r.reduce((a, x) => a + x.total, 0);
    return [s.id, tot ? r2((r.reduce((a, x) => a + x.got, 0) / tot) * 100) : 0];
  }));

/* ---------- OK/NG sheet with marks ---------- */
export type OkNgQ = { id: string; subId: string; marks: number };
/** The fixed OK/NG sheet of an assessment paper: each paper question is a point under the sub-topic named in its `subtopic`.
    A question with no text, no marks or an unknown sub-topic is left out. */
export type SheetQ = { id: string; text: string; subtopic?: string; marks: number };
export const sheetPoints = (qs: SheetQ[], subs: ASub[]) =>
  qs.flatMap((q) => { const s = subs.find((x) => x.title.trim() === (q.subtopic ?? "").trim()); return s && q.text.trim() && q.marks > 0 ? [{ id: q.id, subId: s.id, title: q.text, marks: q.marks }] : []; });

/** Sub-topic % from an OK/NG sheet: OK gives the question's full marks, NG gives 0; a sub-topic with no question is left out. */
export const okngSubs = (qs: OkNgQ[], answers: Record<string, "OK" | "NG" | undefined>): Record<string, number> => {
  const got: Record<string, number> = {}, max: Record<string, number> = {};
  for (const q of qs) { max[q.subId] = (max[q.subId] ?? 0) + q.marks; got[q.subId] = (got[q.subId] ?? 0) + (answers[q.id] === "OK" ? q.marks : 0); }
  return Object.fromEntries(Object.keys(max).map((id) => [id, max[id] ? r2((got[id] / max[id]) * 100) : 0]));
};
