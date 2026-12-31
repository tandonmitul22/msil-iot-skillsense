import { ApplyButton, onEnter, useApplied } from "@/lib/applied";
import { useMemo, useState } from "react";
import { Archive, Ellipsis, Layers, ListChecks, ListTree, Pencil, Plus, Search, Send, Sparkles, Trash2, X } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { fmtHours, plural, uid } from "@/lib/util";
import { toast, useAi, useShop } from "@/store/core";
import { useCan } from "@/store/masters";
import { useAssessmentList } from "@/store/assessments";
import { stateBadge } from "@/store/versioned";
import { repeatLabel, changeKind, libraryChecks, trainingBundle, trainingIssues, useHeads, useShopDocs, useSuggestions, useTrainings, type Training } from "@/store/trainings";
import { docState, type Versioned } from "@/store/versioned";
import { chainText } from "@/store/approvals";
import { Badge, Button, Checkbox, EmptyState, Input, Segmented } from "@/ui";
import { Dialog, HoldButton, Menu } from "@/ui/overlay";
import { SubmitBody } from "@/ui/SubmitBody";
import { FormatTile, Panel } from "../shared/bits";
import { headTone } from "@/ui/b";
import { AddTraining } from "./AddTraining";
import { NextSteps } from "./NextSteps";
import { ENTERPRISE_ON } from "@/features";
import { IdeasSheet } from "./Ideas";
import { AddAssessment } from "../assessments/AddAssessment";
import { isApi } from "@/api/mode";
import { remoteTrainings } from "@/api/slices/trainings";

type Filter = "all" | "changes" | "closed";
/** What the list shows (28 Dec): trainings and assessments in one list. */
type Kind = "all" | "training" | "assessment";

export default function TrainingList() {
  const shop = useShop();
  const ai = useAi();
  const can = useCan("trainings");
  const canSections = useCan("sections"); // only these people change the list sections (the journey's stages)
  const docs = useShopDocs(shop.id);
  const all = useTrainings((s) => s.docs);
  const heads = useHeads(shop.id);
  const sugs = useSuggestions(shop.id, ai);
  const query = useQuery();
  const [adding, setAdding] = useState(query.get("add") === "1");
  const [made, setMade] = useState<string | null>(null);
  const [picking, setPicking] = useState(false); // "What are you adding?"
  const [addingA, setAddingA] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const arows = useAssessmentList(shop.id);
  const [ideasOpen, setIdeas] = useState(false);
  const ideasQ = query.get("ideas") === "1"; // Home's "See ideas" opens the sheet through the link
  const ideas = ideasOpen || ideasQ;
  const [sending, setSending] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const Q = useApplied(""); // the search runs on Apply or Enter
  const q = Q.value;
  const checks = useMemo(() => libraryChecks(shop, all, heads), [shop, all, heads]);
  const states = docs.map(([, d]) => docState(d));
  const open = docs.filter(([, d]) => !d.live?.closed).length;
  const closed = docs.length - open;
  const changes = docs.filter(([, d]) => (d.draft && !d.requestId)).length;
  const review = states.filter((s) => s === "review").length;
  const problems = checks.flatMap((c) => c.issues);
  const shown = docs.filter(([, d]) => {
    const t = (d.draft ?? d.live)!;
    if (q && !t.name.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === "changes") return !!d.draft || !!d.requestId;
    if (filter === "closed") return !!d.live?.closed;
    return !d.live?.closed;
  });

  const ashown = arows.filter(({ doc, a }) => {
    if (q && !a.name.toLowerCase().includes(q.toLowerCase())) return false;
    return filter === "changes" ? !!doc.draft || !!doc.requestId : filter === "all";
  });
  return (
    <Page title="Trainings" icon={<Layers />} help="What we teach in this shop. Each training says which employee categories it applies to, and its rules are the same for all of them. Every change is an Add, Edit or Close request with a reason."
      actions={<>
        <Button variant="ai" onClick={() => setIdeas(true)}><Sparkles /> Ideas from other shops{sugs.length > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-ai px-1 text-[12px] text-white">{sugs.length}</span>}</Button>
        {changes > 0 && can && <Button onClick={() => setSending(true)}><Send /> Send {plural(changes, "change")}</Button>}
        {can && <Button variant="primary" size="lg" onClick={() => setPicking(true)}><Plus /> Add</Button>}
      </>}>
      <div className="flex w-full flex-col gap-3">
        {problems.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-[18px] bg-bad-soft px-4 py-2.5 text-bad"><X className="mt-0.5 size-5 shrink-0" /><span><b>Fix first:</b> {problems.join(" · ")}</span></div>
        )}

        <div className="flex items-center gap-2">
          <Segmented value={filter} onChange={setFilter} options={[
            { value: "all", label: <>All <span className="num text-fg-3">{open}</span></> },
            { value: "changes", label: <>Changes {changes + review > 0 && <span className="num rounded-full bg-primary px-1.5 text-[12px] text-white">{changes + review}</span>}</> },
            { value: "closed", label: <>Closed <span className="num text-fg-3">{closed}</span></> },
          ]} />
          {arows.length > 0 && <Segmented value={kind} onChange={setKind} options={[{ value: "all", label: "Both" }, { value: "training", label: "Trainings" }, { value: "assessment", label: "Assessments" }]} />}
          <div className={cn("relative w-72", !canSections && "ml-auto")}><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={Q.draft} onChange={(e) => Q.setDraft(e.target.value)} onKeyDown={onEnter(Q.apply)} placeholder="Search a training" className="rounded-full pl-9" /></div>
          <ApplyButton dirty={Q.dirty} onApply={Q.apply} />
        </div>

        {kind !== "assessment" && heads.map((h, hi) => {
          const rows = shown.filter(([, d]) => (d.draft ?? d.live)!.headId === h.id);
          if (!rows.length && (q || filter !== "all")) return null; // an empty section stays on the plain list, hidden while searching or filtering
          return (
            <Panel key={h.id} pad={false} tone={headTone(hi)} className="shrink-0" title={<span className="flex w-full items-center gap-2">{h.name}<span className="num text-fg-3">{rows.length}</span>
              {canSections && <span className="ml-auto"><Menu width={170} items={[
                { label: "Rename", icon: <Pencil />, onSelect: () => setRenaming(h.id) },
                { label: "Delete", icon: <Trash2 />, danger: true, onSelect: () => setDeleting(h.id), disabled: h.system },
              ]} trigger={({ toggle }) => <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${h.name}`} onClick={toggle}><Ellipsis /></Button>} /></span>}</span>}>
              {rows.length ? (
                <ul className="stagger grid grid-cols-2 gap-x-2 px-2 pb-2">
                  {rows.map(([id, d]) => <Row key={id} id={id} t={(d.draft ?? d.live)!} d={d} can={can} />)}
                </ul>
              ) : <p className="px-4 pb-3 text-fg-3">No trainings yet</p>}
            </Panel>
          );
        })}
        {kind !== "assessment" && (() => {
          // Trainings whose section was deleted while they wait for their Close approval.
          const ids = new Set(heads.map((h) => h.id));
          const rows = shown.filter(([, d]) => !ids.has((d.draft ?? d.live)!.headId));
          return rows.length ? (
            <Panel pad={false} tone={headTone(heads.length)} className="shrink-0" title={<span className="flex items-center gap-2">No section<span className="num text-fg-3">{rows.length}</span></span>}>
              <ul className="stagger grid grid-cols-2 gap-x-2 px-2 pb-2">{rows.map(([id, d]) => <Row key={id} id={id} t={(d.draft ?? d.live)!} d={d} can={can} />)}</ul>
            </Panel>
          ) : null;
        })()}
        {kind !== "training" && ashown.length > 0 && (
          <Panel pad={false} tone={headTone(heads.length)} className="shrink-0" title={<span className="flex items-center gap-2">Assessments<span className="num text-fg-3">{ashown.length}</span></span>}>
            <ul className="stagger grid grid-cols-2 gap-x-2 px-2 pb-2">
              {ashown.map(({ id: rid, doc, a }) => { const b = stateBadge(doc); const go = () => navigate(`/assessments/${encodeURIComponent(rid)}`); return (
                <li key={rid}>
                  <button type="button" onClick={go} className="flex w-full items-center gap-3 rounded-[18px] px-3 py-2.5 text-left hover:bg-subtle">
                    <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-primary-soft text-primary-text"><ListChecks className="size-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold">{a.name || "New assessment"}</span><span className="mt-0.5 block truncate text-[0.8em] text-fg-3">Assessment · {a.groups.length} groups · {repeatLabel({ freq: a.freq, count: a.count })}{a.stationSpecific ? " · Station specific" : ""}</span></span>
                    {docState(doc) !== "live" && <Badge tone={b.tone}>{b.label}</Badge>}
                  </button>
                </li>
              ); })}
            </ul>
          </Panel>
        )}
        {!shown.length && !ashown.length && !(heads.length && !q && filter === "all") && <EmptyState icon={<Layers />} title="Nothing here" />}
      </div>

      <IdeasSheet open={ideas} onClose={() => { setIdeas(false); if (ideasQ) navigate("/trainings", { replace: true }); }} sugs={sugs} shopId={shop.id} can={can} ai={ai} />

      {picking && (
        <Dialog open onClose={() => setPicking(false)} width={620} title="What are you adding?">
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className="flex flex-col items-start gap-2 rounded-[20px] p-5 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover" onClick={() => { setPicking(false); setAdding(true); }}><Layers className="size-7 text-primary-text" /><span className="t-title">Training</span><span className="t-meta">Teach, then test</span></button>
            <button type="button" className="flex flex-col items-start gap-2 rounded-[20px] p-5 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover" onClick={() => { setPicking(false); setAddingA(true); }}><ListChecks className="size-7 text-primary-text" /><span className="t-title">Assessment</span><span className="t-meta">Tests only</span></button>
          </div>
        </Dialog>
      )}
      {addingA && <AddAssessment shopId={shop.id} onClose={() => setAddingA(false)} />}
      {adding && <AddTraining shopId={shop.id} onClose={() => setAdding(false)} onCreated={(id) => setMade(id)} />}
      {made && <NextSteps id={made} onClose={() => setMade(null)} />}
      {sending && <SendDialog shopId={shop.id} onClose={() => setSending(false)} />}
      {renaming && <RenameSection shopId={shop.id} headId={renaming} onClose={() => setRenaming(null)} />}
      {deleting && <DeleteSection shopId={shop.id} headId={deleting} onClose={() => setDeleting(null)} />}
    </Page>
  );
}

/** One status word per training (28 Dec): Draft, Waiting for approval, Returned for changes, Live or Closed. */
const STATUS = {
  draft: { word: "Draft", tone: "neutral" }, new: { word: "Draft", tone: "neutral" }, review: { word: "Waiting for approval", tone: "info" },
  changes: { word: "Returned for changes", tone: "warn" }, live: { word: "", tone: "ok" }, // live is the normal state: no tag
} as const;
const statusOf = (d: Versioned<Training>) => (d.live?.closed ? { word: "Closed", tone: "neutral" as const } : STATUS[docState(d)]);

/** One line per training: name, length, size, one status word, and a ⋯ menu for Edit and Close.
    Rules, owners and papers are on the training page. */
function Row({ id, t, d, can }: { id: string; t: Training; d: Versioned<Training>; can: boolean }) {
  const st = statusOf(d);
  const open = () => navigate(`/trainings/${encodeURIComponent(id)}`);
  const editable = can && !d.requestId && !d.live?.closed;
  const closable = editable && !!d.live && !t.closed && !d.draft && !t.enterpriseCopy; // a copy closes with its source
  const meta = [t.refresherFor ? "Refresher training" : "", t.hours > 8 ? `${Math.ceil(t.hours / 8)} days` : fmtHours(t.hours), t.subtopics.length ? plural(t.subtopics.length, "sub-topic") : "", t.stationSpecific ? "Station specific" : "", t.forAll ? "For all" : ""].filter(Boolean).join(" · ");
  return (
    <li>
      <div className={cn("flex w-full items-center gap-3 rounded-[18px] px-3 py-2.5 hover:bg-subtle", t.closed && "opacity-55")}>
        <button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <FormatTile format={t.format} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2"><span className="truncate font-bold">{t.name || "Untitled"}</span>{ENTERPRISE_ON && (t.enterprise || t.enterpriseCopy) && <Badge>Enterprise</Badge>}</span>
          <span className="mt-0.5 block truncate text-[0.8em] text-fg-3">{meta}</span>
        </span>
        {st.word && <Badge tone={st.tone}>{st.word}</Badge>}
        </button>
        <Menu width={190} items={[
          { label: "Open", onSelect: open },
          { label: "Edit", icon: <Pencil />, onSelect: open, disabled: !editable },
          { label: "Close", icon: <Archive />, danger: true, onSelect: () => navigate(`/trainings/${encodeURIComponent(id)}?close=1`), disabled: !closable },
        ]} trigger={({ toggle }) => <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${t.name}`} onClick={toggle}><Ellipsis /></Button>} />
      </div>
    </li>
  );
}


/** Rename one list section. The name lives once on the server, so every screen shows the new name. */
function RenameSection({ shopId, headId, onClose }: { shopId: string; headId: string; onClose: () => void }) {
  const heads = useHeads(shopId);
  const h = heads.find((x) => x.id === headId);
  const [name, setName] = useState(h?.name ?? "");
  const n = name.trim();
  const taken = heads.some((x) => x.id !== headId && x.name.toLowerCase() === n.toLowerCase());
  const save = () => {
    if (!h || !n || taken) return;
    useTrainings.getState().setHeads(shopId, (hs) => hs.map((x) => (x.id === headId ? { ...x, name: n } : x)), true);
    toast(`Renamed to "${n}"`);
    onClose();
  };
  if (!h) return null;
  return (
    <Dialog open onClose={onClose} width={480} icon={<Pencil />} title="Rename list section"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!n || taken || n === h.name} onClick={save}>Apply</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex flex-col gap-2">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Section name" />
        {taken && <span className="font-semibold text-bad">Another section has this name</span>}
      </form>
    </Dialog>
  );
}

type Row_ = { id: string; t: Training };
const openRows = (docs: [string, Versioned<Training>][], headId: string): Row_[] =>
  docs.filter(([, d]) => { const t = d.draft ?? d.live; return t && !t.closed && t.headId === headId; }).map(([id, d]) => ({ id, t: (d.draft ?? d.live)! }));

/** Delete one list section. Empty: just confirm. With trainings: delete them too, or move them (drag and drop). */
function DeleteSection({ shopId, headId, onClose }: { shopId: string; headId: string; onClose: () => void }) {
  const heads = useHeads(shopId);
  const docs = useShopDocs(shopId);
  const h = heads.find((x) => x.id === headId);
  const rows = openRows(docs, headId);
  const [moving, setMoving] = useState(false);
  if (!h) return null;
  const T = useTrainings.getState();
  const finish = (move: Record<string, string>, removeAll: boolean) => {
    if (isApi()) remoteTrainings.removeHead(shopId, headId, move, removeAll, () => toast(`"${h.name}" deleted`));
    else {
      if (removeAll) { rows.forEach((r) => T.close(r.id)); T.submit(rows.map((r) => r.id), `List section "${h.name}" removed`); }
      else rows.forEach((r) => T.setWorkflow(r.id, (x) => ({ ...x, headId: move[r.id] })));
      T.setHeads(shopId, (hs) => hs.filter((x) => x.id !== headId));
      toast(`"${h.name}" deleted`);
    }
    // the store drops the section at once; the server answer reloads the list
    useTrainings.setState((s) => ({ heads: { ...s.heads, [shopId]: (s.heads[shopId] ?? []).filter((x) => x.id !== headId) } }));
    onClose();
  };
  if (moving) return <MoveBoard shopId={shopId} headId={headId} rows={rows} onBack={() => setMoving(false)} onDone={(m) => finish(m, false)} />;
  return (
    <Dialog open onClose={onClose} width={520} icon={<Trash2 />} title={`Delete ${h.name}?`}
      footer={rows.length ? <Button variant="ghost" onClick={onClose}>Cancel</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={() => finish({}, false)}><Trash2 /> Delete</Button></>}>
      {rows.length ? (
        <div className="flex flex-col gap-3">
          <p className="font-semibold">It has {plural(rows.length, "training")}. What should happen to them?</p>
          <button type="button" onClick={() => setMoving(true)} className="flex flex-col items-start gap-1 rounded-[18px] p-4 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover">
            <span className="t-title">Move them to other sections</span><span className="t-meta">Drag each training to a section</span>
          </button>
          <HoldButton variant="danger" label={`Delete ${h.name} and its trainings`} onDone={() => finish({}, true)}><Trash2 /> Delete the trainings too</HoldButton>
          <p className="t-meta">Live trainings are sent for approval to be closed. Drafts are deleted.</p>
        </div>
      ) : <p>The section is empty.</p>}
    </Dialog>
  );
}

/** Drag and drop: the deleted section's trainings on the left, the other sections as drop boxes. */
function MoveBoard({ shopId, headId, rows, onBack, onDone }: { shopId: string; headId: string; rows: Row_[]; onBack: () => void; onDone: (move: Record<string, string>) => void }) {
  const heads = useHeads(shopId);
  const others = heads.filter((x) => x.id !== headId);
  const from = heads.find((x) => x.id === headId);
  const [to, setTo] = useState<Record<string, string>>({});
  const [over, setOver] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const left = rows.filter((r) => !to[r.id]);
  const drop = (target: string | null) => (e: React.DragEvent) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData("text/plain");
    if (!id) return;
    setTo((m) => { const n = { ...m }; if (target) n[id] = target; else delete n[id]; return n; });
  };
  const addSection = () => {
    const n = newName.trim();
    if (!n || heads.some((x) => x.name.toLowerCase() === n.toLowerCase())) return;
    useTrainings.getState().setHeads(shopId, (hs) => [...hs, { id: uid("head"), name: n, stationBased: false, system: false }], true);
    setNewName("");
  };
  const card = (r: Row_) => (
    <li key={r.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move"; }}
      className="cursor-grab rounded-[12px] bg-white px-3 py-2 font-semibold shadow-[inset_0_0_0_1.5px_var(--line)] active:cursor-grabbing">{r.t.name || "Untitled"}</li>
  );
  const box = (key: string | null, title: string, items: Row_[]) => (
    <section key={key ?? "left"} onDragOver={(e) => { e.preventDefault(); setOver(key ?? "left"); }} onDragLeave={() => setOver(null)} onDrop={drop(key)}
      className={cn("flex min-h-[140px] flex-col gap-2 rounded-[18px] bg-subtle p-3", over === (key ?? "left") && "ring-2 ring-primary")}>
      <h3 className="flex items-center gap-2 font-bold">{title}<span className="num text-fg-3">{items.length}</span></h3>
      <ul className="flex flex-col gap-1.5">{items.map(card)}</ul>
    </section>
  );
  return (
    <Dialog open onClose={onBack} width={900} icon={<ListTree />} title={`Move trainings out of ${from?.name ?? "the section"}`}
      footer={<><Button variant="ghost" onClick={onBack}>Back</Button><Button variant="danger" disabled={left.length > 0} onClick={() => onDone(to)}><Trash2 /> Apply and delete section</Button></>}>
      <div className="grid grid-cols-[240px_minmax(0,1fr)] gap-3">
        {box(null, "To move", left)}
        <div className="grid grid-cols-2 gap-3">
          {others.map((x) => box(x.id, x.name, rows.filter((r) => to[r.id] === x.id)))}
          <form onSubmit={(e) => { e.preventDefault(); addSection(); }} className="flex min-h-[140px] flex-col justify-center gap-2 rounded-[18px] p-3 shadow-[inset_0_0_0_1.5px_var(--line)]">
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New section" aria-label="New section name" />
            <Button type="submit" disabled={!newName.trim()}><Plus /> Add section</Button>
          </form>
        </div>
      </div>
    </Dialog>
  );
}
/** Sends several training changes in one request. The reason is optional. */
function SendDialog({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const all = useTrainings((s) => s.docs);
  const heads = useHeads(shopId);
  const drafts = Object.entries(all).filter(([id, d]) => id.startsWith(`${shopId}:`) && d.draft && !d.requestId).map(([id]) => id);
  const [pick, setPick] = useState<string[]>(drafts);
  const b = pick.length ? trainingBundle(pick) : { parts: [], diff: [], chain: null };
  const blocking = pick.flatMap((id) => trainingIssues(all[id].draft!, heads, all).map((m) => `${all[id].draft!.name}: ${m}`));
  return (
    <Dialog open onClose={onClose} width={720} icon={<Send />} title="Send changes" description={`One request · each training keeps its own version · ${chainText(b.chain)}`}>
      <SubmitBody label="Reason (optional)" diff={b.diff} blocking={blocking} warnings={0} onCancel={onClose} placeholder="Why these changes are needed"
        parts={
          <div className="flex flex-col gap-1.5">
            {drafts.map((id) => { const d = all[id]; const k = changeKind(d); return (
              <label key={id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
                <Checkbox checked={pick.includes(id)} onChange={(v) => setPick(v ? [...pick, id] : pick.filter((x) => x !== id))} />
                <Badge tone={k === "Add" ? "ok" : k === "Close" ? "bad" : "primary"}>{k}</Badge>
                <span className="flex-1 font-semibold">{d.draft!.name}</span>
                {d.sentBack && <Badge tone="warn">Returned</Badge>}
              </label>
            ); })}
          </div>
        }
        onSubmit={(note) => { useTrainings.getState().submit(pick, note); onClose(); }} />
    </Dialog>
  );
}
