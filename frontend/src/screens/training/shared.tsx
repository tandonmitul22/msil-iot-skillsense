import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, Presentation, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { personById } from "@/data/org";
import { batchPaper, batchQuestions, canApprove, currentTest, finalScoreOf, openQuestions, scoreOf, testsOf, type Batch } from "@/store/evaluation";
import { useMasters } from "@/store/masters";
import { CatBadge } from "@/ui/b";
import { usePeople, type Employee } from "@/store/people";
import { isOjt, trainingById, type Material } from "@/store/trainings";
import { ServerFile, SlideThumb } from "../trainings/Material";

export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
export const dayNum = (iso: string) => new Date(iso).getDate();
export const monthShort = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { month: "short" });
export const usePeopleById = () => {
  const people = usePeople((s) => s.people);
  return useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
};
export const evaluatorName = (b: Batch) => personById(b.evaluatorId)?.name ?? "Not set";

/** What a batch needs next, in plain words, and the button that does it. */
export function batchFacts(b: Batch) {
  const t = trainingById(b.trainingId)!;
  const { paper } = batchPaper(b);
  const qs = openQuestions(b, paper);
  const submitted = isOjt(t) ? b.employeeIds.filter((e) => { const s = scoreOf(b, e); return !!s && s.pending === 0; }).length : b.employeeIds.filter((e) => b.attempts[e]?.status === "Submitted").length;
  const scores = b.employeeIds.map((e) => scoreOf(b, e));
  const toScore = scores.filter((s) => s && s.pending > 0).length;
  // Passed = the batch result (every test combined), not only the test being marked now.
  const passed = b.employeeIds.map((e) => finalScoreOf(b, e)).filter((s) => s?.pass).length;
  const pre = t.rules.testPlan === "prepost";
  const cur = currentTest(b);
  const several = testsOf(b).length > 1;
  let next = "", action = "Open";
  switch (b.status) {
    case "Planned": next = pre ? "Open the pre-test, then teach" : "Teach, then tick the topics delivered"; action = "Start teaching"; break;
    case "Pre-test open": next = `${submitted} of ${b.employeeIds.length} took the pre-test`; action = "Watch pre-test"; break;
    case "Training": next = `Tick topics delivered (${b.delivered.length} of ${t.subtopics.length}), then open ${several && cur ? cur.name : "the test"}`; action = "Teach"; break;
    case "Test open": next = `${several && cur ? `${cur.name}: ` : ""}${submitted} of ${b.employeeIds.length} submitted`; action = "Watch test"; break;
    case "Scoring": next = toScore ? `${toScore} written answer sheets to score` : several && cur ? `Mark ${cur.name}, then save it` : "Check results and send for approval"; action = toScore ? "Score answers" : cur && several ? "Enter marks" : "Send results"; break;
    case "Approval": next = "Results waiting for approval"; action = "See approval"; break;
    case "Done": next = `${passed} of ${b.employeeIds.length} passed`; action = "View results"; break;
  }
  const step = { Planned: 0, "Pre-test open": 1, Training: 1, "Test open": 2, Scoring: 3, Approval: 4, Done: 5, Cancelled: 0 }[b.status];
  return { t, paper, questions: qs, submitted, next, action, step, progress: b.status === "Test open" || b.status === "Pre-test open" ? submitted / Math.max(1, b.employeeIds.length) : step / 5, toScore, passed, delivered: batchQuestions(paper, b.delivered).length };
}


/** Where a batch is in its four steps. */
export const STEPS = ["Teach", "Test", "Evaluate", "Approve"] as const;
export const stepOf = (b: Batch) => ({ Planned: 0, Training: 0, "Pre-test open": 0, "Test open": 1, Scoring: 2, Approval: 3, Done: 4, Cancelled: 0 }[b.status]);
export function StepDots({ b }: { b: Batch }) {
  const n = stepOf(b);
  return (
    <span className="flex items-center gap-1" title={STEPS.map((s, i) => `${s}: ${i < n ? "done" : i === n ? "now" : "later"}`).join(" · ")}>
      {STEPS.map((s, i) => <span key={s} className={cn("h-1.5 w-6 rounded-full", i < n ? "bg-ok" : i === n && b.status !== "Planned" ? "bg-primary" : "bg-subtle shadow-[inset_0_0_0_1px_var(--line)]")} />)}
    </span>
  );
}
/** The button label for a batch's next step. */
export const nextAction = (b: Batch, roleIds: string[]) => (b.status === "Approval" ? (canApprove(b, roleIds) ? "Approve" : "Open") : batchFacts(b).action);
/** The categories of a batch's trainees, as small overlapping badges. */
export function CatDots({ ids, size = 24 }: { ids: string[]; size?: number }) {
  const cats = useMasters((s) => s.categories).filter((c) => ids.includes(c.id));
  return <span className="fan flex items-center -space-x-1.5" title={cats.map((c) => c.name).join(", ")}>{cats.map((c) => <CatBadge key={c.id} name={c.name} color={c.color} size={size} />)}</span>;
}
export const Faces = ({ ids, people }: { ids: string[]; people: Map<string, Employee> }) => (
  <span className="fan flex -space-x-2">
    {ids.slice(0, 4).map((id) => { const n = people.get(id)?.name ?? "?"; return <span key={id} title={n} className="grid size-8 place-items-center rounded-full bg-primary-soft text-[12px] font-bold text-primary-text ring-2 ring-white">{n.split(" ").map((w) => w[0]).join("").slice(0, 2)}</span>; })}
    {ids.length > 4 && <span className="grid size-8 place-items-center rounded-full bg-subtle text-[12px] font-bold text-fg-2 ring-2 ring-white">+{ids.length - 4}</span>}
  </span>
);

/** Presents the training's slides full screen: one slide filling the screen, ← / → or the buttons to move,
    Esc or ✕ to leave. Asks the browser for real full screen; the overlay covers the app either way. */
export function SlidesViewer({ open, onClose, material, title }: { open: boolean; onClose: () => void; material: Material | null; title: string }) {
  const [i, setI] = useState(0);
  const [grid, setGrid] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const slides = material?.slides ?? [];
  const s = slides[Math.min(i, Math.max(0, slides.length - 1))];
  const close = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined); onClose(); };
  useEffect(() => {
    if (!open) return;
    setI(0); setGrid(false);
    ref.current?.requestFullscreen?.().catch(() => undefined);
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { e.preventDefault(); setI((x) => Math.min(x + 1, slides.length - 1)); }
      if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
      if (e.key === "Escape") close();
    };
    const left = () => { if (!document.fullscreenElement) onClose(); }; // leaving browser full screen ends the show
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", left);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("fullscreenchange", left); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  return (
    <div ref={ref} data-theme="skillsense" className="fixed inset-0 z-(--z-fullscreen) flex flex-col bg-[#0e1630] text-white">
      <header className="flex items-center gap-3 px-6 py-3 text-white/80">
        <Presentation className="size-5" />
        <span className="font-semibold text-white">{title}</span>
        {material && <span className="text-[0.875em]">{material.file} · v{material.v}</span>}
        <span className="flex-1" />
        {slides.length > 0 && <button type="button" onClick={() => setGrid(!grid)} className="rounded-full px-3 py-1.5 font-semibold hover:bg-white/10"><LayoutGrid className="mr-1.5 inline size-4" />{grid ? "Back to slide" : "All slides"}</button>}
        <button type="button" onClick={close} aria-label="Close slides" className="grid size-10 place-items-center rounded-full hover:bg-white/10"><X className="size-6" /></button>
      </header>
      {material && !s && (material.url || material.blob) ? (
        <div className="flex min-h-0 flex-1 flex-col px-6 pb-6"><ServerFile m={material} dark /></div>
      ) : !material || !s ? (
        <div className="grid flex-1 place-items-center text-white/70">This training has no slides yet. They are uploaded on the training in Trainings.</div>
      ) : grid ? (
        <div className="grid flex-1 auto-rows-min grid-cols-5 gap-3 overflow-y-auto px-8 pb-8">{slides.map((x, k) => <button key={x.n} type="button" onClick={() => { setI(k); setGrid(false); }} className={cn("rounded-[12px]", k === i && "ring-[3px] ring-accent")}><SlideThumb s={x} /></button>)}</div>
      ) : (
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-20 pb-4">
          <div className="relative flex aspect-[16/9] max-h-full w-full max-w-[min(100%,calc((100vh/var(--zoom,1)-140px)*16/9))] flex-col overflow-hidden rounded-[20px] bg-white p-[4%] text-[#16213d] shadow-2xl">
            {s.kind === "title" ? (
              <div className="flex h-full flex-col justify-center rounded-[16px] bg-[#142c86] px-[6%] text-white"><div className="text-[3.2em] leading-tight font-extrabold">{s.title}</div><div className="mt-4 text-[1.5em] text-white/70">{s.bullets.join(" · ")}</div></div>
            ) : (
              <>
                <div className={cn("mb-4 h-2 w-24 rounded-full", s.kind === "safety" ? "bg-bad" : s.kind === "quality" ? "bg-ok" : "bg-primary")} />
                <div className="text-[2.8em] leading-tight font-extrabold">{s.title}</div>
                <ul className="mt-6 flex flex-col gap-3 text-[1.875em] text-[#4f5a74]">{s.bullets.map((b) => <li key={b}>• {b}</li>)}</ul>
              </>
            )}
          </div>
          <button type="button" disabled={i === 0} onClick={() => setI(i - 1)} aria-label="Previous slide" className="absolute left-4 grid size-14 place-items-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30"><ChevronLeft className="size-8" /></button>
          <button type="button" disabled={i >= slides.length - 1} onClick={() => setI(i + 1)} aria-label="Next slide" className="absolute right-4 grid size-14 place-items-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30"><ChevronRight className="size-8" /></button>
        </div>
      )}
      {material && s && !grid && (
        <footer className="flex items-center gap-4 px-6 pb-4 text-white/70">
          <span className="num text-white">{i + 1} / {slides.length}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15"><span className="block h-full rounded-full bg-accent" style={{ width: `${((i + 1) / slides.length) * 100}%` }} /></span>
          <span className="text-[0.875em]">← → to move · Esc to close</span>
        </footer>
      )}
    </div>
  );
}
