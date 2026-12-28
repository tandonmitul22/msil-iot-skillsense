import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { isoDay, today } from "@/store/evaluation";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthLabel = (y: number, m: number) => new Date(y, m, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** Date button that opens a month calendar. Days with batches show how many batches there are that day. */
export function CalendarPick({ value, onChange, marks }: { value: string; onChange: (iso: string) => void; marks: Map<string, number> }) {
  const [open, setOpen] = useState(false);
  const v = new Date(value);
  const [ym, setYm] = useState({ y: v.getFullYear(), m: v.getMonth() });
  const ref = useRef<HTMLDivElement>(null);
  const t0 = today();
  useEffect(() => { if (open) setYm({ y: v.getFullYear(), m: v.getMonth() }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", key); };
  }, [open]);
  const first = new Date(ym.y, ym.m, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const count = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const move = (n: number) => setYm(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const iso = (d: number) => isoDay(new Date(ym.y, ym.m, d));
  const inMonth = [...marks.entries()].filter(([k]) => k.startsWith(`${ym.y}-${String(ym.m + 1).padStart(2, "0")}`)).reduce((s, [, n]) => s + n, 0);

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        className="inline-flex h-10 items-center gap-2 rounded-full bg-surface px-4 font-semibold shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-white">
        <CalendarDays className="size-4 text-ok" />
        {v.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
        <ChevronDown className={cn("size-4 text-fg-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div role="dialog" aria-label="Pick a date" className="absolute top-12 right-0 z-(--z-popover) w-[420px] rounded-[20px] bg-surface p-4 shadow-pop">
          <div className="mb-2 flex items-center gap-1">
            <button type="button" aria-label="Previous month" onClick={() => move(-1)} className="grid size-9 place-items-center rounded-full hover:bg-subtle"><ChevronLeft className="size-5" /></button>
            <span className="t-sub flex-1 text-center">{monthLabel(ym.y, ym.m)}</span>
            <button type="button" aria-label="Next month" onClick={() => move(1)} className="grid size-9 place-items-center rounded-full hover:bg-subtle"><ChevronRight className="size-5" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center">
            {WEEK.map((w) => <span key={w} className="t-label py-1">{w.slice(0, 2)}</span>)}
            {cells.map((d, i) => {
              if (d === null) return <span key={`e${i}`} />;
              const k = iso(d);
              const n = marks.get(k) ?? 0;
              const sel = k === value;
              const sunday = false && i; // every day is a working day
              return (
                <button key={k} type="button" title={n ? `${n} ${n === 1 ? "batch" : "batches"}` : undefined} onClick={() => { onChange(k); setOpen(false); }}
                  className={cn("relative flex h-[54px] flex-col items-center justify-center gap-0.5 rounded-[12px] text-[1.05em] font-semibold hover:bg-subtle", sunday && "text-fg-3", n > 0 && !sel && "bg-ok-soft text-ok hover:bg-ok-soft", k === t0 && !sel && "shadow-[inset_0_0_0_2px_var(--primary)]", sel && "bg-primary text-white hover:bg-primary")}>
                  {d}
                  {n > 0 && <span className={cn("num rounded-full min-w-[22px] px-1.5 text-[0.75em] leading-[1.4] font-bold", sel ? "bg-white text-primary-text" : "bg-ok text-white")}>{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-3 border-t border-line px-1 pt-2.5">
            <span className="flex items-center gap-1.5 t-meta"><span className="num grid h-4 min-w-4 place-items-center rounded-full bg-ok px-1 text-[11px] text-white">2</span>Batches that day</span>
            <span className="t-meta">{inMonth} this month</span>
            <button type="button" onClick={() => { onChange(t0); setOpen(false); }} className="ml-auto rounded-full px-3 py-1.5 font-semibold text-primary-text hover:bg-primary-soft">Today</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Today's schedule", "Tomorrow's", the weekday inside this week, otherwise the date: "25th December's schedule". */
export function scheduleTitle(day: string) {
  const t0 = today();
  const d = new Date(day), n = new Date(t0);
  const diff = Math.round((d.getTime() - n.getTime()) / 86_400_000);
  if (diff === 0) return "Today's schedule";
  if (diff === 1) return "Tomorrow's schedule";
  if (diff === -1) return "Yesterday's schedule";
  const monday = (x: Date) => { const y = new Date(x); y.setUTCDate(y.getUTCDate() - ((y.getUTCDay() + 6) % 7)); return isoDay(y); };
  if (monday(d) === monday(n)) return `${d.toLocaleDateString("en-GB", { weekday: "long" })}'s schedule`;
  const day1 = d.getUTCDate();
  const suf = day1 % 10 === 1 && day1 !== 11 ? "st" : day1 % 10 === 2 && day1 !== 12 ? "nd" : day1 % 10 === 3 && day1 !== 13 ? "rd" : "th";
  const month = d.toLocaleDateString("en-GB", { month: "long", ...(d.getUTCFullYear() !== n.getUTCFullYear() ? { year: "numeric" } : {}) });
  return `${day1}${suf} ${month}'s schedule`;
}
