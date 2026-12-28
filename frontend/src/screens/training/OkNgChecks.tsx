import { useState } from "react";
import { ArrowRight, Check, ListChecks, ThumbsDown, ThumbsUp, UserX } from "lucide-react";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/util";
import { okngPoints, scoreOf, useEvaluation, type Batch } from "@/store/evaluation";
import { roleName } from "@/store/masters";
import type { Employee } from "@/store/people";
import type { Training } from "@/store/trainings";
import { Badge, Button } from "@/ui";
import { Sheet } from "@/ui/overlay";
import { HeadBar } from "@/ui/b";

/* OK/NG check: the evaluator asks or watches, then marks each point OK or NG for each trainee.
   Passed only when every point is OK. The same list is used for the pre-check (before teaching). */
export function OkNgChecks({ b, t, trainees, pre, onClosed }: { b: Batch; t: Training; trainees: Employee[]; pre: boolean; onClosed: () => void }) {
  const E = useEvaluation.getState();
  const [open, setOpen] = useState<string | null>(null);
  const pts = okngPoints(b);
  const readOnly = !["Planned", "Training", "Test open"].includes(b.status);
  const marksOf = (id: string) => (pre ? b.preChecks : b.checks)?.[id] ?? {};
  const absent = (id: string) => !pre && b.manual?.[id] === -1;
  const done = (p: Employee) => absent(p.id) || pts.every((x) => marksOf(p.id)[x.id]);
  const who = trainees.find((p) => p.id === open);
  const finish = () => {
    if (pre) { E.endPre(b.id); onClosed(); return; }
    E.update(b.id, (x) => ({ ...x, status: "Scoring", delivered: x.delivered.length ? x.delivered : t.subtopics.map((s) => s.title) }), "OK/NG check done");
    onClosed();
  };
  return (
    <section className="card-b flex flex-col gap-2 p-5">
      <HeadBar tone="accent" className="-mx-5 -mt-5 mb-1">
        <h2 className="t-section flex-1">{pre ? "Pre-check, before the training" : "OK/NG check"}</h2>
        <span className="t-meta">{plural(pts.length, "point")} · pass = every point OK · {roleName(t.evaluatorRole)}</span>
        {!readOnly && <Button variant="primary" disabled={!trainees.every(done)} onClick={finish}><Check /> {pre ? "Pre-check done, start teaching" : "Done, see results"}</Button>}
      </HeadBar>
      {trainees.map((p, i) => {
        const m = marksOf(p.id);
        const marked = pts.filter((x) => m[x.id]).length;
        const ng = pts.filter((x) => m[x.id] === "NG").length;
        const s = pre ? null : scoreOf(b, p.id);
        return (
          <div key={p.id} className={cn("flex items-center gap-3 px-1 py-2.5", i > 0 && "border-t border-line")}>
            <span className="w-52 min-w-0"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
            {absent(p.id) ? <span className="flex-1 font-semibold text-fg-3">Absent</span> : (
              <span className="flex flex-1 items-center gap-2"><span className="h-2 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-primary" style={{ width: `${pts.length ? (marked / pts.length) * 100 : 0}%` }} /></span><span className="t-meta w-28">{marked} of {plural(pts.length, "point")}</span></span>
            )}
            <span className="w-28 text-right">{s && s.pass !== null ? <Badge tone={s.pass ? "ok" : "bad"}>{s.pass ? "All OK" : `${ng} NG`}</Badge> : pre && marked === pts.length && pts.length ? <Badge tone="neutral">{pts.length - ng} of {pts.length} OK</Badge> : null}</span>
            {!pre && !readOnly && <Button size="sm" variant={absent(p.id) ? "primary" : "ghost"} onClick={() => E.setManual(b.id, p.id, absent(p.id) ? undefined : -1)}><UserX /> Absent</Button>}
            <Button size="sm" disabled={absent(p.id)} variant={!readOnly && marked < pts.length ? "primary" : "secondary"} onClick={() => setOpen(p.id)}>{readOnly ? "View" : marked ? (marked < pts.length ? "Continue" : "Change") : "Check"}</Button>
          </div>
        );
      })}
      {who && <PointSheet b={b} p={who} pre={pre} readOnly={readOnly} onClose={() => setOpen(null)} onNext={() => { const k = trainees.findIndex((x) => x.id === who.id); setOpen(trainees.slice(k + 1).find((x) => !absent(x.id))?.id ?? null); }} />}
    </section>
  );
}

function PointSheet({ b, p, pre, readOnly, onClose, onNext }: { b: Batch; p: Employee; pre: boolean; readOnly: boolean; onClose: () => void; onNext: () => void }) {
  const live = useEvaluation((s) => s.batches.find((x) => x.id === b.id)) ?? b;
  const E = useEvaluation.getState();
  const pts = okngPoints(live);
  const marks = (pre ? live.preChecks : live.checks)?.[p.id] ?? {};
  const set = (id: string, v: "OK" | "NG") => !readOnly && E.setCheck(b.id, p.id, id, v, pre);
  const done = pts.filter((x) => marks[x.id]).length;
  const ok = pts.filter((x) => marks[x.id] === "OK").length;
  return (
    <Sheet open onClose={onClose} width={760} title={p.name} subtitle={<span>{pre ? "Pre-check" : "OK/NG check"} · pass = every point OK</span>} icon={<ListChecks className="mt-1 size-6 text-fg-3" />}
      footer={<>
        <span className="mr-auto font-semibold text-fg-2">{done} of {pts.length} marked · {ok} OK</span>
        {!readOnly && <Button variant="ghost" onClick={() => pts.forEach((x) => !marks[x.id] && set(x.id, "OK"))}>Mark the rest OK</Button>}
        <Button variant="primary" onClick={onNext}>Next trainee <ArrowRight /></Button>
      </>}>
      <ol className="flex flex-col gap-2">
        {pts.map((x, i) => (
          <li key={x.id} className={cn("flex items-center gap-3 rounded-[16px] bg-subtle px-4 py-3", marks[x.id] === "OK" && "bg-ok-soft", marks[x.id] === "NG" && "bg-bad-soft")}>
            <span className="num grid size-8 shrink-0 place-items-center rounded-full bg-surface shadow-card">{i + 1}</span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{x.title}</span>{x.subtopic && x.subtopic !== x.title && <span className="t-meta">{x.subtopic}</span>}</span>
            <button type="button" disabled={readOnly} onClick={() => set(x.id, "OK")} className={cn("flex h-11 items-center gap-1.5 rounded-full px-4 font-bold shadow-[inset_0_0_0_1.5px_var(--line)] enabled:hover:bg-white", marks[x.id] === "OK" && "bg-ok text-white shadow-none enabled:hover:bg-ok")}><ThumbsUp className="size-4" />OK</button>
            <button type="button" disabled={readOnly} onClick={() => set(x.id, "NG")} className={cn("flex h-11 items-center gap-1.5 rounded-full px-4 font-bold shadow-[inset_0_0_0_1.5px_var(--line)] enabled:hover:bg-white", marks[x.id] === "NG" && "bg-bad text-white shadow-none enabled:hover:bg-bad")}><ThumbsDown className="size-4" />NG</button>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
