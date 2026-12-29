import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleCheck, LogOut, Timer, ThumbsDown, ThumbsUp } from "lucide-react";
import { isApi } from "@/api/mode";
import { cn } from "@/lib/cn";
import { fmtClock, secondsLeft } from "@/lib/util";
import { batchPaper, openSections, testLabel, testsOf, useEvaluation, type Answer, type Attempt, type Batch } from "@/store/evaluation";
import type { Employee } from "@/store/people";
import { trainingById } from "@/store/trainings";
import { GENERAL_SECTION, qText, type TestSection } from "@/store/content";
import { LANGS, type Lang } from "@/data/org";
import { Button, Input, Segmented, Textarea } from "@/ui";

/** What the desktop test needs, whatever it belongs to: a training batch or an assessment test. */
export type DeskRunner = {
  title: string;
  trainees: Employee[];
  sectionsFor: (empId: string) => TestSection[];
  attempts: Record<string, Attempt> | undefined;
  answer: (empId: string, qid: string, a: Answer) => void;
  /** Called when a person starts (only when there is a time limit): stores the start time. */
  start: (empId: string) => void;
  submit: (empId: string) => void;
  /** Time limit in minutes, per person, from their first question. */
  limitMin?: number;
  backLabel: string;
  onExit: () => void;
};

/** The test on the evaluator's desktop: trainees come one by one, enter their ID, answer one question per screen. */
export function DeskRunnerView({ r }: { r: DeskRunner }) {
  const { trainees, attempts, limitMin } = r;
  const [who, setWho] = useState<Employee | null>(null);
  // The trainee reads the questions in the language they pick (the writer's translation, else as written).
  const [lang, setLang] = useState<Lang>("Hinglish");
  // Each trainee gets their own questions (random from the bank when the paper draws), one section per sub-topic.
  const sections = who ? r.sectionsFor(who.id) : [];
  const qs = sections.flatMap((s) => s.questions);
  const [id, setId] = useState("");
  const [i, setI] = useState(0);
  const [done, setDone] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const left = trainees.filter((p) => attempts?.[p.id]?.status !== "Submitted");
  const a = who ? attempts?.[who.id]?.answers ?? {} : {};
  const q = qs[i];
  const pick = (p: Employee) => { setWho(p); setI(0); setDone(false); if (limitMin) r.start(p.id); };
  const finish = (empId: string) => { r.submit(empId); setWho(null); setId(""); setDone(true); };
  const set = (ans: Answer) => who && r.answer(who.id, q.id, ans);
  const find = () => { const p = trainees.find((x) => x.empId.toLowerCase() === id.trim().toLowerCase()); if (p) pick(p); };
  // The clock: runs per person from the stored start time. At zero the answers so far are submitted.
  const secs = who && attempts?.[who.id]?.status !== "Submitted" ? secondsLeft(attempts?.[who.id]?.startedAt, limitMin, nowMs) : null;
  useEffect(() => { if (!limitMin || !who) return; const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t); }, [limitMin, who]);
  useEffect(() => { if (who && secs === 0) finish(who.id); }, [secs, who]); // eslint-disable-line react-hooks/exhaustive-deps
  // Which section the current question is in. A paper with no sub-topics is one plain list (no section names).
  const si = sections.findIndex((s) => s.questions.some((x) => x.id === q?.id));
  const sec = sections[si];
  const inSec = sec ? sec.questions.findIndex((x) => x.id === q?.id) : -1;
  const showSections = !(sections.length === 1 && sections[0].title === GENERAL_SECTION);

  return (
    <div className="fixed inset-0 z-(--z-modal) flex flex-col bg-[var(--bg)]" data-theme="skillsense">
      <header className="flex items-center gap-3 border-b border-line bg-surface px-6 py-3">
        <span className="t-sub flex-1">{r.title}</span>
        {secs !== null && <span className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-bold [&_svg]:size-4", secs <= 60 ? "bg-bad-soft text-bad-ink" : "bg-primary-soft text-primary")}><Timer />{fmtClock(secs)}</span>}
        <span className="t-meta">{trainees.length - left.length} of {trainees.length} done</span>
        <Button variant="ghost" onClick={r.onExit}><LogOut /> {r.backLabel}</Button>
      </header>
      <main className="mx-auto flex w-full max-w-[760px] flex-1 flex-col justify-center gap-5 p-6 text-[1.125em]">
        {!who && !done && (
          <div className="card-b flex flex-col gap-4 p-8">
            <h1 className="t-page">Enter your employee ID</h1>
            {limitMin ? <p className="text-fg-2">You have {limitMin} minutes. The clock starts when you open your first question.</p> : null}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
              <Input autoFocus value={id} onChange={(e) => setId(e.target.value)} placeholder="e.g. EMP-4101" className="h-14 text-[1.25em]" />
              <Button type="submit" variant="primary" size="lg" disabled={!id.trim()}>Next <ArrowRight /></Button>
            </form>
            {id.trim() && !trainees.some((x) => x.empId.toLowerCase() === id.trim().toLowerCase()) && <p className="text-bad">This ID is not in the list. Ask the trainer.</p>}
            {!isApi() && (
              <div className="flex flex-col gap-1.5">
                <span className="t-label">Or tap your name (prototype)</span>
                <div className="flex flex-wrap gap-2">{left.map((p) => <Button key={p.id} onClick={() => pick(p)}>{p.name}</Button>)}</div>
              </div>
            )}
          </div>
        )}
        {who && q && (
          <div className="card-b flex flex-col gap-5 p-8">
            <div className="flex items-center gap-3"><span className="t-label flex-1">{who.name}{showSections ? "" : ` · question ${i + 1} of ${qs.length}`}</span>
              <Segmented size="sm" value={lang} onChange={setLang} options={LANGS.map((l) => ({ value: l, label: l }))} />
              <span className="h-2 w-40 overflow-hidden rounded-full bg-subtle"><span className="block h-full bg-primary" style={{ width: `${((i + 1) / qs.length) * 100}%` }} /></span></div>
            {showSections && sec && (
              <div className="flex flex-col gap-3 border-b border-line pb-4">
                {/* All sections of the paper: done ones ticked, the current one filled. */}
                {sections.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {sections.map((s, k) => (
                      <span key={s.title} className={cn("flex items-center gap-1 rounded-full px-3 py-1 text-[0.875em] font-bold [&_svg]:size-4", k === si ? "bg-primary text-white" : k < si ? "bg-ok-soft text-ok-ink" : "text-fg-3 shadow-[inset_0_0_0_1.5px_var(--line)]")}>
                        {k < si && <Check />}{s.title}
                      </span>
                    ))}
                  </div>
                )}
                <div>
                  <span className="t-label block">Section {si + 1} of {sections.length} · question {inSec + 1} of {sec.questions.length}</span>
                  <h1 className="t-page">{sec.title}</h1>
                </div>
              </div>
            )}
            <h2 className="t-section">{qText(q, lang)}</h2>
            {q.image && <img src={q.image} alt="" className="max-h-56 self-start rounded-[14px]" />}
            {(q.type === "single" || q.type === "multi") && (
              <div className="grid grid-cols-1 gap-2">
                {q.options.map((o, k) => { const on = a[q.id]?.choice?.includes(k); return (
                  <button key={k} type="button" onClick={() => set({ choice: q.type === "multi" ? (on ? (a[q.id]?.choice ?? []).filter((x) => x !== k) : [...(a[q.id]?.choice ?? []), k]) : [k] })} className={cn("flex items-center gap-3 rounded-[16px] px-4 py-4 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", on && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
                    <span className={cn("grid size-8 place-items-center rounded-full font-bold shadow-[inset_0_0_0_2px_var(--line-strong)]", on && "bg-primary text-white shadow-none")}>{String.fromCharCode(65 + k)}</span>{o}
                  </button>
                ); })}
              </div>
            )}
            {q.type === "okng" && (
              <div className="grid grid-cols-2 gap-3">
                {(["OK", "NG"] as const).map((v) => <button key={v} type="button" onClick={() => set({ okng: v })} className={cn("flex h-28 flex-col items-center justify-center gap-2 rounded-[20px] text-[1.25em] font-extrabold shadow-[inset_0_0_0_1.5px_var(--line)]", a[q.id]?.okng === v && (v === "OK" ? "bg-ok text-white shadow-none" : "bg-bad text-white shadow-none"))}>{v === "OK" ? <ThumbsUp className="size-8" /> : <ThumbsDown className="size-8" />}{v}</button>)}
              </div>
            )}
            {q.type === "subjective" && <Textarea value={a[q.id]?.text ?? ""} onChange={(e) => set({ text: e.target.value })} placeholder="Write your answer here" className="min-h-32" />}
            <div className="flex items-center gap-2">
              <Button disabled={i === 0} onClick={() => setI(i - 1)}><ArrowLeft /> Back</Button>
              <span className="flex-1" />
              {i < qs.length - 1 ? <Button variant="primary" size="lg" onClick={() => setI(i + 1)}>Next <ArrowRight /></Button> : <Button variant="primary" size="lg" onClick={() => finish(who.id)}><Check /> Submit</Button>}
            </div>
          </div>
        )}
        {done && (
          <div className="card-b flex flex-col items-center gap-4 p-10 text-center">
            <CircleCheck className="size-16 text-ok" />
            <h1 className="t-page">Done. Thank you</h1>
            <p className="text-fg-2">Hand the screen to the next person.</p>
            {left.length ? <Button variant="primary" size="lg" onClick={() => setDone(false)}>Next person <ArrowRight /></Button> : <Button variant="primary" size="lg" onClick={r.onExit}>Everyone is done · {r.backLabel.toLowerCase()}</Button>}
          </div>
        )}
      </main>
    </div>
  );
}

/** The training batch's desktop test. */
export function DeskTest({ b, trainees, onExit, backLabel }: { b: Batch; trainees: Employee[]; onExit: () => void; backLabel?: string }) {
  const live = useEvaluation((s) => s.batches.find((x) => x.id === b.id)) ?? b;
  const t = trainingById(b.trainingId)!;
  const E = useEvaluation.getState();
  const pre = live.status === "Pre-test open";
  const paper = batchPaper(live).paper;
  return (
    <DeskRunnerView r={{
      title: `${t.name}${pre ? " · pre-test" : testsOf(live).length > 1 ? ` · ${testLabel(live)}` : t.rules.testPlan === "prepost" ? " · post-test" : ""}`,
      trainees, attempts: live.attempts, limitMin: live.limit?.min, backLabel: backLabel ?? "Back to the batch", onExit,
      sectionsFor: (empId) => openSections(live, paper, empId),
      answer: (empId, qid, a) => E.answer(b.id, empId, qid, a),
      start: (empId) => E.update(b.id, (x) => (x.attempts[empId]?.startedAt ? x : { ...x, attempts: { ...x.attempts, [empId]: { ...x.attempts[empId], answers: x.attempts[empId]?.answers ?? {}, status: x.attempts[empId]?.status ?? "Answering", startedAt: new Date().toISOString() } } })),
      submit: (empId) => E.submit(b.id, empId),
    }} />
  );
}
