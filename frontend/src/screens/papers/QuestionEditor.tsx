import { type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, CircleAlert, CircleDot, Copy, ImagePlus, Languages, ListChecks, Mic, Pencil, Plus, RefreshCw, Sparkles, SquareCheck, ThumbsUp, Trash2, Type, X } from "lucide-react";
import { LANGS, type Lang } from "@/data/org";
import { cn } from "@/lib/cn";
import { uid } from "@/lib/util";
import { toast } from "@/store/core";
import { translate, type QType } from "@/store/ai";
import { blankQuestion, type PaperDoc, type PaperIssue, type PaperKind, type Question } from "@/store/content";
import { Badge, Button, Checkbox, EmptyState, Segmented, Select, Stepper, Textarea, buttonClass } from "@/ui";
import { Dialog, HoldButton, Menu } from "@/ui/overlay";

export const TYPE_META: Record<QType, { label: string; icon: typeof CircleDot }> = {
  single: { label: "One answer", icon: CircleDot },
  multi: { label: "Many answers", icon: SquareCheck },
  okng: { label: "OK / NG", icon: ThumbsUp },
  subjective: { label: "Own words", icon: Type },
};

/** `sel` = the question open in the edit pop-up (null = none). `toolbar` = paper-level controls on the bar. */
type Props = { paper: PaperDoc; subtopics: string[]; issues: PaperIssue[]; locked: boolean; onChange: (p: PaperDoc) => void; emptyActions?: ReactNode; sel: string | null; setSel: (id: string | null) => void; kind?: PaperKind; toolbar?: ReactNode };

/** Translations of a question, with a legacy "operator text" shown as its Hinglish translation. */
const translationsOf = (q: Question): Partial<Record<Lang, string>> => ({ ...(q.opText.trim() && q.lang !== "Hinglish" && q.opText !== q.text ? { Hinglish: q.opText } : {}), ...q.tr });

/** The paper as one simple list, like the printed paper: each question a card that shows what the trainee sees,
    its right answer, sub-topic and marks. Edit opens the question in a pop-up. `kind = "okng"`: an OK/NG paper of
    check points (no answers, no marks; the evaluator marks each point OK or NG). */
export function QuestionEditor({ paper, subtopics, issues, locked, onChange, emptyActions, sel, setSel, kind = "test", toolbar }: Props) {
  const all = paper.questions;
  const okng = kind === "okng";
  const qi = all.findIndex((x) => x.id === sel);
  const q = all[qi];
  const setQs = (questions: Question[]) => onChange({ ...paper, questions });
  const setQ = (id: string, p: Partial<Question>) => setQs(all.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const add = (type: QType) => {
    const nq = { ...blankQuestion(type, paper.settings.outLang, okng ? undefined : subtopics.find((s) => !all.some((x) => x.subtopic === s)) ?? subtopics[0]), ...(okng ? { marks: 1 } : {}) };
    setQs([...all, nq]);
    setSel(nq.id);
  };
  const remove = (id: string) => { const before = all; setSel(null); setQs(all.filter((x) => x.id !== id)); toast(okng ? "Point deleted" : "Question deleted", { action: { label: "Undo", run: () => onChange({ ...paper, questions: before }) } }); };
  const move = (i: number, by: -1 | 1) => { const j = i + by; if (locked || j < 0 || j >= all.length) return; const n = [...all]; [n[i], n[j]] = [n[j], n[i]]; setQs(n); };
  const dup = (id: string) => { const i = all.findIndex((x) => x.id === id); const c = { ...structuredClone(all[i]), id: uid("q"), ai: undefined }; setQs([...all.slice(0, i + 1), c, ...all.slice(i + 1)]); setSel(c.id); };
  const addButton = okng
    ? <Button variant="primary" onClick={() => add("okng")}><Plus /> Add check point</Button>
    : <Menu width={210} items={(Object.keys(TYPE_META) as QType[]).map((t) => { const I = TYPE_META[t].icon; return { label: TYPE_META[t].label, icon: <I />, onSelect: () => add(t) }; })} trigger={({ toggle }) => <Button variant="primary" onClick={toggle}><Plus /> Add question</Button>} />;
  // Problems that belong to no single question (e.g. "No question on Clamping") show once, under the bar.
  const general = issues.filter((x) => !x.qId);
  return (
    <div className="flex flex-col gap-3">
      <div className="glass glass-bar sticky top-0 z-(--z-sticky) flex flex-wrap items-center gap-3 rounded-xl px-4 py-2.5">
        {toolbar}
        <span className="flex-1" />
        {!locked && all.length > 0 && addButton}
      </div>
      {general.length > 0 && (
        <ul className="flex max-h-[96px] flex-col gap-1 overflow-y-auto rounded-[14px] bg-warn-soft px-4 py-2 font-semibold text-warn-ink">
          {general.map((p, i) => <li key={i} className={cn("flex items-center gap-2", p.block && "text-bad-ink")}><CircleAlert className="size-4 shrink-0" />{p.msg}</li>)}
        </ul>
      )}
      {!all.length ? (
        <div className="card-b">
          <EmptyState icon={<ListChecks />} title={okng ? "No check points yet" : "No questions yet"} action={!locked && <div className="flex flex-wrap justify-center gap-2">{emptyActions}{addButton}</div>} />
        </div>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {all.map((x, i) => <QuestionCard key={x.id} q={x} n={i + 1} okng={okng} problems={issues.filter((is) => is.qId === x.id)} locked={locked} first={i === 0} last={i === all.length - 1} onEdit={() => setSel(x.id)} onMove={(by) => move(i, by)} />)}
        </ol>
      )}
      {q && !locked && (
        <EditDialog q={q} n={qi + 1} okng={okng} subtopics={subtopics} problems={issues.filter((is) => is.qId === q.id)}
          onChange={(p) => setQ(q.id, p)} onClose={() => setSel(null)} onDuplicate={() => dup(q.id)} onDelete={() => remove(q.id)} />
      )}
    </div>
  );
}

/** One question as the trainee sees it, with its right answer, sub-topic and marks. */
function QuestionCard({ q, n, okng, problems, locked, first, last, onEdit, onMove }: { q: Question; n: number; okng: boolean; problems: PaperIssue[]; locked: boolean; first: boolean; last: boolean; onEdit: () => void; onMove: (by: -1 | 1) => void }) {
  const T = TYPE_META[q.type];
  const I = T.icon;
  const tr = translationsOf(q);
  const langs = (Object.keys(tr) as Lang[]).filter((l) => tr[l]?.trim());
  const choice = q.type === "single" || q.type === "multi";
  const bad = problems.some((p) => p.block);
  return (
    <li className={cn("card-b flex flex-col gap-3 px-5 py-4", bad && "shadow-[inset_0_0_0_2px_var(--bad)]")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="num grid h-8 min-w-8 place-items-center rounded-[10px] bg-primary px-1.5 text-[0.875em] font-bold text-white">{okng ? "P" : "Q"}{n}</span>
        {!okng && <Badge><I />{T.label}</Badge>}
        {!okng && <Badge tone="primary">{q.marks} mark{q.marks === 1 ? "" : "s"}</Badge>}
        {q.subtopic && <Badge tone="c">{q.subtopic}</Badge>}
        {langs.length > 0 && <Badge><Languages />{langs.join(", ")}</Badge>}
        {q.ai && <Badge tone="ai"><Sparkles /> AI</Badge>}
        <span className="flex-1" />
        {!locked && <>
          <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={first} onClick={() => onMove(-1)}><ArrowUp /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={last} onClick={() => onMove(1)}><ArrowDown /></Button>
          <Button size="sm" onClick={onEdit}><Pencil /> Edit</Button>
        </>}
      </div>
      {q.input === "Image" && q.image && <img src={q.image} alt="" className="h-28 self-start rounded-[12px] bg-subtle object-contain" />}
      {q.input === "Audio" && <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-subtle px-3 py-1 font-semibold text-fg-2"><Mic className="size-4" /> Sound clip</span>}
      <p className="text-[1.125em] leading-snug font-semibold">{q.text || <span className="text-fg-3">No text yet</span>}</p>
      {!okng && choice && (
        <ul className="grid grid-cols-2 gap-1.5">
          {q.options.map((o, i) => { const ok = q.correct.includes(i); return (
            <li key={i} className={cn("flex items-center gap-2 rounded-[12px] px-3 py-2", ok ? "bg-ok-soft font-semibold text-ok-ink" : "bg-subtle text-fg-2")}>
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-extrabold", ok ? "bg-ok text-white" : "bg-surface text-fg-3")}>{ok ? <Check className="size-3.5" strokeWidth={3} /> : String.fromCharCode(65 + i)}</span>
              {o || <span className="text-fg-3">Empty</span>}
            </li>
          ); })}
        </ul>
      )}
      {!okng && q.type === "okng" && <span className="w-fit rounded-full bg-subtle px-3 py-1 text-fg-2">Right answer: <b className={q.okng === "OK" ? "text-ok-ink" : "text-bad-ink"}>{q.okng}</b></span>}
      {!okng && q.type === "subjective" && (q.key.trim() ? <p className="rounded-[12px] bg-ok-soft px-3 py-2 text-ok-ink"><b>Correct answer:</b> {q.key}</p> : <p className="w-fit rounded-full bg-warn-soft px-3 py-1 font-semibold text-warn-ink">No correct answer yet</p>)}
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1">
          {problems.map((p, i) => <li key={i} className={cn("flex items-center gap-2 font-semibold", p.block ? "text-bad-ink" : "text-warn-ink")}><CircleAlert className="size-4 shrink-0" />{p.msg}</li>)}
        </ul>
      )}
    </li>
  );
}

/** Edit one question in a pop-up: its sub-topic and marks on top, then the question, translation and answer. */
function EditDialog({ q, n, okng, subtopics, problems, onChange, onClose, onDuplicate, onDelete }: { q: Question; n: number; okng: boolean; subtopics: string[]; problems: PaperIssue[]; onChange: (p: Partial<Question>) => void; onClose: () => void; onDuplicate: () => void; onDelete: () => void }) {
  return (
    <Dialog open onClose={onClose} width={880} title={`${okng ? "Check point" : "Question"} ${n}`}
      footer={<>
        <span className="mr-auto flex gap-2">
          <HoldButton size="sm" onDone={onDelete} label={okng ? "Delete this point" : "Delete this question"}><Trash2 /> Delete</HoldButton>
          <Button size="sm" variant="ghost" onClick={onDuplicate}><Copy /> Copy</Button>
        </span>
        <Button variant="primary" onClick={onClose}><Check /> Done</Button>
      </>}>
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <div className="w-72"><div className="t-label mb-1.5">Sub-topic{okng ? " (optional)" : ""}</div>
          <Select aria-label="Sub-topic" value={q.subtopic ?? ""} onChange={(e) => onChange({ subtopic: e.target.value || undefined })}><option value="">{okng ? "No sub-topic" : "Pick a sub-topic"}</option>{subtopics.map((s) => <option key={s}>{s}</option>)}</Select></div>
        {!okng && <div><div className="t-label mb-1.5">Marks</div><Stepper value={q.marks} min={0} max={20} onChange={(marks) => onChange({ marks })} label="Marks" /></div>}
      </div>
      <Editor q={q} okng={okng} problems={problems} onChange={onChange} />
    </Dialog>
  );
}

function Editor({ q, okng, problems, onChange }: { q: Question; okng: boolean; problems: PaperIssue[]; onChange: (p: Partial<Question>) => void }) {
  const choice = q.type === "single" || q.type === "multi";
  const toggleCorrect = (i: number) => onChange({ correct: q.type === "single" ? [i] : q.correct.includes(i) ? q.correct.filter((x) => x !== i) : [...q.correct, i].sort() });
  const readFile = (f: File, key: "image" | "audio") => { const r = new FileReader(); r.onload = () => onChange({ [key]: String(r.result) }); r.readAsDataURL(f); };
  const tr = translationsOf(q);
  const others = LANGS.filter((l) => l !== q.lang);
  const have = others.filter((l) => tr[l] !== undefined);
  const missing = others.filter((l) => tr[l] === undefined);
  // Writing a translation also moves an old "operator text" into the translations.
  const setTr = (next: Partial<Record<Lang, string>>) => onChange({ tr: next, opText: "" });
  // Local mode simulates a translation; the api build has no translation service, so the button adds an empty
  // box for the writer to type the other language.
  const auto = (l: Lang) => {
    if (!__LOCAL_DATA__) return setTr({ ...tr, [l]: tr[l] ?? "" });
    setTr({ ...tr, [l]: __LOCAL_DATA__ ? translate(q.text, l, q.lang) : "" }); toast(`Translated to ${l}. Check it.`, { tone: "info" });
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {!okng && <Segmented size="sm" value={q.type} onChange={(type) => onChange({ type, options: (type === "single" || type === "multi") && !q.options.length ? ["", "", "", ""] : q.options, correct: type === "single" ? q.correct.slice(0, 1) : q.correct })}
          options={(Object.keys(TYPE_META) as QType[]).map((t) => { const I = TYPE_META[t].icon; return { value: t, label: <><I />{TYPE_META[t].label}</> }; })} />}
        {okng && <span className="font-bold text-fg-2">Check point · the evaluator marks it OK or NG</span>}
        {q.ai && <Badge tone="ai" className="ml-auto"><Sparkles /> AI · slide {q.ai.slide}</Badge>}
      </div>
      {/* This question's own problems, right where it is edited (the checks list stays as the summary). */}
      {problems.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1.5">
          {problems.map((p, i) => (
            <li key={i} className={cn("flex items-center gap-2 rounded-[12px] px-3 py-2 font-semibold", p.block ? "bg-bad-soft text-bad-ink" : "bg-warn-soft text-warn-ink")}>
              <CircleAlert className="size-4 shrink-0" />{p.msg}{!p.block && <span className="font-normal opacity-80">· can still be sent</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="rounded-xl bg-subtle/60 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
        <div className="mb-3 flex items-center gap-2">
          {!okng && <Segmented size="sm" value={q.input} onChange={(input) => onChange({ input })} options={[{ value: "Text", label: <><Type />Text</> }, { value: "Image", label: <><ImagePlus />Picture</> }, { value: "Audio", label: <><Mic />Sound</> }]} />}
          <span className="ml-auto flex items-center gap-2"><span className="t-label">Written in</span><Select className="w-36" value={q.lang} onChange={(e) => onChange({ lang: e.target.value as Lang })} aria-label="Written in">{LANGS.map((l) => <option key={l}>{l}</option>)}</Select></span>
        </div>
        <div className="flex flex-col gap-3">
          {q.input === "Image" && (q.image ? (
            <div className="flex items-start gap-3">
              <img src={q.image} alt="" className="h-36 rounded-[14px] bg-subtle object-contain" />
              <div className="flex flex-col gap-2">
                <label className={cn(buttonClass("secondary", "sm"), "cursor-pointer")}><ImagePlus /> Replace<input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0], "image")} /></label>
                <Button size="sm" variant="ghost" onClick={() => onChange({ image: undefined })}><X /> Remove</Button>
              </div>
            </div>
          ) : (
            <label className="flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-[16px] bg-subtle font-semibold text-fg-3 shadow-[inset_0_0_0_1.5px_var(--line-strong)] [border-style:dashed] hover:bg-hover">
              <ImagePlus className="size-6" /><span>Photo of the part or station</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0], "image")} />
            </label>
          ))}
          {q.input === "Audio" && (
            <div className="flex items-center gap-3 rounded-[16px] bg-subtle p-3">
              {q.audio ? <audio controls src={q.audio} className="h-9 flex-1" /> : <span className="flex-1 font-semibold text-fg-3">No sound clip yet</span>}
              <label className={cn(buttonClass("secondary", "sm"), "cursor-pointer")}><Mic /> {q.audio ? "Replace" : "Upload"}<input type="file" accept="audio/*" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0], "audio")} /></label>
            </div>
          )}
          <Textarea value={q.text} onChange={(e) => onChange({ text: e.target.value })} placeholder={okng ? "e.g. Is the trainee aware of all safety rules?" : "Type the question"} className="min-h-[70px] text-[1.125em] font-medium" />
          {/* Translation: one click fills another language; the writer checks and corrects it. */}
          <div className="rounded-[16px] bg-primary-soft/60 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 font-bold text-primary-text"><Languages className="size-4" />{__LOCAL_DATA__ ? "Translate" : "Other languages"}</span>
              <span className="ml-auto flex flex-wrap gap-1.5">{missing.map((l) => <Button key={l} size="sm" variant="secondary" disabled={__LOCAL_DATA__ && !q.text.trim()} onClick={() => auto(l)}>{__LOCAL_DATA__ ? `${q.lang} → ${l}` : `+ ${l}`}</Button>)}</span>
            </div>
            {have.map((l) => (
              <div key={l} className="mt-3">
                <div className="mb-1 flex items-center gap-2"><span className="t-label">{l}</span>
                  {__LOCAL_DATA__ ? <Button size="sm" variant="ghost" className="ml-auto" disabled={!q.text.trim()} onClick={() => auto(l)}><RefreshCw /> Translate again</Button> : <span className="ml-auto" />}
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove the ${l} translation`} onClick={() => { const next = { ...tr }; delete next[l]; setTr(next); }}><X /></Button>
                </div>
                <Textarea value={tr[l] ?? ""} onChange={(e) => setTr({ ...tr, [l]: e.target.value })} placeholder={`Question in ${l}`} className="min-h-[54px] bg-surface" />
              </div>
            ))}
          </div>
        </div>
      </div>
      {!okng && (
        <div className="rounded-xl bg-subtle/60 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
          <div className="mb-3 text-[0.875em] font-bold text-fg-2">{choice ? (q.type === "single" ? "Options · tap the right one" : "Options · tick every right one") : q.type === "okng" ? "Right judgement" : "Answer"}</div>
          <div className="flex flex-col gap-2">
            {choice && <>
              {q.options.map((o, i) => {
                const ok = q.correct.includes(i);
                return (
                  <div key={i} className={cn("flex items-center gap-2 rounded-[14px] pr-1 pl-1.5 shadow-[inset_0_0_0_1.5px_var(--line)]", ok && "bg-ok-soft shadow-[inset_0_0_0_2px_var(--ok)]")}>
                    <button type="button" onClick={() => toggleCorrect(i)} aria-label={`Mark option ${String.fromCharCode(65 + i)} right`}
                      className={cn("grid size-8 shrink-0 place-items-center text-[12px] font-extrabold", q.type === "single" ? "rounded-full" : "rounded-[8px]", ok ? "bg-ok text-white" : "bg-subtle text-fg-3")}>
                      {ok ? <Check className="size-4" strokeWidth={3} /> : String.fromCharCode(65 + i)}
                    </button>
                    <input value={o} onChange={(e) => onChange({ options: q.options.map((x, k) => (k === i ? e.target.value : x)) })} placeholder={`Option ${String.fromCharCode(65 + i)}`} className="h-11 min-w-0 flex-1 bg-transparent font-medium outline-none" />
                    <Button size="icon-sm" variant="ghost" aria-label="Remove option" disabled={q.options.length <= 2} onClick={() => onChange({ options: q.options.filter((_, k) => k !== i), correct: q.correct.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c)) })}><X /></Button>
                  </div>
                );
              })}
              {q.options.length < 6 && <Button size="sm" variant="ghost" className="w-fit" onClick={() => onChange({ options: [...q.options, ""] })}><Plus /> Option</Button>}
            </>}
            {q.type === "okng" && (
              <div className="flex gap-2">
                {(["OK", "NG"] as const).map((v) => <button key={v} type="button" onClick={() => onChange({ okng: v })} className={cn("press h-14 flex-1 rounded-[16px] text-[1.25em] font-extrabold shadow-[inset_0_0_0_1.5px_var(--line)]", q.okng === v && (v === "OK" ? "bg-ok text-white shadow-[0_3px_0_var(--ok-press)]" : "bg-bad text-white shadow-[0_3px_0_var(--bad-press)]"))}>{v}</button>)}
              </div>
            )}
            {q.type === "subjective" && (
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-semibold text-fg-2">Answers by</span>
                <Checkbox checked={q.written} onChange={(written) => onChange({ written: written || !q.voice })}>Writing</Checkbox>
                <Checkbox checked={q.voice} onChange={(voice) => onChange({ voice: voice || !q.written })}>Speaking</Checkbox>
              </div>
            )}
            {q.type === "subjective" && (
              <div>
                <div className="t-label mb-1.5">Correct answer · the evaluator sees it next to each trainee's answer</div>
                <Textarea value={q.key} onChange={(e) => onChange({ key: e.target.value })} placeholder="What a right answer must say" className="min-h-[54px]" />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
