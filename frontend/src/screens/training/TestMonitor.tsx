import { useEffect, useState } from "react";
import { ArrowLeft, Check, CircleCheck, CircleDashed, Clock, Monitor, Timer } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { fmtClock, secondsLeft } from "@/lib/util";
import { navigate } from "@/lib/router";
import { batchPath, useEvaluation } from "@/store/evaluation";
import { cellState, currentTest, useAssessments } from "@/store/assessments";
import { usePeopleById } from "./shared";
import { finishSitting, openSittingPaper } from "../assessments/sitting";
import { DeskScreen, LivePanel } from "./LiveTest";
import { Button } from "@/ui";
import { QrView, testLink } from "../shared/QrView";
import { batchTestCode, runSessionKey, runTestCode, sessionOf } from "@/api/slices/exam";
import { isApi } from "@/api/mode";

/* Test monitor: the screen the evaluator keeps open while a test is running (training or assessment).
   Big code, time limit, and one row per person: not joined, answering (with their clock) or submitted. */
type Row = { id: string; name: string; empId: string; state: "none" | "answering" | "submitted" | "left"; answered: number; startedAt?: string };
type Spec = { title: string; note: string; share: string; limitMin?: number; code: string; rows: Row[]; back: string; onBack: () => void; finishLabel: string; onFinish: () => void; onDesk?: () => void };

function Monitor_({ s }: { s: Spec }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const done = s.rows.filter((r) => r.state === "submitted").length;
  const answering = s.rows.filter((r) => r.state === "answering").length;
  const none = s.rows.length - done - answering;
  const showCode = s.share === "devices";
  return (
    <Page crumbs={[{ label: "Evaluator", to: "/training" }, { label: "Test monitor" }]} title={s.title}
      actions={<><Button variant="ghost" onClick={s.onBack}><ArrowLeft /> {s.back}</Button><Button variant="primary" onClick={s.onFinish}><Check /> {s.finishLabel}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="card-b flex flex-wrap items-center gap-5 p-5">
          <span className="grid size-14 place-items-center rounded-full bg-ok-soft text-ok-ink"><span className="size-3 animate-pulse rounded-full bg-ok" /></span>
          <div className="min-w-[200px] flex-1"><h2 className="t-section">Test is running</h2><p className="text-fg-2">{s.note}</p></div>
          <div className="flex gap-6 text-center">
            <span><b className="num block text-[2.4em] leading-none text-ok">{done}</b><span className="t-meta">Submitted</span></span>
            <span><b className="num block text-[2.4em] leading-none text-info">{answering}</b><span className="t-meta">Answering</span></span>
            <span><b className="num block text-[2.4em] leading-none text-fg-3">{none}</b><span className="t-meta">Not started</span></span>
          </div>
          <span className="flex items-center gap-2 rounded-full bg-primary-soft px-4 py-2 font-bold text-primary-text"><Timer className="size-5" />{s.limitMin ? `${s.limitMin} min each` : "No time limit"}</span>
        </div>
        <div className={cn("grid gap-4", showCode ? "grid-cols-[400px_minmax(0,1fr)]" : "grid-cols-1")}>
          {showCode && (
            <section className="card-b flex flex-col items-center gap-3 p-6">
              <h2 className="t-section">Scan or type the code</h2>
              <QrView value={testLink(s.code)} size={320} />
              <span className="num text-[3.4em] leading-none tracking-[0.25em]">{s.code}</span>
            </section>
          )}
          <section className="card-b flex flex-col gap-3 p-5">
            <div className="flex items-center gap-3"><h2 className="t-section flex-1">People</h2>{s.onDesk && <Button onClick={s.onDesk}><Monitor /> Take it on this desktop</Button>}</div>
            <ul className="grid grid-cols-2 gap-2">
              {s.rows.map((r) => {
                const left = r.state === "answering" ? secondsLeft(r.startedAt, s.limitMin, now) : null;
                const Icon = r.state === "submitted" ? CircleCheck : r.state === "answering" ? Clock : CircleDashed;
                const tone = r.state === "submitted" ? "text-ok" : r.state === "answering" ? "text-info" : "text-fg-3";
                return (
                  <li key={r.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
                    <Icon className={cn("size-6 shrink-0", tone)} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="t-meta">{r.empId}</span></span>
                    <span className={cn("text-right font-semibold", tone)}>
                      {r.state === "submitted" ? "Submitted" : r.state === "answering" ? `Answering${r.answered ? ` · ${r.answered} done` : ""}` : "Not started"}
                      {left !== null && <span className="num block text-[0.9em]">{fmtClock(left)} left</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </Page>
  );
}

const Gone = ({ back }: { back: string }) => <Page crumbs={[{ label: "Evaluator", to: "/training" }, { label: "Test monitor" }]}><p className="t-meta">No test is running here. <Button variant="ghost" onClick={() => navigate(back)}>Back</Button></p></Page>;

export function BatchMonitor({ id }: { id: string }) {
  const b = useEvaluation((s) => s.batches.find((x) => x.id === id));
  const people = usePeopleById();
  // Issue 33/37 (api): the batch's open Test tab is the one live test place; old monitor links go there.
  // It goes by the id at once (the batch page itself shows "not found"), so it never waits for the batch list.
  useEffect(() => { if (isApi()) navigate(batchPath({ id }), { replace: true }); }, [id]);
  if (isApi()) return null;
  if (!b || !(b.status === "Test open" || b.status === "Pre-test open")) return <Gone back={b ? batchPath(b) : "/training"} />;
  const rows: Row[] = b.employeeIds.flatMap((e) => { const p = people.get(e); if (!p) return []; const a = b.attempts[e]; return [{ id: e, name: p.name, empId: p.empId, state: !a ? "none" : a.status === "Submitted" ? "submitted" : "answering", answered: a ? Object.keys(a.answers).length : 0, startedAt: a?.startedAt } as Row]; });
  const back = () => navigate(batchPath(b));
  return <Monitor_ s={{ title: b.name, note: `${b.status === "Pre-test open" ? "Pre-test" : "Test"} · ${b.share === "devices" ? "on phones" : b.share === "desk" ? "on the desktop" : b.share === "paper" ? "on paper" : "on the screen"}`, share: b.share, limitMin: b.limit?.min, code: batchTestCode(b.id, b.employeeIds.length),
    rows, back: "Back to the batch", onBack: back, finishLabel: b.status === "Pre-test open" ? "Close pre-test" : "Close test", onFinish: () => { useEvaluation.getState().closeTest(b.id); back(); } }} />;
}

export function RunMonitor({ id }: { id: string }) {
  const run = useAssessments((s) => s.runs[id]);
  const people = usePeopleById();
  const cur = run ? currentTest(run) : null;
  const sit = run && cur !== null ? run.sittings?.[cur] : undefined;
  const [desk, setDesk] = useState(false);
  if (!run || cur === null || sit?.status !== "open") return <Gone back={run ? `/training/assessment/${encodeURIComponent(run.id)}` : "/training"} />;
  if (isApi() && (sit.share === "devices" || sit.share === "desk")) {
    // Issue 42 (api): the same live test as a batch: attendance, start, live list, auto close.
    const sid = sessionOf(runSessionKey(run.id, cur));
    const toRun = () => navigate(`/training/assessment/${encodeURIComponent(run.id)}`);
    if (desk) return <DeskScreen sid={sid} title={`${run.name} · Test ${cur + 1}`} back="Back to the test" slice="assessments" onExit={() => setDesk(false)} />;
    return (
      <Page crumbs={[{ label: "Evaluator", to: "/training" }, { label: run.name, to: `/training/assessment/${encodeURIComponent(run.id)}` }, { label: `Test ${cur + 1}` }]} title={`${run.name} · Test ${cur + 1} of ${run.def.count}`}
        actions={<Button variant="ghost" onClick={toRun}><ArrowLeft /> Back to the run</Button>}>
        <LivePanel sid={sid} share={sit.share} limitMin={sit.limitMin} slice="assessments" onPrint={() => openSittingPaper(run, cur, "print")}
          onDesk={() => setDesk(true)} onClose={() => { finishSitting(run.id); toRun(); }} onClosed={toRun} />
      </Page>
    );
  }
  const rows: Row[] = run.employeeIds.flatMap((e) => { const p = people.get(e); if (!p) return []; const a = sit.attempts[e]; const st = cellState(run, e, cur);
    return [{ id: e, name: p.name, empId: p.empId, state: st === "scored" || st === "absent" ? "submitted" : st === "answering" ? "answering" : "none", answered: a ? Object.keys(a.answers).length : 0, startedAt: a?.startedAt } as Row]; });
  const back = () => navigate(`/training/assessment/${encodeURIComponent(run.id)}`);
  return <Monitor_ s={{ title: run.name, note: `Test ${cur + 1} of ${run.def.count} · ${sit.share === "devices" ? "on phones" : sit.share === "desk" ? "on the desktop" : sit.share === "paper" ? "on paper" : "on the screen"}`, share: sit.share, limitMin: sit.limitMin, code: runTestCode(run.id, cur, run.employeeIds.length),
    rows, back: "Back to the run", onBack: back, finishLabel: `Finish test ${cur + 1}`, onFinish: () => { finishSitting(run.id); back(); } }} />;
}
