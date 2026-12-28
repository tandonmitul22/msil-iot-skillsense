import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/* Small chart kit (no library): vertical / horizontal bars, donut, line, heat cells.
   Every chart shows its numbers next to the shapes, has a legend when it has more than one colour,
   and plays a short load-in animation (bars grow, lines draw, donut sweeps). */

/** `sub` = a short second line under the label (e.g. the batch date), so bars with the same name can be told apart. */
export type Bar = { key: string; label: string; sub?: string; value: number | null; color?: string; note?: string; active?: boolean; onClick?: () => void };

/** Vertical bars on a 0..max scale, value on top, label below; an optional dashed target line (e.g. pass mark). */
export function VBars({ data, max = 100, unit = "%", height = 180, target, targetLabel, empty = "No data yet" }: { data: Bar[]; max?: number; unit?: string; height?: number; target?: number; targetLabel?: string; empty?: string }) {
  if (!data.length) return <p className="grid place-items-center text-fg-3" style={{ height }}>{empty}</p>;
  const top = Math.max(max, ...data.map((d) => d.value ?? 0));
  return (
    <div className="relative flex items-end gap-2 px-1" style={{ height: height + 44 + (data.some((d) => d.sub) ? 16 : 0) }}>
      {target !== undefined && (
        <div className="pointer-events-none absolute right-0 left-0 border-t-2 border-dashed border-fg-3/40" style={{ bottom: 36 + (data.some((d) => d.sub) ? 16 : 0) + (target / top) * height }}>
          <span className="absolute -top-5 right-0 rounded-full bg-surface px-1.5 text-[max(12px,0.75em)] font-bold text-fg-3">{targetLabel ?? `${target}${unit}`}</span>
        </div>
      )}
      {data.map((d, i) => (
        <button key={d.key} type="button" disabled={!d.onClick} onClick={d.onClick} title={`${d.label}: ${d.value === null ? "–" : `${d.value}${unit}`}${d.note ? ` · ${d.note}` : ""}`}
          className={cn("group flex min-w-0 flex-1 flex-col items-center gap-1 rounded-[10px] pt-1 enabled:cursor-pointer", d.active && "bg-primary-soft")}>
          <span className="num text-[0.875em]">{d.value === null ? "–" : `${d.value}${unit}`}</span>
          <span className="flex w-full justify-center" style={{ height }}>
            <span className="flex w-[min(44px,80%)] items-end">
              <span className="ch-bar-y block w-full rounded-t-[8px] group-enabled:group-hover:brightness-95" style={{ height: `${((d.value ?? 0) / top) * 100}%`, background: d.color ?? "var(--primary)", animationDelay: `${i * 40}ms` }} />
            </span>
          </span>
          <span className={cn("w-full truncate px-0.5 text-center text-[max(12px,0.78em)] font-semibold text-fg-3", d.active && "text-primary-text")}>{d.label}</span>
          {d.sub && <span className={cn("-mt-1 w-full truncate px-0.5 text-center text-[max(12px,0.72em)] text-fg-3", d.active && "text-primary-text")}>{d.sub}</span>}
        </button>
      ))}
    </div>
  );
}

/** Horizontal bars: label, bar, number. */
export function HBars({ data, max = 100, unit = "%", labelWidth = 170, empty = "No data yet" }: { data: Bar[]; max?: number; unit?: string; labelWidth?: number; empty?: string }) {
  if (!data.length) return <p className="py-6 text-center text-fg-3">{empty}</p>;
  const top = Math.max(max, ...data.map((d) => d.value ?? 0));
  return (
    <div className="flex flex-col gap-2">
      {data.map((d, i) => (
        <button key={d.key} type="button" disabled={!d.onClick} onClick={d.onClick} title={d.note} className="grid items-center gap-3 rounded-[10px] px-1 py-0.5 text-left enabled:hover:bg-subtle" style={{ gridTemplateColumns: `${labelWidth}px minmax(0,1fr) 52px` }}>
          <span className="min-w-0"><span className="block truncate font-semibold">{d.label}</span>{d.note && <span className="t-meta block truncate">{d.note}</span>}</span>
          <span className="h-3 overflow-hidden rounded-full bg-subtle"><span className="ch-bar-x block h-full rounded-full" style={{ width: `${((d.value ?? 0) / top) * 100}%`, background: d.color ?? "var(--primary)", animationDelay: `${i * 40}ms` }} /></span>
          <span className="num text-right">{d.value === null ? "–" : `${d.value}${unit}`}</span>
        </button>
      ))}
    </div>
  );
}

export type Slice = { label: string; value: number; color: string };
/** Donut with the total (or a given text) in the middle and a legend with numbers beside it. */
export function Donut({ parts, size = 150, center, sub }: { parts: Slice[]; size?: number; center?: ReactNode; sub?: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 42, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="flex items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" className="ch-sweep size-full -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--subtle)" strokeWidth="13" />
          {total > 0 && parts.map((p) => { const len = (p.value / total) * c; const el = <circle key={p.label} cx="50" cy="50" r={r} fill="none" stroke={p.color} strokeWidth="13" strokeDasharray={`${Math.max(0, len - 1.2)} ${c}`} strokeDashoffset={-acc} />; acc += len; return el; })}
        </svg>
        <span className="absolute inset-0 grid place-items-center text-center"><span><span className="num block text-[1.875em] leading-none">{center ?? total}</span>{sub && <span className="t-meta">{sub}</span>}</span></span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2"><span className="size-3 shrink-0 rounded-[4px]" style={{ background: p.color }} /><span className="truncate font-semibold">{p.label}</span><span className="num ml-auto pl-3">{p.value}</span><span className="t-meta w-10 text-right">{total ? Math.round((p.value / total) * 100) : 0}%</span></li>
        ))}
      </ul>
    </div>
  );
}

export type Series = { name: string; color: string; points: (number | null)[] };
/** Line chart with a clickable legend; the hover card only lists the series that are switched on. */
export function LineChart({ labels, series, max = 100, unit = "%", height = 190 }: { labels: string[]; series: Series[]; max?: number; unit?: string; height?: number }) {
  const [off, setOff] = useState<string[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const W = 760, H = height, P = { l: 34, r: 12, t: 12, b: 26 };
  const shown = series.filter((s) => !off.includes(s.name));
  const x = (i: number) => P.l + (labels.length < 2 ? (W - P.l - P.r) / 2 : (i * (W - P.l - P.r)) / (labels.length - 1));
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  // Months without data are skipped; the line joins the points either side.
  const path = (pts: (number | null)[]) => pts.reduce((acc, v, i) => (v === null ? acc : `${acc}${acc ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`), "");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {series.map((s) => { const on = !off.includes(s.name); return (
          <button key={s.name} type="button" aria-pressed={on} onClick={() => setOff(on ? [...off, s.name] : off.filter((n) => n !== s.name))} className={cn("inline-flex h-8 items-center gap-2 rounded-full px-3 font-semibold shadow-[inset_0_0_0_1.5px_var(--line)]", !on && "text-fg-3 line-through")}>
            <span className="h-1 w-4 rounded-full" style={{ background: on ? s.color : "var(--line-strong)" }} />{s.name}
          </button>
        ); })}
      </div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full overflow-visible">
          {[0, 25, 50, 75, 100].filter((g) => g <= max).map((g) => <g key={g}><line x1={P.l} x2={W - P.r} y1={y(g)} y2={y(g)} stroke="var(--line)" strokeDasharray={g ? "3 4" : undefined} /><text x={P.l - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill="var(--fg-3)">{g}</text></g>)}
          {labels.map((l, i) => <text key={l + i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--fg-3)">{l}</text>)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--line-strong)" />}
          {shown.map((s) => <path key={s.name} d={path(s.points)} fill="none" stroke={s.color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="ch-line" />)}
          {shown.map((s) => s.points.map((v, i) => v === null ? null : <circle key={s.name + i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 3.5} fill="white" stroke={s.color} strokeWidth="2.5" />))}
          {labels.map((_, i) => <rect key={i} x={x(i) - (W - P.l - P.r) / Math.max(1, labels.length - 1) / 2} y={0} width={(W - P.l - P.r) / Math.max(1, labels.length - 1)} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
        </svg>
        {hover !== null && shown.some((s) => s.points[hover] !== null) && (
          <div className="pointer-events-none absolute top-1 z-(--z-raised) rounded-[12px] bg-surface px-3 py-2 shadow-pop" style={{ left: `min(calc(${(x(hover) / W) * 100}% + 10px), calc(100% - 170px))` }}>
            <div className="t-label mb-1">{labels[hover]}</div>
            {shown.filter((s) => s.points[hover] !== null).map((s) => <div key={s.name} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} /><span className="font-semibold">{s.name}</span><span className="num ml-auto pl-3">{s.points[hover]}{unit}</span></div>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Heat colour for a score against its pass mark: deeper green above, orange just under, red well under. */
export const heat = (pct: number | null | undefined, pass = 70) =>
  pct === null || pct === undefined ? { bg: "var(--subtle)", fg: "var(--fg-3)" }
    : pct >= Math.max(pass, 90) ? { bg: "color-mix(in srgb, var(--ok) 34%, white)", fg: "var(--heat-ok-strong-ink)" }
      : pct >= pass ? { bg: "color-mix(in srgb, var(--ok) 16%, white)", fg: "var(--heat-ok-ink)" }
        : pct >= pass - 15 ? { bg: "color-mix(in srgb, var(--accent) 30%, white)", fg: "var(--heat-near-ink)" }
          : { bg: "color-mix(in srgb, var(--bad) 22%, white)", fg: "var(--heat-bad-ink)" };
export const HeatLegend = ({ pass = 70 }: { pass?: number }) => (
  <span className="flex flex-wrap items-center gap-3 t-meta">
    {[[95, `${Math.max(pass, 90)}%+`], [pass, `${pass}% pass`], [pass - 5, "Just under"], [20, "Well under"], [null, "Not taken"]].map(([v, l]) => { const h = heat(v as number | null, pass); return <span key={String(l)} className="flex items-center gap-1.5"><span className="size-3.5 rounded-[4px]" style={{ background: h.bg }} />{l}</span>; })}
  </span>
);
