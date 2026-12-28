import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleHelp, Info, TriangleAlert, Undo2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { getZoom } from "@/lib/scale";
import { useToasts } from "@/store/core";
import { Button } from "./index";

/* Overlays render inside the themed app root so they pick up the tokens. */
const root = () => document.getElementById("app-root") ?? document.body;

/* Open overlays, newest last. Esc closes only the top one (a menu inside a dialog, a confirm inside a sheet). */
const stack: object[] = [];
const useEsc = (open: boolean, onClose: () => void) => {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const me = {};
    stack.push(me);
    const h = (e: KeyboardEvent) => { if (e.key === "Escape" && stack[stack.length - 1] === me) { e.stopPropagation(); close.current(); } };
    window.addEventListener("keydown", h);
    return () => { window.removeEventListener("keydown", h); stack.splice(stack.indexOf(me), 1); };
  }, [open]);
};

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !x.closest("[inert]") && x.getClientRects().length > 0);

/** Modal focus: moves focus in on open (first field, else the panel), keeps Tab inside, and gives focus back on close. */
export function useFocusTrap(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  // Read during render: an autoFocus field inside takes focus before any effect runs.
  const opener = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  if (open && !was.current) opener.current = document.activeElement as HTMLElement | null;
  was.current = open;
  useEffect(() => {
    if (!open) return;
    const back = opener.current;
    const id = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || el.contains(document.activeElement)) return; // an autoFocus field already has it
      const first = el.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(el).find((x) => x.matches("input,select,textarea"));
      (first ?? el).focus({ preventScroll: true });
    });
    return () => { cancelAnimationFrame(id); if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, [open]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const el = ref.current;
    // Events from a nested overlay bubble here through React; that overlay traps its own Tab.
    if (e.key !== "Tab" || !el || !el.contains(e.target as Node)) return;
    const list = focusables(el);
    if (!list.length) { e.preventDefault(); return; }
    const first = list[0], last = list[list.length - 1], cur = document.activeElement;
    if (e.shiftKey && (cur === first || cur === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
  };
  return { ref, onKeyDown, tabIndex: -1 };
}

/* ---------- Dialog ---------- */
export function Dialog({ open, onClose, title, description, children, footer, width = 540, className, icon }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; width?: number; className?: string; icon?: ReactNode;
}) {
  useEsc(open, onClose);
  const trap = useFocusTrap(open);
  const tid = useId();
  if (!open) return null;
  return createPortal(
    // The page behind dims and blurs so the dialog is the one thing to look at (stage the focus).
    <div className="fixed inset-0 z-(--z-modal) grid place-items-center bg-(--scrim)/30 p-6 backdrop-blur-[3px] animate-[fade_.16s_ease-out]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={tid} {...trap} className={cn("flex max-h-[calc(100vh/var(--zoom,1)-48px)] w-full flex-col overflow-hidden rounded-xl bg-surface shadow-pop outline-none animate-[enter_.2s_var(--ease-out)]", className)} style={{ maxWidth: width }}>
        <div className="flex items-start gap-3 px-6 pt-5 pb-3">
          {icon && <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary-text [&_svg]:size-6">{icon}</span>}
          <div className="min-w-0 flex-1">
            <h2 id={tid} className="t-section">{title}</h2>
            {description && <p className="mt-1 text-fg-2">{description}</p>}
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-5">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-subtle/60 px-6 py-3.5">{footer}</div>}
      </div>
    </div>,
    root(),
  );
}

/* ---------- Sheet: panel that slides in from the right ---------- */
export function Sheet({ open, onClose, title, subtitle, children, footer, width = 500, actions, icon }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: number; actions?: ReactNode; icon?: ReactNode;
}) {
  useEsc(open, onClose);
  const trap = useFocusTrap(open);
  const tid = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-(--z-sheet) flex justify-end bg-(--scrim)/15 p-2" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={tid} {...trap} className="flex h-full w-full flex-col overflow-hidden rounded-xl bg-surface shadow-pop outline-none animate-[slide_.16s_ease-out]" style={{ maxWidth: width }}>
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          {icon}
          <div className="min-w-0 flex-1">
            <h2 id={tid} className="t-section truncate">{title}</h2>
            {subtitle && <div className="mt-0.5 text-fg-2">{subtitle}</div>}
          </div>
          {actions}
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer && <div className="flex items-center gap-2 border-t border-line bg-subtle/60 px-5 py-3.5">{footer}</div>}
      </div>
    </div>,
    root(),
  );
}

/* ---------- Menu: small dropdown anchored to its trigger ---------- */
export type MenuItem = { label: ReactNode; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: ReactNode } | "separator";
export function Menu({ trigger, items, align = "end", width = 230, header }: { trigger: (p: { open: boolean; toggle: () => void }) => ReactNode; items: MenuItem[]; align?: "start" | "end"; width?: number; header?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ up: boolean; max: number; x: number; y: number }>({ up: false, max: 400, x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEsc(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  // Open upwards when there is more room above the trigger.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 280 && above > below;
    // Screen pixels → layout pixels when the UI is zoomed. x / y are the edges the menu sits against.
    const z = getZoom();
    setPlace({ up, max: Math.max(160, up ? above : below) / z, x: (align === "end" ? window.innerWidth - r.right : r.left) / z, y: (up ? window.innerHeight - r.top + 6 : r.bottom + 6) / z });
  }, [open, align]);
  return (
    <div ref={ref} className="relative inline-flex">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {/* Drawn on the page root (not inside a glass bar), so it blurs the page and nothing behind it takes the clicks. */}
      {open && createPortal(
        <div ref={pop} role="menu" className="float-panel pop-in fixed z-(--z-popover) overflow-y-auto rounded-[18px] p-1.5 text-fg"
          // Grows out of the corner that touches the trigger.
          style={{ width, maxHeight: place.max, [place.up ? "bottom" : "top"]: place.y, [align === "end" ? "right" : "left"]: place.x, transformOrigin: `${place.up ? "bottom" : "top"} ${align === "end" ? "right" : "left"}` }}>
          {header}
          {items.map((it, i) =>
            it === "separator" ? <div key={i} className="mx-2 my-1 h-px bg-line" /> : (
              <button key={i} role="menuitem" type="button" disabled={it.disabled} onClick={() => { setOpen(false); it.onSelect(); }}
                className={cn("flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left font-medium hover:bg-hover disabled:opacity-40 [&_svg]:size-[18px] [&_svg]:text-fg-3", it.danger && "text-bad [&_svg]:text-bad")}>
                {it.icon}<span className="min-w-0 flex-1">{it.label}</span>{it.hint && <span className="text-fg-3">{it.hint}</span>}
              </button>
            ),
          )}
        </div>,
        root(),
      )}
    </div>
  );
}

/* ---------- Tabs (pills) ---------- */
export function Tabs<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number; dot?: boolean; tone?: "warn" | "bad" | "primary" }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("flex flex-wrap gap-1", className)}>
      {tabs.map((t) => (
        <button key={t.value} role="tab" type="button" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cn("inline-flex h-9 items-center gap-2 rounded-full px-3.5 font-semibold text-fg-2 shadow-[inset_0_0_0_1.5px_var(--line)] transition-colors hover:bg-hover hover:text-fg [&_svg]:size-[18px]", value === t.value && "bg-primary text-white shadow-[0_2px_8px_-2px_var(--primary)] hover:bg-primary hover:text-white")}>
          {t.label}
          {t.count !== undefined && <span className={cn("num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[12px]", t.tone === "warn" ? "bg-warn text-white" : t.tone === "bad" ? "bg-bad text-white" : value === t.value ? "bg-white text-primary" : "bg-subtle text-fg-2")}>{t.count}</span>}
          {t.dot && <span className="size-2 rounded-full bg-warn" />}
        </button>
      ))}
    </div>
  );
}

/* ---------- Help: "?" button with a short explanation (page descriptions live here) ---------- */
export function Help({ children, width = 300, className }: { children: ReactNode; width?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  useEsc(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect(), z = getZoom();
    setAt({ x: r.left / z, y: (r.bottom + 6) / z });
  }, [open]);
  return (
    <span ref={ref} className={cn("relative inline-flex", className)}>
      <button type="button" aria-label="Help" onClick={() => setOpen((o) => !o)} className={cn("grid size-8 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-primary-text", open && "bg-primary-soft text-primary-text")}><CircleHelp className="size-[18px]" /></button>
      {open && createPortal(<span ref={pop} className="float-panel pop-in measure fixed z-(--z-popover) block origin-top-left rounded-[16px] p-3.5 text-[0.875em] leading-relaxed font-normal text-fg-2" style={{ width, left: at.x, top: at.y }}>{children}</span>, root())}
    </span>
  );
}

/* ---------- Toaster ---------- */
export function Toaster() {
  const list = useToasts((s) => s.list);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    // Several toasts pile up behind the newest one and fan out on hover (toast stack).
    <div role="status" aria-live="polite" className="toast-stack pointer-events-none fixed right-5 bottom-5 z-(--z-toast) flex w-[380px] flex-col gap-2">
      {list.map((t, i) => (
        <div key={t.id} style={{ "--k": list.length - 1 - i } as CSSProperties} className="toast glass-dark relative pointer-events-auto flex items-start gap-3 rounded-[18px] px-4 py-3 text-white animate-[rise_.22s_var(--ease-out)]">
          {t.tone === "bad" ? <TriangleAlert className="mt-px size-5 shrink-0 text-(--toast-bad)" /> : t.tone === "info" ? <Info className="mt-px size-5 shrink-0 text-(--toast-info)" /> : <Tick />}
          <span className="flex-1">{t.text}</span>
          {t.action && <button type="button" className="font-bold text-(--toast-action) hover:underline" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
          <button type="button" aria-label="Dismiss" className="-my-1.5 -mr-2 grid size-8 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white" onClick={() => dismiss(t.id)}><X className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}

/** Success mark that draws itself: the circle, then the check (a moment to see that it worked). */
export const Tick = ({ className = "mt-px size-5 shrink-0 text-(--toast-ok)" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" pathLength={1} className="tick-circle" />
    <path d="M7.5 12.5l3 3 6-6.5" pathLength={1} className="tick-check" />
  </svg>
);

/* ---------- Confirm ---------- */
export function Confirm({ open, onClose, onConfirm, title, body, confirm = "Confirm", danger }: { open: boolean; onClose: () => void; onConfirm: () => void; title: ReactNode; body?: ReactNode; confirm?: string; danger?: boolean }) {
  return (
    <Dialog open={open} onClose={onClose} title={title} width={440}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>{danger
        ? <HoldButton onDone={() => { onConfirm(); onClose(); }} label={confirm}>{confirm}</HoldButton>
        : <Button variant="primary" onClick={() => { onConfirm(); onClose(); }}>{confirm}</Button>}</>}>
      {body && <p className="measure text-fg-2">{body}</p>}
      {danger && <p className="t-meta mt-2">After you press it there are {UNDO_SECS} seconds to press Undo.</p>}
    </Dialog>
  );
}

/** Destructive button (28 Dec): a plain click starts a short countdown with a warning and an Undo. When it runs out the
    action happens. Leaving the page during the countdown cancels it (nothing is lost). */
export const UNDO_SECS = 6;
export function HoldButton({ onDone, children, variant = "danger", size, label, className, disabled }: { onDone: () => void; children: ReactNode; ms?: number; disabled?: boolean; variant?: "danger" | "ghost"; size?: "sm" | "md" | "icon-sm"; label?: string; className?: string }) {
  const [left, setLeft] = useState<number | null>(null);
  const timer = useRef(0);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const step = (n: number) => { setLeft(n); timer.current = window.setTimeout(() => { if (n <= 1) { setLeft(null); done.current(); } else step(n - 1); }, 1000); };
  const undo = () => { window.clearTimeout(timer.current); setLeft(null); };
  if (left !== null) {
    return (
      <span role="alert" className={cn("inline-flex h-ctl items-center gap-2 rounded-full bg-warn-soft pr-1 pl-3 font-semibold text-warn", className)}>
        <TriangleAlert className="size-4" /><span>{(label ?? "Delete")} in {left} s</span>
        <Button size="sm" variant="soft" onClick={undo}><Undo2 /> Undo</Button>
      </span>
    );
  }
  return (
    <Button variant={variant} size={size} className={cn(variant === "ghost" && "text-bad hover:bg-bad-soft hover:text-bad", className)} aria-label={label ?? (typeof children === "string" ? children : undefined)} disabled={disabled} onClick={() => step(UNDO_SECS)}>
      <span className="inline-flex items-center gap-2">{children}</span>
    </Button>
  );
}
