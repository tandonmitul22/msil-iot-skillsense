import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { getZoom } from "@/lib/scale";

/* ---------- MultiSelect: a dropdown where several items can be ticked ----------
   Same look as Select. The closed box shows the picked items as small chips (each with an x);
   the open list has a tick box per item and a search box when the list is long. */

export type MultiOpt = { value: string; label: string; icon?: ReactNode };
const root = () => document.getElementById("app-root") ?? document.body;

export function MultiSelect({ options, value, onChange, disabled, placeholder = "Choose…", className, "aria-label": ariaLabel }: {
  options: MultiOpt[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; placeholder?: string; className?: string; "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [place, setPlace] = useState({ up: false, max: 320, x: 0, y: 0, w: 240 });
  const btn = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !btn.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    window.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); window.removeEventListener("keydown", k); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 240 && above > below;
    const z = getZoom();
    setPlace({ up, max: Math.min(360, Math.max(140, up ? above : below)) / z, x: r.left / z, y: (up ? window.innerHeight - r.top + 6 : r.bottom + 6) / z, w: Math.max(220, r.width) / z });
    setQ("");
  }, [open]);
  const picked = options.filter((o) => value.includes(o.value));
  return (
    <div className={cn("relative w-full min-w-0", className)}>
      <div ref={btn} role="combobox" tabIndex={disabled ? -1 : 0} aria-label={ariaLabel} aria-expanded={open} aria-disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)} onKeyDown={(e) => { if (!disabled && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) { e.preventDefault(); setOpen(true); } }}
        className={cn("flex min-h-ctl w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-[12px] bg-surface py-1.5 pr-9 pl-2 shadow-[inset_0_0_0_1.5px_var(--line)] outline-none transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--line-strong)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-focus)]",
          open && "shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-focus)]", disabled && "cursor-default bg-subtle")}>
        {picked.map((o) => (
          <span key={o.value} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary-soft py-0.5 pr-1.5 pl-1 text-[0.875em] font-semibold text-primary-text">
            {o.icon}<span className={cn(!o.icon && "pl-1.5")}>{o.label}</span>
            {!disabled && <button type="button" aria-label={`Remove ${o.label}`} onClick={(e) => { e.stopPropagation(); toggle(o.value); }} className="grid size-5 place-items-center rounded-full hover:bg-primary hover:text-white"><X className="size-3" /></button>}
          </span>
        ))}
        {!picked.length && <span className="px-1.5 text-fg-3">{placeholder}</span>}
        <ChevronDown className={cn("pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-fg-3 transition-transform", open && "rotate-180 text-primary-text")} />
      </div>
      {open && createPortal(
        <div ref={pop} className="float-panel pop-in fixed z-(--z-popover) flex flex-col overflow-hidden rounded-[16px] p-1.5 text-fg"
          style={{ width: place.w, maxHeight: place.max, left: place.x, [place.up ? "bottom" : "top"]: place.y, transformOrigin: place.up ? "bottom left" : "top left" }}>
          {options.length > 8 && (
            <label className="relative mb-1 shrink-0">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search"
                className="h-9 w-full rounded-[10px] bg-subtle pr-2 pl-8 text-fg outline-none placeholder:text-fg-3 focus:shadow-[inset_0_0_0_1.5px_var(--primary)]" />
            </label>
          )}
          <ul role="listbox" aria-multiselectable className="min-h-0 flex-1 overflow-y-auto">
            {list.map((o) => {
              const on = value.includes(o.value);
              return (
                <li key={o.value} role="option" aria-selected={on} onClick={() => toggle(o.value)}
                  className={cn("flex cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 font-medium hover:bg-hover", on && "font-bold text-primary-text")}>
                  <span className={cn("grid size-5 shrink-0 place-items-center rounded-[6px] shadow-[inset_0_0_0_1.5px_var(--line-strong)]", on && "bg-primary text-white shadow-none")}>{on && <Check className="size-3.5" strokeWidth={3} />}</span>
                  {o.icon}<span className="min-w-0 flex-1 truncate">{o.label}</span>
                </li>
              );
            })}
            {!list.length && <li className="px-2.5 py-2 text-fg-3">No match</li>}
          </ul>
        </div>,
        root(),
      )}
    </div>
  );
}
