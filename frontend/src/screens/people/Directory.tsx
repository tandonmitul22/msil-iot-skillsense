import { useMemo, useState } from "react";
import { Database, FileUp, Plus, RefreshCw, Search, Users } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { fmtAgo } from "@/lib/util";
import { useShop } from "@/store/core";
import { isDone, requiredFor, stateOf, useEvaluation } from "@/store/evaluation";
import { useCan, useMasters } from "@/store/masters";
import { usePathways } from "@/store/pathways";
import { usePeople } from "@/store/people";
import { Button, EmptyState, Input } from "@/ui";
import { HeadBar } from "@/ui/b";
import { AddPerson, ImportDialog } from "./index";
import { EmployeeProfile, Photo } from "./EmployeeProfile";
import { HrCheck } from "./HrCheck";

/** Employees: the list on the left, the picked person's digital profile on the right. */
export default function Directory({ id }: { id?: string }) {
  const shop = useShop();
  const can = useCan("people");
  const all = usePeople((s) => s.people);
  const lastSync = usePeople((s) => s.lastSync);
  const pending = usePeople((s) => s.pendingHr);
  const cats = useMasters((s) => s.categories);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const pw = usePathways((s) => s.docs);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const people = all.filter((p) => p.shopId === shop.id);
  const list = people.filter((p) => (cat === "all" || p.categoryId === cat) && `${p.name} ${p.empId}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const done = useMemo(() => { void pw; return new Map(people.map((p) => { const req = requiredFor(p); const ok = req.filter((t) => isDone(stateOf(p, t, batches, results).state)).length; return [p.id, req.length ? Math.round((ok / req.length) * 100) : null]; })); }, [people, batches, results, pw]);
  const sel = people.find((p) => p.id === id) ?? list[0];
  const shopCats = cats.filter((c) => people.some((p) => p.categoryId === c.id));

  return (
    <Page fill>
      <div className="grid h-full min-h-0 grid-cols-[300px_minmax(0,1fr)] gap-3 px-2 pt-1">
        <aside className="card-b flex min-h-0 flex-col">
          <HeadBar tone="primary"><Users className="size-5 text-primary-text" /><h2 className="t-section flex-1">Employees</h2><span className="num text-fg-2">{people.length}</span></HeadBar>
          <div className="flex flex-col gap-2 border-b border-line p-3">
            <div className="relative"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or employee ID" className="rounded-full pl-9" /></div>
            <div className="flex flex-wrap gap-1.5">
              {[{ id: "all", name: "All", color: "" }, ...shopCats].map((c) => (
                <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[0.875em] font-semibold text-fg-2 shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-subtle", cat === c.id && "bg-primary text-white shadow-none hover:bg-primary")}>
                  {c.color && <span className="size-2 rounded-full" style={{ background: c.color }} />}{c.id === "RA" ? "RA" : c.name}
                </button>
              ))}
            </div>
            {can && (
              <div className="flex gap-1.5">
                <Button size="sm" variant="primary" className="flex-1" onClick={() => setAdding(true)}><Plus /> Add</Button>
                <Button size="sm" className="flex-1" onClick={() => setImporting(true)}><FileUp /> Bulk upload</Button>
                <Button size="sm" variant="ghost" title={`HR synced ${fmtAgo(lastSync)} ago`} onClick={() => usePeople.getState().sync()}><RefreshCw /> Sync{pending ? <span className="num text-warn">{pending}</span> : null}</Button>
              </div>
            )}
            {can && <HrCheck />}
          </div>
          <ul className="stagger edge-fade-y min-h-0 flex-1 overflow-y-auto p-2">
            {list.map((p) => {
              const c = cats.find((x) => x.id === p.categoryId);
              const pct = done.get(p.id);
              const on = sel?.id === p.id;
              return (
                <li key={p.id}>
                  <button type="button" aria-current={on} onClick={() => navigate(`/training/people/${encodeURIComponent(p.id)}`, { replace: true })}
                    className={cn("flex w-full items-center gap-3 rounded-[16px] px-2.5 py-2 text-left hover:bg-subtle", on && "bg-primary-soft hover:bg-primary-soft")}>
                    <Photo e={p} size={40} />
                    <span className="min-w-0 flex-1"><span className={cn("block truncate font-semibold", on && "text-primary-text")}>{p.name}</span><span className="t-meta flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-full" style={{ background: c?.color }} />{p.empId}</span></span>
                    {p.pending ? <span className="shrink-0 rounded-full bg-info-soft px-2 py-0.5 text-[0.8em] font-bold text-info">Waiting for approval</span>
                      : pct !== null && pct !== undefined && <span className="num text-[0.875em]" style={{ color: pct >= 80 ? "var(--ok)" : pct >= 40 ? "var(--accent-ink)" : "var(--fg-3)" }} title="Must-do trainings done">{pct}%</span>}
                  </button>
                </li>
              );
            })}
            {!list.length && <EmptyState icon={<Users />} title="Nobody found" />}
          </ul>
          <p className="t-meta flex items-center gap-1.5 border-t border-line px-4 py-2"><Database className="size-3.5" />HR synced {fmtAgo(lastSync)} ago</p>
        </aside>
        <div className="edge-fade-y min-h-0 overflow-y-auto pr-1 pb-4">
          {sel ? <EmployeeProfile key={sel.id} e={sel} /> : <EmptyState icon={<Users />} title="Pick someone on the left" />}
        </div>
      </div>
      {adding && <AddPerson onClose={() => setAdding(false)} shopId={shop.id} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} shopId={shop.id} />}
    </Page>
  );
}
