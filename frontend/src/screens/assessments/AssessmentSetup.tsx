import { useState } from "react";
import { Clock, FileText, Layers, ListChecks, Plus, Send, Settings2, Target, Trash2, Undo2, X } from "lucide-react";
import { Page } from "@/app/Page";
import { shopById } from "@/data/org";
import { cn } from "@/lib/cn";
import { Link, navigate } from "@/lib/router";
import { uid } from "@/lib/util";
import { issuesOf, useAssessments, defOf, type Assessment } from "@/store/assessments";
import { useMasters, useShopStations } from "@/store/masters";
import { FREQUENCIES, type Frequency } from "@/store/trainings";
import { docState, stateBadge, working } from "@/store/versioned";
import { Badge, Button, Input, Segmented, Select, Stepper, WhyOff } from "@/ui";
import { GROUP_COLORS, GROUP_INK, SplitBar } from "@/ui/b";
import { MultiSelect } from "@/ui/MultiSelect";
import { HoldButton } from "@/ui/overlay";
import { Field, Panel } from "../shared/bits";
import { QuestionBank } from "./QuestionBank";

/* A new assessment is made in guided steps: Who sits it, How marked, What is tested, Groups, Pass marks, When.
   Once it has been sent, it opens as one page that looks like a training page: Basics, Sub-topics and Question bank
   on the left, Groups and Pass marks on the right, edited in place. */
export const STEPS = ["Who sits it", "How marked", "What is tested", "Groups", "Pass marks", "When"];
export const TITLES = ["Who sits it?", "How are people marked?", "What is tested?", "How much does each group count?", "What marks are needed?", "When are the tests?"];

export type P = { a: Assessment; set: (fn: (x: Assessment) => Assessment) => void };

export default function AssessmentSetup({ id }: { id: string }) {
  const doc = useAssessments((s) => s.docs[id]);
  if (!doc) return <Page crumbs={[{ label: "Trainings", to: "/trainings" }, { label: "Not found" }]}><p className="t-meta">This assessment does not exist.</p></Page>;
  return <OnePage id={id} />;
}

/* ---------- one page (after it was sent) ---------- */
function OnePage({ id }: { id: string }) {
  const doc = useAssessments((s) => s.docs[id]);
  const { edit, publish, discard } = useAssessments.getState();
  const a = working(doc)!;
  const set = (fn: (x: Assessment) => Assessment) => edit(id, fn);
  const issues = [...(a.name.trim() ? [] : ["Give it a name"]), ...(a.categoryIds.length ? [] : ["Choose who sits it"]), ...testedIssues(a), ...issuesOf(a.name, defOf(a))];
  const inReview = !!doc.requestId;
  const badge = stateBadge(doc);
  const kind = doc.live ? "Edit" : "Add";
  return (
    <Page crumbs={[{ label: "Trainings", to: "/trainings" }, { label: a.name || "New assessment" }]} icon={<span className="grid size-11 shrink-0 place-items-center rounded-[16px] bg-primary-soft text-primary-text"><ListChecks className="size-6" /></span>}
      meta={docState(doc) !== "live" ? <Badge tone={badge.tone}>{badge.label}</Badge> : undefined}
      actions={<>
        {doc.draft && !inReview && <HoldButton variant="ghost" onDone={() => { discard(id); if (!doc.live) navigate("/trainings"); }} label={doc.live ? "Discard the draft" : "Drop this new assessment"}><Trash2 /> {doc.live ? "Discard" : "Drop"}</HoldButton>}
        {doc.draft && !inReview && <WhyOff reasons={issues.slice(0, 1)} />}
        {doc.draft && !inReview && <Button variant="primary" size="lg" disabled={issues.length > 0} onClick={() => publish(id)}><Send /> Send {kind}</Button>}
        {inReview && <Link to={`/approvals/${doc.requestId}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-info-soft px-4 font-bold text-info"><Clock className="size-4" /> In review</Link>}
      </>}>
      {doc.sentBack && <div className="mb-3 flex items-start gap-3 rounded-[18px] bg-warn-soft px-4 py-3 text-warn"><Undo2 className="mt-0.5 size-5" /><span><b>Returned by {doc.sentBack.by}</b> · {doc.sentBack.note}</span></div>}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <Panel title="Basics" tone="primary" icon={<Settings2 />}>
            <fieldset disabled={inReview} className="flex flex-col gap-5">
              <Who a={a} set={set} big />
              <Field label="How marked"><HowMarked a={a} set={set} /></Field>
              <Field label="How often"><When a={a} set={set} /></Field>
            </fieldset>
          </Panel>
          <Panel title="Sub-topics" tone="ok" icon={<ListChecks />}><fieldset disabled={inReview}><Tested a={a} set={set} /></fieldset></Panel>
          <Panel title="Question bank" tone="accent" icon={<FileText />}><QuestionBank a={a} /></Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <Panel title="Groups" tone="ai" icon={<Layers />}><fieldset disabled={inReview}><Groups a={a} set={set} /></fieldset></Panel>
          <Panel title="Pass marks" tone="primary" icon={<Target />}><fieldset disabled={inReview}><PassMarks a={a} set={set} /></fieldset></Panel>
        </div>
      </div>
    </Page>
  );
}

/** What stops "What is tested" from being finished. */
export const testedIssues = (a: Assessment): string[] => [
  !a.subtopics.length || a.subtopics.some((s) => !s.title.trim()) ? "Name every sub-topic" : "",
].filter(Boolean) as string[];

/* Who sits it: name, categories, and whether it is tied to stations (like a station-specific training). */
export function Who({ a, set, big }: P & { big?: boolean }) {
  const stations = useShopStations(shopById(a.shopId));
  const categories = useMasters((s) => s.categories);
  return (
    <div className="flex flex-col gap-5">
      <Field label="Name"><Input value={a.name} onChange={(e) => set((x) => ({ ...x, name: e.target.value }))} placeholder="Monthly skill assessment" className={big ? "h-12 text-[1.125em] font-bold" : undefined} /></Field>
      <Field label="Applies to">
        {!categories.length && <p className="text-bad">No employee categories yet. <Link to="/masters/categories" className="font-semibold underline">Add them in Masters</Link> first.</p>}
        <MultiSelect options={categories.map((c) => ({ value: c.id, label: c.name }))} value={a.categoryIds} onChange={(categoryIds) => set((x) => ({ ...x, categoryIds }))} placeholder="Pick categories" aria-label="Applies to" />
      </Field>
      <Field label="Station specific">
        <div className="flex flex-col gap-2">
          <Segmented value={a.stationSpecific ? "yes" : "no"} onChange={(v) => set((x) => ({ ...x, stationSpecific: v === "yes" || undefined, stations: v === "yes" ? x.stations ?? [] : undefined }))}
            options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} />
          {a.stationSpecific && <MultiSelect options={stations.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))} value={a.stations ?? []} onChange={(s) => set((x) => ({ ...x, stations: s }))} placeholder="Any station" aria-label="Which stations" />}
        </div>
      </Field>
    </div>
  );
}

/* How marked */
export function HowMarked({ a, set }: P) {
  return <Segmented<"marks" | "okng"> value={a.mode} onChange={(mode) => set((x) => ({ ...x, mode }))} options={[{ value: "marks", label: "Test" }, { value: "okng", label: "OK/NG" }]} />;
}

/* What is tested */
export function Tested({ a, set }: P) {
  const firstGroup = (x: Assessment) => x.groups[0]?.id;
  const addSub = () => set((x) => { const s = { id: uid("as"), title: "" }; return { ...x, subtopics: [...x.subtopics, s], groups: x.groups.map((g) => (g.id === firstGroup(x) ? { ...g, subIds: [...g.subIds, s.id] } : g)) }; });
  const delSub = (sid: string) => set((x) => ({ ...x, subtopics: x.subtopics.filter((s) => s.id !== sid), groups: x.groups.map((g) => ({ ...g, subIds: g.subIds.filter((i) => i !== sid) })), points: x.points.filter((p) => p.subId !== sid) }));
  return (
    <div className="flex flex-col gap-3">
      {a.subtopics.map((s, i) => (
        <div key={s.id} className="rounded-xl bg-subtle p-3">
          <div className="flex items-center gap-2">
            <span className="t-meta w-5 text-right">{i + 1}</span>
            <Input value={s.title} onChange={(e) => set((x) => ({ ...x, subtopics: x.subtopics.map((y) => (y.id === s.id ? { ...y, title: e.target.value } : y)) }))} placeholder="Sub-topic" aria-label={`Sub-topic ${i + 1}`} />
            {a.subtopics.length > 1 && <HoldButton variant="ghost" size="sm" label="Remove sub-topic" onDone={() => delSub(s.id)}><X /></HoldButton>}
          </div>
        </div>
      ))}
      <div><Button onClick={addSub}><Plus /> Add sub-topic</Button></div>
    </div>
  );
}

/* Groups: pick a group, then click sub-topics to put them in it. Click again to take one out. */
export function Groups({ a, set }: P) {
  const [pick, setPick] = useState<string>("");
  const sel = a.groups.find((g) => g.id === pick) ?? a.groups[0];
  const selIdx = Math.max(0, a.groups.findIndex((g) => g.id === sel?.id));
  const total = a.groups.reduce((n, g) => n + g.weight, 0);
  const even = (n: number) => Array.from({ length: n }, (_, i) => Math.floor(100 / n) + (i < 100 % n ? 1 : 0));
  const addGroup = () => {
    const g = { id: uid("g"), name: `Group ${String.fromCharCode(65 + a.groups.length)}`, weight: 0, pass: 50, subIds: [] as string[] };
    set((x) => { const w = even(x.groups.length + 1); return { ...x, groups: [...x.groups, g].map((y, i) => ({ ...y, weight: w[i] })) }; });
    setPick(g.id);
  };
  const delGroup = (gid: string) => {
    set((x) => {
      const gone = x.groups.find((g) => g.id === gid)!;
      const rest = x.groups.filter((g) => g.id !== gid);
      const w = even(rest.length);
      return { ...x, groups: rest.map((g, i) => ({ ...g, weight: w[i], subIds: i === 0 ? [...g.subIds, ...gone.subIds] : g.subIds })) };
    });
    setPick("");
  };
  const toggle = (sid: string) => set((x) => {
    const inSel = x.groups.find((g) => g.id === sel.id)?.subIds.includes(sid);
    return { ...x, groups: x.groups.map((g) => ({ ...g, subIds: g.id === sel.id && !inSel ? [...g.subIds.filter((i) => i !== sid), sid] : g.subIds.filter((i) => i !== sid) })) };
  });
  const idxOf = (sid: string) => a.groups.findIndex((g) => g.subIds.includes(sid));
  return (
    <div className="flex flex-col gap-4">
      <SplitBar height={52} parts={a.groups.map((g, i) => ({ label: g.name, pct: g.weight, color: GROUP_COLORS[i % GROUP_COLORS.length], ink: GROUP_INK[i % GROUP_INK.length] }))} />
      <div className="flex flex-wrap items-center gap-2">
        {a.groups.map((g, i) => (
          <button key={g.id} type="button" onClick={() => setPick(g.id)} aria-pressed={g.id === sel.id}
            className={cn("flex items-center gap-2 rounded-full border-2 px-3 py-1.5 font-semibold", g.id === sel.id ? "border-transparent" : "border-line bg-card text-fg")}
            style={g.id === sel.id ? { background: GROUP_COLORS[i % GROUP_COLORS.length], color: GROUP_INK[i % GROUP_INK.length] } : undefined}>
            {g.id !== sel.id && <span className="size-3 rounded-full" style={{ background: GROUP_COLORS[i % GROUP_COLORS.length] }} />}
            {g.name} · {g.weight}%
          </button>
        ))}
        <Button size="sm" onClick={addGroup}><Plus /> Add group</Button>
        <span className={cn("t-meta font-semibold", total === 100 ? "text-ok-ink" : "text-bad-ink")}>Total {total}%</span>
      </div>
      {sel && (
        <div className="flex items-center gap-2">
          <Input value={sel.name} onChange={(e) => set((x) => ({ ...x, groups: x.groups.map((y) => (y.id === sel.id ? { ...y, name: e.target.value } : y)) }))} aria-label="Group name" />
          <Stepper value={sel.weight} min={0} max={100} suffix="%" label="Weight" onChange={(weight) => set((x) => ({ ...x, groups: x.groups.map((y) => (y.id === sel.id ? { ...y, weight } : y)) }))} />
          {a.groups.length > 1 && <HoldButton variant="ghost" size="sm" label="Remove group" onDone={() => delGroup(sel.id)}><X /></HoldButton>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="t-label">Click sub-topics to put them in {sel?.name}</span>
        <div className="flex flex-wrap gap-2">
          {a.subtopics.map((s) => {
            const gi = idxOf(s.id);
            return (
              <button key={s.id} type="button" onClick={() => toggle(s.id)} aria-pressed={gi === selIdx} aria-label={s.title}
                className={cn("max-w-full rounded-xl border-2 px-3 py-2 text-left whitespace-normal break-words", gi < 0 ? "border-dashed border-line bg-card text-fg" : "border-transparent")}
                style={gi >= 0 ? { background: GROUP_COLORS[gi % GROUP_COLORS.length], color: GROUP_INK[gi % GROUP_INK.length], opacity: gi === selIdx ? 1 : 0.55 } : undefined}>
                {s.title || "Sub-topic"}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* Pass marks */
export function PassMarks({ a, set }: P) {
  return (
    <div className="flex flex-col gap-4">
      {a.groups.map((g, i) => (
        <div key={g.id} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2"><span className="size-3 rounded-full" style={{ background: GROUP_COLORS[i % GROUP_COLORS.length] }} />{g.name} must reach</span>
          <Stepper value={g.pass} min={0} max={100} suffix="%" onChange={(pass) => set((x) => ({ ...x, groups: x.groups.map((y) => (y.id === g.id ? { ...y, pass } : y)) }))} />
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 border-t border-line pt-4"><span className="t-label">Total must reach</span><Stepper value={a.overallPass} min={0} max={100} suffix="%" onChange={(overallPass) => set((x) => ({ ...x, overallPass }))} /></div>
      {a.count > 1 && (
        <div className="flex flex-col gap-1"><span className="t-label">Must pass</span>
          <Segmented<"each" | "overall" | "both"> value={a.basis} onChange={(basis) => set((x) => ({ ...x, basis }))} options={[{ value: "each", label: "Each test" }, { value: "overall", label: "Overall" }, { value: "both", label: "Both" }]} /></div>
      )}
    </div>
  );
}

/* When */
export function When({ a, set }: P) {
  return (
    <div className="flex items-center gap-3">
      <Select value={a.freq} onChange={(e) => { const freq = e.target.value as Frequency; set((x) => ({ ...x, freq, count: freq === "One time" ? 1 : Math.max(2, x.count) })); }} aria-label="How often">{FREQUENCIES.map((f) => <option key={f}>{f}</option>)}</Select>
      {a.freq !== "One time" && <Stepper value={a.count} min={2} max={60} suffix="tests" onChange={(count) => set((x) => ({ ...x, count }))} />}
    </div>
  );
}
