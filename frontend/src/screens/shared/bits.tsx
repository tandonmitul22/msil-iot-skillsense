import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Award, ChevronDown, CircleAlert, FileCheck2, HardHat, Laptop, Link2, ListChecks, Presentation, Siren, Users, Wrench } from "lucide-react";
import type { Format } from "@/data/org";
import { cn } from "@/lib/cn";
import { HeadBar } from "@/ui/b";
import type { EvalMethod } from "@/store/trainings";

export const FORMAT_ICON: Record<Format, typeof Presentation> = { Classroom: Presentation, "E-learning": Laptop, "On the floor": HardHat, Practical: Wrench, Drill: Siren, Workshop: Users };
export const METHOD_ICON: Record<EvalMethod, typeof FileCheck2> = { Assessment: FileCheck2, OkNg: ListChecks, API: Link2 };
export const RewardIcon = Award;

export const FormatTile = ({ format, size = 40, className }: { format: Format; size?: number; className?: string }) => {
  const I = FORMAT_ICON[format];
  return <span className={cn("grid shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary-text", className)} style={{ width: size, height: size }}><I style={{ width: size * 0.5, height: size * 0.5 }} /></span>;
};

/** Card with an optional heading row. */
export function Panel({ title, icon, aside, children, className, tone = "primary", pad = true }: { title?: ReactNode; icon?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; tone?: string; pad?: boolean }) {
  return (
    <section className={cn("rounded-xl bg-surface shadow-card", pad && "p-5", className)}>
      {title && (
        <HeadBar tone={tone} className={pad ? "-mx-5 -mt-5 mb-4" : "mb-3"}>
          {icon && <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-surface shadow-card [&_svg]:size-5" style={{ color: tone === "primary" ? "var(--primary-text)" : `var(--${tone})` }}>{icon}</span>}
          <h2 className="t-section min-w-0 flex-1 truncate">{title}</h2>
          {aside}
        </HeadBar>
      )}
      {children}
    </section>
  );
}

/** "More options": rare settings stay folded away. */
export function More({ children, label = "More options", count }: { children: ReactNode; label?: string; count?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-1.5 rounded-full px-2 py-1 font-bold text-primary-text hover:bg-primary-soft">
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />{label}{count ? <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-primary text-[12px] text-white">{count}</span> : null}
      </button>
      {open && <div className="mt-3 flex flex-col gap-4">{children}</div>}
    </div>
  );
}

/* The control a Field labels: the first form box, else the first switch / radio group / checkbox. */
const CONTROL = 'input:not([type="hidden"]),select,textarea,[role="radiogroup"],[role="switch"],[role="checkbox"],[role="listbox"]';

/** Small label above a control. The label names that control for screen readers, and clicking it focuses the control. */
export function Field({ label, children, aside, className, error, required }: { label: ReactNode; children: ReactNode; aside?: ReactNode; className?: string; error?: string | null; required?: boolean }) {
  const id = useId();
  const err = `${id}-err`;
  const box = useRef<HTMLDivElement>(null);
  const control = () => box.current?.querySelector<HTMLElement>(CONTROL) ?? null;
  // Runs after every render: the control inside can change (e.g. a Select swapped for a Stepper).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const c = control();
    const target = c ?? el;
    if (c) {
      if (c.getAttribute("aria-labelledby") !== id) c.setAttribute("aria-labelledby", id);
      el.removeAttribute("role"); el.removeAttribute("aria-labelledby");
    } else { el.setAttribute("role", "group"); el.setAttribute("aria-labelledby", id); }
    if (required) target.setAttribute("aria-required", "true"); else target.removeAttribute("aria-required");
    // The error under the field is read out with it.
    if (error) { target.setAttribute("aria-invalid", "true"); target.setAttribute("aria-describedby", err); }
    else if (target.getAttribute("aria-describedby") === err) { target.removeAttribute("aria-invalid"); target.removeAttribute("aria-describedby"); }
  });
  return (
    <div className={className} data-error={error ? "" : undefined}>
      <div className="mb-2 flex items-center gap-2"><label id={id} className="t-label flex flex-1 items-center gap-2" onClick={() => control()?.focus()}>{label}{required && <span className="rounded-full bg-bad-soft px-2 text-[12px] font-bold text-bad-ink">Required</span>}</label>{aside}</div>
      <div ref={box} className="contents">{children}</div>
      {error && <p id={err} className="mt-1.5 flex items-center gap-1.5 font-semibold text-bad"><CircleAlert className="size-4 shrink-0" />{error}</p>}
    </div>
  );
}

/** Scrolls to and focuses the first field that shows an error (after a "Next" or "Send" with gaps). */
export const focusFirstError = () => requestAnimationFrame(() => {
  const f = document.querySelector<HTMLElement>("[role=dialog] [data-error], [data-scroll-root] [data-error]") ?? document.querySelector<HTMLElement>("[data-error]");
  if (!f) return;
  f.scrollIntoView({ block: "center", behavior: "smooth" });
  f.querySelector<HTMLElement>(`${CONTROL},button`)?.focus({ preventScroll: true });
});

/** Dot that marks a value changed from the training's default, with a reset. */
export const Changed = ({ on, onReset, disabled }: { on: boolean; onReset?: () => void; disabled?: boolean }) =>
  on ? (
    <span className="inline-flex items-center gap-1 text-[0.875em] font-semibold text-accent-ink">
      <span className="size-2 rounded-full bg-accent" />Changed
      {onReset && !disabled && <button type="button" onClick={onReset} className="rounded-full px-1.5 text-primary-text hover:bg-primary-soft">Reset</button>}
    </span>
  ) : null;
