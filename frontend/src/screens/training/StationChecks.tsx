import { useState } from "react";
import { ArrowRight, Check, ClipboardList, Play, ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/util";
import { checkableStations, scoreOf, stationChecklist, stationFor, useEvaluation, type Batch } from "@/store/evaluation";
import { useMasters } from "@/store/masters";
import type { Employee } from "@/store/people";
import type { Training } from "@/store/trainings";
import { Badge, Button, Select, Textarea } from "@/ui";
import { Sheet } from "@/ui/overlay";
import { HeadBar } from "@/ui/b";

/* OJT is judged at the station: the supervisor watches the trainee work and marks each step of that
   station's checklist (made from its WIS) OK or not OK. Passed only when every step is OK. */

export function StationChecks({ b, t, trainees, onClosed, pre = false }: { b: Batch; t: Training; trainees: Employee[]; onClosed: () => void; pre?: boolean }) {
  const E = useEvaluation.getState();
  const stations = useMasters((s) => s.stations);
  const [open, setOpen] = useState<string | null>(null);
  const usable = checkableStations(b);
  const name = (code: string) => stations.find((s) => s.code === code)?.name ?? "";
  if (!pre && (b.status === "Planned" || b.status === "Training")) {
    return (
      <section className="card-b flex flex-col gap-3 p-5">
        <HeadBar tone="lane-d" className="-mx-5 -mt-5"><h2 className="t-section">Check at the station</h2></HeadBar>
        <p className="text-fg-2">Each trainee works at a station while you watch. You mark every step of that station's checklist OK or not OK.</p>
        <div className="flex flex-wrap gap-1.5">{t.stations.map((s) => <Badge key={s} tone={usable.includes(s) ? "d" : "neutral"}><ClipboardList />{s} {name(s)}{usable.includes(s) ? "" : " · no checklist yet"}</Badge>)}</div>
        {!usable.length && <div className="flex items-center gap-2 rounded-[14px] bg-warn-soft px-3 py-2 text-warn"><TriangleAlert className="size-4" />No station has a live checklist for this category yet. Checklists are written in Papers.</div>}
        <div className="flex justify-end"><Button variant="primary" size="lg" disabled={!usable.length} onClick={() => E.update(b.id, (x) => ({ ...x, status: "Test open" }), "Station checks started")}><Play /> Start station checks</Button></div>
      </section>
    );
  }
  const readOnly = pre ? b.status !== "Planned" : b.status !== "Test open";
  const who = trainees.find((p) => p.id === open);
  return (
    <section className="card-b flex flex-col gap-2 p-5">
      <HeadBar tone="lane-d" className="-mx-5 -mt-5 mb-1"><h2 className="t-section flex-1">{pre ? "Pre-check at the station" : "Station checks"}</h2>{!readOnly && <Button variant="primary" onClick={() => { if (pre) E.endPre(b.id); else E.update(b.id, (x) => ({ ...x, status: "Scoring" }), "Station checks closed"); onClosed(); }}><Check /> {pre ? "Pre-check done, start teaching" : "Done, see results"}</Button>}</HeadBar>
      {!usable.length && <div className="flex items-center gap-2 rounded-[14px] bg-warn-soft px-3 py-2 text-warn"><TriangleAlert className="size-4" />No station has a live checklist yet. Checklists are written in Papers.</div>}
      {trainees.map((p, i) => {
        const st = stationFor(b, p.id);
        const c = st ? stationChecklist(b, st) : null;
        const total = c?.checklist?.steps.length ?? 0;
        const marked = Object.keys((pre ? b.preChecks : b.checks)?.[p.id] ?? {}).filter((k) => c?.checklist?.steps.some((s) => s.id === k)).length;
        const s = scoreOf(b, p.id, pre);
        return (
          <div key={p.id} className={cn("flex items-center gap-3 px-1 py-2.5", i > 0 && "border-t border-line")}>
            <span className="w-48 min-w-0"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
            <Select className="w-64" disabled={readOnly || marked > 0} value={st ?? ""} onChange={(e) => E.update(b.id, (x) => ({ ...x, stationOf: { ...(x.stationOf ?? {}), [p.id]: e.target.value } }))} aria-label={`Station for ${p.name}`}>
              {t.stations.map((code) => <option key={code} value={code} disabled={!usable.includes(code)}>{code} {name(code)}{usable.includes(code) ? "" : " (no checklist)"}</option>)}
            </Select>
            <span className="flex flex-1 items-center gap-2"><span className="h-2 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-primary" style={{ width: `${total ? (marked / total) * 100 : 0}%` }} /></span><span className="t-meta w-24">{marked} of {plural(total, "step")}</span></span>
            <span className="w-24 text-right">{s && pre ? <Badge tone="neutral">{s.pct}% OK</Badge> : s && s.pass !== null ? <Badge tone={s.pass ? "ok" : "bad"}>{s.pass ? "All OK" : "Not yet"} {s.pct}%</Badge> : null}</span>
            <Button size="sm" variant={!readOnly && marked < total ? "primary" : "secondary"} onClick={() => setOpen(p.id)}>{readOnly ? "View" : marked ? (marked < total ? "Continue" : "Change") : "Check"}</Button>
          </div>
        );
      })}
      {who && <CheckSheet b={b} p={who} pre={pre} readOnly={readOnly} onClose={() => setOpen(null)} onNext={() => { const k = trainees.findIndex((x) => x.id === who.id); setOpen(trainees[k + 1]?.id ?? null); }} />}
    </section>
  );
}

function CheckSheet({ b, p, readOnly, onClose, onNext, pre }: { b: Batch; p: Employee; readOnly: boolean; onClose: () => void; onNext: () => void; pre: boolean }) {
  const live = useEvaluation((s) => s.batches.find((x) => x.id === b.id)) ?? b;
  const stations = useMasters((s) => s.stations);
  const E = useEvaluation.getState();
  const code = stationFor(live, p.id)!;
  const station = stations.find((s) => s.code === code);
  const { checklist } = stationChecklist(live, code);
  const marks = (pre ? live.preChecks : live.checks)?.[p.id] ?? {};
  const steps = checklist?.steps ?? [];
  const set = (stepId: string, v: "OK" | "NG") => { if (readOnly) return; E.update(b.id, (x) => ({ ...x, stationOf: { ...(x.stationOf ?? {}), [p.id]: code } })); E.setCheck(b.id, p.id, stepId, v, pre); };
  const done = steps.filter((s) => marks[s.id]).length;
  const ok = steps.filter((s) => marks[s.id] === "OK").length;
  const outdated = !!checklist && !!station && checklist.wisRev < station.wisRev;
  return (
    <Sheet open onClose={onClose} width={760} title={p.name} subtitle={<span>{code} {station?.name} · checklist from WIS Rev {checklist?.wisRev} · {pre ? "pre-check" : "pass = every step OK"}</span>} icon={<ClipboardList className="mt-1 size-6 text-fg-3" />}
      footer={<>
        <span className="mr-auto font-semibold text-fg-2">{done} of {steps.length} marked · {ok} OK</span>
        {!readOnly && <Button variant="ghost" onClick={() => steps.forEach((s) => !marks[s.id] && set(s.id, "OK"))}>Mark the rest OK</Button>}
        <Button variant="primary" onClick={onNext}>Next trainee <ArrowRight /></Button>
      </>}>
      {outdated && <div className="mb-3 flex items-center gap-2 rounded-[14px] bg-lane-d-soft px-3 py-2 text-lane-d"><TriangleAlert className="size-4" />The station's WIS is now Rev {station!.wisRev}. This checklist still follows Rev {checklist!.wisRev}; ask the paper owner to update it.</div>}
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={s.id} className={cn("flex items-center gap-3 rounded-[16px] bg-subtle px-4 py-3", marks[s.id] === "OK" && "bg-ok-soft", marks[s.id] === "NG" && "bg-bad-soft")}>
            <span className="num grid size-8 shrink-0 place-items-center rounded-full bg-surface shadow-card">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2"><span className="font-semibold">{s.title}</span>{s.kind === "safety" && <Badge tone="bad">Safety</Badge>}{s.kind === "torque" && <Badge tone="primary">Torque</Badge>}{s.kind === "quality" && <Badge tone="ok">Quality</Badge>}</span>
              <span className="t-meta block">{s.keyPoint} · {s.check}</span>
            </span>
            <button type="button" disabled={readOnly} onClick={() => set(s.id, "OK")} className={cn("flex h-11 items-center gap-1.5 rounded-full px-4 font-bold shadow-[inset_0_0_0_1.5px_var(--line)] enabled:hover:bg-white", marks[s.id] === "OK" && "bg-ok text-white shadow-none enabled:hover:bg-ok")}><ThumbsUp className="size-4" />OK</button>
            <button type="button" disabled={readOnly} onClick={() => set(s.id, "NG")} className={cn("flex h-11 items-center gap-1.5 rounded-full px-4 font-bold shadow-[inset_0_0_0_1.5px_var(--line)] enabled:hover:bg-white", marks[s.id] === "NG" && "bg-bad text-white shadow-none enabled:hover:bg-bad")}><ThumbsDown className="size-4" />Not OK</button>
          </li>
        ))}
      </ol>
      <div className="mt-3">
        <span className="t-label mb-1.5 block">Note (optional)</span>
        <Textarea disabled={readOnly} value={live.checkNotes?.[p.id] ?? ""} onChange={(e) => E.update(b.id, (x) => ({ ...x, checkNotes: { ...(x.checkNotes ?? {}), [p.id]: e.target.value } }))} placeholder="e.g. Needs another day on the torque sequence" />
      </div>
    </Sheet>
  );
}
