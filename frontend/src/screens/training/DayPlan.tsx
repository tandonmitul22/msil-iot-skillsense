import { useEffect, useState, type DragEvent } from "react";
import { CalendarRange, Check, ChevronLeft, ChevronRight, CircleAlert, ClipboardCheck, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { plural, uid } from "@/lib/util";
import { addDays, batchDay, currentTest, daysBetween, defaultPlan, testsOf, today, topicDays, topicsLabel, useEvaluation, type Batch, type BatchTest, type FinalBy } from "@/store/evaluation";
import { minDaysOf, type Training } from "@/store/trainings";
import { Badge, Button, Input, Segmented, Select } from "@/ui";
import { MultiSelect } from "@/ui/MultiSelect";
import { Dialog, HoldButton } from "@/ui/overlay";
import { fmtDay } from "./shared";

const DAY_TONES = ["primary", "ok", "ai", "accent", "lane-c", "lane-d", "bad"];
export const dayTone = (d: number) => DAY_TONES[(d - 1) % DAY_TONES.length];
/** Sub-topic colours on the schedule calendar: one sub-topic has the same colour on every day it is taught. */
const SUB_TONES: [string, string][] = [["primary-soft", "primary-text"], ["ok-soft", "ok-ink"], ["ai-soft", "ai-ink"], ["accent-soft", "accent-ink"], ["lane-c-soft", "lane-c-ink"], ["lane-d-soft", "lane-d-ink"], ["lane-a-soft", "lane-a-ink"]];

/** A batch's schedule as the trainer plans it (24 Dec). Dates are kept as days after the start date, so a new start
    date moves the whole plan. `plan`: sub-topic -> the days it is taught on (one sub-topic can take several days);
    `at`: test id -> its day. The batch days are every date with something on it; the start date is always Day 1. */
export type Schedule = { plan: Record<string, number[]>; tests: BatchTest[]; at: Record<string, number>; finalBy: FinalBy };
/** The batch days as days after the start, in order. */
export const schedDays = (s: Schedule) => [...new Set([0, ...Object.values(s.plan).flat(), ...s.tests.map((x) => s.at[x.id] ?? 0)])].sort((a, b) => a - b);
/** New batch: the training's minimum days, day after day, sub-topics spread evenly, one final test on the last day. */
export const scheduleFor = (t: Training): Schedule => {
  const n = minDaysOf(t);
  const id = uid("tst");
  const plan = defaultPlan(t.subtopics.map((s) => s.title), n);
  return { plan: Object.fromEntries(Object.entries(plan).map(([s, d]) => [s, [d - 1]])), tests: [{ id, name: "Final test", topics: [], day: n }], at: { [id]: n - 1 }, finalBy: "final" };
};
/** A saved batch as a schedule (older batches run day after day). */
export const scheduleOf = (b: Batch, subs: string[]): Schedule => {
  const offs = Array.from({ length: b.days }, (_, i) => daysBetween(b.date, batchDay(b, i + 1)));
  const at = (d: number) => offs[Math.max(1, Math.min(b.days, d)) - 1] ?? 0;
  const tests = testsOf(b);
  return { plan: Object.fromEntries(subs.map((s) => [s, topicDays(b, s).map(at)])), tests, at: Object.fromEntries(tests.map((x) => [x.id, at(x.day)])), finalBy: b.finalBy ?? "final" };
};
/** What the batch keeps: the number of days, their dates (days after the start) and day numbers for sub-topics and tests. */
export const scheduleToBatch = (s: Schedule) => {
  const offs = schedDays(s);
  const day = (o: number) => offs.indexOf(o) + 1;
  return {
    days: offs.length, offsets: offs,
    plan: Object.fromEntries(Object.entries(s.plan).map(([k, v]) => [k, [...new Set(v)].sort((a, b) => a - b).map(day)])),
    tests: s.tests.map((x) => ({ ...x, day: day(s.at[x.id] ?? 0) })),
    finalBy: (s.tests.length > 1 ? s.finalBy : "final") as FinalBy,
  };
};
/** The earliest date a test may be on (days after the start): the last day any sub-topic it covers is taught
    (a whole-course test: every sub-topic). A test is held after the teaching of that day. */
export const earliestFor = (s: Pick<Schedule, "plan">, x: Pick<BatchTest, "topics">, subs: string[]) =>
  Math.max(0, ...(x.topics.length ? x.topics : subs).map((k) => Math.max(0, ...(s.plan[k] ?? []))));
/** Why the schedule cannot be saved yet, or null. Every sub-topic needs a day; the batch needs the training's minimum
    days; no test may come before a sub-topic it covers is taught (tests already held are left as they were). */
export const scheduleProblem = (subs: string[], min: number, s: Schedule, taken: string[] = [], start?: string) => {
  const missing = subs.filter((x) => !s.plan[x]?.length);
  if (missing.length) return `Put ${missing.length === 1 ? missing[0] : `${missing.length} sub-topics`} on a day`;
  const n = schedDays(s).length;
  if (n < min) return `This training needs at least ${plural(min, "day")}. Drag a sub-topic onto one more date.`;
  const early = s.tests.find((x) => !taken.includes(x.id) && (s.at[x.id] ?? 0) < earliestFor(s, x, subs));
  if (early) {
    const e = earliestFor(s, early, subs);
    const late = (early.topics.length ? early.topics : subs).filter((k) => Math.max(0, ...(s.plan[k] ?? [])) === e);
    return `${early.name} is before ${late.join(", ")} is taught. Move it to ${start ? fmtDay(addDays(start, e)) : "that day"} or later.`;
  }
  return null;
};

/** What is being dragged: a sub-topic (from the list, or from a date) or a test (from a date). */
type Drag = { sub?: string; test?: string; from?: number };
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Month calendar from the start date. Sub-topics are dropped on dates; each date with something on it is a batch day. */
function PlanCalendar({ start, value, subs, tone, lockedSub, taken = [], onDrop, onRemove, onDragTest, blockedBefore, refused }: {
  start: string; value: Schedule; subs: string[]; tone: (s: string) => [string, string]; lockedSub?: (s: string) => boolean; taken?: string[];
  onDrop: (o: number, d: Drag) => void; onRemove: (s: string, o: number) => void;
  /** A test is picked up (its id) or put down (null). */ onDragTest: (id: string | null) => void;
  /** While a test is dragged: dates before this one are not allowed (its sub-topics are taught later). */ blockedBefore: number | null;
  /** The date that just refused a drop (it shakes); `n` restarts the shake on a second try. */ refused: { o: number; n: number } | null;
}) {
  const s0 = new Date(`${start}T00:00:00Z`);
  const [ym, setYm] = useState({ y: s0.getUTCFullYear(), m: s0.getUTCMonth() });
  // A new start date (New batch, step 4) opens its month.
  useEffect(() => setYm({ y: s0.getUTCFullYear(), m: s0.getUTCMonth() }), [start]); // eslint-disable-line react-hooks/exhaustive-deps
  const [over, setOver] = useState<number | null>(null);
  const offs = schedDays(value);
  const lead = (new Date(Date.UTC(ym.y, ym.m, 1)).getUTCDay() + 6) % 7; // Monday first
  const count = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate();
  const move = (n: number) => setYm(({ y, m }) => { const d = new Date(Date.UTC(y, m + n, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() }; });
  const atStart = ym.y === s0.getUTCFullYear() && ym.m === s0.getUTCMonth();
  // The start month begins at the week of the start date (earlier weeks cannot be used).
  const all = [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const cells = atStart ? all.slice(Math.floor((lead + s0.getUTCDate() - 1) / 7) * 7) : all;
  const t0 = today();
  const read = (e: DragEvent) => { try { return JSON.parse(e.dataTransfer.getData("text/plain")) as Drag; } catch { return null; } };
  const last = addDays(start, offs[offs.length - 1]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        {/* Holding a dragged sub-topic over an arrow turns the month, so it can go to a date weeks or months later. */}
        <button type="button" aria-label="Previous month" disabled={atStart} onClick={() => move(-1)} onDragEnter={() => !atStart && move(-1)} onDragOver={(e) => e.preventDefault()} className="grid size-9 place-items-center rounded-full enabled:hover:bg-subtle disabled:opacity-30"><ChevronLeft className="size-5" /></button>
        <span className="t-sub min-w-[190px] text-center">{new Date(Date.UTC(ym.y, ym.m, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
        <button type="button" aria-label="Next month" onClick={() => move(1)} onDragEnter={() => move(1)} onDragOver={(e) => e.preventDefault()} className="grid size-9 place-items-center rounded-full hover:bg-subtle"><ChevronRight className="size-5" /></button>
        <span className="t-meta ml-auto font-semibold">{plural(offs.length, "day")} · {fmtDay(start)}{offs.length > 1 ? ` → ${fmtDay(last)}` : ""}</span>
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {WEEK.map((w) => <span key={w} className="t-label py-0.5 text-center">{w}</span>)}
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} />;
          const iso = `${ym.y}-${pad(ym.m + 1)}-${pad(d)}`;
          const o = daysBetween(start, iso);
          const before = o < 0;
          const dn = offs.indexOf(o) + 1;
          const here = subs.filter((s) => (value.plan[s] ?? []).includes(o));
          const tests = value.tests.filter((x) => (value.at[x.id] ?? 0) === o);
          // A dragged test cannot land before its sub-topics are taught: those dates refuse the drop and look off.
          const noTest = blockedBefore !== null && o < blockedBefore;
          const closed = before || noTest;
          const hit = refused?.o === o;
          // Every date takes the drop; a date that is not allowed shakes and the reason shows under the calendar.
          return (
            <div key={`${iso}-${hit ? refused.n : 0}`} data-date={iso}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = closed ? "none" : "move"; if (over !== o) setOver(o); }}
              onDragLeave={() => setOver((v) => (v === o ? null : v))}
              onDrop={(e) => { e.preventDefault(); setOver(null); const x = read(e); if (x) onDrop(o, x); }}
              className={cn("flex min-h-[96px] min-w-0 flex-col gap-1 rounded-[12px] p-1.5 transition-colors",
                before ? "text-fg-3 opacity-45" : dn ? "bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]" : "bg-subtle/60",
                noTest && !before && "bg-bad-soft/50 opacity-60",
                over === o && !closed && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]",
                hit && "shake bg-bad-soft opacity-100 shadow-[inset_0_0_0_2px_var(--bad)]")}>
              <div className="flex items-center gap-1">
                <span className={cn("num grid size-6 place-items-center rounded-full text-[0.875em] font-bold", iso === t0 && "shadow-[inset_0_0_0_1.5px_var(--primary)]")}>{d}</span>
                {dn > 0 && <span className="ml-auto rounded-full bg-primary px-2 text-[0.75em] leading-[1.6] font-bold text-white">Day {dn}</span>}
              </div>
              {here.map((s) => {
                const locked = !!lockedSub?.(s);
                const [bg, fg] = tone(s);
                return (
                  <span key={s} title={s} draggable={!locked} onDragStart={(e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ sub: s, from: o })); e.dataTransfer.effectAllowed = "move"; }}
                    className={cn("flex min-w-0 items-center gap-1 rounded-[8px] py-0.5 pr-0.5 pl-1.5 text-[0.8em] font-bold", !locked && "cursor-grab active:cursor-grabbing")} style={{ background: `var(--${bg})`, color: `var(--${fg})` }}>
                    {locked && <Check className="size-3 shrink-0" strokeWidth={3} />}
                    <span className="min-w-0 flex-1 truncate">{s}</span>
                    {!locked && <button type="button" aria-label={`Remove ${s} from ${fmtDay(iso)}`} onClick={() => onRemove(s, o)} className="grid size-4 shrink-0 place-items-center rounded-full opacity-60 hover:bg-surface hover:opacity-100"><X className="size-3" /></button>}
                  </span>
                );
              })}
              {tests.map((x) => {
                const held = taken.includes(x.id);
                return (
                  <span key={x.id} title={`${x.name} · ${topicsLabel(x)}${held ? " · held" : ""}`} draggable={!held} data-test={x.id}
                    onDragStart={(e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ test: x.id, from: o })); e.dataTransfer.effectAllowed = "move"; onDragTest(x.id); }}
                    onDragEnd={() => onDragTest(null)}
                    className={cn("flex min-w-0 items-center gap-1 rounded-[8px] bg-surface px-1.5 py-0.5 text-[0.8em] font-bold shadow-[inset_0_0_0_1.5px_var(--primary)]", held ? "text-ok-ink shadow-[inset_0_0_0_1.5px_var(--ok)]" : "cursor-grab text-primary-text active:cursor-grabbing")}>
                    {held ? <Check className="size-3 shrink-0" strokeWidth={3} /> : <ClipboardCheck className="size-3 shrink-0" />}<span className="truncate">{x.name}</span>
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Sub-topics dragged onto a calendar from the start date, the tests, and "Passed by". `taken`: tests already held. */
export function ScheduleEditor({ t, start, value, onChange, lockedSub, taken = [], subs: only }: { t: Training; start: string; value: Schedule; onChange: (s: Schedule) => void; lockedSub?: (sub: string) => boolean; taken?: string[]; subs?: string[] }) {
  const subs = only ?? t.subtopics.map((s) => s.title);
  const { plan, tests, at, finalBy } = value;
  const offs = schedDays(value);
  const dayNo = (o: number) => offs.indexOf(o) + 1;
  const set = (p: Partial<Schedule>) => onChange({ ...value, ...p });
  const tone = (s: string) => SUB_TONES[Math.max(0, subs.indexOf(s)) % SUB_TONES.length];
  // From the list: one more day for that sub-topic. From a date: move it to the new date.
  // The last test stays on the last day when a later day is added (unless it was already held).
  // A test moves to the date it is dropped on, never before its sub-topics are taught (the calendar refuses those dates).
  const [dragTest, setDragTest] = useState<string | null>(null);
  const earliest = (x: BatchTest) => earliestFor(value, x, subs);
  const dragged = tests.find((x) => x.id === dragTest);
  // A drop that is not allowed: the date shakes and the exact reason shows under the calendar.
  const [refused, setRefused] = useState<{ o: number; n: number; msg: string } | null>(null);
  const refuse = (o: number, msg: string) => setRefused((r) => ({ o, msg, n: (r?.n ?? 0) + 1 }));
  const drop = (o: number, d: Drag) => {
    setDragTest(null);
    if (o < 0) return refuse(o, `Nothing can go before the start date (${fmtDay(start)}).`);
    if (d.test) {
      const x = tests.find((y) => y.id === d.test);
      if (!x || taken.includes(x.id)) return;
      const e = earliest(x);
      if (o < e) {
        const late = (x.topics.length ? x.topics : subs).filter((k) => Math.max(0, ...(plan[k] ?? [])) === e);
        return refuse(o, `${x.name} can't be on ${fmtDay(addDays(start, o))}: ${late.join(", ")} ${late.length === 1 ? "is" : "are"} taught on ${fmtDay(addDays(start, e))}. Put it on that day or later.`);
      }
      setRefused(null);
      return set({ at: { ...at, [x.id]: o } });
    }
    if (!d.sub || !subs.includes(d.sub) || lockedSub?.(d.sub)) return;
    setRefused(null);
    const sub = d.sub;
    const cur = plan[sub] ?? [];
    const next = d.from === undefined ? [...cur, o] : cur.map((x) => (x === d.from ? o : x));
    const p = { ...plan, [sub]: [...new Set(next)].sort((a, b) => a - b) };
    const last = tests[tests.length - 1];
    const end = offs[offs.length - 1];
    const follow = !!last && !taken.includes(last.id) && (at[last.id] ?? 0) === end && o > end;
    const a = follow ? { ...at, [last.id]: o } : { ...at };
    // A test whose sub-topic now ends later moves with it, so no test comes before its teaching.
    tests.forEach((x) => { if (!taken.includes(x.id)) { const e = earliestFor({ plan: p }, x, subs); if ((a[x.id] ?? 0) < e) a[x.id] = e; } });
    set({ plan: p, at: a });
  };
  const remove = (s: string, o: number) => set({ plan: { ...plan, [s]: (plan[s] ?? []).filter((x) => x !== o) } });
  // Picking a test's sub-topics moves it later when one of them is taught after its date.
  const setTest = (id: string, p: Partial<BatchTest>) => {
    const next = tests.map((x) => (x.id === id ? { ...x, ...p } : x));
    const x = next.find((y) => y.id === id)!;
    const e = earliestFor(value, x, subs);
    set({ tests: next, ...(p.topics && !taken.includes(id) && (at[id] ?? 0) < e ? { at: { ...at, [id]: e } } : {}) });
  };
  // A new test goes on the day before the final test (the final test stays last). With more than one test the average decides by default.
  const addTest = () => {
    const last = tests[tests.length - 1];
    const beforeFinal = !!last && last.name === "Final test" && !taken.includes(last.id);
    const id = uid("tst");
    const end = offs[offs.length - 1];
    const x: BatchTest = { id, name: `Test ${beforeFinal ? tests.length : tests.length + 1}`, topics: [], day: 1 };
    // Not before what it covers is taught (a new test covers the whole course until its sub-topics are picked).
    const o = Math.max(earliest(x), beforeFinal ? offs[Math.max(0, offs.indexOf(at[last.id] ?? end) - 1)] : end);
    set({ tests: beforeFinal ? [...tests.slice(0, -1), x, last] : [...tests, x], at: { ...at, [id]: o }, finalBy: tests.length === 1 ? "average" : finalBy });
  };
  const removeTest = (id: string) => { const { [id]: _gone, ...rest } = at; void _gone; set({ tests: tests.filter((y) => y.id !== id), at: rest }); };
  const problem = scheduleProblem(subs, minDaysOf(t), value, taken, start);
  const emptyStart = !problem && !subs.some((s) => plan[s]?.includes(0)) && !tests.some((x) => (at[x.id] ?? 0) === 0);
  return (
    <div className="flex flex-col gap-5">
      {subs.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-3"><span className="t-sub">Sub-topics</span><span className="t-meta">Drag onto a date. Drag again for more days. Tests can be dragged too.</span></div>
          <div className="flex flex-wrap gap-2">
            {subs.map((s) => {
              const n = plan[s]?.length ?? 0;
              const locked = !!lockedSub?.(s);
              const [bg, fg] = tone(s);
              return (
                <span key={s} draggable={!locked} onDragStart={(e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ sub: s })); e.dataTransfer.effectAllowed = "copyMove"; }} /* the day cells ask for "move": "copy" alone was refused, so a removed sub-topic could not be dragged back (issue 21) */ data-sub={s}
                  className={cn("inline-flex h-9 items-center gap-1.5 rounded-full pr-1.5 pl-2 font-semibold", !locked && "cursor-grab active:cursor-grabbing")} style={{ background: `var(--${bg})`, color: `var(--${fg})` }}>
                  {locked ? <Check className="size-4" strokeWidth={3} /> : <GripVertical className="size-4 opacity-60" />}{s}
                  <span className={cn("rounded-full px-2 text-[0.8em] leading-[1.7] font-bold", n ? "bg-surface" : "bg-warn text-white")}>{n ? plural(n, "day") : "Not planned"}</span>
                </span>
              );
            })}
          </div>
        </section>
      )}
      <PlanCalendar start={start} value={value} subs={subs} tone={tone} lockedSub={lockedSub} taken={taken} onDrop={drop} onRemove={remove} onDragTest={setDragTest} blockedBefore={dragged ? earliest(dragged) : null} refused={refused} />
      {refused && <p role="alert" className="flex items-start gap-2 rounded-[14px] bg-bad-soft px-3 py-2 font-semibold text-bad-ink"><CircleAlert className="mt-0.5 size-4 shrink-0" /><span className="flex-1">{refused.msg}</span><button type="button" aria-label="Close" onClick={() => setRefused(null)}><X className="size-4" /></button></p>}
      {(problem || emptyStart) && <p className="font-semibold text-warn-ink">{problem ?? `Nothing is planned on Day 1 (${fmtDay(start)}).`}</p>}
      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-3"><span className="t-sub flex-1">Tests</span><Button size="sm" onClick={addTest}><Plus /> Add test</Button></div>
        <ol className="flex flex-col gap-1.5">
          {tests.map((x, i) => {
            const held = taken.includes(x.id);
            return (
              <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
                <span className="num grid size-7 shrink-0 place-items-center rounded-full bg-surface text-[12px] shadow-card">{i + 1}</span>
                <Input disabled={held} value={x.name} onChange={(e) => setTest(x.id, { name: e.target.value })} aria-label={`Test ${i + 1} name`} className="w-44" />
                {subs.length > 0 ? (
                  <span className="min-w-[220px] flex-1">
                    <MultiSelect aria-label={`Test ${i + 1} covers`} disabled={held} value={x.topics} onChange={(topics) => setTest(x.id, { topics })} placeholder="Whole course" options={subs.map((s) => ({ value: s, label: s }))} />
                  </span>
                ) : <span className="flex-1 font-semibold text-fg-2">Whole course</span>}
                <Select disabled={held} value={String(at[x.id] ?? 0)} onChange={(e) => set({ at: { ...at, [x.id]: Number(e.target.value) } })} className="w-40" aria-label={`Test ${i + 1} day`}>
                  {offs.filter((o) => held || o >= earliest(x) || o === (at[x.id] ?? 0)).map((o) => <option key={o} value={o}>Day {dayNo(o)} · {fmtDay(addDays(start, o))}</option>)}
                </Select>
                {held ? <Badge tone="ok"><Check />Held</Badge> : <HoldButton size="icon-sm" variant="ghost" label={`Remove test ${i + 1}`} disabled={tests.length < 2} onDone={() => removeTest(x.id)}><Trash2 /></HoldButton>}
              </li>
            );
          })}
        </ol>
      </section>
      {tests.length > 1 && (
        <section className="flex flex-wrap items-center gap-3">
          <span className="t-sub">Passed by</span>
          <Segmented value={finalBy} onChange={(v) => set({ finalBy: v })} options={[{ value: "average", label: "Average of all tests" }, { value: "final", label: "Final test" }]} />
          <span className="t-meta">A missed test counts 0 and shows absent</span>
        </section>
      )}
    </div>
  );
}

/** The batch's schedule, always on the batch page, with Edit (until the batch is sent for approval). */
export function ScheduleCard({ b, t, canEdit }: { b: Batch; t: Training; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const tests = testsOf(b);
  const cur = currentTest(b);
  const subs = (b.focus?.length ? b.focus : t.subtopics.map((s) => s.title));
  const daysOf = (d: number) => subs.filter((s) => topicDays(b, s).includes(d));
  const locked = ["Approval", "Done"].includes(b.status);
  return (
    <section className="card-b flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <CalendarRange className="size-5 text-primary-text" />
        <h2 className="t-section flex-1">Schedule <span className="t-meta font-semibold">{b.days === 1 ? "1 day" : `${b.days} days`} · from {fmtDay(b.date)}</span></h2>
        {tests.length > 1 && <Badge tone="primary">Passed by {(b.finalBy ?? "final") === "average" ? "the average of all tests" : "the final test"}</Badge>}
        {canEdit && !locked && <Button size="sm" onClick={() => setOpen(true)}><Pencil /> Edit</Button>}
      </div>
      <div className="edge-fade-x flex gap-2 overflow-x-auto pb-1">
        {Array.from({ length: b.days }, (_, i) => i + 1).map((d) => {
          const list = daysOf(d);
          const dayTests = tests.filter((x) => x.day === d);
          return (
            <div key={d} className="flex min-w-[170px] flex-1 flex-col gap-1.5 rounded-[14px] p-2.5" style={{ background: `color-mix(in srgb, var(--${dayTone(d)}-soft) 60%, transparent)` }}>
              <span className="flex items-center gap-2"><b>Day {d}</b><span className="t-meta">{fmtDay(batchDay(b, d))}</span></span>
              {list.map((s) => <span key={s} className={cn("truncate text-[0.875em] font-semibold", b.delivered.includes(s) ? "text-ok-ink" : "text-fg-2")}>{b.delivered.includes(s) && "✓ "}{s}</span>)}
              {!list.length && !dayTests.length && <span className="t-meta">Nothing planned</span>}
              {dayTests.map((x) => {
                const held = (b.taken ?? []).some((y) => y.testId === x.id);
                return (
                  <span key={x.id} className={cn("flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.8em] font-bold [&_svg]:size-3.5", held ? "bg-ok text-white" : cur?.id === x.id ? "bg-primary text-white" : "bg-surface text-fg-2 shadow-card")} title={topicsLabel(x)}>
                    {held ? <Check /> : <ClipboardCheck />}{x.name}{x.topics.length ? ` · ${x.topics.length === 1 ? x.topics[0] : `${x.topics.length} sub-topics`}` : ""}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
      {open && <ScheduleDialog b={b} t={t} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** Change the schedule of a running batch. Sub-topics already taught and tests already held stay as they are. */
export function ScheduleDialog({ b, t, onClose }: { b: Batch; t: Training; onClose: () => void }) {
  const subs = b.focus?.length ? b.focus : t.subtopics.map((s) => s.title);
  const [value, setValue] = useState<Schedule>(() => scheduleOf(b, subs));
  const taken = (b.taken ?? []).map((x) => x.testId);
  const problem = scheduleProblem(subs, minDaysOf(t), value, taken, b.date);
  const save = () => {
    const E = useEvaluation.getState();
    const out = scheduleToBatch(value);
    E.setPlan(b.id, out.days, out.plan, out.offsets);
    E.setTests(b.id, out.tests, out.finalBy);
    onClose();
  };
  return (
    <Dialog open onClose={onClose} width={1000} icon={<CalendarRange className="size-5" />} title="Schedule" description={`${t.name} · from ${fmtDay(b.date)}`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!problem} onClick={save}><Check /> Save schedule</Button></>}>
      <ScheduleEditor t={t} start={b.date} value={value} onChange={setValue} subs={subs} lockedSub={(s) => b.delivered.includes(s)} taken={taken} />
    </Dialog>
  );
}
