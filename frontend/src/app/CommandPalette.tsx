import { HOME_ON } from "./flags";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Database, FileText, GitBranch, Home, Inbox, Layers, Plus, Route, Search, Store, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { useMyShops, useSession, useShop, toast } from "@/store/core";
import { useMasters } from "@/store/masters";
import { paperLabel, useMyPaperRows } from "@/store/papers";
import { usePathwaySummaries } from "@/store/pathways";
import { useShopDocs } from "@/store/trainings";
import { useWorkflowSummaries } from "@/store/workflows";
import { Kbd } from "@/ui";
import { useFocusTrap } from "@/ui/overlay";

type Item = { id: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void; keywords?: string };

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const shop = useShop();
  const myShops = useMyShops();
  const docs = useShopDocs(shop.id);
  const pathways = usePathwaySummaries(shop.id);
  const papers = useMyPaperRows(shop.id);
  const workflows = useWorkflowSummaries();
  const cats = useMasters((s) => s.categories);

  const items = useMemo<Item[]>(() => {
    const go = (to: string) => () => navigate(to);
    return [
      ...(HOME_ON ? [{ id: "home", group: "Go to", label: "Home", icon: <Home />, run: go("/") }] : []),
      { id: "tr", group: "Go to", label: "Trainings", icon: <Layers />, run: go("/trainings"), keywords: "catalogue library topics" },
      { id: "pw", group: "Go to", label: "Pathways", icon: <Route />, run: go("/pathways"), keywords: "library copy" },
      { id: "pp", group: "Go to", label: "Papers", icon: <FileText />, run: go("/papers"), keywords: "questions content test" },
      { id: "wf", group: "Go to", label: "Workflows", icon: <GitBranch />, run: go("/workflows") },
      { id: "ap", group: "Go to", label: "Notifications", icon: <Inbox />, run: go("/notifications"), keywords: "approvals history" },
      { id: "ms", group: "Go to", label: "Masters", icon: <Database />, run: go("/masters") },
      { id: "pe", group: "Go to", label: "People & batches", icon: <Users />, run: go("/training"), keywords: "employees import csv" },
      { id: "new-t", group: "Actions", label: "Add a training", icon: <Plus />, run: go("/trainings?add=1") },
      { id: "new-p", group: "Actions", label: "New pathway", icon: <Plus />, run: go("/pathways?new=1") },
      { id: "new-c", group: "Actions", label: "Add an employee category", icon: <Plus />, run: go("/masters/categories"), keywords: "new role" },
      ...docs.map(([id, d]) => { const t = (d.draft ?? d.live)!; return { id: `t-${id}`, group: "Trainings", label: t.name || "New training", hint: "Training", icon: <Layers />, run: go(`/trainings/${encodeURIComponent(id)}`) }; }),
      ...pathways.map((p) => ({ id: `p-${p.key}`, group: "Pathways", label: `${cats.find((c) => c.id === p.scope.categoryId)?.name ?? p.scope.categoryId} pathway`, hint: p.badge.label, icon: <Route />, run: go(`/pathways/${encodeURIComponent(p.key)}`) })),
      ...papers.map((p) => ({ id: `pp-${p.key}`, group: "Papers", label: paperLabel(p.key), hint: p.badge.label, icon: <FileText />, run: go(`/papers/${encodeURIComponent(p.key)}`) })),
      ...workflows.map((w) => ({ id: `w-${w.id}`, group: "Workflows", label: w.name, hint: w.badge.label, icon: <GitBranch />, run: go(`/workflows/${w.id}`) })),
      ...myShops.filter((s) => s.id !== shop.id).map((s) => ({ id: `s-${s.id}`, group: "Switch shop", label: s.name, hint: s.plantId, icon: <Store />, run: () => { useSession.getState().setShop(s.id); toast(`Switched to ${s.name}`); } })),
    ];
  }, [docs, pathways, papers, workflows, myShops, shop.id, cats]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (t ? items.filter((i) => `${i.label} ${i.hint ?? ""} ${i.keywords ?? ""} ${i.group}`.toLowerCase().includes(t)) : items.filter((i) => i.group === "Go to" || i.group === "Actions")).slice(0, 40);
  }, [q, items]);

  useEffect(() => { if (open) { setQ(""); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);
  useEffect(() => setSel(0), [q]);
  const trap = useFocusTrap(open);
  if (!open) return null;
  const run = (i?: Item) => { if (!i) return; onClose(); i.run(); };
  let lastGroup = "";
  return createPortal(
    <div className="fixed inset-0 z-(--z-modal) flex justify-center bg-(--scrim)/30 pt-[12vh] backdrop-blur-[3px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search" {...trap} className="flex h-fit max-h-[calc(70vh/var(--zoom,1))] w-[640px] flex-col overflow-hidden rounded-xl glass-thin relative outline-none animate-[pop_.12s_ease-out]">
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Search className="size-5 text-fg-3" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trainings, pathways, papers"
            onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); } if (e.key === "Enter") run(shown[sel]); if (e.key === "Escape") onClose(); }}
            className="h-14 flex-1 bg-transparent text-[1.125em] outline-none placeholder:text-fg-3" />
          <Kbd>Esc</Kbd>
        </div>
        <div className="min-h-0 overflow-y-auto p-2">
          {!shown.length && <p className="px-3 py-6 text-center text-fg-3">No matches for "{q}"</p>}
          {shown.map((i, idx) => {
            const head = i.group !== lastGroup ? (lastGroup = i.group) : null;
            return (
              <div key={i.id}>
                {head && <div className="px-3 pt-2 pb-1 text-[0.875em] font-bold text-fg-3">{head}</div>}
                <button type="button" onMouseEnter={() => setSel(idx)} onClick={() => run(i)} className={cn("flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left font-medium [&_svg]:size-[18px] [&_svg]:text-fg-3", sel === idx && "bg-primary-soft [&_svg]:text-primary-text")}>
                  {i.icon}<span className="flex-1 truncate">{i.label}</span>{i.hint && <span className="text-[0.8em] text-fg-3">{i.hint}</span>}{sel === idx && <ArrowRight className="size-4" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.getElementById("app-root") ?? document.body,
  );
}
