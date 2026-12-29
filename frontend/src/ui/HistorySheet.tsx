import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, CircleCheck, History, RotateCcw, Wrench, X } from "lucide-react";
import { isApi } from "@/api/mode";
import { cn } from "@/lib/cn";
import { fmtDate, fmtStamp } from "@/lib/util";
import type { DiffRow } from "@/store/approvals";
import { versionLabel, type Versioned } from "@/store/versioned";
import { Badge, Button } from "./index";
import { DiffList } from "./DiffList";

/** Version history for any versioned document: list of versions, what changed in each, restore. */
export function HistorySheet<T>({ open, onClose, title, doc, diff, onRestore, details, extra }: {
  open: boolean; onClose: () => void; title: ReactNode; doc: Versioned<T>;
  diff: (prev: T | null, cur: T) => DiffRow[]; onRestore?: (snap: T) => void; details?: (snap: T) => ReactNode; extra?: ReactNode;
}) {
  const [sel, setSel] = useState(0);
  useEffect(() => { if (open) setSel(0); }, [open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  const h = doc.history;
  const e = h[sel];
  const prev = h.slice(sel + 1).find((x) => x.snapshot)?.snapshot ?? null;
  const rows = useMemo(() => (e?.snapshot ? diff(prev, e.snapshot) : []), [e, prev, diff]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-(--z-sheet) flex justify-end bg-(--scrim)/15 p-2" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-[920px] flex-col overflow-hidden rounded-xl bg-surface shadow-pop animate-[slide_.16s_ease-out]">
        <div className="flex items-center gap-3 px-5 pt-5 pb-3">
          <span className="grid size-10 place-items-center rounded-[14px] bg-primary-soft text-primary-text"><History className="size-5" /></span>
          <div className="min-w-0 flex-1"><h2 className="t-section truncate">History</h2><div className="truncate text-fg-3">{title}</div></div>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
        {extra}
        {!h.length ? <p className="p-6 text-fg-3">No versions yet. The first approved version appears here.</p> : (
          <div className="flex min-h-0 flex-1 border-t border-line">
            <ol className="w-[300px] shrink-0 overflow-y-auto bg-subtle/60 p-2.5">
              {h.map((x, i) => (
                <li key={i}>
                  <button type="button" onClick={() => setSel(i)} className={cn("mb-1 flex w-full gap-2.5 rounded-[16px] px-2.5 py-2.5 text-left hover:bg-surface", sel === i && "bg-surface shadow-card")}>
                    <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full [&_svg]:size-4", x.kind === "sequence" ? "bg-subtle text-fg-2 shadow-[inset_0_0_0_1px_var(--line)]" : x.kind === "direct" ? "bg-info-soft text-info" : "bg-ok text-white")}>
                      {x.kind === "sequence" ? <ArrowDownUp /> : x.kind === "direct" ? <Wrench /> : <CircleCheck />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5"><b className="num">{versionLabel(x)}</b>{i === 0 && <Badge>Current</Badge>}{x.kind === "sequence" && <Badge>Order</Badge>}</span>
                      <span className="line-clamp-2 text-[0.875em] text-fg-2">{x.note}</span>
                      <span className="text-[0.8em] text-fg-3">{fmtDate(x.at)} · {x.by}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="min-w-0 flex-1 overflow-y-auto p-5">
              <div className="mb-1 flex items-center gap-2">
                <h3 className="num text-[1.5em]">{versionLabel(e)}</h3>
                <Badge tone={e.kind === "sequence" ? "neutral" : e.kind === "direct" ? "info" : "ok"}>{e.kind === "sequence" ? "Order change · no approval" : e.kind === "direct" ? "Direct change" : "Approved"}</Badge>
              </div>
              <p className="mb-4 text-fg-2">{e.note} · {fmtStamp(e.at)} · {e.by}</p>
              {e.snapshot ? (
                <>
                  {details && <div className="mb-4">{details(e.snapshot)}</div>}
                  <div className="mb-2 font-display">{prev ? `Changed since ${versionLabel(h.slice(sel + 1).find((x) => x.snapshot)!)}` : "First version"}</div>
                  <DiffList rows={rows} empty="No differences from the previous version" />
                  {onRestore && sel > 0 && (
                    <div className="mt-5 flex items-center gap-3 rounded-[16px] bg-subtle p-3.5">
                      <RotateCcw className="size-5 text-fg-3" />
                      <span className="flex-1 text-fg-2">Copies {versionLabel(e)} into a draft. In use only after approval.</span>
                      <Button disabled={!!doc.requestId} onClick={() => { onRestore(e.snapshot!); onClose(); }}><RotateCcw /> Restore as draft</Button>
                    </div>
                  )}
                </>
              ) : <p className="text-fg-3">{isApi() ? "Details of this version were not kept." : "Details of this version were not kept in the prototype seed data."}</p>}
            </div>
          </div>
        )}
      </aside>
    </div>,
    document.getElementById("app-root") ?? document.body,
  );
}
