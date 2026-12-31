import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, Clock, Copy, FileText, History, Pencil, Send, Trash2, Undo2 } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { Link, navigate, useQuery } from "@/lib/router";
import { toast } from "@/store/core";
import { useEvaluation } from "@/store/evaluation";
import { useCan, useMasters } from "@/store/masters";
import { deletePathway, dropCategoryIfUnused, pathwayPeople, usePathwayDelete } from "@/store/pathwayDelete";
import { flowSteps } from "@/store/workflows";
import { chainText } from "@/store/approvals";
import { usePeople } from "@/store/people";
import { paperBundle, paperLabel } from "@/store/papers";
import { pathwayDiff, pathwayIssues, pathwayName, pathwayPaperDrafts, sequenceDiff, trainingChangesFor, usePathwayDoc, usePathways, type PathwayDoc, type PathwayItem } from "@/store/pathways";
import { trainingBundle, useTrainings } from "@/store/trainings";
import { Badge, Button, Checkbox, EmptyState, Input, StepPane } from "@/ui";
import { CatBadge, StepBubble } from "@/ui/b";
import { Dialog, HoldButton } from "@/ui/overlay";
import { HistorySheet } from "@/ui/HistorySheet";
import { SubmitBody } from "@/ui/SubmitBody";
import { SaveState } from "@/ui/SaveState";
import { NewPathway } from "./NewPathway";
import { PathwayNeeds } from "./PathwayNeeds";
import { StepTrainings } from "./StepTrainings";

/** Steps by their number in the URL and in pathway issues (2..5). The old step 1 ("Who") is gone:
    who the pathway is for is shown compactly in the page header. */
/** 24 Dec: the Calendar step moved to the trainer (each batch's own schedule). A pathway is its functional heads and
    the trainings in them, so there is one screen and no step bar. */
const STEPS: { n: 2 | 3; label: string }[] = [{ n: 2, label: "Trainings" }];
export type StepProps = { pkey: string; doc: PathwayDoc; locked: boolean; edit: (fn: (d: PathwayDoc) => PathwayDoc) => void; seq: (fn: (items: PathwayItem[]) => PathwayItem[], note: string) => void; shopId: string; live: PathwayDoc | null };

export default function Builder({ id }: { id: string }) {
  const d = usePathwayDoc(id);
  const tr = useTrainings((s) => s.docs);
  const cats = useMasters((s) => s.categories);
  const can = useCan("pathway");
  const query = useQuery();
  const step = 2;
  void query;
  const pos = STEPS.findIndex((s) => s.n === step);
  const [hist, setHist] = useState(false);
  const [review, setReview] = useState(query.get("review") === "1");
  const [copy, setCopy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  // Just made (NewPathway adds made=1): what its trainings still need, once.
  const [made, setMade] = useState(query.get("made") === "1");
  const asked = usePathwayDelete((s) => s.asked[id]);
  const doc = d.draft ?? d.live;
  const issues = useMemo(() => (doc ? pathwayIssues(doc) : []), [doc, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!doc) return <Page crumbs={[{ label: "Pathways", to: "/pathways" }, { label: "Not found" }]}><EmptyState title="This pathway does not exist" action={<Button onClick={() => navigate("/pathways")}>Back</Button>} /></Page>;
  const cat = cats.find((c) => c.id === doc.scope.categoryId);
  const locked = !can || !!d.requestId;
  const P = usePathways.getState();
  const props: StepProps = { pkey: id, doc, locked, shopId: doc.scope.shopId, live: d.live, edit: (fn) => !locked && P.edit(id, fn), seq: (fn, note) => { if (can) P.sequence(id, fn, note); } };
  const go = (n: number) => navigate(`/pathways/${encodeURIComponent(id)}?step=${n}`, { replace: true });
  const stepState = (n: number) => (issues.some((i) => i.step === n && i.block) ? "bad" : issues.some((i) => i.step === n) ? "warn" : "ok");

  return (
    <Page fill crumbs={[{ label: "Pathways", to: "/pathways" }, { label: cat?.name ?? doc.scope.categoryId }]}
      icon={cat ? <CatBadge name={cat.name} color={cat.color} size={44} /> : undefined}
      meta={<><SaveState /><Badge tone={d.requestId ? "info" : d.draft ? (d.sentBack ? "warn" : "neutral") : "neutral"}>{d.requestId ? "In review" : d.draft ? (d.sentBack ? "Returned" : d.live ? `Draft v${d.version + 1}` : "Draft") : `v${d.version}${d.minor ? `.${d.minor}` : ""}`}</Badge></>}
      actions={<>
        {can && cat && <Button variant="ghost" onClick={() => setRenaming(true)}><Pencil /> Rename</Button>}
        <Button variant="ghost" onClick={() => setHist(true)}><History /> History</Button>
        {can && <Button variant="ghost" onClick={() => setCopy(true)}><Copy /> Copy to…</Button>}
        {/* One button: undo unsent changes when there are some, otherwise delete the pathway. */}
        {can && d.draft && d.live && !d.requestId && <HoldButton variant="ghost" onDone={() => P.discard(id)} label="Undo the changes"><Undo2 /> Undo changes</HoldButton>}
        {can && d.draft && !d.live && !d.requestId && <HoldButton variant="danger" onDone={() => { P.discard(id); dropCategoryIfUnused(doc.scope.categoryId); navigate("/pathways"); }} label="Delete the new pathway"><Trash2 /> Delete</HoldButton>}
        {can && d.live && !d.draft && !d.requestId && !asked && <HoldButton variant="danger" onDone={() => setDeleting(true)} label="Delete the pathway"><Trash2 /> Delete</HoldButton>}
        {asked && <Link to={`/approvals/${asked}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-bad-soft px-4 font-bold text-bad"><Clock className="size-4" /> Delete in review</Link>}
        {can && d.draft && !d.requestId && <Button variant="primary" size="lg" onClick={() => setReview(true)}><Send /> Review & send</Button>}
        {d.requestId && <Link to={`/approvals/${d.requestId}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-info-soft px-4 font-bold text-info"><Clock className="size-4" /> In review</Link>}
      </>}>
      <div className="flex h-full min-h-0 flex-col gap-2">
        <nav className={cn("card-b flex items-center gap-1 px-3 py-2", STEPS.length < 2 && "hidden")}>
          {STEPS.map(({ n, label }, i) => {
            const st = stepState(n);
            return (
              <button key={n} type="button" onClick={() => go(n)} className={cn("flex flex-1 items-center gap-2.5 rounded-[18px] px-3 py-2 text-left hover:bg-subtle", step === n && "bg-primary-soft hover:bg-primary-soft")}>
                <StepBubble n={i + 1} state={step === n ? "current" : st === "ok" ? "done" : "todo"} />
                <span className="min-w-0 flex-1"><span className={cn("block truncate text-[1.125em] font-bold", step === n && "text-primary-text")}>{label}</span>
                  <span className={cn("block text-[0.8em] font-semibold", st === "bad" ? "text-bad" : st === "warn" ? "text-warn" : "text-fg-3")}>{st === "bad" ? `${issues.filter((x) => x.step === n && x.block).length} to fix` : st === "warn" ? `${issues.filter((x) => x.step === n).length} to check` : "OK"}</span></span>
                {i < STEPS.length - 1 && <ArrowRight className="size-4 text-line-strong" />}
              </button>
            );
          })}
        </nav>
        {d.sentBack && <div className="rounded-[18px] bg-warn-soft px-4 py-2.5 text-warn"><b>Returned by {d.sentBack.by}:</b> {d.sentBack.note}</div>}
        {/* This step's problems, on the step itself (the step bar keeps only the count). */}
        {/* Courses that start too early are already marked red on the calendar, so they get one short line here, not one chip each.
            The list is capped in height so the calendar below keeps its size. */}
        {!locked && issues.some((x) => x.step === step) && (() => {
          const early = issues.filter((x) => x.step === step && x.trainingId && x.stageId);
          const rest = issues.filter((x) => x.step === step && !(x.trainingId && x.stageId));
          const shown = [...(early.length ? [{ msg: `${early.length} ${early.length === 1 ? "course starts" : "courses start"} before an earlier stage ends. Move ${early.length === 1 ? "it" : "them"}, or use Auto-plan.`, block: true }] : []), ...rest];
          return (
          <ul role="alert" className="flex max-h-[72px] shrink-0 flex-wrap gap-1.5 overflow-y-auto">
            {shown.map((x, i) => (
              <li key={i} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.875em] font-semibold", x.block ? "bg-bad-soft text-bad-ink" : "bg-warn-soft text-warn-ink")}>
                <CircleAlert className="size-4 shrink-0" />{x.msg}
              </li>
            ))}
          </ul>
          );
        })()}
        <StepPane step={step} className="min-h-0 flex-1">
          <StepTrainings {...props} />
        </StepPane>
        <div className="flex items-center gap-2 px-1">
          {pos > 0 && <Button variant="ghost" onClick={() => go(STEPS[pos - 1].n)}><ArrowLeft /> {STEPS[pos - 1].label}</Button>}
          <span className="flex-1" />
          {pos < STEPS.length - 1 ? <Button onClick={() => go(STEPS[pos + 1].n)}>{STEPS[pos + 1].label} <ArrowRight /></Button> : can && d.draft && !d.requestId && <Button variant="primary" onClick={() => setReview(true)}><Send /> Review & send</Button>}
        </div>
      </div>
      <HistorySheet open={hist} onClose={() => setHist(false)} title={cat?.name ?? doc.scope.categoryId} doc={d} diff={(a, b) => [...pathwayDiff(a, b), ...sequenceDiff(a, b)]} onRestore={can ? (snap) => P.restore(id, snap) : undefined} />
      {review && d.draft && !d.requestId && <ReviewDialog pkey={id} onClose={() => setReview(false)} />}
      {renaming && cat && <RenameDialog id={cat.id} name={cat.name} onClose={() => setRenaming(false)} />}
      {deleting && <DeleteDialog pkey={id} doc={doc} onClose={() => setDeleting(false)} />}
      {made && <PathwayNeeds doc={doc} onClose={() => { setMade(false); go(2); }} />}
      {copy && <NewPathway shopId={doc.scope.shopId} preset={{ categoryId: doc.scope.categoryId, from: id }} onClose={() => setCopy(false)} />}
    </Page>
  );
}

/* ---------- Review & send: pathway + new trainings + papers changed with it = one request ---------- */
function ReviewDialog({ pkey, onClose }: { pkey: string; onClose: () => void }) {
  const d = usePathwayDoc(pkey);
  const tr = useTrainings((s) => s.docs);
  const doc = d.draft!;
  const paperDrafts = pathwayPaperDrafts(pkey);
  const [papers, setPapers] = useState<string[]>(paperDrafts);
  const newTrainings = useMemo(() => trainingChangesFor(doc.scope), [doc.scope, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const issues = pathwayIssues(doc);
  const tb = newTrainings.length ? trainingBundle(newTrainings) : null;
  const pb = papers.length ? paperBundle(papers) : null;
  const diff = [...pathwayDiff(d.live, doc), ...sequenceDiff(d.live, doc), ...(tb?.diff ?? []), ...(pb?.diff ?? [])];
  return (
    <Dialog open onClose={onClose} width={760} icon={<Send />} title="Review & send" description="One request, one approval. Each part keeps its own version.">
      <SubmitBody diff={diff} blocking={issues.filter((i) => i.block).map((i) => i.msg)} warnings={issues.filter((i) => !i.block).map((i) => i.msg)} onCancel={onClose}
        onSubmit={(note) => { usePathways.getState().submit(pkey, note, papers); onClose(); }} label="What changed and why"
        parts={
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-3 rounded-[14px] bg-primary-soft px-3 py-2"><Badge tone="solid">Pathway</Badge><span className="flex-1 font-bold">{pathwayName(doc.scope)}</span><span className="num text-primary-text">v{d.version + 1}</span></div>
            {newTrainings.map((id) => { const live = tr[id].live; const on = tr[id].draft!.categories.includes(doc.scope.categoryId); return <div key={id} className="flex items-center gap-3 rounded-[14px] bg-ok-soft px-3 py-2"><Badge tone={!live ? "ok" : on ? "primary" : "bad"}>{!live ? "Add" : on ? "Edit" : "Edit"}</Badge><span className="flex-1 font-bold">{tr[id].draft!.name}</span><span className="text-[0.875em] text-ok">{!live ? "new training" : on ? `now applies to ${doc.scope.categoryId}` : `no longer for ${doc.scope.categoryId}`}</span></div>; })}
            {paperDrafts.map((k) => (
              <label key={k} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
                <Checkbox checked={papers.includes(k)} onChange={(v) => setPapers(v ? [...papers, k] : papers.filter((x) => x !== k))} />
                <FileText className="size-4 text-fg-3" /><span className="flex-1 font-semibold">{paperLabel(k)}</span><span className="text-[0.8em] text-fg-3">paper draft</span>
              </label>
            ))}
          </div>
        } />
    </Dialog>
  );
}

/** After a pathway is deleted: its employee category goes too when no pathway in any shop and nobody uses it,
    so the same name can be used again for a new pathway. */
/* ---------- Delete: "Are you sure?", with who is affected ----------
   Its people move to a placeholder ("Temporary pathway") and the central team is told to give them one. */
function DeleteDialog({ pkey, doc, onClose }: { pkey: string; doc: PathwayDoc; onClose: () => void }) {
  usePeople((s) => s.people);
  useEvaluation((s) => s.batches);
  const name = pathwayName(doc.scope);
  const { mine, inTraining } = pathwayPeople(doc);
  // With a "Deleting a pathway" workflow the delete waits for approval; without one it happens now.
  const asks = !!flowSteps("pathwayDelete", doc.scope.shopId);
  const go = () => {
    const gone = deletePathway(pkey);
    onClose();
    if (gone) navigate("/pathways");
  };
  return (
    <Dialog open onClose={onClose} width={520} icon={<Trash2 />} title={`Delete ${name}?`} description={asks ? chainText(flowSteps("pathwayDelete", doc.scope.shopId)) : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={go}><Trash2 /> {asks ? "Send for approval" : "Yes, delete"}</Button></>}>
      <div className="flex flex-col gap-2">
        {mine.length > 0 ? <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-[14px] bg-warn-soft px-3 py-2 text-warn-ink"><div className="num text-[1.6em]">{mine.length}</div><div className="font-semibold">people have this pathway</div></div>
            <div className="rounded-[14px] bg-bad-soft px-3 py-2 text-bad-ink"><div className="num text-[1.6em]">{inTraining}</div><div className="font-semibold">are in training for it now</div></div>
          </div>
          <p className="text-fg-2">They move to a <b>Temporary pathway</b>. The central team gets a notice to give them a pathway.</p>
        </> : <p className="text-fg-2">Nobody has this pathway.</p>}
        <p className="t-meta">Results already earned stay on each person's profile.</p>
      </div>
    </Dialog>
  );
}

/** Rename: a pathway is named after its employee category, so this renames the category (everywhere it shows). */
function RenameDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const cats = useMasters((s) => s.categories);
  const [v, setV] = useState(name);
  const n = v.trim();
  const clash = cats.some((c) => c.id !== id && c.name.toLowerCase() === n.toLowerCase());
  const save = () => { useMasters.getState().set("categories", (l) => l.map((c) => (c.id === id ? { ...c, name: n, note: c.note === name ? n : c.note } : c))); toast(`Renamed to ${n}`); onClose(); };
  return (
    <Dialog open onClose={onClose} width={460} icon={<Pencil />} title="Rename pathway"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!n || clash || n === name} onClick={save}>Save</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); if (n && !clash && n !== name) save(); }} className="flex flex-col gap-1.5">
        <Input autoFocus aria-label="Pathway name" value={v} onChange={(e) => setV(e.target.value)} />
        {clash && <span className="font-semibold text-bad">This name is already used</span>}
      </form>
    </Dialog>
  );
}
