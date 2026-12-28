import { ApplyButton, onEnter, useApplied } from "@/lib/applied";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Pencil, Plus, Route, Search, Sparkles, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtHours } from "@/lib/util";
import { toast } from "@/store/core";
import { HOURS_PER_DAY, blankStage, dayLoad, defaultLane, newItem, viewItems, type Lane, type PathwayDoc, type Req, type Stage } from "@/store/pathways";
import { minDaysOf, setTrainingCategory, shopOf, trainingById, useHeads, useTrainings, type Training } from "@/store/trainings";
import { Badge, Button, EmptyState, Input, Segmented } from "@/ui";
import { REQ_LABEL, ReqMark, Stat } from "@/ui/b";
import { Dialog, Help, HoldButton } from "@/ui/overlay";
import { FormatTile } from "../shared/bits";
import { AddTraining } from "../trainings/AddTraining";
import type { StepProps } from "./Builder";
import { STAGE_TONE } from "./parts";

const REQS: Req[] = ["Mandatory", "Optional", "Conditional"];
/** The short line under each functional head, and an (i) hint for the ones that need a word of explanation (28 Dec). */
const HEAD_LINE: Record<string, [string, string]> = {
  "Enterprise default": ["Training for every FTE in this shop", "Set by the company. Every full-time employee does these, whatever the category."],
  "Function / department": ["Training for one function or department", "Only people of that function or department do these."],
  "Manpower type": ["Training for a kind of manpower, e.g. new joiner", "The pathway's category is a manpower type (for example new joiner or contract). These trainings fit that type."],
  "On-the-Job Training": ["Learned at the station with a senior", "The senior checks each step at the station."],
  "Station specific": ["Training for one station", "Only people allocated to that station do these."],
};

/** Adds a training as an item at the end of the schedule and into the first matching stage. */
export const addToPathway = (d0: PathwayDoc, t: Training, lane: Lane): PathwayDoc => {
  // The training may already be there as a default item (it now applies to this category): place it properly.
  const d = { ...d0, items: d0.items.filter((i) => i.trainingId !== t.id) };
  const items = viewItems(d).filter((i) => i.trainingId !== t.id);
  const last = items.length ? Math.max(...items.map((i) => i.end)) : 1;
  const load = dayLoad(items).get(last) ?? 0;
  const it = newItem(t, lane);
  const multi = it.durationUnit === "Days";
  const day = !multi && load + t.hours <= HOURS_PER_DAY ? last : last + 1;
  const order = items.filter((i) => i.startDay === day && i.span === 1).length;
  const ojt = t.format === "On the floor" && t.stations.length > 0;
  const stage = d.journey.stages.find((s) => (ojt ? s.type === "OJT" : s.type === "Classroom" || s.type === "Test") && s.name !== "MSTA training") ?? d.journey.stages.find((s) => s.type !== "Allocation");
  const placed = d.journey.stages.find((s) => s.trainingIds.includes(t.id));
  return { ...d, items: [...d.items, { ...it, startDay: items.length ? day : 1, order }], journey: { ...d.journey, stages: d.journey.stages.map((s) => (!placed && s.id === stage?.id ? { ...s, trainingIds: [...s.trainingIds, t.id] } : s)) } };
};
/** Puts a training in one stage (and out of every other). stageId "" = no stage. */
export const moveToStage = (d: PathwayDoc, id: string, stageId: string): PathwayDoc => ({ ...d, journey: { ...d.journey, stages: d.journey.stages.map((s) => ({ ...s, trainingIds: s.id === stageId ? [...s.trainingIds.filter((x) => x !== id), id] : s.trainingIds.filter((x) => x !== id) })) } });
export const removeFromPathway = (d: PathwayDoc, trainingId: string): PathwayDoc => ({ ...d, items: d.items.filter((i) => i.trainingId !== trainingId), journey: { ...d.journey, stages: d.journey.stages.map((s) => ({ ...s, trainingIds: s.trainingIds.filter((x) => x !== trainingId) })) } });

/** Pathway › Trainings: the pathway's own functional heads (stages), in order. A new pathway has none:
    add them here, rename, reorder or delete them, and put this shop's trainings in each. */
export function StepTrainings({ doc, locked, edit, shopId }: StepProps) {
  const tr = useTrainings((s) => s.docs);
  const items = useMemo(() => viewItems(doc), [doc, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const [adding, setAdding] = useState<string | null>(null); // stage id the Add dialog puts trainings into
  const [editStage, setEditStage] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null | undefined>(undefined); // one functional head open at a time; undefined = the first
  const stages = doc.journey.stages;
  const setStages = (fn: (s: Stage[]) => Stage[]) => edit((d) => ({ ...d, journey: { ...d.journey, stages: fn(d.journey.stages) } }));
  const addStage = () => { const n = blankStage({ name: `Functional head ${stages.length + 1}`, needsPrevious: true }); setStages((l) => [...l, n]); setEditStage(n.id); };
  const groups = [
    ...stages.map((s, k) => ({ id: s.id, k, n: String(k + 1), name: s.name, color: STAGE_TONE[s.type], stage: s as Stage | undefined })),
    { id: "", k: -1, n: "–", name: "No functional head", color: "var(--line-strong)", stage: undefined as Stage | undefined },
  ];
  // Swap two trainings inside one functional head. Their places on the calendar swap too, so the calendar keeps
  // this order (the order inside a head is changed only here).
  const moveTraining = (sid: string, a: string, b: string) => edit((d) => {
    const ia0 = d.items.find((i) => i.trainingId === a), ib0 = d.items.find((i) => i.trainingId === b);
    const items = ia0 && ib0 ? d.items.map((i) => (i.trainingId === a ? { ...i, startDay: ib0.startDay, order: ib0.order } : i.trainingId === b ? { ...i, startDay: ia0.startDay, order: ia0.order } : i)) : d.items;
    const stages = d.journey.stages.map((s) => {
      if (s.id !== sid) return s;
      const ids = [...s.trainingIds]; const ia = ids.indexOf(a), ib = ids.indexOf(b);
      if (ia < 0 || ib < 0) return s;
      [ids[ia], ids[ib]] = [ids[ib], ids[ia]]; return { ...s, trainingIds: ids };
    });
    return { ...d, items, journey: { ...d.journey, stages } };
  });
  const moveStage = (k: number, d: number) => setStages((l) => { const n = [...l]; if (k + d < 0 || k + d >= n.length) return l; [n[k], n[k + d]] = [n[k + d], n[k]]; return n; });
  const setItem = (id: string, p: { req?: Req; condition?: string }) => edit((d) => ({ ...d, items: d.items.map((i) => (i.trainingId === id ? { ...i, ...p, condition: (p.req ?? i.req) === "Conditional" ? (p.condition ?? i.condition ?? "") : undefined } : i)) }));
  const must = items.filter((i) => i.req === "Mandatory");
  const stageOf = (id: string) => stages.find((s) => s.trainingIds.includes(id))?.id ?? "";
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_300px] gap-3">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
        {!stages.length && (
          <EmptyState icon={<Route />} title="Add the functional heads of this pathway" className="card-b shrink-0 py-10"
            action={!locked ? <Button variant="primary" size="lg" onClick={addStage}><Plus /> Add functional head</Button> : undefined} />
        )}
        {groups.map((g) => {
          // Inside a functional head, trainings show in the head's own order (changed with the arrows on each row).
          const rows = items.filter((i) => stageOf(i.trainingId) === g.id).sort((a, b) => (g.stage ? g.stage.trainingIds.indexOf(a.trainingId) - g.stage.trainingIds.indexOf(b.trainingId) : 0));
          if (!g.stage && !rows.length) return null;
          const isOpen = (open === undefined ? groups[0]?.id : open) === g.id;
          const line = HEAD_LINE[g.name]?.[0] ?? `${rows.length} ${rows.length === 1 ? "training" : "trainings"}${g.stage?.inOrder ? ", in order" : ""}`;
          return (
            <section key={g.id || "none"} className="card-b shrink-0 overflow-hidden">
              <div className="flex items-center gap-3 px-4 pt-4 pb-2">
                <span className="num grid size-9 shrink-0 place-items-center rounded-full text-[0.875em] font-bold text-white" style={{ background: g.color }}>{g.n}</span>
                {/* Edit = rename in place. Order and delete sit right on the head. */}
                {g.stage && editStage === g.id
                  ? <Input autoFocus aria-label="Functional head name" defaultValue={g.name} className="min-w-0 flex-1 font-display text-[1.125em]"
                      onBlur={(e) => { const v = e.target.value.trim(); if (v) setStages((l) => l.map((x) => (x.id === g.id ? { ...x, name: v } : x))); setEditStage(null); }}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditStage(null); }} />
                  : <>
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : g.id)} className="min-w-0 flex-1 text-left">
                      <span className="flex items-center gap-2 font-display text-[1.125em]"><span className="truncate">{g.name}</span><ChevronDown className={cn("size-5 shrink-0 text-fg-3 transition-transform", !isOpen && "-rotate-90")} /></span>
                      <span className="block truncate text-fg-3">{line}</span>
                    </button>
                    {HEAD_LINE[g.name] && <Help>{HEAD_LINE[g.name][1]}</Help>}
                  </>}
                <span className="num text-[1.25em] text-fg-3">{rows.length}</span>
                {/* Heads always run one after another; inside a head the trainings run in order or in any order. */}
                {isOpen && g.stage && rows.length > 1 && <Segmented size="sm" disabled={locked} value={g.stage.inOrder ? "order" : "any"}
                  onChange={(v) => setStages((l) => l.map((x) => (x.id === g.id ? { ...x, inOrder: v === "order" || undefined } : x)))}
                  options={[{ value: "order", label: "In order" }, { value: "any", label: "Any order" }]} />}
                {isOpen && g.stage && !locked && <>
                  <Button size="icon-sm" variant="ghost" aria-label={`Rename ${g.name}`} title="Rename" onClick={() => setEditStage(g.id)}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Move ${g.name} up`} title="Move up" disabled={g.k === 0} onClick={() => moveStage(g.k, -1)}><ArrowUp /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Move ${g.name} down`} title="Move down" disabled={g.k === stages.length - 1} onClick={() => moveStage(g.k, 1)}><ArrowDown /></Button>
                  <HoldButton size="icon-sm" variant="ghost" label={`Delete ${g.name}`} onDone={() => setStages((l) => l.filter((x) => x.id !== g.id))}><Trash2 /></HoldButton>
                  <Button size="sm" onClick={() => setAdding(g.id)}><Plus /> Add training</Button>
                </>}
              </div>
              {isOpen && <ul className="flex flex-col gap-1 px-2 pb-3">
                {rows.map((i, ri) => { const l = i.lane; return (
                  <li key={i.trainingId} className="flex flex-wrap items-center gap-3 rounded-[16px] px-2 py-2 hover:bg-subtle" style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                    <FormatTile format={i.training.format} size={36} className="ml-2" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="truncate font-bold">{i.training.name}</span>{i.pending && <Badge tone="ok"><Plus />New · goes with this pathway</Badge>}</span>
                      <span className="mt-0.5 flex flex-wrap gap-1.5 text-[0.875em]">
                        <Badge>{minDaysOf(i.training) > 1 ? `${minDaysOf(i.training)} days` : fmtHours(i.hours)}</Badge>
                        {i.training.subtopics.length > 0 && <Badge>{i.training.subtopics.length} sub-topics</Badge>}
                        {i.training.stations.length > 0 && <Badge tone="d">{i.training.stations.length} stations</Badge>}
                      </span>
                    </span>
                    <span role="radiogroup" aria-label={`Requirement for ${i.training.name}`} className="flex items-center gap-1 rounded-full bg-subtle p-1">
                      {REQS.map((r) => (
                        <button key={r} type="button" role="radio" aria-checked={i.req === r} disabled={locked || l === "A"} onClick={() => setItem(i.trainingId, { req: r })} title={REQ_LABEL[r]}
                          className={cn("flex h-8 items-center gap-1.5 rounded-full px-2.5 font-bold text-fg-3 enabled:hover:text-fg disabled:cursor-default", i.req === r && "bg-surface text-fg shadow-card")}>
                          <ReqMark req={r} size={16} color={i.req === r ? "var(--primary)" : "var(--line-strong)"} />{i.req === r && <span className="text-[0.875em]">{REQ_LABEL[r]}</span>}
                        </button>
                      ))}
                    </span>
                    {!locked && g.stage && <span className="flex">
                      <Button size="icon-sm" variant="ghost" aria-label={`Move ${i.training.name} up`} title="Move up" disabled={ri === 0} onClick={() => moveTraining(g.id, i.trainingId, rows[ri - 1].trainingId)}><ArrowUp /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label={`Move ${i.training.name} down`} title="Move down" disabled={ri === rows.length - 1} onClick={() => moveTraining(g.id, i.trainingId, rows[ri + 1].trainingId)}><ArrowDown /></Button>
                    </span>}
                    {!locked && l !== "A" && <HoldButton size="icon-sm" variant="ghost" label={`Remove ${i.training.name}`} onDone={() => { setTrainingCategory(i.trainingId, doc.scope.categoryId, false); edit((d) => removeFromPathway(d, i.trainingId)); }}><Trash2 /></HoldButton>}
                    {i.req === "Conditional" && <Input disabled={locked} value={i.condition ?? ""} onChange={(e) => setItem(i.trainingId, { condition: e.target.value })} placeholder="Only if… e.g. drives plant vehicles" className={cn("ml-[52px] basis-full", !i.condition?.trim() && "shadow-[inset_0_0_0_1.5px_var(--bad)]")} />}
                  </li>
                ); })}
                {!rows.length && <li className="px-4 py-3 text-fg-3">None yet</li>}
              </ul>}
            </section>
          );
        })}
        {stages.length > 0 && !locked && <Button variant="ghost" className="shrink-0 self-start" onClick={addStage}><Plus /> Add functional head</Button>}
      </div>
      <aside className="flex flex-col gap-3">
        <section className="card-b p-5">
          <div className="grid grid-cols-2 gap-4">
            <Stat value={items.length} label="Trainings" />
            <Stat value={must.length} label="Compulsory" tone="primary" />
            <Stat value={+items.reduce((s, i) => s + i.hours, 0).toFixed(1)} label="Hours" />
            <Stat value={stages.length} label="Functional heads" />
          </div>
        </section>
        <section className="card-b flex flex-col gap-2.5 p-5">
          <span className="flex items-center gap-2 font-bold">Functional heads<Help>A functional head is one step of the pathway. People finish one head before the next starts.</Help></span>
          {REQS.map((r) => <span key={r} className="flex items-center gap-2.5 font-bold"><ReqMark req={r} />{REQ_LABEL[r]}{r === "Conditional" && <Help>Only for people who meet the condition you type, for example: drives plant vehicles.</Help>}<span className="num ml-auto text-fg-3">{items.filter((i) => i.req === r).length}</span></span>)}
        </section>
      </aside>
      {adding && <AddFrom stageName={stages.find((s) => s.id === adding)?.name ?? ""} doc={doc} shopId={shopId} onClose={() => setAdding(null)}
        onAdd={(t) => { setTrainingCategory(t.id, doc.scope.categoryId, true); edit((d) => moveToStage(addToPathway(d, t, defaultLane(t)), t.id, adding)); }} />}
    </div>
  );
}

/** Add trainings to a functional head: only this shop's trainings, grouped by their list section.
    Trainings already in the pathway but in no functional head are listed too. */
function AddFrom({ stageName, doc, shopId, onClose, onAdd }: { stageName: string; doc: PathwayDoc; shopId: string; onClose: () => void; onAdd: (t: Training) => void }) {
  const all = useTrainings((s) => s.docs);
  const heads = useHeads(shopId);
  const Q = useApplied(""); // the search runs on Apply or Enter
  const q = Q.value;
  const [wizard, setWizard] = useState(false);
  const staged = new Set(doc.journey.stages.flatMap((s) => s.trainingIds));
  const inPath = new Set(doc.items.map((i) => i.trainingId));
  const fits = (t: Training) => `${t.name} ${t.code}`.toLowerCase().includes(q.toLowerCase());
  const mine = Object.entries(all).filter(([id, d]) => shopOf(id) === shopId && !staged.has(id) && (d.live ? !d.live.closed : !!d.draft)).map(([, d]) => (d.draft ?? d.live)!).filter(fits);
  const done = (t: Training, note?: string) => { onAdd(t); toast(note ?? `${t.name} added to ${stageName}`); };
  return (
    <Dialog open onClose={onClose} width={720} icon={<Plus />} title={`Add to ${stageName}`}>
      <div className="mb-3 flex items-center gap-2"><div className="relative flex-1"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input autoFocus value={Q.draft} onChange={(e) => Q.setDraft(e.target.value)} onKeyDown={onEnter(Q.apply)} placeholder="Search this shop's trainings" className="rounded-full pl-9" /></div><ApplyButton dirty={Q.dirty} onApply={Q.apply} /></div>
      <div className="flex max-h-[440px] min-h-[200px] flex-col gap-4 overflow-y-auto">
        {heads.map((h) => {
          const rows = mine.filter((t) => t.headId === h.id);
          if (!rows.length) return null;
          return (
            <section key={h.id} className="flex flex-col gap-1.5">
              <h3 className="t-sub flex items-center gap-2">{h.name}<span className="num text-fg-3">{rows.length}</span></h3>
              <ul className="flex flex-col gap-1.5">
                {rows.map((t) => <PickRow key={t.id} t={t} tag={inPath.has(t.id) ? "In no functional head" : all[t.id]?.live ? undefined : "New · draft"} action={<Button size="sm" variant="primary" onClick={() => done(t)}><Plus /> Add</Button>} />)}
              </ul>
            </section>
          );
        })}
        {!mine.length && <EmptyState icon={<Sparkles />} title="Nothing to add here" />}
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-[16px] bg-subtle px-4 py-3">
        <span className="flex-1 font-semibold text-fg-2">Not there? Create it. It goes to Trainings as an Add request.</span>
        <Button onClick={() => setWizard(true)}><Plus /> New training</Button>
      </div>
      {wizard && <AddTraining shopId={shopId} preset={{ categories: [doc.scope.categoryId] }} note="Needed for a pathway" onClose={() => setWizard(false)} onCreated={(id) => { const t = trainingById(id); if (t) done(t, `${t.name} created · goes for approval with this pathway`); }} />}
    </Dialog>
  );
}
const PickRow = ({ t, tag, action }: { t: Training; tag?: string; action: ReactNode }) => (
  <li className="flex items-center gap-3 rounded-[16px] bg-subtle px-3 py-2.5">
    <FormatTile format={t.format} size={36} />
    <span className="min-w-0 flex-1"><span className="block truncate font-bold">{t.name}</span><span className="block truncate text-[0.8em] text-fg-3">{fmtHours(t.hours)} · {t.subtopics.length} sub-topics{t.stations.length ? ` · ${t.stations.length} stations` : ""}</span></span>
    {tag && <Badge>{tag}</Badge>}
    {action}
  </li>
);
