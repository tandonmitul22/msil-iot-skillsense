import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CircleCheck, FileText, Loader2, Pencil, Plus, Sparkles, Upload, X } from "lucide-react";
import { LANGS, type Lang } from "@/data/org";
import { cn } from "@/lib/cn";
import { uid } from "@/lib/util";
import { toast } from "@/store/core";
import { generateQuestions, missingSubtopics, translate, type QType, type Suggestion } from "@/store/ai";
import { blankQuestion, type PaperDoc, type Question } from "@/store/content";
import { can } from "@/store/masters";
import { useTrainings, type Training } from "@/store/trainings";
import { Badge, Button, Checkbox, Select, Stepper, Textarea } from "@/ui";
import { SlideThumb } from "../trainings/Material";
import { TYPE_META } from "./QuestionEditor";
import { useFocusTrap } from "@/ui/overlay";

type Phase = "setup" | "working" | "review";
const STAGES = (n: number, lang: Lang) => [`Reading ${n} slides`, "Finding key and safety points", `Writing in ${lang}`, "Mapping sub-topics and skills"];
const textIn = (s: Suggestion, lang: Lang) => (lang === "English" ? s.en : lang === "Hinglish" ? s.hi : translate(s.en, lang));

/** AI: questions written from the training's PPT. Nothing is added until accepted. */
export function GenerateDialog({ training, paper, onClose, onGoMaterial, onAccept }: { training: Training; paper: PaperDoc; onClose: () => void; onGoMaterial: () => void; onAccept: (q: Question[]) => void }) {
  const slides = training.material?.slides ?? [];
  const [phase, setPhase] = useState<Phase>("setup");
  const [picked, setPicked] = useState<number[]>(slides.filter((s) => s.kind !== "title").map((s) => s.n));
  const [count, setCount] = useState(8);
  const [mix, setMix] = useState<QType[]>(["single", "okng", "subjective"]);
  const [lang, setLang] = useState<Lang>(paper.settings.outLang);
  const [stage, setStage] = useState(0);
  const [list, setList] = useState<Suggestion[]>([]);
  const [status, setStatus] = useState<Record<string, "added" | "dismissed">>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [addedSubs, setAddedSubs] = useState<string[]>([]);
  const subtopics = training.subtopics.map((s) => s.title);
  const existing = useMemo(() => paper.questions.flatMap((q) => [q.text, q.opText]), [paper]);
  const missing = useMemo(() => missingSubtopics(slides.filter((s) => picked.includes(s.n)), training).filter((m) => !addedSubs.includes(m)), [slides, picked, training, addedSubs]);
  const canEditTraining = can("trainings") && !training.locked;
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  const run = () => {
    setPhase("working"); setStage(0);
    const res = generateQuestions(slides.filter((s) => picked.includes(s.n)), { count, mix, subtopics, existing });
    STAGES(picked.length, lang).forEach((_, k) => setTimeout(() => setStage(k + 1), 500 * (k + 1)));
    setTimeout(() => { setList(res); setStatus({}); setPhase("review"); }, 500 * 4 + 250);
  };
  const toQuestion = (s: Suggestion): Question => ({
    ...blankQuestion(s.type, lang, s.subtopic, paper.groups[0]?.id), text: textIn(s, lang), opText: textIn(s, lang), options: [...s.options], correct: [...s.correct], okng: s.okng ?? "OK", key: s.key,
    voice: s.type === "subjective", marks: s.marks, skill: s.skill, ai: { slide: s.slide, slideTitle: s.slideTitle }, id: uid("q"),
  });
  const accept = (ids: string[]) => {
    const take = list.filter((s) => ids.includes(s.id));
    if (!take.length) return;
    onAccept(take.map(toQuestion));
    setStatus((st) => ({ ...st, ...Object.fromEntries(ids.map((i) => [i, "added" as const])) }));
  };
  const pending = list.filter((s) => !status[s.id]);
  const added = list.filter((s) => status[s.id] === "added").length;
  const trap = useFocusTrap(true);
  return createPortal(
    <div className="fixed inset-0 z-(--z-modal) grid place-items-center bg-(--scrim)/30 p-6 backdrop-blur-[3px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Questions from the PPT" {...trap} className="flex h-[min(780px,calc(100vh/var(--zoom,1)-48px))] w-[min(1060px,100%)] flex-col overflow-hidden rounded-xl bg-surface shadow-pop outline-none animate-[pop_.14s_ease-out]">
        <div className="flex items-center gap-3 px-6 pt-5 pb-3">
          <span className="grid size-11 place-items-center rounded-[14px] bg-ai-soft text-ai"><Sparkles className="size-6" /></span>
          <div className="min-w-0 flex-1"><h2 className="t-section">Questions from the PPT</h2><p className="truncate text-fg-3">{training.name}{training.material ? ` · ${training.material.file} · slides v${training.material.v}` : ""}</p></div>
          <div className="flex items-center gap-2">{(["setup", "working", "review"] as Phase[]).map((p, k) => <Badge key={p} tone={phase === p ? "ai" : "neutral"}>{k + 1} · {["Slides", "Write", "Review"][k]}</Badge>)}</div>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
        {!slides.length ? (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div className="flex max-w-[420px] flex-col items-center gap-2">
              <span className="grid size-16 place-items-center rounded-[22px] bg-subtle text-fg-3"><Upload className="size-8" /></span>
              <div className="font-display text-[1.25em]">Upload the PPT first</div>
              <p className="text-fg-2">The PPT is part of the training. Each question cites the slide it came from.</p>
              <Button variant="primary" className="mt-2" onClick={onGoMaterial}><Upload /> Open the training</Button>
            </div>
          </div>
        ) : phase === "setup" ? (
          <>
            <div className="flex min-h-0 flex-1 border-t border-line">
              <div className="min-w-0 flex-1 overflow-y-auto p-5">
                <div className="mb-3 flex items-center gap-3"><span className="font-bold">Slides</span><span className="num text-fg-3">{picked.length} / {slides.length}</span><Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPicked(picked.length === slides.length ? [] : slides.map((s) => s.n))}>{picked.length === slides.length ? "Clear" : "All"}</Button></div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
                  {slides.map((s) => { const on = picked.includes(s.n); return (
                    <button key={s.n} type="button" onClick={() => setPicked(on ? picked.filter((x) => x !== s.n) : [...picked, s.n].sort((a, b) => a - b))} className="relative text-left">
                      <SlideThumb s={s} selected={on} className={cn(!on && "opacity-50")} />
                      <span className={cn("absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-[6px]", on ? "bg-ai text-white" : "bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]")}>{on && <Check className="size-3" strokeWidth={3} />}</span>
                    </button>
                  ); })}
                </div>
              </div>
              <div className="flex w-[300px] shrink-0 flex-col gap-5 border-l border-line bg-subtle/60 p-5">
                <div><div className="mb-1.5 font-bold">How many</div><Stepper value={count} min={1} max={20} onChange={setCount} label="Questions" /></div>
                <div><div className="mb-2 font-bold">Types</div><div className="flex flex-col gap-2">{(Object.keys(TYPE_META) as QType[]).map((t) => <Checkbox key={t} checked={mix.includes(t)} onChange={(v) => setMix(v ? [...mix, t] : mix.filter((x) => x !== t))}>{TYPE_META[t].label}</Checkbox>)}</div></div>
                <div><div className="mb-1.5 font-bold">Write in</div><Select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>{LANGS.map((l) => <option key={l}>{l}</option>)}</Select></div>
                <div className="mt-auto rounded-[16px] bg-surface p-3 text-[0.875em] text-fg-2 shadow-card">Nothing is added until you accept it.</div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-line bg-subtle/60 px-6 py-3.5"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!picked.length || !mix.length} onClick={run}><Sparkles /> Write {count}</Button></div>
          </>
        ) : phase === "working" ? (
          <div className="flex flex-1 gap-8 border-t border-line p-8">
            <div className="flex w-[300px] shrink-0 flex-col gap-3">
              {STAGES(picked.length, lang).map((s, k) => <div key={s} className={cn("flex items-center gap-2.5 font-semibold", k > stage && "text-fg-3")}>{k < stage ? <CircleCheck className="size-5 text-ok" /> : k === stage ? <Loader2 className="size-5 animate-spin text-ai" /> : <span className="size-5 rounded-full shadow-[inset_0_0_0_2px_var(--line-strong)]" />}{s}</div>)}
            </div>
            <div className="flex flex-1 flex-col gap-3">{[0, 1, 2].map((k) => <div key={k} className="rounded-xl p-4 shadow-[inset_0_0_0_1.5px_var(--line)]"><div className="shimmer mb-3 h-3 w-40 rounded" /><div className="shimmer mb-2 h-4 w-4/5 rounded" /><div className="grid grid-cols-2 gap-2"><div className="shimmer h-8 rounded" /><div className="shimmer h-8 rounded" /></div></div>)}</div>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto border-t border-line bg-subtle/50 p-5">
              <div className="mb-3 flex items-center gap-2"><span className="font-bold">{list.length} suggestions</span><span className="text-fg-3">· {added} added · {pending.length} left</span><Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPhase("setup")}>Change slides</Button></div>
              {missing.length > 0 && canEditTraining && (
                <div className="mb-4 rounded-[18px] bg-ai-soft p-3">
                  <div className="mb-2 flex items-center gap-1.5 font-bold text-ai"><Sparkles className="size-4" /> In the PPT, not a sub-topic yet</div>
                  <div className="flex flex-wrap gap-2">{missing.map((m) => <span key={m} className="inline-flex items-center gap-1 rounded-full bg-surface py-0.5 pr-1 pl-3 font-semibold shadow-card">{m}<Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => { useTrainings.getState().edit(training.id, (t) => ({ ...t, subtopics: [...t.subtopics, { id: uid("sub"), title: m, criterion: { ...t.rules.criterion } }] })); setAddedSubs((a) => [...a, m]); toast(`"${m}" added to the training as an Edit draft`, { tone: "info" }); }}><Plus /> Add</Button></span>)}</div>
                </div>
              )}
              <div className="flex flex-col gap-3">
                {list.map((s, k) => {
                  const st = status[s.id];
                  const I = TYPE_META[s.type].icon;
                  return (
                    <div key={s.id} className={cn("rounded-xl bg-surface shadow-card transition-opacity", st === "dismissed" && "opacity-45", st === "added" && "shadow-[0_0_0_2px_var(--ok)]")}>
                      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-2">
                        <span className="num grid size-6 place-items-center rounded-full bg-subtle text-[12px]">{k + 1}</span>
                        <Badge><I /> {TYPE_META[s.type].label}</Badge><Badge tone="ai"><FileText /> Slide {s.slide} · {s.slideTitle}</Badge>
                        <Select className="ml-1 w-48" value={s.subtopic ?? ""} disabled={!!st} onChange={(e) => setList((l) => l.map((x) => (x.id === s.id ? { ...x, subtopic: e.target.value || undefined } : x)))} aria-label="Sub-topic"><option value="">No sub-topic</option>{subtopics.map((x) => <option key={x}>{x}</option>)}</Select>
                        <Badge>{s.skill}</Badge><span className="num ml-auto text-fg-3">{s.marks} marks</span>
                      </div>
                      <div className="flex flex-col gap-2 px-4 py-3">
                        {editing === s.id ? <Textarea autoFocus value={textIn(s, lang)} onChange={(e) => setList((l) => l.map((x) => (x.id === s.id ? (lang === "English" ? { ...x, en: e.target.value } : { ...x, hi: e.target.value }) : x)))} className="min-h-[52px]" /> : <p className="text-[1.04em] font-semibold">{textIn(s, lang)}</p>}
                        {lang !== "English" && <p className="text-[0.8em] text-fg-3">{s.en}</p>}
                        {s.options.length > 0 && <div className="grid grid-cols-2 gap-1.5">{s.options.map((o, i) => <span key={i} className={cn("flex items-center gap-2 rounded-[12px] px-3 py-1.5 shadow-[inset_0_0_0_1.5px_var(--line)]", s.correct.includes(i) && "bg-ok-soft text-ok shadow-[inset_0_0_0_2px_var(--ok)]")}><span className="text-[0.875em] font-extrabold">{String.fromCharCode(65 + i)}</span>{o}{s.correct.includes(i) && <Check className="ml-auto size-4" />}</span>)}</div>}
                        {s.type === "okng" && <span>Right: <Badge tone={s.okng === "OK" ? "ok" : "bad"}>{s.okng}</Badge></span>}
                        {s.key && <p className="text-[0.875em] text-fg-2"><b>Key:</b> {s.key}</p>}
                        <div className="mt-1 flex items-center gap-2">
                          {st === "added" ? <Badge tone="ok"><Check /> Added</Badge> : st === "dismissed" ? <Button size="sm" variant="ghost" onClick={() => setStatus((x) => { const n = { ...x }; delete n[s.id]; return n; })}>Undo</Button> : (
                            <><Button size="sm" variant="primary" onClick={() => { setEditing(null); accept([s.id]); }}><Check /> Accept</Button><Button size="sm" onClick={() => setEditing(editing === s.id ? null : s.id)}><Pencil /> {editing === s.id ? "Done" : "Edit"}</Button><Button size="sm" variant="ghost" onClick={() => setStatus((x) => ({ ...x, [s.id]: "dismissed" }))}><X /> Skip</Button></>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center gap-2 border-t border-line bg-subtle/60 px-6 py-3.5">
              <span className="font-semibold text-fg-3">{added ? `${added} added` : "Accept the ones you want"}</span>
              <Button className="ml-auto" disabled={!pending.length} onClick={() => accept(pending.map((p) => p.id))}><Check /> Accept all {pending.length || ""}</Button>
              <Button variant="primary" onClick={() => { if (added) toast(`${added} AI questions in the draft. Check them before sending.`); onClose(); }}>Done</Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.getElementById("app-root") ?? document.body,
  );
}
