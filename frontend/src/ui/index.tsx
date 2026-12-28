import { forwardRef, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/cn";

/* Direction B kit: pill buttons with a 3 px press, big rounded surfaces, chips instead of text. */

/* ---------- Button ---------- */
const button = cva(
  "press inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold disabled:opacity-45 disabled:shadow-none [&_svg]:size-[1.15em] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "press-primary bg-primary text-primary-fg hover:brightness-[1.06]",
        secondary: "press-quiet bg-surface text-primary-text hover:bg-hover",
        ghost: "press-flat text-fg-2 hover:bg-hover hover:text-fg active:!translate-y-0",
        soft: "press-flat bg-primary-soft text-primary-text hover:brightness-[0.97]",
        danger: "press-quiet bg-surface text-bad hover:bg-bad-soft",
        ai: "press-flat bg-ai-soft text-ai-ink hover:brightness-[0.97]",
        accent: "bg-accent text-accent-ink shadow-[0_var(--press)_0_var(--accent-press)] hover:brightness-[1.04] active:shadow-none",
      },
      size: {
        sm: "h-[calc(var(--ctl-h)-6px)] px-3.5 text-[0.875em]",
        md: "h-ctl px-4",
        lg: "h-[calc(var(--ctl-h)+10px)] px-6 text-[1em]",
        icon: "size-[var(--ctl-h)]",
        // At least 32 px, so it stays above the 24 px touch minimum at the smallest UI zoom (75 %).
        "icon-sm": "size-[max(32px,calc(var(--ctl-h)-6px))]",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>;
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = "button", ...p }, ref) => {
  const el = <button ref={ref} type={type} className={cn(button({ variant, size }), className)} {...p} />;
  // A disabled button gets no mouse events, so its tooltip would never show. The wrapper carries the reason
  // (the `title`) so hovering still explains why it is off.
  return p.disabled && p.title ? <span title={p.title} className="inline-flex cursor-not-allowed">{el}</span> : el;
});

/** Shows why the next step is blocked, next to the button that is off (explain disabled buttons). */
export const WhyOff = ({ reasons, className }: { reasons: string[]; className?: string }) =>
  reasons.length ? <span role="note" className={cn("t-meta inline-flex max-w-[320px] items-center gap-1.5 truncate", className)} title={reasons.join("\n")}><span className="size-1.5 shrink-0 rounded-full bg-warn" />{reasons[0]}{reasons.length > 1 ? ` (+${reasons.length - 1} more)` : ""}</span> : null;

/** Wizard step body that slides in from the side you are moving to (forward = from the right). */
export function StepPane({ step, children, className }: { step: number; children: ReactNode; className?: string }) {
  const last = useRef(step);
  const dir = useRef<"r" | "l">("r");
  if (last.current !== step) { dir.current = step > last.current ? "r" : "l"; last.current = step; }
  return <div key={step} className={cn(dir.current === "r" ? "step-in-r" : "step-in-l", className)}>{children}</div>;
}
export const buttonClass = (variant: ButtonProps["variant"] = "secondary", size: ButtonProps["size"] = "md") => button({ variant, size });

/* ---------- Badge (pill chip) ---------- */
const badge = cva("inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[0.875em] font-semibold [&_svg]:size-[1.05em]", {
  variants: {
    tone: {
      neutral: "bg-subtle text-fg-2",
      primary: "bg-primary-soft text-primary-text",
      ok: "bg-ok-soft text-ok-ink",
      warn: "bg-warn-soft text-warn-ink",
      bad: "bg-bad-soft text-bad-ink",
      info: "bg-info-soft text-info",
      award: "bg-award-soft text-award-ink",
      ai: "bg-ai-soft text-ai-ink",
      accent: "bg-accent-soft text-accent-ink",
      a: "bg-lane-a-soft text-lane-a-ink",
      b: "bg-lane-b-soft text-lane-b",
      c: "bg-lane-c-soft text-lane-c-ink",
      d: "bg-lane-d-soft text-lane-d-ink",
      solid: "bg-primary text-primary-fg",
    },
  },
  defaultVariants: { tone: "neutral" },
});
export type Tone = NonNullable<VariantProps<typeof badge>["tone"]>;
export const Badge = ({ tone, dot, className, children, title }: { tone?: Tone; dot?: boolean; className?: string; children: ReactNode; title?: string }) => (
  <span title={title} className={cn(badge({ tone }), className)}>
    {dot && <span className="size-2 rounded-full bg-current" />}
    {children}
  </span>
);

/* ---------- Form controls ---------- */
const field = "h-ctl w-full rounded-[12px] bg-surface px-3 text-fg shadow-[inset_0_0_0_1.5px_var(--line)] placeholder:text-fg-3 transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--line-strong)] focus:shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-focus)] outline-none disabled:bg-subtle disabled:text-fg-2";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(field, className)} {...p} />
));
/** Dropdowns use the app's own list (ui/Select.tsx), not the browser's grey one. */
export { Select } from "./Select";
export const Label = ({ children, hint, className }: { children: ReactNode; hint?: ReactNode; className?: string }) => (
  <span className={cn("mb-1.5 flex items-baseline justify-between gap-2 text-[0.875em] font-bold text-fg-2", className)}>
    {children}
    {hint && <span className="font-normal text-fg-3">{hint}</span>}
  </span>
);

export function Segmented<T extends string>({ value, options, onChange, size = "md", className, disabled }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md"; className?: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" className={cn("inline-flex gap-0.5 rounded-full bg-subtle p-1 shadow-[inset_0_0_0_1px_var(--line)]", disabled && "opacity-60", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          title={o.title}
          disabled={disabled}
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 font-semibold text-fg-2 transition-colors enabled:hover:text-fg [&_svg]:size-[1.05em]",
            size === "sm" ? "h-[calc(var(--ctl-h)-12px)] text-[0.875em]" : "h-[calc(var(--ctl-h)-8px)]",
            // The chosen option is solid brand blue with white text, so it is clear at a glance (counts inside turn white too).
            value === o.value && "bg-primary text-white shadow-card enabled:hover:text-white [&_.bg-primary]:bg-white [&_.bg-primary]:text-primary [&_.text-fg-3]:text-white/80",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const Switch = ({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
    className={cn("relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", checked ? "bg-primary" : "bg-line-strong")}>
    <span className={cn("absolute top-[3px] left-[3px] size-[18px] rounded-full bg-white shadow transition-transform", checked && "translate-x-5")} />
  </button>
);

export const Checkbox = ({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; disabled?: boolean }) => (
  <label className={cn("inline-flex cursor-pointer items-center gap-2.5 select-none", disabled && "cursor-default opacity-60")}>
    <button type="button" role="checkbox" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("grid size-5 shrink-0 place-items-center rounded-[6px] transition-colors", checked ? "bg-primary text-primary-fg" : "bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]")}>
      {checked && <Check className="size-3.5" strokeWidth={3} />}
    </button>
    {children}
  </label>
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(field, "h-auto min-h-[76px] resize-y py-2.5 leading-relaxed", className)} {...p} />
));

/** Number with − / + buttons. The middle box is a real text box that looks like one: click it, type a
    number (Backspace works), then Enter or click away. Arrow Up / Down step it; Esc puts the old value back.
    The number is only checked when typing ends, so clearing the box no longer jumps to the minimum. */
export const Stepper = ({ value, onChange, min = 0, max = 999, step = 1, suffix, disabled, className, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean; className?: string; label?: string }) => {
  const clamp = (v: number) => Math.max(min, Math.min(max, +v.toFixed(2)));
  const [draft, setDraft] = useState<string | null>(null); // null = not typing
  const [bad, setBad] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const flash = () => { setBad(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setBad(false), 900); };
  const typed = () => (draft === null || draft.trim() === "" || Number.isNaN(Number(draft.replace(",", "."))) ? null : Number(draft.replace(",", ".")));
  const commit = () => {
    if (draft === null) return;
    const n = typed();
    setDraft(null);
    if (n === null) return flash();
    const c = clamp(n);
    if (c !== n) flash();
    if (c !== value) onChange(c);
  };
  const shown = draft ?? String(value);
  return (
    <span title={`Type a number (${min}–${max}) or use − and +`} className={cn("inline-flex h-ctl items-center gap-0.5 rounded-full bg-subtle px-0.5 shadow-[inset_0_0_0_1.5px_var(--line)]", disabled && "opacity-50", className)}>
      <button type="button" disabled={disabled || value <= min} aria-label="Decrease" onClick={() => { setDraft(null); onChange(clamp(value - step)); }} className="grid h-full w-8 place-items-center rounded-full text-fg-2 hover:bg-hover disabled:opacity-30"><Minus className="size-4" /></button>
      <input type="text" inputMode={step % 1 ? "decimal" : "numeric"} aria-label={label} disabled={disabled} value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { if (/^\d*[.,]?\d*$/.test(e.target.value)) setDraft(e.target.value); }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); e.currentTarget.select(); }
          else if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); const base = typed() ?? value; setDraft(null); onChange(clamp(base + (e.key === "ArrowUp" ? step : -step))); }
        }}
        style={{ width: `calc(${Math.max(2, shown.length)}ch + 18px)` }}
        className={cn("num h-[calc(100%-8px)] min-w-[2.75em] cursor-text rounded-[10px] bg-surface text-center text-[1em] outline-none shadow-[inset_0_0_0_1.5px_var(--line-strong)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--primary)] focus:shadow-[inset_0_0_0_2px_var(--primary)] disabled:cursor-default",
          bad && "shadow-[inset_0_0_0_2px_var(--bad)] hover:shadow-[inset_0_0_0_2px_var(--bad)] focus:shadow-[inset_0_0_0_2px_var(--bad)]")} />
      {suffix && <span className="pl-0.5 font-semibold text-fg-3">{suffix}</span>}
      <button type="button" disabled={disabled || value >= max} aria-label="Increase" onClick={() => { setDraft(null); onChange(clamp(value + step)); }} className="grid h-full w-8 place-items-center rounded-full text-fg-2 hover:bg-hover disabled:opacity-30"><Plus className="size-4" /></button>
    </span>
  );
};

export const EmptyState = ({ icon, title, body, action, className }: { icon?: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) => (
  <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-12 text-center", className)}>
    {icon && <span className="mb-2 grid size-16 place-items-center rounded-[22px] bg-primary-soft text-primary-text [&_svg]:size-8">{icon}</span>}
    <div className="font-display text-[1.25em]">{title}</div>
    {body && <p className="max-w-[440px] text-fg-2">{body}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);

const TILE: Record<string, string> = {
  neutral: "bg-subtle text-fg-2", primary: "bg-primary-soft text-primary-text", ok: "bg-ok-soft text-ok-ink", warn: "bg-warn-soft text-warn-ink", bad: "bg-bad-soft text-bad-ink", accent: "bg-accent-soft text-accent-ink",
  info: "bg-info-soft text-info", ai: "bg-ai-soft text-ai-ink", award: "bg-award-soft text-award-ink", a: "bg-lane-a-soft text-lane-a-ink", b: "bg-lane-b-soft text-lane-b", c: "bg-lane-c-soft text-lane-c-ink", d: "bg-lane-d-soft text-lane-d-ink", solid: "bg-primary text-primary-fg",
};
/** Rounded icon tile with a tone. */
export const IconTile = ({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={cn("grid size-9 shrink-0 place-items-center rounded-[12px] [&_svg]:size-[55%]", TILE[tone], className)}>{children}</span>
);

/* ---------- Surfaces ---------- */
export const Card = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn("rounded-xl bg-surface shadow-card", className)}>{children}</div>
);
export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-grid h-[20px] min-w-[20px] place-items-center rounded-[6px] bg-surface px-1 font-sans text-[12px] font-semibold text-fg-3 shadow-[inset_0_0_0_1px_var(--line-strong)]">{children}</kbd>
);
export const Avatar = ({ name, className }: { name: string; className?: string }) => {
  const hue = [...name].reduce((h, c) => h + c.charCodeAt(0), 0) % 360;
  return (
    <span className={cn("inline-grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white", className)} style={{ background: `oklch(0.58 0.13 ${hue})` }}>
      {name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
    </span>
  );
};
export const Progress = ({ value, tone = "primary", className }: { value: number; tone?: "primary" | "ok" | "warn" | "bad"; className?: string }) => (
  <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.max(0, Math.min(100, value)))} className={cn("block h-2.5 w-full overflow-hidden rounded-full bg-subtle", className)}>
    <span className={cn("block h-full rounded-full transition-[width]", { primary: "bg-primary", ok: "bg-ok", warn: "bg-warn", bad: "bg-bad" }[tone])} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
  </span>
);
