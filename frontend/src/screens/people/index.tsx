import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, CircleSlash, Database, FileUp, Plus, RefreshCw, Search, Trash2, Undo2, Users } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { Link } from "@/lib/router";
import { fmtAgo, plural } from "@/lib/util";
import { isApi } from "@/api/mode";
import { getMe, toast, useShop } from "@/store/core";
import { isDone, requiredFor, stateOf, useEvaluation } from "@/store/evaluation";
import { useCan, useMasters } from "@/store/masters";
import { categoryTrainings, usePathways, type viewItems } from "@/store/pathways";
import { usePeople, type Employee } from "@/store/people";
import { Badge, Button, Card, Checkbox, EmptyState, Input, Segmented, Select, Textarea } from "@/ui";
import { Dialog, HoldButton } from "@/ui/overlay";
import { FailedToProcess, checkColumns, readRows } from "../shared/BulkUpload";

/* One screen for employee data: HR sync, file import, manual edits, batches, and per-person or
   per-batch "already completed" / "skip" for any training. */

type Sel = "all" | string;

/** Employees: HR sync, file import, manual edits, "already completed / skip", and a link to each digital profile. */
export default function PeopleScreen() {
  const shop = useShop();
  const can = useCan("people");
  const all = usePeople((s) => s.people);
  const lastSync = usePeople((s) => s.lastSync);
  const pending = usePeople((s) => s.pendingHr);
  const cats = useMasters((s) => s.categories);
  const pws = usePathways((s) => s.docs);
  const batchesE = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const P = usePeople.getState();
  const [sel, setSel] = useState<Sel>("all");
  const [q, setQ] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [ov, setOv] = useState<{ status: "done" | "skip"; ids: string[] } | null>(null);

  const people = all.filter((p) => p.shopId === shop.id);
  const list = people.filter((p) => (sel === "all" || p.categoryId === sel) && `${p.name} ${p.empId}`.toLowerCase().includes(q.toLowerCase()));
  const trainingsFor = (cat: string) => categoryTrainings(pws, shop.id, cat);
  const chosen = people.filter((p) => checked.includes(p.id));
  const toggleAll = () => setChecked(checked.length === list.length ? [] : list.map((p) => p.id));
  const progress = (p: Employee) => { const req = requiredFor(p); const ok = req.filter((t) => isDone(stateOf(p, t, batchesE, results).state)).length; return { ok, n: req.length }; };

  return (
    <Page title="Employees" icon={<Users />} className="max-w-none" help={`Employees in ${shop.name}. Open a name for the digital profile: results, strengths and weaknesses.`}
      actions={can && <><Button onClick={() => setImporting(true)}><FileUp /> Bulk upload</Button><Button variant="primary" onClick={() => setAdding(true)}><Plus /> Add person</Button></>}>
      <div className="flex w-full flex-col gap-3">
        <div className="flex items-center gap-3">
          <Segmented value={sel} onChange={(v) => { setSel(v); setChecked([]); }} options={[{ value: "all", label: <>Everyone <span className="num text-fg-3">{people.length}</span></> }, ...cats.map((c) => ({ value: c.id, label: <>{c.name} <span className="num text-fg-3">{people.filter((p) => p.categoryId === c.id).length}</span></> }))]} />
          <span className="t-meta ml-auto flex items-center gap-1.5"><Database className="size-3.5" />HR synced {fmtAgo(lastSync)} ago{pending ? <b className="text-warn"> · {pending} new in HR</b> : ""}</span>
          <Button size="sm" variant="ghost" onClick={() => P.sync()}><RefreshCw /> Sync</Button>
        </div>

        <Card className="min-w-0 overflow-x-auto">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
            <span className="text-fg-3">{plural(list.length, "person", "people")}</span>
            {checked.length > 0 && can && (
              <div className="ml-3 flex items-center gap-1.5 rounded-md bg-primary-soft px-2 py-1">
                <span className="font-medium text-primary-text">{checked.length} selected</span>
                <Button size="sm" variant="ghost" onClick={() => setOv({ status: "done", ids: checked })}><Check /> Mark completed</Button>
                <Button size="sm" variant="ghost" onClick={() => setOv({ status: "skip", ids: checked })}><CircleSlash /> Skip training</Button>
                <HoldButton size="sm" variant="ghost" onDone={() => { P.remove(checked); setChecked([]); toast("Removed"); }} label="Remove the selected people"><Trash2 /></HoldButton>
              </div>
            )}
            <div className="relative ml-auto w-56"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID" className="pl-8" /></div>
          </div>
          <table className="w-full text-left">
            <thead className="text-[0.8em] text-fg-3"><tr className="border-b border-line">
              <th className="w-10 px-4 py-2">{can && <Checkbox checked={!!list.length && checked.length === list.length} onChange={toggleAll} />}</th>
              {["Name", "Employee ID", "Category", "Pathway done"].map((h) => <th key={h} className="t-label px-3 py-2">{h}</th>)}
            </tr></thead>
            <tbody>
              {list.map((p) => {
                const trs = trainingsFor(p.categoryId);
                const pr = progress(p);
                return (
                  <Row key={p.id} p={p} can={can} checked={checked.includes(p.id)} onCheck={(v) => setChecked(v ? [...checked, p.id] : checked.filter((x) => x !== p.id))} open={open === p.id} onOpen={() => setOpen(open === p.id ? null : p.id)}
                    summary={pr.n ? <span className="flex items-center gap-2"><span className="h-2 w-24 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-ok" style={{ width: `${(pr.ok / pr.n) * 100}%` }} /></span>{pr.ok} of {pr.n}</span> : "No pathway"} trainings={trs} cats={cats} />
                );
              })}
            </tbody>
          </table>
          {!list.length && <EmptyState icon={<Users />} title="Nobody here" body="Add people or import a file." />}
        </Card>
      </div>

      {adding && <AddPerson onClose={() => setAdding(false)} shopId={shop.id} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} shopId={shop.id} />}
      {ov && <OverrideDialog value={ov} onClose={() => setOv(null)} trainings={[...new Map(chosen.flatMap((p) => trainingsFor(p.categoryId)).map((t) => [t.trainingId, t])).values()]} onDone={() => setChecked([])} />}
    </Page>
  );
}

function Row({ p, can, checked, onCheck, open, onOpen, summary, trainings, cats }: { p: Employee; can: boolean; checked: boolean; onCheck: (v: boolean) => void; open: boolean; onOpen: () => void; summary: ReactNode; trainings: ReturnType<typeof viewItems>; cats: { id: string; name: string }[] }) {
  const P = usePeople.getState();
  const me = getMe().name;
  return (
    <>
      <tr className={cn("h-row border-b border-line hover:bg-hover", checked && "bg-primary-soft/50")}>
        <td className="px-4">{can && <Checkbox checked={checked} onChange={onCheck} />}</td>
        <td className="px-3"><span className="flex items-center gap-1.5"><button type="button" aria-label="Show trainings" onClick={onOpen}>{open ? <ChevronDown className="size-4 text-fg-3" /> : <ChevronRight className="size-4 text-fg-3" />}</button><Link to={`/training/people/${encodeURIComponent(p.id)}`} className="font-semibold hover:text-primary-text">{p.name}</Link></span></td>
        <td className="px-3 font-mono text-[0.875em]">{p.empId}{p.empId.startsWith("TMP") && <Badge tone="warn" className="ml-1.5">ID pending</Badge>}</td>
        <td className="px-3 text-fg-2">{cats.find((c) => c.id === p.categoryId)?.name}</td>
        <td className="px-3 whitespace-nowrap text-fg-2">{summary}</td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-subtle">
          <td />
          <td colSpan={4} className="px-3 py-3">
            {can && <div className="mb-2 flex items-center gap-3"><span className="t-label">Category</span><Select className="w-48" value={p.categoryId} onChange={(e) => P.update(p.id, { categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select><span className="t-label">Shift</span><Select className="w-24" value={p.shift} onChange={(e) => P.update(p.id, { shift: e.target.value as Employee["shift"] })}>{["A", "B", "C"].map((s) => <option key={s}>{s}</option>)}</Select><span className="t-meta">From {p.source === "HR" ? "HR" : p.source === "Upload" ? "a file" : "a manual entry"}</span></div>}
            {trainings.length ? (
              <div className="grid grid-cols-2 gap-1.5">
                {trainings.map((t) => {
                  const o = p.overrides[t.trainingId];
                  return (
                    <div key={t.trainingId} className="flex items-center gap-2 rounded-md bg-surface px-2.5 py-1.5 shadow-card">
                      <span className="min-w-0 flex-1"><span className={cn("block truncate", o?.status === "skip" && "text-fg-3 line-through")}>{t.training.name}</span>{o && <span className="block truncate text-[0.8em] text-fg-3">{o.reason} · {o.by}</span>}</span>
                      {o ? <><Badge tone={o.status === "done" ? "ok" : "neutral"}>{o.status === "done" ? "Already completed" : "Skipped"}</Badge>{can && <Button size="icon-sm" variant="ghost" aria-label="Undo" onClick={() => P.override([p.id], [t.trainingId], null)}><Undo2 /></Button>}</>
                        : can && <><Button size="sm" variant="ghost" onClick={() => P.override([p.id], [t.trainingId], { status: "done", reason: "Marked completed", by: me, at: new Date().toISOString() })}><Check /> Done</Button><Button size="sm" variant="ghost" onClick={() => P.override([p.id], [t.trainingId], { status: "skip", reason: "Not needed", by: me, at: new Date().toISOString() })}><CircleSlash /> Skip</Button></>}
                    </div>
                  );
                })}
              </div>
            ) : <span className="text-fg-3">This category has no live pathway in this shop yet.</span>}
          </td>
        </tr>
      )}
    </>
  );
}

export function AddPerson({ onClose, shopId, batchId }: { onClose: () => void; shopId: string; batchId?: string }) {
  const cats = useMasters((s) => s.categories);
  const [f, setF] = useState({ name: "", empId: "", categoryId: cats[0].id, shift: "A" as Employee["shift"] });
  // api mode: the server takes MSIL employee IDs only (5 to 8 digits); the prototype gives a temporary one.
  const temp = !isApi() && !f.empId.trim();
  const idOk = isApi() ? /^\d{5,8}$/.test(f.empId.trim()) : true;
  const ok = !!f.name.trim() && idOk;
  const apply = () => {
    usePeople.getState().add({ ...f, empId: f.empId.trim() || `TMP-${String(Math.floor(Math.random() * 9000) + 1000)}`, shopId, batchId, source: "Manual" });
    if (!isApi()) toast(`${f.name} added`); // api mode: the toast comes when the server has it
    onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Add a person" width={480} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={apply}>Apply</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2"><span className="mb-1.5 block text-[0.875em] font-medium text-fg-2">Name</span><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label><span className="mb-1.5 block text-[0.875em] font-medium text-fg-2">Employee ID</span><Input value={f.empId} onChange={(e) => setF({ ...f, empId: e.target.value })} placeholder={isApi() ? "5 to 8 digits" : "Leave empty if HR has not issued it"} />{isApi() && f.empId.trim() && !idOk && <span className="mt-1 block text-[0.875em] text-bad-ink">5 to 8 digits</span>}</label>
        <label><span className="mb-1.5 block text-[0.875em] font-medium text-fg-2">Category</span><Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
        <label><span className="mb-1.5 block text-[0.875em] font-medium text-fg-2">Shift</span><Select value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value as Employee["shift"] })}><option>A</option><option>B</option><option>C</option></Select></label>
        {temp && <p className="col-span-2 text-fg-3">Without an ID the person gets a temporary one (TMP-…). It is replaced when HR sync finds them.</p>}
      </div>
    </Dialog>
  );
}

export function ImportDialog({ onClose, shopId }: { onClose: () => void; shopId: string }) {
  const cats = useMasters((s) => s.categories);
  const existing = usePeople((s) => s.people);
  const [rows, setRows] = useState<{ empId: string; name: string; category: string; shift: string; error?: string; update?: boolean }[] | null>(null);
  const [file, setFile] = useState("");
  const [failed, setFailed] = useState<string[] | null>(null);
  // Bulk upload (24 Dec): columns as in the template; every row needs an ID, a name, a known category and shift A, B
  // or C; no ID twice. Any problem: nothing is imported and every reason is listed.
  const parse = (all: string[][]): string[] | null => {
    const h = all.findIndex((r) => r.some(Boolean));
    const { errors, index } = checkColumns(all[h] ?? [], ["Employee ID", "Name", "Category", "Shift"], [], { "Emp ID": "Employee ID", "Employee name": "Name" });
    if (errors.length) return errors;
    const seen = new Set<string>();
    const out = all.slice(h + 1).flatMap((r, k) => {
      if (!r.some(Boolean) || r[0]?.startsWith("#")) return [];
      const row = `Row ${h + k + 2}`;
      const v = (n: string) => (r[index[n]] ?? "").trim();
      const empId = v("Employee ID"), name = v("Name"), category = v("Category"), shift = v("Shift").toUpperCase();
      const cat = cats.find((c) => c.name.toLowerCase() === category.toLowerCase() || c.id.toLowerCase() === category.toLowerCase());
      if (!empId) errors.push(`${row}, Employee ID: empty`);
      else if (seen.has(empId.toLowerCase())) errors.push(`${row}, Employee ID: ${empId} is in the file twice`);
      else if (!/^[A-Za-z0-9-]{3,20}$/.test(empId)) errors.push(`${row}, Employee ID: "${empId}" may only have letters, numbers and "-" (3 to 20)`);
      seen.add(empId.toLowerCase());
      if (!name) errors.push(`${row}, Name: empty`);
      if (!category) errors.push(`${row}, Category: empty`);
      else if (!cat) errors.push(`${row}, Category: "${category}" is not an employee category (${cats.map((c) => c.name).join(", ")})`);
      if (!["A", "B", "C"].includes(shift)) errors.push(`${row}, Shift: "${v("Shift")}" must be A, B or C`);
      return [{ empId: empId.toUpperCase(), name, category: cat?.id ?? category, shift, update: existing.some((e) => e.empId.toLowerCase() === empId.toLowerCase()) }];
    });
    if (!errors.length && !out.length) errors.push("No employee rows in the file");
    if (errors.length) return errors;
    setRows(out);
    return null;
  };
  // Demo file for "Try with sample data" (local mode only; the api build has no sample button).
const sample = !__LOCAL_DATA__ ? [] : [["Employee ID", "Name", "Category", "Shift"], ["EMP-4401", "Rahul Sharma", "FTE", "A"], ["EMP-4402", "Meera Singh", "RA", "B"], ["EMP-4101", "Ajay Verma", "FTE", "B"]];
  const onFile = async (f: File) => {
    setFile(f.name); setRows(null); setFailed(null);
    try { const e = parse(await readRows(f)); if (e) setFailed(e); } catch (x) { setFailed([(x as Error).message]); }
  };
  const template = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["Employee ID,Name,Category,Shift\n"], { type: "text/csv" })); a.download = "people_template.csv"; a.click(); };
  const good = rows?.filter((r) => !r.error) ?? [];
  return (
    <Dialog open onClose={onClose} width={720} title="Bulk upload employees" description="Columns: Employee ID, Name, Category, Shift (the template). The file is checked before anything is added; existing IDs are updated."
      footer={<><Button variant="ghost" onClick={template}>Download template</Button><span className="flex-1" /><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!good.length} onClick={() => { usePeople.getState().importRows(good.map((r) => ({ empId: r.empId, name: r.name, categoryId: r.category, shift: r.shift as Employee["shift"], shopId, source: "Upload" }))); toast(`${good.length} people imported`); onClose(); }}>Import {good.length || ""} rows</Button></>}>
      {!rows ? (
        <div className="flex flex-col gap-3">
          {failed && <FailedToProcess file={file} errors={failed} />}
          <label className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg bg-subtle text-fg-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)] hover:bg-hover" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.dataTransfer.files[0] && onFile(e.dataTransfer.files[0]); }}>
            <FileUp className="size-6 text-fg-3" /><span>Drop a .csv or .xlsx here, or click to choose</span>
            <input type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          {__LOCAL_DATA__ && <Button variant="ghost" className="w-fit" onClick={() => { setFile("sample.csv"); setFailed(parse(sample)); }}>Try with sample data</Button>}
        </div>
      ) : (
        <>
          <p className="mb-2 text-fg-2">{file}: <b className="text-ok">{good.length} ready</b>{rows.some((r) => r.update) && ` (${rows.filter((r) => r.update && !r.error).length} update existing people)`}{rows.some((r) => r.error) && <b className="text-bad"> · {rows.filter((r) => r.error).length} with errors, skipped</b>}</p>
          <div className="max-h-[320px] overflow-y-auto rounded-md shadow-[inset_0_0_0_1px_var(--line)]">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-surface text-[0.8em] text-fg-3"><tr className="border-b border-line">{["ID", "Name", "Category", "Shift", ""].map((h) => <th key={h} className="px-3 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i} className={cn("border-b border-line last:border-0", r.error && "bg-bad-soft/60")}><td className="px-3 py-1.5 font-mono">{r.empId || "–"}</td><td className="px-3">{r.name || "–"}</td><td className="px-3">{cats.find((c) => c.id === r.category)?.name ?? r.category}</td><td className="px-3">{r.shift}</td><td className="px-3">{r.error ? <span className="text-bad">{r.error}</span> : r.update ? <Badge tone="info">Update</Badge> : <Badge tone="ok">New</Badge>}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function OverrideDialog({ value, onClose, trainings, onDone }: { value: { status: "done" | "skip"; ids: string[] }; onClose: () => void; trainings: ReturnType<typeof viewItems>; onDone: () => void }) {
  const [pick, setPick] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const done = value.status === "done";
  const sorted = useMemo(() => [...trainings].sort((a, b) => a.startDay - b.startDay), [trainings]);
  return (
    <Dialog open onClose={onClose} width={560} title={done ? "Mark trainings as already completed" : "Skip trainings"} description={`For ${plural(value.ids.length, "person", "people")}. Recorded with your name and the reason.`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!pick.length || !reason.trim()} onClick={() => { usePeople.getState().override(value.ids, pick, { status: value.status, reason: reason.trim(), by: getMe().name, at: new Date().toISOString() }); toast(`${plural(pick.length, "training")} ${done ? "marked completed" : "skipped"} for ${plural(value.ids.length, "person", "people")}`); onDone(); onClose(); }}>{done ? "Mark completed" : "Skip"}</Button></>}>
      <div className="mb-3 flex max-h-[260px] flex-col gap-1 overflow-y-auto rounded-md p-2 shadow-[inset_0_0_0_1px_var(--line)]">
        {sorted.map((t) => <Checkbox key={t.trainingId} checked={pick.includes(t.trainingId)} onChange={(v) => setPick(v ? [...pick, t.trainingId] : pick.filter((x) => x !== t.trainingId))}>{t.training.name} <span className="text-fg-3">· Day {t.startDay}</span></Checkbox>)}
        {!sorted.length && <span className="text-fg-3">No pathway trainings for these people's categories.</span>}
      </div>
      <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={done ? "e.g. Completed at Plant B in October 2026" : "e.g. Does not operate plant vehicles"} />
    </Dialog>
  );
}
