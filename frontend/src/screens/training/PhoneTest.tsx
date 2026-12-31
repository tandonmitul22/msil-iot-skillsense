import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CircleCheck, Clock, LogOut } from "lucide-react";
import { useEvaluation } from "@/store/evaluation";
import { currentTest, useAssessments } from "@/store/assessments";
import { usePeople, type Employee } from "@/store/people";
import { sittingSections, submitSitting } from "../assessments/sitting";
import { DeskRunnerView } from "./DeskTest";
import { DeskTest } from "./DeskTest";
import { ServerTest } from "./ServerTest";
import { batchTestCode, checkInByCode, checkInStatus, runTestCode } from "@/api/slices/exam";
import { devicePlantId, signInEmployee, signOut, useAuth } from "@/api/auth";
import { errorText, isApiError } from "@/api/client";
import { isApi } from "@/api/mode";
import type * as S from "@/api/schema";
import { Button, Input } from "@/ui";

/* The page a trainee's phone opens from the QR code: /#/test/<code> (issue 42).
   api: Employee ID -> checked against the batch -> "Waiting for <evaluator> to start" -> the evaluator marks them
   present and starts -> one question per screen (the server holds the questions and the clock) -> Submit -> Thank you.
   It reads only the trainee's own check-in and attempt, never the staff lists. Local (prototype) mode keeps the
   store-driven page below. */

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div data-theme="skillsense" className="grid min-h-dvh place-items-center bg-[var(--bg)] p-5 text-center">{children}</div>
);
const isTrainee = (me: S.Me | null) => !!me && me.user.title === "Trainee";

export default function PhoneTest({ code }: { code: string }) {
  if (!isApi()) return <LocalPhoneTest code={code} />;
  return <ApiPhoneTest code={code} />;
}

function ApiPhoneTest({ code }: { code: string }) {
  const auth = useAuth((s) => s.status);
  const me = useAuth((s) => s.me);
  if (auth === "checking") return <Shell><p className="t-meta">Loading…</p></Shell>;
  if (auth !== "signed-in") return <Shell><EnterId code={code} /></Shell>;
  if (!isTrainee(me)) return (
    <Shell>
      <div className="card-b flex max-w-[460px] flex-col gap-4 p-8">
        <h1 className="t-page">This is the trainee's test page</h1>
        <p className="text-fg-2">Test code {code}. Open it on the trainee's phone, or sign out so a trainee can sign in here.</p>
        <Button onClick={() => void signOut()}><LogOut /> Sign out</Button>
      </div>
    </Shell>
  );
  return <Shell><Joined code={code} name={me!.user.name} /></Shell>;
}

/** Step 1: the employee ID. The server checks it against the batch of the open test with this code. */
function EnterId({ code }: { code: string }) {
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ok = /^\d{5,8}$/.test(id.trim());
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signInEmployee(devicePlantId(), id.trim(), { qr_token: code });
    } catch (x) {
      setError(isApiError(x) && x.status === 401 ? "This ID or test code is wrong. Check the code on the screen." : errorText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={go} className="card-b flex w-full max-w-[460px] flex-col gap-4 p-8 text-left">
      <span className="t-label">Test code {code}</span>
      <h1 className="t-page">Enter your employee ID</h1>
      <Input autoFocus inputMode="numeric" autoComplete="off" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="5 to 8 digits" className="h-14 text-[1.25em]" />
      <p role="alert" aria-live="polite" className="min-h-[1.5em] text-bad-ink">{error}</p>
      <Button type="submit" variant="primary" size="lg" disabled={busy || !ok}>{busy ? "Checking…" : <>Continue <ArrowRight /></>}</Button>
    </form>
  );
}

/** Steps 2-5: waiting, the test, done. Polls the check-in every 3 s while waiting. */
function Joined({ code, name }: { code: string; name: string }) {
  const [ci, setCi] = useState<S.CheckIn | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    let live = true;
    checkInByCode(code).then((x) => live && setCi(x)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [code]);
  const waiting = ci?.state === "waiting";
  useEffect(() => {
    if (!ci || !waiting) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      checkInStatus(ci.session_id, ci.employee_id).then(setCi).catch(() => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [ci?.session_id, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const notYou = <Button variant="ghost" onClick={() => void signOut()}><LogOut /> Not {name}? Sign out</Button>;
  if (error) return (
    <div className="card-b flex max-w-[460px] flex-col gap-4 p-8">
      <h1 className="t-page">Cannot join this test</h1>
      <p className="text-fg-2">{error}</p>
      {notYou}
    </div>
  );
  if (!ci) return <p className="t-meta">Joining…</p>;
  if (done || ci.state === "submitted") return (
    <div className="card-b flex max-w-[460px] flex-col items-center gap-4 p-8">
      <CircleCheck className="size-16 text-ok" />
      <h1 className="t-page">Submitted. Thank you</h1>
      <p className="text-fg-2">You can give the phone back.</p>
      <Button variant="primary" size="lg" onClick={() => void signOut()}>Done</Button>
    </div>
  );
  if (ci.state === "closed") return (
    <div className="card-b flex max-w-[460px] flex-col gap-4 p-8">
      <h1 className="t-page">This test is closed</h1>
      {notYou}
    </div>
  );
  if (waiting) return (
    <div className="card-b flex max-w-[460px] flex-col items-center gap-4 p-8">
      <span className="grid size-16 place-items-center rounded-full bg-info-soft text-info"><Clock className="size-8" /></span>
      <span className="t-label">{ci.title}</span>
      <h1 className="t-page">Waiting for {ci.evaluator_name ?? "the evaluator"} to start</h1>
      <p className="text-fg-2">{ci.name} · {ci.emp_no}</p>
      {notYou}
    </div>
  );
  return (
    <ServerTest sessionId={ci.session_id} who={ci.name}
      onBlocked={(c, text) => { if (c === "not-present" || c === "not-started") setCi({ ...ci, state: "waiting" }); else setError(text); }}
      onDone={() => setDone(true)} />
  );
}

/* ---------- Local (prototype) mode: the open test is found in the browser's stores ---------- */
function LocalPhoneTest({ code }: { code: string }) {
  const batches = useEvaluation((s) => s.batches);
  const runs = useAssessments((s) => s.runs);
  const people = usePeople((s) => s.people);
  const [out, setOut] = useState(false);
  const who = (ids: string[]) => ids.map((e) => people.find((p) => p.id === e)).filter((p): p is Employee => !!p);
  const b = batches.find((x) => (x.status === "Test open" || x.status === "Pre-test open") && x.share === "devices" && batchTestCode(x.id, x.employeeIds.length) === code);
  const run = Object.values(runs).find((r) => { const i = currentTest(r); return i !== null && r.sittings?.[i]?.status === "open" && r.sittings[i].share === "devices" && runTestCode(r.id, i, r.employeeIds.length) === code; });
  if (out) return <Shell><p className="t-page">Thank you. You can close this page.</p></Shell>;
  if (b) return <DeskTest b={b} trainees={who(b.employeeIds)} onExit={() => setOut(true)} backLabel="Close" />;
  if (run) {
    const i = currentTest(run)!, sit = run.sittings![i], A = useAssessments.getState();
    return <DeskRunnerView r={{
      title: `${run.name} · Test ${i + 1}`, trainees: who(run.employeeIds), attempts: sit.attempts, limitMin: sit.limitMin, backLabel: "Close", onExit: () => setOut(true),
      sectionsFor: (e) => sittingSections(run, i, e), answer: (e, q, a) => A.sittingAnswer(run.id, e, q, a, i), start: (e) => A.sittingStart(run.id, e, i), submit: (e) => submitSitting(run.id, e, i),
    }} />;
  }
  return <Shell><div className="flex flex-col gap-2"><h1 className="t-page">No test is open</h1><p className="text-fg-2">Test code {code}. Ask the evaluator to start the test on phones.</p></div></Shell>;
}
