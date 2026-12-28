import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Inbox } from "lucide-react";
import { cn } from "@/lib/cn";
import { getZoom } from "@/lib/scale";
import { navigate } from "@/lib/router";
import { fmtAgo } from "@/lib/util";
import { useMe } from "@/store/core";
import { Button, IconTile } from "@/ui";
import { readNotice, useInbox, type InboxItem } from "./inbox";

/* Notifications (the bell): everything waiting for the signed-in person (app/inbox.tsx), each with one button.
   Approvals and stage moves open in Notifications; work done on another screen (a batch, a paper, a refresher)
   opens that screen. "All notifications" at the bottom opens the full page with Sent and History. */

export function Notifications() {
  const me = useMe();
  const { open: notes } = useInbox();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  // The panel is drawn on the page root, not inside the glass top bar: glass inside glass cannot blur the page,
  // and the page header could catch clicks. Its place is worked out from the bell (screen px to zoomed px).
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect(), z = getZoom();
    setPos({ top: (r.bottom + 8) / z, right: (window.innerWidth - r.right) / z });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    window.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); window.removeEventListener("keydown", k); };
  }, [open]);

  const go = (to: string) => { setOpen(false); navigate(to); };
  // An info notice is read once it is opened.
  const check = (n: InboxItem) => { if (n.kind === "info") readNotice(n.id, me.id); go(n.to); };
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={`Notifications${notes.length ? `, ${notes.length} waiting` : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={cn("relative grid size-10 place-items-center rounded-full hover:bg-white/60", open && "bg-white/70")}>
        <Bell className="size-5" />
        {notes.length > 0 && <span className="num absolute top-1 right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-[12px] text-white ring-2 ring-white">{notes.length}</span>}
      </button>
      {open && createPortal(
        <div ref={panel} role="dialog" aria-label="Notifications" style={{ top: pos.top, right: pos.right }} className="note-panel pop-in fixed z-(--z-popover) flex w-[400px] origin-top-right flex-col rounded-[20px] p-2">
          <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-2"><span className="t-sub flex-1">Notifications</span>{notes.length > 0 && <span className="t-meta">{notes.length} waiting for you</span>}</div>
          {notes.length ? (
            <ul className="stagger flex max-h-[min(420px,60vh)] flex-col gap-1 overflow-y-auto">
              {notes.map((n) => { const I = n.icon; return (
                <li key={n.id} className="flex items-start gap-3 rounded-[14px] px-2.5 py-2 hover:bg-white/60">
                  <IconTile tone={n.tone} className="size-9 rounded-full"><I /></IconTile>
                  <span className="min-w-0 flex-1"><span className="block leading-snug font-semibold">{n.title}</span><span className="t-meta block truncate">{n.sub ? `${n.sub} · ` : ""}{fmtAgo(n.at)}</span></span>
                  <Button size="sm" variant="primary" onClick={() => check(n)}>{n.kind === "info" ? "Open" : "Check"}</Button>
                </li>
              ); })}
            </ul>
          ) : (
            <p className="flex items-center gap-3 px-2.5 py-4 text-fg-2"><Inbox className="size-5 text-fg-3" />Nothing waits for you.</p>
          )}
          <button type="button" onClick={() => go("/notifications")} className="mt-1 rounded-[12px] px-2.5 py-2 text-left text-[0.875em] font-semibold text-primary-text hover:bg-white/60">All notifications</button>
        </div>,
        document.getElementById("app-root") ?? document.body,
      )}
    </div>
  );
}
