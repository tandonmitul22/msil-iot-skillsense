import { useMemo, useState, type ReactNode } from "react";
import { Check, Download, FileSpreadsheet, RotateCcw, Search, UserPlus } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { downloadCsv } from "@/lib/sheets";
import { Dialog } from "@/ui/overlay";
import { plural } from "@/lib/util";
import { toast, useShop } from "@/store/core";
import { batchPath, categoriesWith, defaultBatchName, eligibleFor, missingPaperFor, notEligibleReason, pathwayTrainingsOf, refresherReason, today, useEvaluation, useRefreshersDue, useWaiting } from "@/store/evaluation";
import { useMasters } from "@/store/masters";
import { usePeople, type Employee } from "@/store/people";
import { minDaysOf, trainingById } from "@/store/trainings";
import { Badge, Button, Checkbox, Input, Select } from "@/ui";
import { CatBadge, HeadBar, StepBubble, headTone } from "@/ui/b";
import { Field } from "../shared/bits";
import { PaperMissing } from "./PaperMissing";
import { usePapers } from "@/store/papers";
import { BulkUploadButton, FailedToProcess, checkColumns, readRows } from "../shared/BulkUpload";
import { fmtDay } from "./shared";
import { ScheduleEditor, scheduleFor, scheduleProblem, scheduleToBatch, type Schedule } from "./DayPlan";

function Step({ n, title, done, off, aside, children }: { n: number; title: string; done: boolean; off?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-disabled={off || undefined} className={cn("card-b flex flex-col gap-3 p-5 transition-opacity duration-200", off && "pointer-events-none opacity-55")}>
      <HeadBar tone={headTone(n - 1)} className="-mx-5 -mt-5 flex-wrap"><StepBubble n={n} state={done ? "done" : off ? "todo" : "current"} /><h2 className="t-section flex-1">{title}</h2>{aside}</HeadBar>
      {children}
    </section>
  );
}

/** New batch: pick the training, tick the categories, and the eligible trainees fill in. Add others by hand or from Excel.
    `?refresh=<key>` forms a refresher batch for the people due (from the Evaluator's refresher table). */
export default function NewBatch() {
  const shop = useShop();
  const query = useQuery();
  const cats = useMasters((s) => s.categories);
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const waiting = useWaiting(shop.id);
  // Any refresher due (a notice can come well before the 45 days of the Evaluator's list).
  const refAll = useRefreshersDue(shop.id, "9999-12-31");
  const ref = refAll.find((r) => r.key === query.get("refresh"));
  const [refFixed] = useState(ref); // keep the group even after the list changes
  const refresher = refFixed ?? ref;
  // A refresher batch is a batch of the refresher training (a training of its own since 24 Dec).
  const [trainingId, setTraining] = useState(refresher ? (refresher.ready ? refresher.refresherId ?? refresher.trainingId : "") : query.get("t") ?? "");
  const t = trainingById(trainingId);
  // Categories with a live pathway in this shop; picked first, then a training from their pathways.
  const shopCats = useMemo(() => [...new Set(people.filter((p) => p.shopId === shop.id).map((p) => p.categoryId))].filter((c) => pathwayTrainingsOf(shop.id, c).length > 0), [people, shop.id]);
  const [picked, setPicked] = useState<string[]>(() => (query.get("c") ? [query.get("c")!] : query.get("t") ? categoriesWith(shop.id, query.get("t")!, shopCats) : []));
  const trainingsFor = useMemo(() => waiting.filter((w) => categoriesWith(shop.id, w.trainingId, picked).length > 0).map((w) => ({ ...w, n: w.people.filter((p) => picked.includes(p.categoryId)).length })), [waiting, shop.id, picked]);
  const toggleCat = (c: string) => {
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    setPicked(next);
    if (trainingId && !refresher && !categoriesWith(shop.id, trainingId, next).length) { setTraining(""); setExtra([]); setOff([]); }
  };
  const eligible = useMemo(() => (trainingId && !refresher ? eligibleFor(people, batches, results, shop.id, trainingId, picked) : []), [people, batches, results, shop.id, trainingId, picked, refresher]);
  const [extra, setExtra] = useState<string[]>([]);
  const [off, setOff] = useState<string[]>([]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const pool: { e: Employee; note?: string }[] = useMemo(() => {
    const base = refresher ? refresher.empIds.map((id) => ({ e: byId.get(id)!, note: "Refresher due" })) : eligible.map((x) => ({ e: x.e, note: x.failed ? "Not passed before" : undefined }));
    const extras = extra.filter((id) => !base.some((x) => x.e.id === id)).map((id) => ({ e: byId.get(id)!, note: "Added" }));
    return [...base, ...extras].filter((x) => x.e);
  }, [refresher, eligible, extra, byId]);
  const chosen = pool.filter((x) => !off.includes(x.e.id)).map((x) => x.e.id);
  const [date, setDate] = useState(refresher ? (refresher.due < today() ? today() : refresher.due) : today());
  const [shift, setShift] = useState("A");
  const [venue, setVenue] = useState(__LOCAL_DATA__ ? "Training room 2" : "");
  const [name, setName] = useState("");
  const kind = refresher ? "refresher" : "new";
  // The trainer plans the batch (24 Dec): how many days (at least the training's minimum), which sub-topic on which
  // day, the tests (whole course or some sub-topics) and what decides the result. All of it can change later.
  const [schedSet, setSched] = useState<Schedule | null>(null);
  // The training's paper does not exist yet: the batch can be formed, its test waits (and the owner can be asked).
  usePapers((s) => s.docs);
  const paperGap = t ? missingPaperFor(t, shop.id) : null;
  const sched = schedSet ?? (t ? scheduleFor(t) : null);
  const out = sched ? scheduleToBatch(sched) : null;
  const days = out?.days ?? 1;
  // Every sub-topic on a day and at least the training's minimum days (dates picked on the calendar).
  const schedProblem = t && sched ? scheduleProblem(t.subtopics.map((s) => s.title), minDaysOf(t), sched) : null;
  // An expired qualification set to "retest only": no teaching, the batch goes straight to the test (one day, one test).
  const retestOnly = refresher?.expiry === "retest";
  const ready = !!t && chosen.length > 0 && !!date && (retestOnly || !schedProblem);
  const pickTraining = (id: string) => { setTraining(id); setExtra([]); setOff([]); setSched(null); };
  const form = () => {
    const id = useEvaluation.getState().create({ shopId: shop.id, trainingId, categoryIds: [...new Set(chosen.map((e) => byId.get(e)!.categoryId))], employeeIds: chosen, date, shift, venue, kind, name, days: retestOnly ? 1 : days,
      plan: !retestOnly && days > 1 ? out?.plan : undefined, offsets: !retestOnly && days > 1 ? out?.offsets : undefined, tests: retestOnly ? undefined : out?.tests, finalBy: retestOnly ? "final" : out?.finalBy ?? "final" });
    if (retestOnly && t) useEvaluation.getState().update(id, (x) => ({ ...x, delivered: t.subtopics.map((s) => s.title) }), "Retest only: no teaching");
    navigate(batchPath({ id }));
  };
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? id;

  return (
    <Page crumbs={[{ label: "Training Evaluator", to: "/training" }, { label: refresher ? "Refresher batch" : "New batch" }]}>
      <div className="flex w-full flex-col gap-3 pb-24">
        {refresher ? (
          <Step n={1} title="Training" done={!!t}>
            {t ? <div className="flex items-center gap-3 rounded-[14px] bg-lane-d-soft px-4 py-3"><RotateCcw className="size-5 text-lane-d" /><span className="flex-1"><b>{t.name}</b> · {plural(refresher.empIds.length, "person", "people")} due {fmtDay(refresher.due)}</span></div>
              : <div className="flex items-center gap-3 rounded-[14px] bg-warn-soft px-4 py-3 text-warn-ink"><RotateCcw className="size-5" /><span className="flex-1"><b>{trainingById(refresher.trainingId)?.name}</b> has no live refresher training yet.</span><Button size="sm" onClick={() => navigate(`/trainings/${encodeURIComponent(refresher.refresherId ?? refresher.trainingId)}`)}>Open training</Button></div>}
            {t && paperGap && <PaperMissing t={t} shopId={shop.id} paperKey={paperGap} batch={name || defaultBatchName(t.id, kind)} due={date} />}
          </Step>
        ) : (
          <>
            <Step n={1} title="Employee categories" done={picked.length > 0}>
              <div className="flex flex-wrap gap-2">
                {shopCats.map((c) => {
                  const cat = cats.find((x) => x.id === c);
                  const on = picked.includes(c);
                  return (
                    <button key={c} type="button" aria-pressed={on} onClick={() => toggleCat(c)}
                      className={cn("inline-flex h-12 items-center gap-2.5 rounded-full py-1 pr-4 pl-1.5 font-semibold shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", on && "bg-primary-soft text-primary-text shadow-[inset_0_0_0_2px_var(--primary)]")}>
                      {cat && <CatBadge name={cat.name} color={cat.color} size={36} />}{catName(c)}{on && <Check className="size-4" />}
                    </button>
                  );
                })}
              </div>
              <p className="t-meta">Pick one or more. A batch can have trainees from several categories.</p>
            </Step>
            <Step n={2} title="Training" done={!!t} off={!picked.length}>
              {!picked.length ? <p className="text-fg-3">Pick the categories first.</p> : (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    {trainingsFor.map((w) => (
                      <button key={w.trainingId} type="button" aria-pressed={trainingId === w.trainingId} onClick={() => pickTraining(w.trainingId)}
                        className={cn("flex items-center gap-2 rounded-[14px] px-3 py-2.5 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", trainingId === w.trainingId && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
                        <span className="min-w-0 flex-1 truncate font-semibold">{w.training.name}</span>
                        {w.n > 0 ? <Badge tone="warn">{w.n}</Badge> : <span className="t-meta">0</span>}
                      </button>
                    ))}
                  </div>
                  <p className="t-meta">Trainings in their pathways. The number is how many of them are waiting for it.</p>
                  {t && paperGap && <PaperMissing t={t} shopId={shop.id} paperKey={paperGap} batch={name || defaultBatchName(t.id, kind)} due={date} />}
                </>
              )}
            </Step>
          </>
        )}
        <Step n={refresher ? 2 : 3} title="Trainees" done={chosen.length > 0} off={!t}
          aside={t && <AddTools trainingId={trainingId} shopId={shop.id} refresher={!!refresher} inList={pool.map((x) => x.e.id)} onAdd={(ids) => { setExtra((x) => [...new Set([...x, ...ids])]); setOff((o) => o.filter((x) => !ids.includes(x))); }} />}>
          {pool.length > 0 ? (
            <>
              <div className="flex items-center gap-3">
                <Checkbox checked={chosen.length === pool.length} onChange={(v) => setOff(v ? [] : pool.map((x) => x.e.id))} />
                <span className="font-semibold">{chosen.length} of {pool.length} ticked</span>
              </div>
              <ul className="grid grid-cols-2 gap-1.5">
                {pool.map(({ e, note }) => {
                  const on = !off.includes(e.id);
                  const cat = cats.find((c) => c.id === e.categoryId);
                  return (
                    <li key={e.id}>
                      <label className={cn("flex items-center gap-3 rounded-[14px] px-3 py-2 hover:bg-subtle", on && "bg-primary-soft hover:bg-primary-soft")}>
                        <Checkbox checked={on} onChange={(v) => setOff(v ? off.filter((x) => x !== e.id) : [...off, e.id])} />
                        {cat && <CatBadge name={cat.name} color={cat.color} size={26} />}
                        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{e.name}</span><span className="t-meta">{e.empId} · {cat?.name}</span></span>
                        {note && <Badge tone={note === "Not passed before" ? "bad" : note === "Added" ? "primary" : "neutral"}>{note}</Badge>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : t && <p className="text-fg-3">Nobody in {picked.map(catName).join(", ") || "these categories"} is waiting for {t.name}. Add someone, or upload an Excel list.</p>}
          {t && !refresher && <p className="t-meta">Listed: people with {t.name} in their pathway who have not passed it and are not in another batch of it.</p>}
        </Step>

        <Step n={refresher ? 3 : 4} title="When and where" done={false} off={!chosen.length}>
          <div className="grid grid-cols-4 gap-3">
            <Field label="Batch name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t ? defaultBatchName(t.id, kind) : ""} /></Field>
            <Field label="Date" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Shift"><Select value={shift} onChange={(e) => setShift(e.target.value)}>{["A", "B", "C", "General"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
            <Field label="Venue"><Input value={venue} onChange={(e) => setVenue(e.target.value)} /></Field>
          </div>
        </Step>
        <Step n={refresher ? 4 : 5} title="Schedule and tests" done={false} off={!chosen.length}>
          {retestOnly ? <p className="text-fg-2">Retest only: no teaching. The batch goes straight to the test.</p> : t && sched && <ScheduleEditor t={t} start={date} value={sched} onChange={setSched} />}
        </Step>
      </div>
      <div className="glass fixed right-6 bottom-4 left-[110px] z-(--z-bar) flex items-center gap-3 rounded-xl px-5 py-3">
        {/* Says exactly what is still missing while "Form batch" is off. */}
        <span className="flex-1 text-fg-2">{ready ? <><b className="text-fg">{t!.name}</b> · {plural(chosen.length, "trainee")} · {fmtDay(date)}{days > 1 ? ` · ${days} days` : ""} · {plural(sched?.tests.length ?? 1, "test")}</> : (
          <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-warn" />{!t ? (refresher || picked.length ? "Next: pick the training (step 2)" : "Next: pick at least one employee category (step 1)") : !chosen.length ? "Next: add at least one trainee" : !date ? "Next: pick a date" : schedProblem ? `Next: ${schedProblem.split(".")[0].toLowerCase()} (schedule)` : "Next: check when and where"}</span>
        )}</span>
        <Button variant="ghost" onClick={() => navigate("/training")}>Cancel</Button>
        <Button variant="primary" size="lg" disabled={!ready} onClick={form}><Check /> Form batch</Button>
      </div>
    </Page>
  );
}

/** Add people who are not in the list: someone already in the employee master, a new employee who has no record yet, or an Excel / CSV file of employee IDs. */
function AddTools({ trainingId, shopId, refresher, inList, onAdd }: { trainingId: string; shopId: string; refresher: boolean; inList: string[]; onAdd: (ids: string[]) => void }) {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const cats = useMasters((s) => s.categories);
  const [open, setOpen] = useState<"existing" | "new" | null>(null);
  const [q, setQ] = useState("");
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newCat, setNewCat] = useState(cats[0]?.id ?? "");
  const [failed, setFailed] = useState<{ file: string; errors: string[] } | null>(null);
  // A refresher batch (of the refresher training) takes only people who passed the main training and are due now.
  const mainId = trainingById(trainingId)?.refresherFor ?? (refresher ? trainingId : undefined);
  const why = (e: Employee) => (refresher && mainId ? (e.shopId !== shopId ? "Works in another shop" : refresherReason(e, mainId, batches, results)) : notEligibleReason(e, batches, results, shopId, trainingId));
  const shopPeople = people.filter((p) => p.shopId === shopId);
  const hits = q.trim() ? shopPeople.filter((p) => !inList.includes(p.id) && `${p.name} ${p.empId}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const taken = people.find((p) => p.empId.toLowerCase() === newId.trim().toLowerCase());
  const addNew = () => {
    const empId = newId.trim().toUpperCase();
    usePeople.getState().add({ empId, name: newName.trim(), shopId, categoryId: newCat, shift: "A", source: "Manual" });
    const e = usePeople.getState().people.find((p) => p.empId === empId)!;
    const r = notEligibleReason(e, batches, results, shopId, trainingId);
    if (r) toast(`${e.name} added to the employee list. Not added to the batch: ${r.toLowerCase()}.`, { tone: "info" });
    else { onAdd([e.id]); toast(`${e.name} added`, { tone: "ok" }); }
    setNewId(""); setNewName(""); setOpen(null);
  };
  // Bulk upload of trainees: the employee master (Download master) is the template. Every row is checked first; with
  // any problem nothing is added and every reason is listed. People already in the list are left as they are.
  const upload = async (f: File) => {
    let rows: string[][];
    try { rows = await readRows(f); } catch (e) { return setFailed({ file: f.name, errors: [(e as Error).message] }); }
    const h = rows.findIndex((r) => r.some(Boolean));
    const head = rows[h];
    const { errors, index } = checkColumns(head.filter((c) => !/^can join/i.test(c.trim())), ["Employee ID"], ["Name", "Category", "Shift"], { "Emp ID": "Employee ID", "Employee name": "Name" });
    if (errors.some((e) => /Employee ID/.test(e))) return setFailed({ file: f.name, errors });
    const col = head.findIndex((c) => /^(employee\s*id|emp\s*id)$/i.test(c.trim()));
    void index;
    const ok: string[] = [], seen = new Set<string>();
    rows.slice(h + 1).forEach((r, k) => {
      const line = `Row ${h + k + 2}`;
      if (!r.some(Boolean) || r[0]?.startsWith("#")) return;
      const id = (r[col] ?? "").trim();
      if (!id) return errors.push(`${line}, Employee ID: empty`);
      if (seen.has(id.toLowerCase())) return errors.push(`${line}, Employee ID: ${id} is in the file twice`);
      seen.add(id.toLowerCase());
      const e = shopPeople.find((p) => p.empId.toLowerCase() === id.toLowerCase());
      if (!e) return errors.push(`${line}, Employee ID: ${id} is not an employee of this shop`);
      if (inList.includes(e.id)) return;
      const r2 = why(e);
      if (r2) return errors.push(`${line}: ${e.empId} ${e.name} cannot join (${r2.toLowerCase()})`);
      ok.push(e.id);
    });
    if (!errors.length && !ok.length && !seen.size) errors.push("No employee rows in the file");
    if (errors.length) return setFailed({ file: f.name, errors });
    onAdd(ok);
    toast(`${plural(ok.length, "person", "people")} added from ${f.name}`, { tone: "ok" });
  };
  const master = () => {
    const t = trainingById(trainingId);
    downloadCsv(`employee-master-${shopId}.csv`, [["Employee ID", "Name", "Category", "Shift", `Can join ${t?.name ?? "this training"}`], ...shopPeople.map((p) => [p.empId, p.name, cats.find((c) => c.id === p.categoryId)?.name ?? p.categoryId, p.shift, why(p) ?? "Yes"])]);
  };
  return (
    <>
      <span className="flex items-center gap-1.5">
        <Button size="sm" variant={open === "existing" ? "primary" : "secondary"} onClick={() => setOpen(open === "existing" ? null : "existing")}><Search /> Add existing</Button>
        <Button size="sm" variant={open === "new" ? "primary" : "secondary"} onClick={() => setOpen(open === "new" ? null : "new")}><UserPlus /> Add new employee</Button>
        <BulkUploadButton onFile={upload} />
        <Button size="sm" variant="ghost" onClick={master}><Download /> Download master</Button>
      </span>
      {open === "existing" && (
        <div className="flex basis-full flex-col gap-2 rounded-[16px] bg-subtle p-3">
          <div className="relative"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee ID or name" className="rounded-full bg-surface pl-9" /></div>
          {hits.map((p) => { const r = why(p); return (
            <div key={p.id} className="flex items-center gap-3 rounded-[12px] bg-surface px-3 py-2">
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId} · {cats.find((c) => c.id === p.categoryId)?.name}</span></span>
              {r ? <Badge>{r}</Badge> : <Button size="sm" variant="primary" onClick={() => { onAdd([p.id]); setQ(""); }}>Add</Button>}
            </div>
          ); })}
          {q.trim() && !hits.length && <p className="px-1 text-fg-3">No employee found. Use Add new employee if they have no record yet.</p>}
        </div>
      )}
      {open === "new" && (
        <div className="flex basis-full flex-col gap-2 rounded-[16px] bg-subtle p-3">
          <div className="flex items-end gap-2">
            <Field label="Employee ID"><Input autoFocus value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="e.g. EMP-4400" /></Field>
            <Field label="Name" required className="flex-1"><Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Full name" /></Field>
            <Field label="Category"><Select value={newCat} onChange={(e) => setNewCat(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Button variant="primary" disabled={!newId.trim() || !newName.trim() || !!taken} onClick={addNew}>Add</Button>
          </div>
          {taken && <p className="px-1 text-warn">{taken.empId} is already {taken.name}. Use Add existing.</p>}
          <p className="t-meta px-1">They are also added to the employee list.</p>
        </div>
      )}
      {failed && (
        <Dialog open onClose={() => setFailed(null)} width={680} icon={<FileSpreadsheet />} title="Failed to process" description={failed.file} footer={<Button variant="primary" onClick={() => setFailed(null)}>Close</Button>}>
          <FailedToProcess bare errors={failed.errors} />
        </Dialog>
      )}
    </>
  );
}
