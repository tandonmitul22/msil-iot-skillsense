import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, CircleCheck, CircleDashed, Clock, LogOut, Monitor, Play, Printer, UserCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtClock, plural } from "@/lib/util";
import { errorText } from "@/api/client";
import { loadSlice, type SliceName } from "@/api/remote";
import type * as S from "@/api/schema";
import { batchSessionKey, checkInAtDesk, roster as readRoster, sessionOf, setAttendance, startSession } from "@/api/slices/exam";
import { toast } from "@/store/core";
import { useEvaluation, type Batch } from "@/store/evaluation";
import type { Training } from "@/store/trainings";
import { Badge, Button, Input } from "@/ui";
import { HeadBar } from "@/ui/b";
import { Dialog } from "@/ui/overlay";
import { QrView, testLink } from "../shared/QrView";
import { openTestPaper } from "./PrintPaper";
import { ServerTest } from "./ServerTest";

/* Issue 42 (api): the one place where a test in the app runs. QR and code (phones) or this desktop; Take attendance
   (the evaluator marks who is present, no auto attendance); Start test for the present people; the live list
   (not joined, waiting, present, answering, submitted), read from the server every 3 s; Print question paper at any
   time; Close test. When everyone present has submitted, the server closes the test and this moves on to Evaluate. */

type Row = S.RosterRow;
const STATE: Record<Row["state"], { label: string; tone: string; icon: typeof Clock }> = {
  not_joined: { label: "Not joined", tone: "text-fg-3", icon: CircleDashed },
  waiting: { label: "Waiting", tone: "text-warn-ink", icon: Clock },
  present: { label: "Present", tone: "text-primary-text", icon: UserCheck },
  answering: { label: "Answering", tone: "text-info", icon: Clock },
  submitted: { label: "Submitted", tone: "text-ok", icon: CircleCheck },
};

/** Reads the roster every 3 s while the page is visible. */
function useRoster(sid: string | undefined) {
  const [ro, setRo] = useState<S.Roster | null>(null);
  const load = () => { if (sid) readRoster(sid).then(setRo).catch(() => undefined); };
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 3000);
    return () => clearInterval(t);
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ro, setRo, load };
}

const left = (r: Row, now: number) => (r.deadline_at && r.state === "answering" ? Math.max(0, Math.round((Date.parse(r.deadline_at) - now) / 1000)) : null);

/** The batch's open test (Test tab). */
export function LiveTest({ b, t, onDesk, onClose, onClosed }: { b: Batch; t: Training; onDesk: () => void; onClose: () => void; onClosed: (pre: boolean) => void }) {
  const pre = b.status === "Pre-test open";
  return <LivePanel sid={sessionOf(batchSessionKey(b.id))} pre={pre} share={b.share} limitMin={b.limit?.min} slice="evaluation"
    onPrint={() => openTestPaper(b, t, "print", pre)} onDesk={onDesk} onClose={onClose} onClosed={() => onClosed(pre)} />;
}

/** Any test held in the app (batch or assessment run): attendance, start, live list, print, desktop, close. */
export function LivePanel({ sid, pre = false, share, limitMin, slice, onPrint, onDesk, onClose, onClosed }: {
  sid: string | undefined; pre?: boolean; share: string; limitMin?: number; slice: SliceName;
  onPrint: () => void; onDesk: () => void; onClose: () => void; onClosed: () => void;
}) {
  const { ro, setRo, load } = useRoster(sid);
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const moved = useRef(false);
  useEffect(() => { const x = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(x); }, []);
  // Closed by itself (everyone present submitted) or from another screen: reload the batch and go to Evaluate.
  useEffect(() => {
    if (ro?.session.status !== "closed" || moved.current) return;
    moved.current = true;
    toast(pre ? "Everyone present has submitted. The pre-test is closed." : "Everyone present has submitted. The test is closed.", { tone: "ok" });
    void loadSlice(slice).then(onClosed);
  }, [ro?.session.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sid) return <section className="card-b p-5"><p className="text-fg-2">The test is not open on the server yet. Reload the page.</p></section>;
  const started = !!ro?.session.started_at;
  const rows = ro?.rows ?? [];
  const c = ro?.counts;
  const code = ro?.session.code ?? "";
  const start = async () => {
    setBusy(true);
    try { await startSession(sid); load(); toast("Test started", { tone: "ok" }); } catch (e) { toast(errorText(e), { tone: "bad" }); } finally { setBusy(false); }
  };
  const title = pre ? "Pre-test is open" : "Test is open";
  return (
    <div className="grid grid-cols-[380px_minmax(0,1fr)] gap-3">
      <section className="card-b flex flex-col gap-3 p-5">
        <HeadBar tone="primary" className="-mx-5 -mt-5"><h2 className="t-section flex-1">{title}</h2></HeadBar>
        {share === "devices" ? (
          <div className="flex flex-col items-center gap-2 rounded-[18px] bg-subtle p-4">
            <QrView value={testLink(code)} size={240} />
            <span className="t-label">Test code</span>
            <span className="num text-[2.2em] tracking-[0.3em]">{code}</span>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-[18px] bg-subtle p-4"><Monitor className="size-8 text-fg-3" /><span className="font-semibold">Trainees take it on this desktop, one at a time.</span></div>
        )}
        {/* Guided: 1 attendance, 2 start. After the start, attendance stays open for people who come late. */}
        {!started ? (
          <ol className="flex flex-col gap-2">
            <li><Button variant={c?.present ? "secondary" : "primary"} size="lg" className="w-full" onClick={() => setMarking(true)}><UserCheck /> 1. Take attendance{c?.present ? ` · ${c.present} present` : ""}</Button></li>
            <li><Button variant="primary" size="lg" className="w-full" disabled={busy || !c?.present} onClick={() => void start()}><Play /> 2. Start test{c?.present ? ` for ${plural(c.present, "person", "people")}` : ""}</Button></li>
          </ol>
        ) : (
          <>
            <Badge tone="ok"><Check />Started · {plural(c?.present ?? 0, "person", "people")} present</Badge>
            <Button onClick={() => setMarking(true)}><UserCheck /> Take attendance</Button>
          </>
        )}
        <Button onClick={onDesk}><Monitor /> Take it on this desktop</Button>
        <Button variant="ghost" onClick={onPrint}><Printer /> Print question paper</Button>
        {limitMin ? <p className="t-meta">Time limit: {limitMin} minutes each.</p> : null}
      </section>
      <section className="card-b flex flex-col gap-3 p-5">
        <HeadBar tone="lane-c" className="-mx-5 -mt-5 flex-wrap">
          <h2 className="t-section flex-1">{c ? `${c.submitted} of ${started ? c.present : c.members} submitted` : "Loading…"}</h2>
          <Button variant="primary" onClick={onClose}><Check /> {pre ? "Close pre-test" : "Close test"}</Button>
        </HeadBar>
        {c && (
          <div className="flex flex-wrap gap-5 text-center">
            {([["Joined", c.joined, "text-fg"], ["Present", c.present, "text-primary-text"], ["Answering", c.answering, "text-info"], ["Submitted", c.submitted, "text-ok"]] as const).map(([k, v, tone]) => (
              <span key={k}><b className={cn("num block text-[2em] leading-none", tone)}>{v}</b><span className="t-meta">{k}</span></span>
            ))}
          </div>
        )}
        <ul className="grid grid-cols-2 gap-1.5">
          {rows.map((r) => { const s = STATE[r.state]; const secs = left(r, now); return (
            <li key={r.employee_id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
              <s.icon className={cn("size-5 shrink-0", s.tone)} />
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="t-meta">{r.emp_no}</span></span>
              <span className={cn("text-right text-[0.875em] font-semibold", s.tone)}>
                {s.label}{r.state === "answering" && r.total ? ` · ${r.answered} of ${r.total}` : ""}
                {secs !== null && <span className="num block">{fmtClock(secs)} left</span>}
              </span>
            </li>
          ); })}
        </ul>
      </section>
      {marking && ro && <AttendanceDialog sid={sid} ro={ro} onSaved={(x) => { setRo(x); setMarking(false); }} onClose={() => setMarking(false)} />}
    </div>
  );
}

/** Take attendance: the evaluator ticks who is in the room. People who typed their ID come first. */
function AttendanceDialog({ sid, ro, onSaved, onClose }: { sid: string; ro: S.Roster; onSaved: (r: S.Roster) => void; onClose: () => void }) {
  const [on, setOn] = useState<Set<string>>(() => new Set(ro.rows.filter((r) => r.present).map((r) => r.employee_id)));
  const [busy, setBusy] = useState(false);
  const rows = [...ro.rows].sort((x, y) => Number(!x.joined_at) - Number(!y.joined_at));
  const locked = (r: Row) => r.present && (r.state === "answering" || r.state === "submitted");
  const flip = (id: string) => setOn((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    setBusy(true);
    try { onSaved(await setAttendance(sid, [...on])); toast("Attendance saved", { tone: "ok" }); } catch (e) { toast(errorText(e), { tone: "bad" }); } finally { setBusy(false); }
  };
  const joined = rows.filter((r) => r.joined_at);
  return (
    <Dialog open onClose={onClose} icon={<UserCheck />} title="Take attendance" description={`${on.size} of ${rows.length} present`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => void save()}><Check /> Apply</Button></>}>
      {joined.length > 0 && <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={() => setOn((s) => new Set([...s, ...joined.map((r) => r.employee_id)]))}>Tick everyone who joined</Button></div>}
      <ul className="flex max-h-[55vh] flex-col gap-1.5 overflow-y-auto">
        {rows.map((r) => { const v = on.has(r.employee_id); return (
          <li key={r.employee_id}>
            <button type="button" aria-pressed={v} disabled={locked(r)} onClick={() => flip(r.employee_id)} className={cn("flex w-full items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5 text-left enabled:hover:bg-hover", v && "bg-ok-soft enabled:hover:bg-ok-soft")}>
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-[8px] shadow-[inset_0_0_0_2px_var(--line-strong)]", v && "bg-ok text-white shadow-none")}>{v && <Check className="size-4" strokeWidth={3} />}</span>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="t-meta">{r.emp_no}</span></span>
              <span className="t-meta">{r.joined_at ? "Joined" : "Not joined"}</span>
            </button>
          </li>
        ); })}
      </ul>
    </Dialog>
  );
}

/** Take it on this desktop (api): each trainee types their employee ID; the evaluator's attendance still decides. */
export function ServerDesk({ b, onExit }: { b: Batch; onExit: () => void }) {
  const live = useEvaluation((s) => s.batches.find((x) => x.id === b.id)) ?? b;
  return <DeskScreen sid={sessionOf(batchSessionKey(b.id))} title={live.name} back="Back to the batch" slice="evaluation" onExit={onExit} />;
}

/** The desktop test of any session held in the app. */
export function DeskScreen({ sid, title, back, slice, onExit }: { sid: string | undefined; title: string; back: string; slice: SliceName; onExit: () => void }) {
  const [id, setId] = useState("");
  const [ci, setCi] = useState<S.CheckIn | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<S.AttemptReceipt | null>(null);
  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!sid) return;
    setBusy(true);
    setError("");
    try { setCi(await checkInAtDesk(sid, id.trim())); } catch (x) { setError(errorText(x)); } finally { setBusy(false); }
  };
  const next = () => { setCi(null); setId(""); setDone(null); setError(""); };
  const exit = () => { void loadSlice(slice); onExit(); };
  return (
    <div className="fixed inset-0 z-(--z-modal) flex flex-col bg-[var(--bg)]" data-theme="skillsense">
      <header className="flex items-center gap-3 border-b border-line bg-surface px-6 py-3">
        <span className="t-sub flex-1">{title}</span>
        <Button variant="ghost" onClick={exit}><LogOut /> {back}</Button>
      </header>
      <main className="mx-auto flex w-full max-w-[760px] flex-1 flex-col items-center justify-center gap-5 p-6 text-[1.125em]">
        {done ? (
          <div className="card-b flex w-full flex-col items-center gap-4 p-10 text-center">
            <CircleCheck className="size-16 text-ok" />
            <h1 className="t-page">Submitted. Thank you</h1>
            {done.session_closed
              ? <><p className="text-fg-2">Everyone present has submitted. The test is closed.</p><Button variant="primary" size="lg" onClick={exit}>{back}</Button></>
              : <><p className="text-fg-2">Hand the screen to the next person.</p><Button variant="primary" size="lg" onClick={next}>Next person <ArrowRight /></Button></>}
          </div>
        ) : ci && (ci.state === "ready" || ci.state === "answering") ? (
          <ServerTest sessionId={ci.session_id} employeeId={ci.employee_id} who={ci.name} onBlocked={(_, text) => { setError(text); setCi(null); }} onDone={setDone} />
        ) : ci ? (
          <div className="card-b flex w-full flex-col gap-4 p-8">
            <h1 className="t-page">{ci.state === "submitted" ? `${ci.name} has already submitted` : ci.state === "closed" ? "This test is closed" : `${ci.name}: ask ${ci.evaluator_name ?? "the evaluator"} to mark you present`}</h1>
            {ci.state === "waiting" && <p className="text-fg-2">{ci.present ? "Waiting for the test to start." : "The evaluator marks you present in Take attendance."}</p>}
            <div className="flex gap-2"><Button onClick={next}><ArrowLeft /> Back</Button>{ci.state === "waiting" && <Button variant="primary" disabled={busy} onClick={() => void check()}>Check again</Button>}</div>
          </div>
        ) : (
          <form onSubmit={check} className="card-b flex w-full flex-col gap-4 p-8">
            <h1 className="t-page">Enter your employee ID</h1>
            <div className="flex gap-2">
              <Input autoFocus inputMode="numeric" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="5 to 8 digits" className="h-14 text-[1.25em]" />
              <Button type="submit" variant="primary" size="lg" disabled={busy || !/^\d{5,8}$/.test(id.trim())}>Next <ArrowRight /></Button>
            </div>
            <p role="alert" aria-live="polite" className="min-h-[1.5em] text-bad-ink">{error}</p>
          </form>
        )}
      </main>
    </div>
  );
}
