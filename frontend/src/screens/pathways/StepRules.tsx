import { useMemo, useState } from "react";
import { Award, CalendarClock, ChevronRight, FileText, ListChecks, Lock, Pencil, Percent, Scale, UserRound } from "lucide-react";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { usePapers, usePaperRows, STATUS_META, type PaperRow } from "@/store/papers";
import { effSubtopics, viewItems, type PathwayItem, type ViewItem } from "@/store/pathways";
import { useMasters } from "@/store/masters";
import { critLabel, methodLabel, repeatLabel, rewardNames, subCritLabel, useTrainings } from "@/store/trainings";
import { scoreRepeats, effectiveGroups } from "@/store/content";
import { Badge, Button, Segmented, Stepper, Switch } from "@/ui";
import { GROUP_COLORS, GROUP_INK, ReqMark, SplitBar, Tile } from "@/ui/b";
import { Sheet } from "@/ui/overlay";
import { Field, FormatTile, METHOD_ICON } from "../shared/bits";
import { ChainEditor, RepeatStrip, RulesForm, SubPassList } from "../shared/Rules";
import type { StepProps } from "./Builder";
import { LaneDot } from "./parts";

type Filter = "all" | "paper";

export function StepRules({ doc, locked, edit, shopId }: StepProps) {
  const tr = useTrainings((s) => s.docs);
  const cats = useMasters((s) => s.categories);
  const items = useMemo(() => viewItems(doc), [doc, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = usePaperRows(shopId).filter((r) => r.categories.includes(doc.scope.categoryId));
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const cat = cats.find((c) => c.id === doc.scope.categoryId);
  const paperOf = (id: string) => rows.filter((r) => r.item.trainingId === id);
  const shown = items.filter((i) => filter === "all" || paperOf(i.trainingId).some((r) => r.status === "missing" || r.status === "copy"));
  const weighted = items.filter((i) => i.weightage !== undefined);
  const wsum = weighted.reduce((s, i) => s + (i.weightage ?? 0), 0);
  const item = items.find((i) => i.trainingId === sel);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: `All ${items.length}` }, { value: "paper", label: "Paper missing" }]} />
        {weighted.length > 0 && (
          <div className="flex min-w-[320px] flex-1 items-center gap-3">
            <Scale className="size-5 text-fg-3" />
            <div className="flex-1"><SplitBar height={30} parts={weighted.map((i, k) => ({ label: i.training.name.split(" ")[0], pct: i.weightage ?? 0, color: GROUP_COLORS[k % GROUP_COLORS.length], ink: GROUP_INK[k % GROUP_INK.length] }))} /></div>
            <Badge tone={wsum === 100 ? "ok" : "warn"}>{wsum}%</Badge>
          </div>
        )}
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(330px,1fr))] gap-3 overflow-y-auto pr-1">
        {shown.map((i) => <RuleCard key={i.trainingId} i={i} papers={paperOf(i.trainingId)} onOpen={() => setSel(i.trainingId)} catName={cat?.name ?? ""} />)}
      </div>
      {item && <RulesPanel i={item} papers={paperOf(item.trainingId)} locked={locked} shopId={shopId} catName={cat?.name ?? ""} onClose={() => setSel(null)}
        onChange={(fn) => edit((d) => ({ ...d, items: d.items.map((x) => (x.trainingId === item.trainingId ? fn(x) : x)) }))} />}
    </div>
  );
}

const paperSummary = (rows: PaperRow[]) => {
  if (!rows.length) return null;
  const first = rows.filter((r) => r.variant === "first");
  if (first.some((r) => r.station)) { const ok = first.filter((r) => r.status === "live").length; return { label: `${ok} / ${first.length} stations`, tone: ok === first.length ? "ok" as const : "warn" as const }; }
  const r = first[0] ?? rows[0];
  return { label: STATUS_META[r.status].label, tone: r.status === "live" ? "ok" as const : STATUS_META[r.status].tone };
};

function RuleCard({ i, papers, onOpen }: { i: ViewItem; papers: PaperRow[]; onOpen: () => void; catName?: string }) {
  const M = METHOD_ICON[i.eff.method];
  const reward = rewardNames(i.eff);
  const ps = paperSummary(papers);
  const subs = effSubtopics(i, i.training);
  return (
    <button type="button" onClick={onOpen} className="card-b flex flex-col gap-3 p-4 text-left transition-shadow hover:shadow-pop">
      <div className="flex items-center gap-3">
        <FormatTile format={i.training.format} size={40} />
        <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><span className="truncate font-bold">{i.training.name}</span></span><span className="flex items-center gap-1.5 text-[0.8em] text-fg-3"><LaneDot lane={i.lane} className="size-5 text-[12px]" /><ReqMark req={i.req} size={12} />{i.req === "Mandatory" ? "Must do" : i.req === "Optional" ? "Optional" : "Only if…"}</span></span>
        <ChevronRight className="size-5 text-fg-3" />
      </div>
      <div className="flex flex-wrap gap-1.5">

        <Badge tone="ok">Pass {critLabel(i.eff.criterion)}</Badge>
        <Badge tone="primary"><M />{methodLabel(i.eff)}</Badge>
        <Badge tone="b"><CalendarClock />{repeatLabel(i.eff)}{i.eff.freq !== "One time" ? ` · ${i.eff.resultBasis === "average" ? "avg" : "each"}` : ""}</Badge>
        {reward && <Badge tone="award"><Award />{reward}</Badge>}
        {i.weightage !== undefined && <Badge tone="neutral"><Percent />{i.weightage}%</Badge>}
      </div>
      {subs.length > 0 && <div className="flex flex-wrap gap-1">{subs.map((s) => <span key={s.id} title={`${s.title}: ${subCritLabel(s.criterion, i.eff.method)}`} className="rounded-full bg-subtle px-2 py-0.5 text-[0.875em] font-semibold text-fg-2">{s.title.split(" ")[0]} {s.criterion.type === "Score" ? (i.eff.method === "OkNg" ? "OK" : `${s.criterion.score}`) : "–"}</span>)}</div>}
      <div className="flex items-center gap-2 border-t border-line pt-2.5 text-[0.875em]">
        <FileText className="size-4 text-fg-3" />
        {ps ? <Badge tone={ps.tone}>{ps.label}</Badge> : <span className="font-semibold text-fg-3">No paper needed</span>}
        {papers.find((p) => p.groups) && <span className="num text-fg-3">{papers.find((p) => p.groups)!.groups}</span>}
      </div>
    </button>
  );
}

type Tab = "pass" | "repeat" | "paper";
function RulesPanel({ i, papers, locked, shopId, onClose, onChange, catName }: { i: ViewItem; papers: PaperRow[]; locked: boolean; shopId: string; onClose: () => void; onChange: (fn: (x: PathwayItem) => PathwayItem) => void; catName: string }) {
  const [tab, setTab] = useState<Tab>("pass");
  const t = i.training;
  return (
    <Sheet open onClose={onClose} width={640} title={t.name} subtitle={<span className="flex items-center gap-2"><LaneDot lane={i.lane} className="size-6 text-[12px]" />{catName} pathway</span>} icon={<FormatTile format={t.format} size={44} />}>
      <div className="mb-4 flex items-center gap-3 rounded-[18px] bg-subtle p-3.5">
        <Lock className="size-5 shrink-0 text-fg-3" />
        <span className="flex-1 text-fg-2">Rules are set in Trainings and are the same for every category. Shown here to read.</span>
        <Button onClick={() => navigate(`/trainings/${encodeURIComponent(t.id)}`)}><Pencil /> Change in Trainings</Button>
      </div>
      <div role="tablist" className="mb-4 grid grid-cols-3 gap-2">
        <Tile on={tab === "pass"} onClick={() => setTab("pass")} icon={<ListChecks />} label="Pass rules" note={critLabel(i.eff.criterion)} />
        <Tile on={tab === "repeat"} onClick={() => setTab("repeat")} icon={<CalendarClock />} label="Repeat" note={repeatLabel(i.eff)} />
        <Tile on={tab === "paper"} onClick={() => setTab("paper")} icon={<FileText />} label="Question paper" note={paperSummary(papers)?.label ?? "Not needed"} />
      </div>
      {tab === "pass" && (
        <div className="flex flex-col gap-5">
          <RulesForm value={i.eff} disabled station={t.stations.length > 0} onChange={() => undefined} sections={["method", "pass", "reward", "more"]} subtopics={<SubPassList course={i.eff.criterion} subs={effSubtopics(i, t)} disabled onChange={() => undefined} />} />
          <Field label="Weightage · share in the pathway score">
            <div className="flex items-center gap-3">
              <Switch disabled={locked} checked={i.weightage !== undefined} onChange={(v) => onChange((x) => ({ ...x, weightage: v ? 10 : undefined }))} label="Use weightage" />
              {i.weightage !== undefined ? <Stepper disabled={locked} value={i.weightage} min={0} max={100} step={5} suffix="%" onChange={(w) => onChange((x) => ({ ...x, weightage: w }))} label="Weightage" /> : <span className="text-fg-3">Not weighted</span>}
            </div>
          </Field>
          <Field label="Evaluated and approved by"><ChainEditor evaluator={t.evaluatorRole} approvers={t.approverRoles} shopId={shopId} disabled={locked} assignees={i.assignees} onAssign={(k, pid) => onChange((x) => { const a = [...(x.assignees ?? [])]; a[k] = pid; return { ...x, assignees: a }; })} /></Field>
          <p className="flex flex-wrap items-center gap-3 text-fg-3"><span className="flex flex-1 items-center gap-2"><UserRound className="size-4" />Roles come from Workflows. Pick the person here.</span><Button size="sm" onClick={() => navigate(`/workflows/training-${encodeURIComponent(t.id)}`)}>Open workflow</Button></p>
        </div>
      )}
      {tab === "repeat" && <RepeatTab i={i} papers={papers} />}
      {tab === "paper" && (
        <div className="flex flex-col gap-2">
          {!papers.length && <p className="text-fg-3">{methodLabel(i.eff)}: no question paper needed.</p>}
          {papers.map((p) => <PaperLine key={p.key} p={p} />)}
          {papers.length > 0 && <p className="mt-2 text-[0.8em] text-fg-3">The paper owner writes the questions. Papers changed with this pathway go in the same approval.</p>}
        </div>
      )}
    </Sheet>
  );
}

function PaperLine({ p }: { p: PaperRow }) {
  const doc = usePapers((s) => s.docs[p.key]);
  const w = doc ? doc.draft ?? doc.live : null;
  return (
    <div className="rounded-[18px] bg-subtle p-3.5">
      <div className="flex items-center gap-3">
        <FileText className="size-5 text-fg-3" />
        <span className="min-w-0 flex-1"><span className="block font-bold">{p.station ? `Checklist ${p.station}` : p.variant === "refresher" ? "Refresher paper" : "First-time paper"}</span><span className="text-[0.8em] text-fg-3">{p.owner} · {p.questions} {p.station ? "steps" : "questions"}</span></span>
        <Badge tone={p.badge.tone}>{p.badge.label}</Badge>
        <Button size="sm" onClick={() => navigate(`/papers/${encodeURIComponent(p.key)}`)}>{p.status === "copy" ? "Start copy" : p.status === "missing" ? "Start" : "Open"} <ChevronRight /></Button>
      </div>
      {w && !w.checklist && w.groups.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          <SplitBar height={30} parts={w.groups.map((g, k) => ({ label: `${g.name} · ${w.questions.filter((q) => q.group === g.id).length}q`, pct: g.weight, color: GROUP_COLORS[k % GROUP_COLORS.length], ink: GROUP_INK[k % GROUP_INK.length] }))} />
          <div className="flex flex-wrap gap-1.5">{w.groups.map((g) => <Badge key={g.id}>{g.name} pass {g.pass}%</Badge>)}<Badge tone="primary">Overall {w.overallPass}%</Badge></div>
        </div>
      )}
    </div>
  );
}

/** Repeat: how often, how many times, average or each. Shows what a missed test does. */
function RepeatTab({ i, papers }: { i: ViewItem; papers: PaperRow[] }) {
  const [missed, setMissed] = useState<number[]>([3]);
  const first = papers.find((p) => p.variant === "first" && !p.station);
  const doc = usePapers((s) => (first ? s.docs[first.key] : undefined));
  const paper = doc ? doc.draft ?? doc.live : null;
  const n = i.eff.freq === "One time" ? 1 : i.eff.count;
  const gids = paper ? effectiveGroups(paper).map((g) => g.id) : ["all"];
  const runs = Array.from({ length: n }, (_, k) => (missed.includes(k) ? null : Object.fromEntries(gids.map((g, gi) => [g, 62 + ((k * 7 + gi * 11) % 30)]))));
  const res = paper ? scoreRepeats(paper, runs, i.eff.resultBasis) : null;
  return (
    <div className="flex flex-col gap-5">
      <RulesForm value={i.eff} disabled onChange={() => undefined} sections={["repeat"]} />
      {n > 1 && (
        <div className="rounded-[20px] bg-subtle p-4">
          <div className="mb-2 flex items-center gap-2 font-bold">Example · tap a test to mark it missed<span className="ml-auto text-[0.875em] font-semibold text-bad">Missed = 0</span></div>
          <RepeatStrip count={n} missed={missed} onToggle={(k) => setMissed(missed.includes(k) ? missed.filter((x) => x !== k) : [...missed, k])} scores={runs.map((r) => (r ? Object.values(r).reduce((a, b) => a + b, 0) / Object.values(r).length : 0))} />
          {res && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className={cn("num rounded-full px-3 py-1 text-[1.25em] text-white", res.pass ? "bg-ok" : "bg-bad")}>{Math.round(res.average.weighted)}%</span>
              <span className="font-bold">{res.pass ? "PASS" : "NOT YET"}</span>
              <span className="text-fg-2">· {i.eff.resultBasis === "average" ? "average of" : "each of"} {n} tests</span>
              {res.average.groups.length > 1 && res.average.groups.map((g) => <Badge key={g.id} tone={g.ok ? "ok" : "bad"}>{g.name} {Math.round(g.pct)}%</Badge>)}
            </div>
          )}
          {!paper && <p className="mt-2 text-[0.8em] text-fg-3">Open the paper to see the group pass marks applied.</p>}
        </div>
      )}
    </div>
  );
}
