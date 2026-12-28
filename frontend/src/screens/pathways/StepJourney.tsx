import { Fragment, useMemo, useState } from "react";
import { ChevronRight, CircleAlert, Flag, FlagOff, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtHours } from "@/lib/util";
import { toast } from "@/store/core";
import { STAGE_TYPES, hourSlots, isGate, orderClashes, placeItem, stageSpans, viewItems, type Stage, type StageType, type ViewItem } from "@/store/pathways";
import { spacingLabel, useTrainings } from "@/store/trainings";
import { useMasters } from "@/store/masters";
import { DaySpacingField } from "../trainings/TrainingPage";
import { Button, Input, Segmented, Select, Stepper, Switch } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { Field } from "../shared/bits";
import type { StepProps } from "./Builder";
import { STAGE_TONE } from "./parts";

const WEEK = 7; // every day is a working day
const MONTH = 30;
type View = "day" | "week" | "month";
const VIEW: Record<View, { size: number; cols: number; label: string }> = { day: { size: 1, cols: WEEK, label: "Day" }, week: { size: WEEK, cols: 4, label: "Week" }, month: { size: MONTH, cols: 3, label: "Month" } };
const NONE = "var(--line-strong)";

/** One simple calendar: each course is a card on its day; drag it to another day.
    Stages are just coloured groups shown on top; a course's colour is its stage. */
export function StepJourney({ doc, locked, seq }: StepProps) {
  const tr = useTrainings((s) => s.docs);
  const items = useMemo(() => viewItems(doc), [doc, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const stages = doc.journey.stages;
  const [sel, setSel] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [view, setView] = useState<View>("day");
  const stageOf = (id: string) => stages.find((s) => s.trainingIds.includes(id));
  const tone = (id: string) => { const s = stageOf(id); return s ? STAGE_TONE[s.type] : NONE; };
  const last = items.length ? Math.max(...items.map((i) => i.end)) : 0;
  // No real dates in a pathway: cells are Day N, Week N (7 days) or Month N (30 days). Real dates only come
  // when a batch is formed. Every day counts, so each cell holds the pathway days that fall in it.
  const horizon = last + (view === "day" ? WEEK : view === "week" ? WEEK * 3 : MONTH * 2);
  const cellDays = useMemo(() => {
    const keyOf = (day: number) => String(view === "day" ? day : Math.ceil(day / (view === "week" ? WEEK : MONTH)));
    const out: number[][] = [];
    let prev = "";
    for (let day = 1; day <= Math.max(horizon, WEEK * 2); day++) { const k = keyOf(day); if (k !== prev) { out.push([]); prev = k; } out[out.length - 1].push(day); }
    return out;
  }, [view, horizon]);
  const cells = cellDays.length;
  const cellStart = (k: number) => cellDays[k - 1]?.[0] ?? 1;
  const cellEnd = (k: number) => { const c = cellDays[k - 1]; return c ? c[c.length - 1] : 1; };
  // A move that breaks the stage order is not saved: the course shakes, stays where it was, and the reason is shown.
  const [shake, setShake] = useState<string | null>(null);
  // Where a dropped course goes inside the day: after the courses that come before it (earlier functional heads,
  // or earlier in its own head's order) and before the ones that come after. So stage 1's last course dropped on a
  // day of stage 2 lands at the top of that day.
  const rank = (id: string) => { const k = stages.findIndex((s) => s.trainingIds.includes(id)); return k < 0 ? 1e6 : k * 1000 + stages[k].trainingIds.indexOf(id); };
  const placed = (id: string, day: number) => {
    const same = doc.items.filter((i) => i.trainingId !== id && i.startDay === day && !(i.durationUnit === "Days" && i.days > 1)).sort((a, b) => a.order - b.order);
    const at = same.findIndex((i) => rank(i.trainingId) > rank(id));
    return placeItem(doc.items, id, day, at < 0 ? same.length : at);
  };
  // The order of trainings inside a functional head is set on the Trainings page; the calendar may not change it.
  const orderBreaks = (vis: ViewItem[]) => { const slot = hourSlots(vis); return stages.flatMap((s) => s.trainingIds.slice(1).filter((b, j) => { const sa = slot.get(s.trainingIds[j]), sb = slot.get(b); return !!sa && !!sb && sb.from < sa.from; }).map((b) => ({ s, b }))); };
  const move = (id: string, day: number) => {
    const n = items.find((i) => i.trainingId === id)?.training.name ?? "";
    const next = viewItems({ ...doc, items: placed(id, day) });
    const was = new Set(orderBreaks(items).map((x) => x.b));
    const broke = orderBreaks(next).filter((x) => !was.has(x.b));
    if (broke.length) {
      toast(`${n} can't go there. Inside ${broke[0].s.name} the order is set on the Trainings page.`, { tone: "bad" });
      setShake(id); setTimeout(() => setShake(null), 600);
      return;
    }
    const before = new Set(orderClashes(items, stages).map((c) => c.trainingId));
    const bad = orderClashes(next, stages).filter((c) => !before.has(c.trainingId));
    if (bad.length) {
      const c = bad[0];
      const who = next.find((i) => i.trainingId === c.trainingId)?.training.name ?? n;
      toast(c.trainingId === id ? `${who} can't go there. It is in ${stages[c.stageIndex].name}, which starts after ${c.before.stage.name} ends.` : `That would put ${who} before ${c.before.stage.name} ends. Stage order can't be broken.`, { tone: "bad" });
      setShake(id); setTimeout(() => setShake(null), 600);
      return;
    }
    const at = doc.items.filter((i) => i.trainingId !== id && i.startDay === day && !(i.durationUnit === "Days" && i.days > 1)).sort((a, b) => a.order - b.order).findIndex((i) => rank(i.trainingId) > rank(id));
    seq((l) => placeItem(l, id, day, at < 0 ? undefined : at), `${n} → Day ${day}`);
  };
  const item = items.find((i) => i.trainingId === sel);
  const onCell = (k: number) => items.filter((i) => inCell(k, i.startDay));
  // Later days of a multi-day course (spread out by its spacing) show in every day, week or month they fall in.
  const covers = (k: number) => items.filter((i) => i.span > 1 && !inCell(k, i.startDay) && i.occ.some((d) => inCell(k, d)));
  const dayNo = (i: ViewItem, k: number) => i.occ.findIndex((d) => inCell(k, d)) + 1;
  const cellLabel = (k: number) => (view === "day" ? `Day ${k}` : view === "week" ? `Week ${k}` : `Month ${k}`);
  const cellDate = (k: number) => (view === "day" ? "" : `Day ${cellStart(k)}–${cellEnd(k)}`);
  const spans = stageSpans(items, stages);
  const clashes = orderClashes(items, stages);
  const clashOf = (id: string) => clashes.find((c) => c.trainingId === id);
  function inCell(k: number, day: number) { return day >= cellStart(k) && day <= cellEnd(k); }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* Stages in order, as a small guide. They are set up on the Define stages step. */}
      <div className="card-b flex flex-wrap items-center gap-1.5 px-3 py-2">
        <span className="t-label mr-1">Stages</span>
        {stages.map((s, i) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            {i > 0 && <ChevronRight aria-hidden className="size-4 text-fg-3" />}
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 font-semibold" style={{ background: `color-mix(in srgb, ${STAGE_TONE[s.type]} 14%, white)` }}>
              <span className="num grid size-5 place-items-center rounded-full text-[12px] text-white" style={{ background: STAGE_TONE[s.type] }}>{i + 1}</span>{s.name}
            </span>
          </span>
        ))}
        <span className="flex-1" />
        <Segmented size="sm" value={view} onChange={(v) => setView(v as View)} options={(["day", "week", "month"] as View[]).map((v) => ({ value: v, label: VIEW[v].label }))} />
      </div>

      <div className="flex min-h-0 flex-1 gap-2">
        {/* One row of day cards, side by side, scrolling sideways: no day sits on top of another. */}
        <section className="card-b min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden p-2">
          <div className="flex h-full gap-2">
            {Array.from({ length: cells }, (_, k) => k + 1).map((d) => (
              <div key={d} onDragOver={(e) => { if (!locked) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver(null)}
                onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, cellStart(d)); }}
                className={cn("flex h-full shrink-0 flex-col gap-1.5 overflow-y-auto rounded-[14px] bg-subtle/70 p-2.5 shadow-[inset_0_0_0_1px_var(--line)]", view === "day" ? "w-[230px]" : "w-[280px]", over === d && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
                <span className="flex items-baseline gap-1.5 px-0.5 text-[0.95em]">
                  <span className="num font-bold text-fg-3">{cellLabel(d)}</span>
                  {cellDate(d) && <span className="num font-semibold text-fg-3">{cellDate(d)}</span>}
                </span>
                {/* Later days of a spread-out course: full cards like the first day, on a tinted background. */}
                {covers(d).map((i) => <Course key={`r${i.trainingId}`} i={i} color={tone(i.trainingId)} on={sel === i.trainingId} locked onClick={() => setSel(i.trainingId)} repeat={`Day ${dayNo(i, d)} of ${i.span}`} />)}
                {/* Stage flags sit right next to the course that starts or finishes the stage, so a hand-over in the middle of a day reads in order. */}
                {onCell(d).map((i) => { const c = clashOf(i.trainingId); return (
                  <Fragment key={i.trainingId}>
                    {spans.filter((p) => p.first === i.trainingId).map((p) => <StageMark key={`s${p.stage.id}`} name={p.stage.name} n={p.index + 1} color={STAGE_TONE[p.stage.type]} edge="start" />)}
                    <Course i={i} color={tone(i.trainingId)} on={sel === i.trainingId} shake={shake === i.trainingId} locked={locked} onClick={() => setSel(i.trainingId)} clash={c ? (c.day === c.before.end ? `Starts before ${c.before.stage.name} ends. Drag it below ${items.find((x) => x.trainingId === c.before.last)?.training.name ?? "it"}.` : `Starts before ${c.before.stage.name} ends (Day ${c.before.end})`) : undefined} />
                    {spans.filter((p) => p.last === i.trainingId && inCell(d, p.end)).map((p) => <StageMark key={`e${p.stage.id}`} name={p.stage.name} n={p.index + 1} color={STAGE_TONE[p.stage.type]} edge="end" />)}
                  </Fragment>
                ); })}
                {spans.filter((p) => inCell(d, p.end) && !onCell(d).some((i) => i.trainingId === p.last)).map((p) => <StageMark key={`e${p.stage.id}`} name={p.stage.name} n={p.index + 1} color={STAGE_TONE[p.stage.type]} edge="end" />)}
              </div>
            ))}
          </div>
        </section>

        {item && (
          <aside className="card-b flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto p-4">
            <div className="flex items-start gap-2"><span className="t-title flex-1">{item.training.name}</span><Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setSel(null)}><X /></Button></div>
            <span className="t-meta">{fmtHours(item.training.hours)}</span>
            <fieldset disabled={locked} className="flex flex-col gap-3">
              <Field label="Starts on day"><Stepper value={item.startDay} min={1} max={365} label="Day" onChange={(d) => move(item.trainingId, d)} /></Field>
              <Field label="Duration"><Stepper value={item.durationUnit === "Days" ? item.days : 1} min={1} max={60} suffix="d" label="Days"
                onChange={(n) => seq((l) => l.map((x) => (x.trainingId === item.trainingId ? { ...x, durationUnit: "Days", days: n } : x)), `${item.training.name}: ${n} days`)} /></Field>
              {item.span > 1 && <DaySpacingField t={item.training} days={item.span} disabled={locked}
                onChange={(spacing) => useTrainings.getState().setWorkflow(item.trainingId, (x) => ({ ...x, spacing }))} />}
              <Field label="Stage"><span className="font-semibold">{stageOf(item.trainingId)?.name ?? "No stage"}</span></Field>
            </fieldset>
          </aside>
        )}
      </div>

    </div>
  );
}

/** Where a stage starts or ends on the calendar. */
function StageMark({ name, n, color, edge }: { name: string; n: number; color: string; edge: "start" | "end" }) {
  return (
    <span className="flex shrink-0 items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[0.75em] leading-tight font-bold" style={{ background: `color-mix(in srgb, ${color} 16%, white)`, color: `color-mix(in srgb, ${color} 80%, black)` }}>
      {edge === "start" ? <Flag className="size-3 shrink-0" /> : <FlagOff className="size-3 shrink-0" />}
      <span className="truncate">Stage {n} {edge === "start" ? "starts" : "ends"} · {name}</span>
    </span>
  );
}

/** A course card. `repeat` = a later day of a spread-out course (e.g. "Day 2 of 4"): same card on a tinted background. */
function Course({ i, color, on, locked, onClick, clash, shake, repeat }: { i: ViewItem; color: string; on: boolean; locked: boolean; onClick: () => void; clash?: string; shake?: boolean; repeat?: string }) {
  if (repeat) return (
    <button type="button" onClick={onClick} title={`${i.training.name} · ${repeat}`}
      className={cn("flex shrink-0 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left", on && "shadow-[0_0_0_2px_var(--primary)]")}
      style={{ borderLeft: `4px dashed ${color}`, background: `color-mix(in srgb, ${color} 13%, white)` }}>
      <span className="line-clamp-2 leading-snug font-bold">{i.training.name}</span>
      <span className="text-[0.75em] font-semibold" style={{ color: `color-mix(in srgb, ${color} 75%, black)` }}>{repeat}</span>
    </button>
  );
  return (
    <button type="button" draggable={!locked} onDragStart={(e) => { e.dataTransfer.setData("text/plain", i.trainingId); e.dataTransfer.effectAllowed = "move"; }} onClick={onClick}
      title={clash ? `${i.training.name} · ${clash}` : i.training.name} className={cn("flex shrink-0 flex-col gap-0.5 rounded-md bg-surface px-2.5 py-2 text-left shadow-card", shake && "shake shadow-[inset_0_0_0_2px_var(--bad)]", !locked && "cursor-grab active:cursor-grabbing", clash && "bg-bad-soft shadow-[inset_0_0_0_1.5px_var(--bad)]", on && "shadow-[0_0_0_2px_var(--primary)]")}
      style={{ borderLeft: `4px solid ${color}` }}>
      <span className="line-clamp-2 leading-snug font-bold">{i.training.name}</span>
      {clash && <span className="flex items-center gap-1 text-[0.75em] font-semibold text-bad"><CircleAlert className="size-3 shrink-0" /><span className="line-clamp-2">{clash}</span></span>}
      <span className="t-meta text-[0.75em]">{i.span > 1 ? `${i.span} days${i.training.spacing && i.training.spacing.mode !== "together" ? ` · ${spacingLabel(i.training.spacing)}` : ""}` : fmtHours(i.training.hours)}</span>
    </button>
  );
}

export function StageDialog({ s, locked, onClose, onChange, onDelete, onMove, index, count }: { s: Stage; locked: boolean; onClose: () => void; onChange: (p: Partial<Stage>) => void; onDelete: () => void; onMove: (d: number) => void; index: number; count: number }) {
  const roles = useMasters((st) => st.roles);
  return (
    <Dialog open onClose={onClose} width={440} title="Stage"
      footer={<>{!locked && <Button variant="ghost" className="mr-auto" onClick={onDelete}><Trash2 /> Delete</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      <fieldset disabled={locked} className="flex flex-col gap-3">
        <Field label="Name"><Input value={s.name} onChange={(e) => onChange({ name: e.target.value })} /></Field>
        <Field label="Kind"><Select value={s.type} onChange={(e) => { const type = e.target.value as StageType; onChange(isGate({ type }) ? { type, trainingIds: [] } : { type }); }}>{STAGE_TYPES.map((t) => <option key={t.value}>{t.value}</option>)}</Select></Field>

        <Field label="Order"><span className="flex items-center gap-2"><Button size="sm" variant="ghost" disabled={index <= 0} onClick={() => onMove(-1)}>← Earlier</Button><span className="num font-semibold">{index + 1} of {count}</span><Button size="sm" variant="ghost" disabled={index >= count - 1} onClick={() => onMove(1)}>Later →</Button></span></Field>
        {/* Allocation / Decision: no trainings, no tries. The "Decision by" role approves each person in Approvals. */}
        {isGate(s) ? (
          <Field label="Decision by">
            <Select aria-label="Decision by" value={s.decidedBy ?? ""} onChange={(e) => onChange({ decidedBy: e.target.value || undefined })} className={cn(!s.decidedBy && "shadow-[inset_0_0_0_1.5px_var(--bad)]")}>
              <option value="">Pick a role…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        ) : <>
          {index > 0 && <label className="flex items-center justify-between gap-2"><span className="t-label">Wait for earlier stages</span><Switch checked={s.needsPrevious} onChange={(needsPrevious) => onChange({ needsPrevious })} label="Wait for earlier stages" /></label>}
          <Field label="Tries allowed"><Stepper value={s.attempts} min={1} max={9} label="Attempts" onChange={(attempts) => onChange({ attempts })} /></Field>
          <Field label="After the last failed try">
            <Segmented size="sm" value={s.onFail} onChange={(v) => onChange({ onFail: v as Stage["onFail"] })} options={[{ value: "Retest", label: "Retest" }, { value: "Escalate", label: "Someone decides" }]} />
            {s.onFail === "Escalate" && <Select className="mt-2" aria-label="Who decides" value={s.escalateTo ?? ""} onChange={(e) => onChange({ escalateTo: e.target.value || undefined, decisions: s.decisions.length ? s.decisions : ["Retrain", "Move to another station"] })}><option value="">Who decides…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}
          </Field>
        </>}
      </fieldset>
    </Dialog>
  );
}
