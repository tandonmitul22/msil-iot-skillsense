import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement, type ReactNode, type SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { getZoom } from "@/lib/scale";

/* ---------- Select: the app's own dropdown (IoTSPACE look) ----------
   Same props as a native <select> with <option> children, so every screen keeps working:
   onChange gets an event-like object with target.value. The list opens in a floating panel
   on the page root: rounded, light, brand-blue selection, a search box when the list is long. */

type Opt = { value: string; label: ReactNode; text: string; disabled?: boolean };
const textOf = (n: ReactNode): string => (typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : isValidElement(n) ? textOf((n.props as { children?: ReactNode }).children) : "");
const collect = (children: ReactNode, out: Opt[] = []): Opt[] => {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") {
      const text = textOf(el.props.children);
      out.push({ value: el.props.value !== undefined ? String(el.props.value) : text, label: el.props.children, text, disabled: el.props.disabled });
    } else collect(el.props.children, out); // fragments and optgroups
  });
  return out;
};
const root = () => document.getElementById("app-root") ?? document.body;

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { bare?: boolean };
export function Select({ className, children, value, defaultValue, onChange, disabled, bare, title, id, ...rest }: SelectProps) {
  const opts = useMemo(() => collect(children), [children]);
  const [inner, setInner] = useState(String(defaultValue ?? ""));
  const cur = value !== undefined ? String(value) : inner;
  const shown = opts.find((o) => o.value === cur) ?? opts[0];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [place, setPlace] = useState({ up: false, max: 320, x: 0, y: 0, w: 200 });
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const lid = useId();
  const searchable = opts.length > 8;
  const list = q ? opts.filter((o) => o.text.toLowerCase().includes(q.toLowerCase())) : opts;

  const pick = (o: Opt) => {
    if (o.disabled) return;
    if (value === undefined) setInner(o.value);
    onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as ChangeEvent<HTMLSelectElement>);
    setOpen(false);
    btn.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !btn.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 240 && above > below;
    const z = getZoom();
    setPlace({ up, max: Math.min(360, Math.max(140, up ? above : below)) / z, x: r.left / z, y: (up ? window.innerHeight - r.top + 6 : r.bottom + 6) / z, w: Math.max(180, r.width) / z });
    setQ("");
    setHi(Math.max(0, opts.findIndex((o) => o.value === cur)));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) pop.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi, open]);

  const key = (e: KeyboardEvent) => {
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (list[hi]) pick(list[hi]); }
  };

  return (
    <span className={cn("relative inline-flex w-full min-w-0", className)}>
      <button ref={btn} id={id} type="button" disabled={disabled} title={title} aria-label={rest["aria-label"]} aria-haspopup="listbox" aria-expanded={open} aria-controls={lid}
        onClick={() => setOpen((o) => !o)} onKeyDown={key}
        className={cn("flex h-ctl w-full min-w-0 items-center gap-2 text-left font-medium text-fg outline-none disabled:cursor-default disabled:text-fg-2",
          bare ? "bg-transparent pr-1 font-semibold" : "rounded-[12px] bg-surface px-3 shadow-[inset_0_0_0_1.5px_var(--line)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--line-strong)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-focus)] disabled:bg-subtle",
          open && !bare && "shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-focus)]")}>
        <span className={cn("min-w-0 flex-1 truncate", !shown && "text-fg-3")}>{shown?.label ?? "Choose…"}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-fg-3 transition-transform", open && "rotate-180 text-primary-text")} />
      </button>
      {open && createPortal(
        <div ref={pop} className="float-panel pop-in fixed z-(--z-popover) flex flex-col overflow-hidden rounded-[16px] p-1.5 text-fg"
          style={{ width: place.w, maxHeight: place.max, left: place.x, [place.up ? "bottom" : "top"]: place.y, transformOrigin: place.up ? "bottom left" : "top left" }}>
          {searchable && (
            <label className="relative mb-1 shrink-0">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" />
              <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} onKeyDown={key} placeholder="Search"
                className="h-9 w-full rounded-[10px] bg-subtle pr-2 pl-8 text-fg outline-none placeholder:text-fg-3 focus:shadow-[inset_0_0_0_1.5px_var(--primary)]" />
            </label>
          )}
          <ul id={lid} role="listbox" className="min-h-0 flex-1 overflow-y-auto">
            {list.map((o, i) => {
              const on = o.value === cur;
              return (
                <li key={`${o.value}-${i}`} data-i={i} role="option" aria-selected={on} aria-disabled={o.disabled}
                  onMouseEnter={() => setHi(i)} onClick={() => pick(o)}
                  className={cn("flex cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-2 font-medium",
                    i === hi && "bg-hover", on && "bg-primary-soft font-bold text-primary-text", o.disabled && "cursor-default opacity-40")}>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>{on && <Check className="size-4 shrink-0" />}
                </li>
              );
            })}
            {!list.length && <li className="px-2.5 py-2 text-fg-3">No match</li>}
          </ul>
        </div>,
        root(),
      )}
    </span>
  );
}
