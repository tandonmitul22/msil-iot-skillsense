import { ApplyButton, onEnter, useApplied } from "@/lib/applied";
import { useMemo, useState } from "react";
import { Archive, Ellipsis, Layers, ListChecks, ListTree, Lock, Pencil, Plus, Search, Send, Sparkles, Trash2, X } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { fmtHours, plural, uid } from "@/lib/util";
import { toast, useAi, useMe, useShop } from "@/store/core";
import { useCan } from "@/store/masters";
import { useAssessmentList } from "@/store/assessments";
import { stateBadge } from "@/store/versioned";
import { repeatLabel, changeKind, headNote, libraryChecks, trainingBundle, trainingIssues, useHeads, useShopDocs, useSuggestions, useTrainings, type Training } from "@/store/trainings";
import { docState, type Versioned } from "@/store/versioned";
import { chainText } from "@/store/approvals";
import { Badge, Button, Checkbox, EmptyState, Input, Segmented, Select } from "@/ui";
import { Dialog, HoldButton, Menu } from "@/ui/overlay";
import { SubmitBody } from "@/ui/SubmitBody";
import { FormatTile, Panel } from "../shared/bits";
import { headTone } from "@/ui/b";
import { AddTraining } from "./AddTraining";
import { IdeasSheet } from "./Ideas";
import { AddAssessment } from "../assessments/AddAssessment";

type Filter = "all" | "changes" | "closed";
/** What the list shows (28 Dec): trainings and assessments in one list. */
type Kind = "all" | "training" | "assessment";

export default function TrainingList() {
  const shop = useShop();
  const ai = useAi();
  const can = useCan("trainings");
  const central = useMe().roleIds.includes("central");
  const canSections = useCan("sections"); // only these people change the list sections (the journey's stages)
  const docs = useShopDocs(shop.id);
  const all = useTrainings((s) => s.docs);
  const heads = useHeads(shop.id);
  const sugs = useSuggestions(shop.id, ai);
  const query = useQuery();
  const [adding, setAdding] = useState(query.get("add") === "1");
  const [picking, setPicking] = useState(false); // "What are you adding?"
  const [addingA, setAddingA] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const arows = useAssessmentList(shop.id);
  const [ideasOpen, setIdeas] = useState(false);
  const ideasQ = query.get("ideas") === "1"; // Home's "See ideas" opens the sheet through the link
  const ideas = ideasOpen || ideasQ;
  const [sending, setSending] = useState(false);
  const [sections, setSections] = useState(false);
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
          {canSections && <Button variant="ghost" className="ml-auto" onClick={() => setSections(true)}><ListTree /> List sections</Button>}
          <div className={cn("relative w-72", !canSections && "ml-auto")}><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={Q.draft} onChange={(e) => Q.setDraft(e.target.value)} onKeyDown={onEnter(Q.apply)} placeholder="Search a training" className="rounded-full pl-9" /></div>
          <ApplyButton dirty={Q.dirty} onApply={Q.apply} />
        </div>

        {kind !== "assessment" && heads.map((h, hi) => {
          const rows = shown.filter(([, d]) => (d.draft ?? d.live)!.headId === h.id);
          if (!rows.length && (q || filter !== "all")) return null; // an empty section stays on the plain list, hidden while searching or filtering
          return (
            <Panel key={h.id} pad={false} tone={headTone(hi)} className="shrink-0" title={<span className="flex items-center gap-2">{h.name}<span className="num text-fg-3">{rows.length}</span></span>}>
              {rows.length ? (
                <ul className="stagger grid grid-cols-2 gap-x-2 px-2 pb-2">
                  {rows.map(([id, d]) => <Row key={id} id={id} t={(d.draft ?? d.live)!} d={d} can={can} central={central} />)}
                </ul>
              ) : <p className="px-4 pb-3 text-fg-3">No trainings yet</p>}
            </Panel>
          );
        })}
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
      {adding && <AddTraining shopId={shop.id} onClose={() => setAdding(false)} onCreated={(id) => navigate(`/trainings/${encodeURIComponent(id)}`)} />}
      {sending && <SendDialog shopId={shop.id} onClose={() => setSending(false)} />}
      {sections && <SectionsDialog shopId={shop.id} onClose={() => setSections(false)} />}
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
function Row({ id, t, d, can, central }: { id: string; t: Training; d: Versioned<Training>; can: boolean; central: boolean }) {
  const st = statusOf(d);
  const open = () => navigate(`/trainings/${encodeURIComponent(id)}`);
  const editable = can && !d.requestId && !d.live?.closed && (!t.locked || central);
  const closable = editable && !!d.live && !t.closed && !d.draft;
  const meta = [t.refresherFor ? "Refresher training" : "", t.hours > 8 ? `${Math.ceil(t.hours / 8)} days` : fmtHours(t.hours), t.subtopics.length ? plural(t.subtopics.length, "sub-topic") : "", t.stationSpecific ? "Station specific" : "", t.forAll ? "For all" : ""].filter(Boolean).join(" · ");
  return (
    <li>
      <div className={cn("flex w-full items-center gap-3 rounded-[18px] px-3 py-2.5 hover:bg-subtle", t.closed && "opacity-55")}>
        <button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <FormatTile format={t.format} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2"><span className="truncate font-bold">{t.name || "Untitled"}</span>{t.locked && <Lock className="size-3.5 shrink-0 text-fg-3" />}</span>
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


/** Add, rename and remove list sections (v4 main heads). Open to anyone who may create trainings.
    A section with trainings in it cannot be removed: move them first. */
function SectionsDialog({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const heads = useHeads(shopId);
  const docs = useShopDocs(shopId);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const set = useTrainings.getState().setHeads;
  const count = (id: string) => docs.filter(([, d]) => { const t = d.draft ?? d.live; return t && !t.closed && t.headId === id; }).length;
  const add = () => {
    const n = name.trim();
    if (!n || heads.some((h) => h.name.toLowerCase() === n.toLowerCase())) return;
    set(shopId, (h) => [...h, { id: uid("head"), name: n, stationBased: false, system: false }]);
    toast(`List section "${n}" added`);
    setName("");
  };
  return (
    <Dialog open onClose={onClose} width={620} icon={<ListTree />} title="List sections"
      footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <ul className="flex flex-col gap-2">
        {heads.map((h) => {
          const n = count(h.id);
          return (
            <li key={h.id} className="flex flex-col gap-2 rounded-[16px] bg-subtle p-3">
              <div className="flex items-center gap-2">
                <Input value={h.name} aria-label="Section name" onChange={(e) => set(shopId, (hs) => hs.map((x) => (x.id === h.id ? { ...x, name: e.target.value } : x)))} className="flex-1 font-semibold" />
                <span className="t-meta w-24 text-right">{plural(n, "training")}</span>
                <HoldButton size="icon-sm" variant="ghost" label={`Remove ${h.name}`} disabled={heads.length <= 1}
                  onDone={() => { if (n > 0) setRemoving(h.id); else { set(shopId, (hs) => hs.filter((x) => x.id !== h.id)); toast(`"${h.name}" removed`); } }}><Trash2 /></HoldButton>
              </div>
              <div className="flex items-center gap-3">
                <Input value={h.note ?? headNote(h)} aria-label="Short note" onChange={(e) => set(shopId, (hs) => hs.map((x) => (x.id === h.id ? { ...x, note: e.target.value } : x)))} className="flex-1" placeholder="One line that says what goes here" />
              </div>
            </li>
          );
        })}
      </ul>
      <form className="mt-3 flex items-center gap-3 rounded-[16px] p-3 shadow-[inset_0_0_0_1.5px_var(--line)]" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New section, e.g. Quality trainings" className="flex-1" />
        <Button type="submit" disabled={!name.trim()}><Plus /> Add</Button>
      </form>
      {removing && <RemoveSection shopId={shopId} headId={removing} onClose={() => setRemoving(null)} />}
    </Dialog>
  );
}

/** Removing a section that still has trainings: remove them too, or move them to one section (or each to its own). */
function RemoveSection({ shopId, headId, onClose }: { shopId: string; headId: string; onClose: () => void }) {
  const heads = useHeads(shopId);
  const docs = useShopDocs(shopId);
  const h = heads.find((x) => x.id === headId)!;
  const others = heads.filter((x) => x.id !== headId);
  const rows = docs.filter(([, d]) => { const t = d.draft ?? d.live; return t && !t.closed && t.headId === headId; }).map(([id, d]) => ({ id, t: (d.draft ?? d.live)! }));
  const [mode, setMode] = useState<"move" | "each" | "remove">("move");
  const [to, setTo] = useState(others[0]?.id ?? "");
  const [each, setEach] = useState<Record<string, string>>({});
  const T = useTrainings.getState();
  const ok = mode === "remove" || (mode === "move" ? !!to : rows.every((r) => each[r.id]));
  const go = () => {
    if (mode === "remove") { rows.forEach((r) => T.close(r.id)); T.submit(rows.map((r) => r.id), `List section "${h.name}" removed`); }
    else rows.forEach((r) => T.setWorkflow(r.id, (x) => ({ ...x, headId: mode === "move" ? to : each[r.id] })));
    T.setHeads(shopId, (hs) => hs.filter((x) => x.id !== headId));
    toast(mode === "remove" ? `"${h.name}" removed · ${plural(rows.length, "training")} sent to be closed` : `"${h.name}" removed · trainings moved`);
    onClose();
  };
  return (
    <Dialog open onClose={onClose} width={560} icon={<Trash2 />} title={`Remove ${h.name}?`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!ok} onClick={go}><Trash2 /> Remove section</Button></>}>
      <div className="flex flex-col gap-3">
        <p className="font-semibold">It has {plural(rows.length, "training")}. What should happen to them?</p>
        <Segmented value={mode} onChange={setMode} options={[{ value: "move", label: "Move all to…" }, { value: "each", label: "Move each" }, { value: "remove", label: "Remove them" }]} />
        {mode === "move" && <Select aria-label="Move to section" value={to} onChange={(e) => setTo(e.target.value)}>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
        {mode === "each" && (
          <ul className="flex max-h-[300px] flex-col gap-1.5 overflow-y-auto">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-[12px] bg-subtle px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-semibold">{r.t.name}</span>
                <Select className="w-56" aria-label={`Section for ${r.t.name}`} value={each[r.id] ?? ""} onChange={(e) => setEach({ ...each, [r.id]: e.target.value })}><option value="">Pick a section…</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
              </li>
            ))}
          </ul>
        )}
        {mode === "remove" && <p className="rounded-[12px] bg-bad-soft px-3 py-2 text-bad-ink">They are sent for approval to be closed, and leave every pathway once approved.</p>}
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
