import { useMemo, useState, type ReactNode } from "react";
import { DndContext, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Award, CalendarClock, Lock, Plus, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { getZoom } from "@/lib/scale";
import { DAYS_PER_MONTH, DAYS_PER_WEEK, HOURS_PER_DAY, dayLoad, type ViewItem } from "@/store/pathways";
import { rewardNames, type Frequency } from "@/store/trainings";
import { ReqMark } from "@/ui/b";
import { METHOD_ICON } from "../shared/bits";

export type View = "day" | "week" | "month";
const COL = 196;
const laneColor = (l: string) => `var(--lane-${l.toLowerCase()})`;

type Props = {
  items: ViewItem[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Move a training to a day; `index` = position among that day's single-day trainings. */
  onMove: (trainingId: string, day: number, index?: number) => void;
  locked: boolean;
  view: View;
  onOpenDay: (day: number) => void;
};

export function Timeline(p: Props) {
  if (p.view === "day") return <DayView {...p} />;
  return <PeriodView {...p} />;
}

/* ---------- Day view: one column per day, trainings stacked in order; multi-day bars on top ---------- */
function DayView({ items, selected, onSelect, onMove, locked }: Props) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [dragging, setDragging] = useState<ViewItem | null>(null);
  const last = items.length ? Math.max(...items.map((i) => i.end)) : 0;
  const days = Math.max(6, last + 2);
  const load = useMemo(() => dayLoad(items), [items]);
  const bars = items.filter((i) => i.span > 1);
  const tracks = useMemo(() => {
    const t: ViewItem[][] = [];
    bars.forEach((b) => { const k = t.findIndex((tr) => tr.every((x) => x.end < b.startDay || x.startDay > b.end)); if (k >= 0) t[k].push(b); else t.push([b]); });
    return t;
  }, [bars]);
  const end = (e: DragEndEvent) => {
    setDragging(null);
    const id = String(e.active.id);
    const it = items.find((i) => i.trainingId === id);
    if (!it) return;
    if (it.span > 1) { const d = Math.max(1, it.startDay + Math.round(e.delta.x / (COL * getZoom()))); if (d !== it.startDay) onMove(id, d); return; }
    const over = e.over?.id ? String(e.over.id) : null;
    if (!over) return;
    const [kind, a, b] = over.split(":");
    if (kind === "before") { const tgt = items.find((i) => i.trainingId === b); if (tgt && tgt.trainingId !== id) { const list = items.filter((i) => i.span === 1 && i.startDay === tgt.startDay && i.trainingId !== id); onMove(id, tgt.startDay, list.findIndex((i) => i.trainingId === tgt.trainingId)); } }
    if (kind === "end") onMove(id, Number(a), items.filter((i) => i.span === 1 && i.startDay === Number(a) && i.trainingId !== id).length);
  };
  /** Keyboard way to move a card (same result as dragging): Alt + ← / → changes the day, Alt + ↑ / ↓ the order in the day. */
  const key = (it: ViewItem, k: string) => {
    if (k === "ArrowLeft" || k === "ArrowRight") { const d = Math.max(1, it.startDay + (k === "ArrowLeft" ? -1 : 1)); if (d === it.startDay) return; onMove(it.trainingId, d); }
    else if (it.span === 1) {
      const list = items.filter((i) => i.span === 1 && i.startDay === it.startDay);
      const to = list.findIndex((i) => i.trainingId === it.trainingId) + (k === "ArrowUp" ? -1 : 1);
      if (to < 0 || to >= list.length) return;
      onMove(it.trainingId, it.startDay, to);
    } else return;
    // The card is drawn again in its new place; keep the keyboard on it.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-tid="${CSS.escape(it.trainingId)}"]`)?.focus());
  };
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setDragging(items.find((i) => i.trainingId === String(e.active.id)) ?? null)} onDragCancel={() => setDragging(null)} onDragEnd={end}>
      <div className="edge-fade-x h-full min-h-0 overflow-auto" onClick={(e) => e.target === e.currentTarget && onSelect(null)}>
        <div style={{ width: days * COL }} className="relative min-h-full">
          <div className="sticky top-0 z-(--z-sticky) flex bg-surface/95 backdrop-blur">
            {Array.from({ length: days }, (_, k) => {
              const d = k + 1;
              const h = load.get(d) ?? 0;
              return (
                <div key={d} className="flex shrink-0 flex-col gap-1.5 border-r border-line px-3 py-2.5" style={{ width: COL }}>
                  <span className="flex items-center justify-between"><span className="font-display">Day {d}</span><span className={cn("num text-[0.875em]", h > HOURS_PER_DAY ? "text-bad" : "text-fg-3")}>{h ? `${+h.toFixed(2)} / 8 h` : d > last ? "free" : ""}</span></span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-subtle"><span className={cn("block h-full rounded-full", h > HOURS_PER_DAY ? "bg-bad" : "bg-primary")} style={{ width: `${Math.min(100, (h / HOURS_PER_DAY) * 100)}%` }} /></span>
                </div>
              );
            })}
          </div>
          {tracks.length > 0 && (
            <div className="border-b border-line bg-subtle/50 py-2">
              {tracks.map((tr, k) => (
                <div key={k} className="relative h-[52px]">
                  {tr.map((b) => (
                    <div key={b.trainingId} className="absolute top-1" style={{ left: (b.startDay - 1) * COL + 6, width: b.span * COL - 12 }}>
                      <Card item={b} selected={selected === b.trainingId} onSelect={onSelect} onKey={key} locked={locked} bar />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
          <div className="flex">
            {Array.from({ length: days }, (_, k) => {
              const d = k + 1;
              const list = items.filter((i) => i.span === 1 && i.startDay === d);
              return (
                <div key={d} className="flex min-h-[420px] shrink-0 flex-col border-r border-line p-2" style={{ width: COL }} onClick={(e) => e.target === e.currentTarget && onSelect(null)}>
                  {list.map((i, idx) => (
                    <Slot key={i.trainingId} id={`before:${d}:${i.trainingId}`} active={!!dragging && dragging.span === 1 && dragging.trainingId !== i.trainingId}>
                      <Card item={i} n={idx + 1} selected={selected === i.trainingId} onSelect={onSelect} onKey={key} locked={locked} />
                    </Slot>
                  ))}
                  <Slot id={`end:${d}`} active={!!dragging && dragging.span === 1} grow><span /></Slot>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </DndContext>
  );
}

function Slot({ id, active, children, grow }: { id: string; active: boolean; children: ReactNode; grow?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !active });
  return (
    <div ref={setNodeRef} className={cn("relative pt-2", grow && "min-h-12 flex-1")}>
      {active && isOver && <span className="absolute inset-x-1 top-0.5 h-1 rounded-full bg-primary" />}
      {children}
    </div>
  );
}

function Card({ item, n, selected, onSelect, onKey, locked, bar }: { item: ViewItem; n?: number; selected: boolean; onSelect: (id: string) => void; onKey: (it: ViewItem, key: string) => void; locked: boolean; bar?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: item.trainingId, disabled: locked });
  const t = item.training;
  const M = METHOD_ICON[item.eff.method];
  const reward = rewardNames(item.eff);
  const keys = bar ? "Alt+ArrowLeft Alt+ArrowRight" : "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown";
  return (
    <button ref={setNodeRef} type="button" {...attributes} {...listeners} data-tid={item.trainingId} onClick={() => onSelect(item.trainingId)}
      aria-roledescription={locked ? undefined : "movable training"} aria-describedby={undefined} aria-keyshortcuts={locked ? undefined : keys}
      title={locked ? undefined : bar ? "Drag, or Alt + ← / →, to change the day" : "Drag, or Alt + ← / → to change the day and Alt + ↑ / ↓ to change the order"}
      onKeyDown={(e) => { if (locked || !e.altKey || !e.key.startsWith("Arrow")) return; e.preventDefault(); onKey(item, e.key); }}
      style={{ transform: transform ? `translate3d(${transform.x / getZoom()}px,${bar ? 0 : transform.y / getZoom()}px,0)` : undefined, boxShadow: `inset 4px 0 0 ${laneColor(item.lane)}${selected ? ", 0 0 0 2.5px var(--primary)" : ""}` }}
      className={cn("relative flex w-full min-w-0 flex-col gap-1 rounded-[14px] py-2.5 pr-2.5 pl-3.5 text-left",
        item.req === "Optional" ? "bg-surface/70 [background-image:repeating-linear-gradient(135deg,transparent_0_7px,var(--subtle)_7px_8px)]" : "bg-surface shadow-card",
        !locked && "cursor-grab active:cursor-grabbing", isDragging && "lifted z-(--z-bar) opacity-95", bar && "h-[46px] flex-row items-center py-0")}>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {n && <span className="num grid size-5 shrink-0 place-items-center rounded-full bg-subtle text-[12px] text-fg-2">{n}</span>}
        <span className="min-w-0 flex-1 truncate font-bold">{t.name}</span>
        {t.locked && <Lock className="size-3.5 shrink-0 text-fg-3" />}
      </span>
      <span className="flex items-center gap-1.5 text-[0.8em] font-semibold text-fg-3">
        <span className="num">{item.span > 1 ? `${item.span} days` : t.hours < 1 ? `${Math.round(t.hours * 60)} min` : `${t.hours} h`}</span>
        <M className="size-4" />
        {item.eff.freq !== "One time" && <RefreshCw className="size-4 text-lane-b" />}
        {reward && <span className="inline-flex items-center gap-0.5 text-award"><Award className="size-4" />{reward}</span>}
        {item.req !== "Mandatory" && <ReqMark req={item.req} size={12} color="var(--fg-3)" />}
        {item.pending && <span className="ml-auto inline-flex items-center rounded-full bg-ok-soft px-1.5 text-ok"><Plus className="size-3" />New</span>}
      </span>
    </button>
  );
}

const MONTHS: Record<Frequency, number> = { "One time": 0, Monthly: 1, Quarterly: 3, "Half-yearly": 6, Yearly: 12 };
/* ---------- Week / month view: compact, with the repeated test markers ---------- */
function PeriodView({ items, selected, onSelect, view, onOpenDay }: Props) {
  const per = view === "week" ? DAYS_PER_WEEK : DAYS_PER_MONTH;
  const last = items.length ? Math.max(...items.map((i) => i.end)) : 0;
  const trainingPeriods = Math.max(1, Math.ceil(last / per));
  const marks = new Map<number, { name: string; k: number; n: number }[]>();
  items.filter((i) => i.eff.freq !== "One time").forEach((i) => {
    for (let k = 1; k <= i.eff.count; k++) {
      const months = MONTHS[i.eff.freq] * k;
      const p = Math.ceil(i.end / per) + (view === "week" ? months * 4 : months);
      marks.set(p, [...(marks.get(p) ?? []), { name: i.training.name, k, n: i.eff.count }]);
    }
  });
  const maxMark = marks.size ? Math.max(...marks.keys()) : 0;
  const n = Math.min(view === "week" ? 60 : 40, Math.max(trainingPeriods + 1, maxMark));
  const W = view === "week" ? 200 : 170;
  return (
    <div className="h-full min-h-0 overflow-auto">
      <div className="flex min-h-full" style={{ width: n * W }}>
        {Array.from({ length: n }, (_, k) => {
          const p = k + 1;
          const from = k * per + 1;
          const to = p * per;
          const list = items.filter((i) => i.startDay >= from && i.startDay <= to);
          const ev = marks.get(p) ?? [];
          return (
            <div key={p} className={cn("flex shrink-0 flex-col border-r border-line", p > trainingPeriods && "bg-subtle/50")} style={{ width: W }}>
              <div className="sticky top-0 z-(--z-raised) bg-surface/95 px-3 py-2 backdrop-blur">
                <div className="font-display">{view === "week" ? "Week" : "Month"} {p}</div>
                <div className="num text-[0.8em] text-fg-3">Days {from}–{to}</div>
              </div>
              <div className="flex flex-col gap-1.5 p-2">
                {list.map((i) => (
                  <button key={i.trainingId} type="button" onClick={() => { onSelect(i.trainingId); onOpenDay(i.startDay); }}
                    className="rounded-[12px] bg-surface py-1.5 pr-2 pl-3 text-left shadow-card hover:shadow-pop" style={{ boxShadow: `inset 4px 0 0 ${laneColor(i.lane)}${selected === i.trainingId ? ", 0 0 0 2px var(--primary)" : ""}` }}>
                    <span className="block truncate text-[0.875em] font-bold">{i.training.name}</span>
                    <span className="num text-[0.8em] text-fg-3">{i.span > 1 ? `Days ${i.startDay}–${i.end}` : `Day ${i.startDay}`}</span>
                  </button>
                ))}
                {ev.slice(0, 4).map((m, j) => (
                  <div key={j} className="flex items-center gap-1.5 rounded-[12px] bg-primary-soft px-2 py-1.5 text-primary-text" title={`${m.name}: test ${m.k} of ${m.n}`}>
                    <CalendarClock className="size-4 shrink-0" /><span className="truncate text-[0.875em] font-bold">{m.name.split(" ")[0]} · {m.k}/{m.n}</span>
                  </div>
                ))}
                {ev.length > 4 && <span className="px-2 text-[0.8em] text-fg-3">+{ev.length - 4} more tests</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
