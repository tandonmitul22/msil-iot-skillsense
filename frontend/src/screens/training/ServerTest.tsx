import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ThumbsDown, ThumbsUp, Timer } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtClock } from "@/lib/util";
import { errorText, isApiError } from "@/api/client";
import type * as S from "@/api/schema";
import { saveServerAnswer, startServerAttempt, submitServerAttempt } from "@/api/slices/exam";
import type { Answer } from "@/store/evaluation";
import { toast } from "@/store/core";
import { Button, Textarea } from "@/ui";
import { MediaAudio, MediaImage } from "../papers/Media";

/* Issue 42: the test as the SERVER holds it, for the trainee's phone and the evaluator's desktop. The server draws
   the questions (no answer key), keeps the clock and scores the attempt; this screen only shows one question per
   screen and sends each answer. `employeeId` is set on the desktop (the evaluator's token acts for that person). */

const toAnswer = (a: S.AttemptAnswer): Answer => ({ choice: a.choice ?? undefined, okng: a.okng ?? undefined, text: a.text ?? undefined });

export function ServerTest({ sessionId, employeeId, who, onBlocked, onDone }: {
  sessionId: string;
  employeeId?: string;
  who: string;
  /** The server refused the start (not present, not started, closed): the caller goes back a step. */
  onBlocked: (code: string, text: string) => void;
  onDone: (receipt: S.AttemptReceipt) => void;
}) {
  const [at, setAt] = useState<S.Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const endAt = useRef<number | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    let live = true;
    startServerAttempt(sessionId, employeeId).then((a) => {
      if (!live) return;
      if (a.status === "submitted") return onDone({ attempt_id: a.id, status: "submitted", submitted_at: a.submitted_at ?? a.server_time });
      endAt.current = a.remaining_seconds != null && a.deadline_at ? Date.now() + a.remaining_seconds * 1000 : null;
      setAnswers(Object.fromEntries(a.answers.map((x) => [x.question_key, toAnswer(x)])));
      setAt(a);
    }).catch((e) => { if (live) onBlocked(isApiError(e) ? String(e.code) : "", errorText(e)); });
    return () => { live = false; };
  }, [sessionId, employeeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const secs = endAt.current === null ? null : Math.max(0, Math.round((endAt.current - now) / 1000));
  useEffect(() => { if (!at || endAt.current === null) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [at]);

  const submit = async (reason: "user" | "time_up") => {
    if (!at || sent.current) return;
    sent.current = true;
    setBusy(true);
    try {
      onDone(await submitServerAttempt(sessionId, at.id, reason));
    } catch (e) {
      sent.current = false;
      toast(`Could not submit: ${errorText(e)}`, { tone: "bad" });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (secs === 0) void submit("time_up"); }, [secs]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!at) return <p className="t-meta p-8 text-center">Opening the test…</p>;
  const qs = at.questions;
  const q = qs[i];
  const a = q ? answers[q.question_key] ?? {} : {};
  const set = (ans: Answer) => {
    if (!q) return;
    setAnswers((x) => ({ ...x, [q.question_key]: ans }));
    saveServerAnswer(sessionId, at.id, q.question_key, ans).catch((e) => toast(`Answer not saved: ${errorText(e)}`, { tone: "bad" }));
  };
  const left = qs.filter((x) => { const v = answers[x.question_key]; return !(v?.choice?.length || v?.okng || v?.text?.trim()); }).length;

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-5 text-left">
      <div className="flex items-center gap-3">
        <span className="t-label flex-1">{who} · question {i + 1} of {qs.length}</span>
        {secs !== null && <span className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-bold [&_svg]:size-4", secs <= 60 ? "bg-bad-soft text-bad-ink" : "bg-primary-soft text-primary")}><Timer />{fmtClock(secs)}</span>}
      </div>
      <span className="h-2 overflow-hidden rounded-full bg-subtle"><span className="block h-full bg-primary" style={{ width: `${((i + 1) / Math.max(1, qs.length)) * 100}%` }} /></span>
      {q ? (
        <div className="card-b flex flex-col gap-5 p-6">
          {q.subtopic && <span className="t-label">{q.subtopic}</span>}
          <h1 className="t-page">{q.text}</h1>
          {q.image_url && <MediaImage url={q.image_url} className="max-h-56 self-start rounded-[14px]" />}
          {q.audio_url && <MediaAudio url={q.audio_url} />}
          {(q.type === "single" || q.type === "multi") && (
            <div className="grid grid-cols-1 gap-2">
              {(q.options ?? []).map((o, k) => { const on = !!a.choice?.includes(k); return (
                <button key={k} type="button" aria-pressed={on} onClick={() => set({ choice: q.type === "multi" ? (on ? (a.choice ?? []).filter((x) => x !== k) : [...(a.choice ?? []), k]) : [k] })} className={cn("flex items-center gap-3 rounded-[16px] px-4 py-4 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", on && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-full font-bold shadow-[inset_0_0_0_2px_var(--line-strong)]", on && "bg-primary text-white shadow-none")}>{String.fromCharCode(65 + k)}</span>
                  <span className="flex min-w-0 flex-1 flex-col gap-2">
                    {o && <span>{o}</span>}
                    {q.option_images?.[k] && <MediaImage url={q.option_images[k]} className="max-h-32 self-start rounded-[10px]" />}
                    {q.option_audio?.[k] && <span onClick={(e) => e.stopPropagation()}><MediaAudio url={q.option_audio[k]} /></span>}
                  </span>
                </button>
              ); })}
            </div>
          )}
          {q.type === "okng" && (
            <div className="grid grid-cols-2 gap-3">
              {(["OK", "NG"] as const).map((v) => <button key={v} type="button" aria-pressed={a.okng === v} onClick={() => set({ okng: v })} className={cn("flex h-28 flex-col items-center justify-center gap-2 rounded-[20px] text-[1.25em] font-extrabold shadow-[inset_0_0_0_1.5px_var(--line)]", a.okng === v && (v === "OK" ? "bg-ok text-white shadow-none" : "bg-bad text-white shadow-none"))}>{v === "OK" ? <ThumbsUp className="size-8" /> : <ThumbsDown className="size-8" />}{v}</button>)}
            </div>
          )}
          {(q.type === "subjective" || q.type === "text") && <Textarea value={a.text ?? ""} onChange={(e) => setAnswers((x) => ({ ...x, [q.question_key]: { text: e.target.value } }))} onBlur={(e) => set({ text: e.target.value })} placeholder="Write your answer here" className="min-h-32" />}
          <div className="flex items-center gap-2">
            <Button disabled={i === 0} onClick={() => setI(i - 1)}><ArrowLeft /> Back</Button>
            <span className="flex-1" />
            {i < qs.length - 1
              ? <Button variant="primary" size="lg" onClick={() => setI(i + 1)}>Next <ArrowRight /></Button>
              : <Button variant="primary" size="lg" disabled={busy} onClick={() => void submit("user")}><Check /> {busy ? "Submitting…" : "Submit"}</Button>}
          </div>
          {i === qs.length - 1 && left > 0 && <p className="text-warn-ink">{left === 1 ? "1 question has" : `${left} questions have`} no answer yet.</p>}
        </div>
      ) : (
        <div className="card-b flex flex-col items-center gap-4 p-8 text-center">
          <p>This test has no questions for you.</p>
          <Button variant="primary" disabled={busy} onClick={() => void submit("user")}><Check /> Submit</Button>
        </div>
      )}
    </div>
  );
}
