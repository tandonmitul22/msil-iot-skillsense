import type { CSSProperties, ReactNode } from "react";
import { Check } from "lucide-react";
import { catInitials } from "@/data/org";
import { cn } from "@/lib/cn";

/* Direction B visuals: rings, gauge, symbols and tiles that replace sentences. */

/** Progress ring with content in the middle. */
export function Ring({ pct, size = 64, stroke = 7, color = "var(--primary)", track = "var(--subtle)", children, className }: { pct: number; size?: number; stroke?: number; color?: string; track?: string; children?: ReactNode; className?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className={cn("relative grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(100, pct)) / 100)} style={{ transition: "stroke-dashoffset .6s ease" }} />
      </svg>
      <span className="relative grid place-items-center">{children}</span>
    </span>
  );
}

/** Half-circle gauge with a pass marker. */
export function Gauge({ value, pass, ok: okIn, size = 220, label }: { value: number; pass: number; ok?: boolean; size?: number; label?: [string, string] }) {
  const r = size / 2 - 16;
  const cx = size / 2;
  const cy = size / 2 + 4;
  const arc = (from: number, to: number) => {
    const a = (p: number) => Math.PI * (1 - p / 100);
    const x1 = cx + r * Math.cos(a(from)), y1 = cy - r * Math.sin(a(from));
    const x2 = cx + r * Math.cos(a(to)), y2 = cy - r * Math.sin(a(to));
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
  };
  const ok = okIn ?? value >= pass;
  const ang = Math.PI * (1 - pass / 100);
  return (
    <svg width={size} height={size / 2 + 22} viewBox={`0 0 ${size} ${size / 2 + 22}`} role="img" aria-label={`${Math.round(value)}%, ${ok ? "pass" : "not yet"}`}>
      <path d={arc(0, 100)} stroke="var(--subtle)" strokeWidth={18} fill="none" strokeLinecap="round" />
      <path d={arc(0, Math.max(0.5, Math.min(100, value)))} stroke={ok ? "var(--ok)" : "var(--bad)"} strokeWidth={18} fill="none" strokeLinecap="round" style={{ transition: "all .5s" }} />
      <line x1={cx + (r - 16) * Math.cos(ang)} y1={cy - (r - 16) * Math.sin(ang)} x2={cx + (r + 16) * Math.cos(ang)} y2={cy - (r + 16) * Math.sin(ang)} stroke="var(--fg)" strokeWidth={3} strokeLinecap="round" />
      <text x={cx} y={cy - 18} textAnchor="middle" className="num" fontSize={size / 6} fill="var(--fg)">{Math.round(value)}%</text>
      <text x={cx} y={cy + 8} textAnchor="middle" fontSize={13} fontWeight={800} fill={ok ? "var(--ok)" : "var(--bad)"}>{(label ?? ["PASS", "NOT YET"])[ok ? 0 : 1]}</text>
    </svg>
  );
}

/** Round category badge in the category colour. */
export const CatBadge = ({ name, color, size = 36, className, ring }: { name: string; color: string; size?: number; className?: string; ring?: boolean }) => (
  <span className={cn("grid shrink-0 place-items-center rounded-full font-bold text-white", className)} style={{ width: size, height: size, background: color, fontSize: Math.max(10, size * 0.32), boxShadow: ring ? `0 0 0 3px #fff, 0 0 0 5px ${color}` : `0 2px 0 color-mix(in srgb, ${color} 65%, black)` }} title={name}>
    {catInitials(name)}
  </span>
);

export type Req = "Mandatory" | "Optional" | "Conditional";
export const REQ_LABEL: Record<Req, string> = { Mandatory: "Compulsory", Optional: "Optional", Conditional: "Conditional" };
/** ● compulsory, ○ optional, ◐ conditional. */
export function ReqMark({ req, color = "var(--primary)", size = 20 }: { req: Req; color?: string; size?: number }) {
  const s: CSSProperties = { width: size, height: size };
  if (req === "Mandatory") return <span className="block shrink-0 rounded-full" style={{ ...s, background: color, boxShadow: `0 2px 0 color-mix(in srgb, ${color} 65%, black)` }} />;
  if (req === "Optional") return <span className="block shrink-0 rounded-full" style={{ ...s, boxShadow: `inset 0 0 0 3px ${color}` }} />;
  return <span className="block shrink-0 rounded-full" style={{ ...s, background: `linear-gradient(90deg, ${color} 50%, transparent 50%)`, boxShadow: `inset 0 0 0 3px ${color}` }} />;
}

/** Big option tile: icon + 1–3 word label, optional small note. Used instead of radio lists. */
export function Tile({ on, onClick, icon, label, note, disabled, tone = "primary", className, compact }: { on: boolean; onClick?: () => void; icon?: ReactNode; label: ReactNode; note?: ReactNode; disabled?: boolean; tone?: "primary" | "ok" | "warn" | "ai" | "bad"; className?: string; compact?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick}
      className={cn("press relative flex items-center gap-3 rounded-[18px] bg-surface text-left shadow-[inset_0_0_0_1.5px_var(--line),0_var(--press)_0_var(--line)] enabled:hover:bg-hover disabled:opacity-55",
        compact ? "px-3 py-2" : "px-3.5 py-3",
        on && { primary: "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary),0_var(--press)_0_var(--primary-dark)] enabled:hover:bg-primary-soft", ok: "bg-ok-soft shadow-[inset_0_0_0_2px_var(--ok),0_var(--press)_0_var(--ok)] enabled:hover:bg-ok-soft", warn: "bg-warn-soft shadow-[inset_0_0_0_2px_var(--warn),0_var(--press)_0_var(--warn)] enabled:hover:bg-warn-soft", ai: "bg-ai-soft shadow-[inset_0_0_0_2px_var(--ai),0_var(--press)_0_var(--ai)] enabled:hover:bg-ai-soft", bad: "bg-bad-soft shadow-[inset_0_0_0_2px_var(--bad),0_var(--press)_0_var(--bad)] enabled:hover:bg-bad-soft" }[tone],
        className)}>
      {icon && <span className={cn("grid shrink-0 place-items-center rounded-[12px] [&_svg]:size-5", compact ? "size-8" : "size-10", on ? "bg-surface text-primary-text" : "bg-subtle text-fg-2")}>{icon}</span>}
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[1.0625em] font-bold">{label}</span>
        {note && <span className="mt-0.5 block text-[0.8em] text-fg-3">{note}</span>}
      </span>
      {on && <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-white"><Check className="size-3.5" strokeWidth={3} /></span>}
    </button>
  );
}

/** Big number with a short label. */
export const Stat = ({ value, label, tone, className }: { value: ReactNode; label: ReactNode; tone?: string; className?: string }) => (
  <div className={cn("flex flex-col", className)}>
    <span className="num text-[1.875em] leading-none" style={tone ? { color: `var(--${tone})` } : undefined}>{value}</span>
    <span className="mt-1 text-[0.8em] font-semibold text-fg-3">{label}</span>
  </div>
);

/** Light tinted heading strip across the top of a card (tone = ok, bad, warn, info, primary, lane-d...).
    Put it first in the card; negative margins in `className` let it span a padded card edge to edge. */
/** Heading colours in order: headings that stand for different things on one screen each take the next one. */
export const HEAD_TONES = ["primary", "ok", "ai", "accent", "lane-c", "lane-d", "bad", "lane-a"] as const;
export const headTone = (i: number) => HEAD_TONES[((i % HEAD_TONES.length) + HEAD_TONES.length) % HEAD_TONES.length];
/** A tone name (soft theme colour) or a hex colour (e.g. a category's colour, tinted). */
export const headBg = (tone: string) => (tone.startsWith("#") ? `color-mix(in srgb, ${tone} 16%, white)` : `var(--${tone}-soft)`);
export const HeadBar = ({ tone = "primary", className, children }: { tone?: string; className?: string; children: ReactNode }) => (
  <div className={cn("flex items-center gap-3 rounded-t-[inherit] px-5 py-3", className)} style={{ background: headBg(tone) }}>{children}</div>
);
/** Section heading inside a card: icon tile + title + optional right side. */
export const SectionHead = ({ icon, title, aside, tone = "primary", className }: { icon?: ReactNode; title: ReactNode; aside?: ReactNode; tone?: string; className?: string }) => (
  <div className={cn("mb-3 flex items-center gap-3", className)}>
    {icon && <span className="grid size-9 shrink-0 place-items-center rounded-[12px] [&_svg]:size-5" style={{ background: `var(--${tone}-soft)`, color: tone === "primary" ? "var(--primary-text)" : `var(--${tone})` }}>{icon}</span>}
    <h2 className="t-section min-w-0 flex-1 truncate">{title}</h2>
    {aside}
  </div>
);

/** Numbered step bubble (v4-style numbered steps, B visuals). */
export const StepBubble = ({ n, state }: { n: ReactNode; state: "done" | "current" | "todo" }) => (
  <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-[0.875em] font-extrabold", state === "done" ? "bg-ok text-white shadow-[0_2px_0_color-mix(in_srgb,var(--ok)_65%,black)]" : state === "current" ? "bg-primary text-white shadow-[0_2px_0_var(--primary-dark)]" : "bg-surface text-fg-3 shadow-[inset_0_0_0_2px_var(--line)]")}>
    {state === "done" ? <Check className="size-4" strokeWidth={3} /> : n}
  </span>
);

/** Weighted split bar, e.g. question groups 80 : 20. */
export function SplitBar({ parts, height = 40 }: { parts: { label: string; pct: number; color: string; ink?: string }[]; height?: number }) {
  return (
    <div className="flex overflow-hidden rounded-[14px] text-[0.875em] font-bold text-white" style={{ height }}>
      {parts.map((p, i) => (
        <span key={i} className="grid place-items-center overflow-hidden whitespace-nowrap transition-all" style={{ width: `${p.pct}%`, background: p.color, color: p.ink ?? "#fff" }} title={`${p.label} ${p.pct}%`}>
          {p.pct >= 14 ? `${p.label} ${p.pct}%` : p.pct >= 6 ? `${p.pct}%` : ""}
        </span>
      ))}
    </div>
  );
}
export const GROUP_COLORS = ["var(--primary)", "var(--accent)", "var(--lane-c)", "var(--lane-d)", "var(--ai)", "var(--lane-a)"];
export const GROUP_INK = ["#fff", "#3d2a00", "#fff", "#fff", "#fff", "#fff"];
