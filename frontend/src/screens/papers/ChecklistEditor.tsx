import { ArrowDown, ArrowUp, ClipboardList, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import type { WisKind } from "@/data/org";
import { cn } from "@/lib/cn";
import { uid } from "@/lib/util";
import { toast, useAi } from "@/store/core";
import { stepsFromWis } from "@/store/ai";
import type { Checklist } from "@/store/content";
import { useMasters } from "@/store/masters";
import { Badge, Button, EmptyState, Input, Segmented, type Tone } from "@/ui";

const KIND_TONE: Record<WisKind, Tone> = { safety: "bad", quality: "ok", torque: "b", normal: "neutral" };
const KINDS: WisKind[] = ["safety", "torque", "quality", "normal"];

/** OJT checklist for one station, built from its WIS. The supervisor ticks each step during OJT. */
export function ChecklistEditor({ station, checklist, locked, onChange }: { station: string; checklist: Checklist | null; locked: boolean; onChange: (c: Checklist) => void }) {
  const ai = useAi();
  const st = useMasters((s) => s.stations).find((s) => s.code === station);
  if (!st) return <EmptyState title={`Station ${station} is not in the masters`} />;
  const cl = checklist;
  const outdated = !!(cl && st.wisRev > cl.wisRev);
  const setSteps = (steps: Checklist["steps"]) => cl && onChange({ ...cl, steps });
  const build = () => { onChange({ station: st.code, wisRev: st.wisRev, steps: stepsFromWis(st) }); toast(`${st.wis.length} steps taken from WIS Rev ${st.wisRev}`); };
  return (
    <fieldset disabled={locked} className="mx-auto flex max-w-[900px] flex-col gap-3 px-2 py-2">
      <div className="flex items-center gap-3">
        <span className="num grid size-12 place-items-center rounded-[16px] bg-lane-d text-white shadow-[0_3px_0_var(--lane-d-press)]">{st.code.replace("ST-", "")}</span>
        <div className="min-w-0 flex-1"><div className="font-display text-[1.25em]">{st.code} · {st.name}</div><div className="font-semibold text-fg-3">{st.line} · {st.area} · WIS Rev {st.wisRev}{cl ? ` · checklist from Rev ${cl.wisRev}` : ""}</div></div>
        {cl && !locked && <Button size="sm" onClick={() => setSteps([...cl.steps, { id: uid("cs"), title: "", keyPoint: "", check: "", kind: "normal" }])}><Plus /> Step</Button>}
      </div>
      {outdated && (
        <div className="rounded-[18px] bg-lane-d-soft p-4 text-lane-d">
          <div className="flex items-center gap-2 font-bold"><RefreshCw className="size-5" /> WIS changed: Rev {st.wisRev} is newer than this checklist (Rev {cl!.wisRev}){st.changed?.length ? ` · ${st.changed.length} steps` : ""}</div>
          {st.changed && <ul className="mt-2 flex flex-col gap-1 text-fg">{st.changed.map((i) => <li key={i} className="flex items-center gap-2"><Badge tone="d">Step {i + 1}</Badge>{st.wis[i]?.text}</li>)}</ul>}
          {!locked && <Button size="sm" variant="primary" className="mt-3" onClick={build}><RefreshCw /> Update to Rev {st.wisRev}</Button>}
        </div>
      )}
      {!cl || !cl.steps.length ? (
        <EmptyState icon={<ClipboardList />} title="No checklist yet" body={`Build it from the ${st.wis.length} WIS steps, then adjust.`}
          action={!locked && <Button variant={ai ? "ai" : "primary"} onClick={build}>{ai ? <Sparkles /> : <ClipboardList />} Build from WIS</Button>} />
      ) : (
        <ol className="flex flex-col gap-2">
          {cl.steps.map((s, i) => (
            <li key={s.id} className={cn("rounded-xl bg-surface p-3.5 shadow-card", outdated && st.changed?.includes(i) && "shadow-[0_0_0_2px_var(--lane-d)]")}>
              <div className="flex items-center gap-2">
                <span className="num grid size-8 place-items-center rounded-full bg-subtle">{i + 1}</span>
                <Input value={s.title} placeholder="Step" onChange={(e) => setSteps(cl.steps.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))} className="flex-1 font-bold" />
                <Segmented size="sm" value={s.kind} onChange={(kind) => setSteps(cl.steps.map((x) => (x.id === s.id ? { ...x, kind } : x)))} options={KINDS.map((k) => ({ value: k, label: <Badge tone={KIND_TONE[k]} className="h-5 px-1.5">{k}</Badge> }))} />
                <Button size="icon-sm" variant="ghost" aria-label="Up" disabled={i === 0} onClick={() => { const n = [...cl.steps]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setSteps(n); }}><ArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Down" disabled={i === cl.steps.length - 1} onClick={() => { const n = [...cl.steps]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setSteps(n); }}><ArrowDown /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => setSteps(cl.steps.filter((x) => x.id !== s.id))}><Trash2 /></Button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 pl-10">
                <label><span className="mb-1 block text-[0.875em] font-bold text-fg-3">Key point</span><Input value={s.keyPoint} onChange={(e) => setSteps(cl.steps.map((x) => (x.id === s.id ? { ...x, keyPoint: e.target.value } : x)))} /></label>
                <label><span className="mb-1 block text-[0.875em] font-bold text-fg-3">How it is checked</span><Input value={s.check} onChange={(e) => setSteps(cl.steps.map((x) => (x.id === s.id ? { ...x, check: e.target.value } : x)))} /></label>
              </div>
            </li>
          ))}
        </ol>
      )}
    </fieldset>
  );
}
