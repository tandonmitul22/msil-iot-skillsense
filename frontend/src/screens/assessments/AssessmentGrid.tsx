import { Fragment, useState, type ReactNode } from "react";
import { isApi } from "@/api/mode";
import { ArrowRight, Check, CircleCheck, ClipboardList, Clock, Eye, Monitor, Play, Printer, UserCheck, UserX } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { fmtDate } from "@/lib/util";
import { navigate } from "@/lib/router";
import { scoreSubs, type GroupScore } from "@/lib/assessmentMath";
import { cellState, currentTest, defOf, finalFor, leftOf, subsFromSheet, testResult, useAssessments, type Run } from "@/store/assessments";
import { drawQuestions } from "@/store/content";
import type { ShareMode } from "@/store/evaluation";
import { useMe } from "@/store/core";
import { roleName } from "@/store/masters";
import { DeskRunnerView } from "../training/DeskTest";
import { SHARE } from "../training/BatchPage";
import { LimitPick } from "../shared/LimitPick";
import { finishSitting, openSittingPaper, sittingSections, submitSitting } from "./sitting";
import { meetsMark } from "@/store/trainings";
import { assessmentPaperKey, usePapers } from "@/store/papers";
import { AssessmentPaperMissing } from "../training/PaperMissing";
import { usePeople, type Employee } from "@/store/people";
import { Badge, Button, Segmented, Stepper, WhyOff } from "@/ui";
import { HeadBar, StepBubble } from "@/ui/b";
import { DayShell } from "../shared/ScheduleDays";
import { Dialog, Sheet } from "@/ui/overlay";

/* An assessment run looks like a training batch: four steps (Schedule, Test, Evaluate, Approve), one panel each.
   Test: start the test, watch it on the test monitor, finish it. Anyone without a result stays "Test left" and can sit
   later. Evaluate: trainees down the side, tests across. Approve: the results go through the approval chain. */
type Tab = "schedule" | "test" | "evaluate" | "approve";
const TABS: { id: Tab; label: string }[] = [{ id: "schedule", label: "Schedule" }, { id: "test", label: "Test" }, { id: "evaluate", label: "Evaluate" }, { id: "approve", label: "Approve" }];
const Panel = ({ title, aside, tone = "primary", children }: { title: ReactNode; aside?: ReactNode; tone?: string; children: ReactNode }) => (
  <section className="card-b flex flex-col gap-3 p-5">
    <HeadBar tone={tone} className="-mx-5 -mt-5 flex-wrap"><h2 className="t-section flex-1">{title}</h2>{aside}</HeadBar>
    {children}
  </section>
);
const monitorPath = (id: string) => `/training/monitor/run/${encodeURIComponent(id)}`;

export default function AssessmentGrid({ id }: { id: string }) {
  const run = useAssessments((s) => s.runs[id]);
  const people = usePeople((s) => s.people);
  const me = useMe();
  const [tab, setTab] = useState<Tab | null>(null);
  const [who, setWho] = useState<{ emp: string; test: number } | null>(null);
  const [start, setStart] = useState(false);
  const [desk, setDesk] = useState<{ test: number; emps: string[] } | null>(null);
  const paper = usePapers((s) => (run ? s.docs[assessmentPaperKey(run.def)]?.live : undefined));
  if (!run) return <Page crumbs={[{ label: "Evaluator", to: "/training" }, { label: "Not found" }]}><p className="t-meta">This run does not exist.</p></Page>;
  const A = useAssessments.getState();
  // An OK/NG run scores on the sheet of its paper: with no points, nobody can be scored.
  const noSheet = run.def.mode === "okng" && !run.def.points.length;
  const cur = currentTest(run);
  const rows = run.employeeIds.map((e) => people.find((p) => p.id === e)).filter((p): p is Employee => !!p);
  const name = (e: string) => people.find((p) => p.id === e)?.name ?? e;
  const sit = cur === null ? undefined : run.sittings?.[cur];
  const sitOpen = sit?.status === "open";
  const left = leftOf(run);
  const given = cur === null ? 0 : run.employeeIds.filter((e) => ["scored", "absent"].includes(cellState(run, e, cur))).length;
  // Start test needs a live paper with at least one question for every sub-topic (a test held in the app is Test mode only).
  const asked = paper ? drawQuestions(paper, run.def.subtopics.map((s) => s.title), "check") : [];
  const noQ = run.def.subtopics.filter((s) => !asked.some((q) => (q.subtopic ?? "").trim() === s.title.trim())).map((s) => s.title);
  const startWhy = !paper ? ["No paper yet"] : noQ.length ? [`No question for ${noQ.slice(0, 2).join(", ")}${noQ.length > 2 ? ` +${noQ.length - 2}` : ""}`] : [];
  const canStart = cur !== null && run.def.mode === "marks" && !sit;

  if (desk) {
    const t = desk.test, st = run.sittings?.[t];
    if (st) return <DeskRunnerView r={{
      title: `${run.name} · Test ${t + 1}`, trainees: rows.filter((p) => desk.emps.includes(p.id)), attempts: st.attempts, limitMin: st.limitMin, backLabel: "Back to the run", onExit: () => setDesk(null),
      sectionsFor: (e) => sittingSections(run, t, e), answer: (e, q, a) => A.sittingAnswer(run.id, e, q, a, t), start: (e) => A.sittingStart(run.id, e, t), submit: (e) => submitSitting(run.id, e, t),
    }} />;
  }

  const step: Tab = tab ?? (run.final ? "approve" : run.approvals ? "approve" : cur === null ? "evaluate" : "test");
  const done: Record<Tab, boolean> = { schedule: run.closed > 0 || !!sit, test: !!run.done, evaluate: !!run.approvals, approve: !!run.final };
  const note: Record<Tab, string> = {
    schedule: `${run.def.count} test${run.def.count === 1 ? "" : "s"}`,
    test: cur === null ? "Done" : sitOpen ? `${given} of ${run.employeeIds.length} submitted` : `Test ${cur + 1} of ${run.def.count}`,
    evaluate: left.length ? `${left.length} test${left.length === 1 ? "" : "s"} left` : done.evaluate ? "Done" : "",
    approve: run.final ? "Approved" : run.approvals ? "Waiting" : "",
  };
  const shown = Math.min(run.def.count, 12);
  const cols = run.def.count <= 12 ? Array.from({ length: shown }, (_, i) => i) : [...Array.from({ length: 11 }, (_, i) => i), run.def.count - 1];
  const shareLabel = (s: ShareMode) => SHARE.find((x) => x.id === s)?.label;

  const finishBtn = cur !== null && sitOpen && <Button variant="primary" onClick={() => finishSitting(run.id)}><Check /> Finish test {cur + 1}</Button>;

  return (
    <Page crumbs={[{ label: "Evaluator", to: "/training" }, { label: run.name }]} title={run.name}
      meta={<Badge tone={run.final ? "ok" : "primary"}>{run.final ? "Approved" : run.approvals ? "Waiting for approval" : cur === null ? "All tests done" : `Test ${cur + 1} of ${run.def.count}`}</Badge>}>
      <div className="flex w-full flex-col gap-3">
        {(!paper || noSheet) && <AssessmentPaperMissing a={run.def} />}
        <nav className="card-b flex items-center px-4 py-3" aria-label="Run steps">
          {TABS.map((x, k) => (
            <Fragment key={x.id}>
              {k > 0 && <span aria-hidden className={cn("mx-3 h-[3px] min-w-6 flex-1 rounded-full", done[TABS[k - 1].id] ? "bg-ok" : "bg-line")} />}
              <button type="button" onClick={() => setTab(x.id)} aria-current={step === x.id ? "step" : undefined} className={cn("flex shrink-0 items-center gap-2.5 rounded-[18px] px-3 py-1.5 text-left hover:bg-subtle", step === x.id && "bg-primary-soft hover:bg-primary-soft")}>
                <StepBubble n={k + 1} state={step === x.id ? "current" : done[x.id] ? "done" : "todo"} />
                <span><span className={cn("block text-[1.05em] font-bold", step === x.id && "text-primary-text")}>{x.label}</span>{note[x.id] && <span className="t-meta block">{note[x.id]}</span>}</span>
              </button>
            </Fragment>
          ))}
        </nav>

        {step === "schedule" && (
          <Panel tone="ok" title="Schedule" aside={<span className="t-meta">{run.closed} of {run.def.count} tests held · {run.def.freq} · {rows.length} people</span>}>
            <ol className="flex flex-col">
              {Array.from({ length: run.def.count }, (_, i) => {
                const held = i < run.closed, isCur = i === cur, open = isCur && run.sittings?.[i]?.status === "open";
                const lefts = left.filter((l) => l.test === i).length;
                return (
                  <DayShell key={i} index={i} last={i >= run.def.count - 1} date={run.dates[i]} prevDate={i > 0 ? run.dates[i - 1] : undefined} state={held ? "done" : isCur ? "now" : "todo"} label={`Test ${i + 1}`}>
                    <div className={cn("flex flex-wrap items-center gap-3 rounded-[14px] bg-surface px-3 py-2.5", held ? "shadow-[inset_0_0_0_1.5px_var(--ok)]" : "shadow-[inset_0_0_0_1.5px_var(--primary)]")}>
                      {held ? <CircleCheck className="size-5 text-ok" /> : <ClipboardList className="size-5 text-primary-text" />}
                      <b className={held ? "text-ok-ink" : "text-primary-text"}>Test {i + 1}</b>
                      <span className="t-meta">{run.def.subtopics.length} sub-topics · {rows.length} people{lefts ? ` · ${lefts} left` : ""}</span>
                      <span className="ml-auto">
                        {held ? <Badge tone="ok">Held</Badge>
                          : open ? <Button size="sm" onClick={() => setTab("test")}>Open now <ArrowRight /></Button>
                          : isCur ? <Button size="sm" variant="primary" onClick={() => setTab("test")}>Go to test <ArrowRight /></Button>
                          : null}
                      </span>
                    </div>
                  </DayShell>
                );
              })}
            </ol>
          </Panel>
        )}

{step === "test" && (
          <>
            {cur === null ? <Panel title="Tests"><p className="flex items-center gap-2 text-ok"><CircleCheck className="size-5" />All {run.def.count} tests are done.</p></Panel> : !sit ? (
              <Panel title={`Test ${cur + 1} of ${run.def.count}`} aside={<span className="t-meta">{fmtDate(run.dates[cur])}</span>}>
                {run.def.mode === "marks" ? (
                  <>
                    <p className="text-fg-2">{rows.length} people · {run.def.subtopics.length} sub-topics · each person gets their own questions.</p>
                    <div className="flex items-center justify-end gap-3"><WhyOff reasons={startWhy} /><Button variant="primary" size="lg" disabled={!canStart || startWhy.length > 0} onClick={() => setStart(true)}><Play /> Start test {cur + 1}</Button></div>
                  </>
                ) : (
                  <div className="flex items-center gap-3"><p className="flex-1 text-fg-2">This test is marked on the OK/NG sheet.</p><Button variant="primary" onClick={() => setTab("evaluate")}>Go to Evaluate</Button></div>
                )}
              </Panel>
            ) : sitOpen ? (
              <Panel tone="lane-c" title={`Test ${cur + 1} is open`} aside={finishBtn}>
                <p className="text-fg-2">{shareLabel(sit.share)} · {sit.limitMin ? `${sit.limitMin} min each` : "no time limit"} · {given} of {rows.length} submitted</p>
                {(sit.share === "devices" || sit.share === "desk") ? (
                  <div className="flex flex-wrap gap-2">
                    {/* api: one live test page (attendance, start, live list, this desktop); local: monitor and desk. */}
                    <Button variant="primary" size="lg" onClick={() => navigate(monitorPath(run.id))}><Eye /> {isApi() ? "Open the test: attendance and live list" : "Open test monitor"}</Button>
                    {!isApi() && <Button size="lg" onClick={() => setDesk({ test: cur, emps: run.employeeIds })}><Monitor /> Take it on this desktop</Button>}
                  </div>
                ) : (
                  <ol className="flex flex-col gap-2">
                    <li className="flex items-center gap-3 rounded-[16px] bg-subtle px-4 py-3"><span className="grid size-8 place-items-center rounded-full bg-primary font-bold text-white">1</span><span className="flex-1 font-semibold">{sit.share === "paper" ? "Print the paper" : "Show the paper on the screen"}</span>
                      <Button onClick={() => openSittingPaper(run, cur, sit.share === "paper" ? "print" : "screen")}><Printer /> {sit.share === "paper" ? "Print paper" : "Show paper"}</Button><Button variant="ghost" onClick={() => openSittingPaper(run, cur, "key")}>Answer key</Button></li>
                    <li className="flex items-center gap-3 rounded-[16px] bg-subtle px-4 py-3"><span className="grid size-8 place-items-center rounded-full bg-primary font-bold text-white">2</span><span className="flex-1 font-semibold">When they are done, type each person's marks</span>
                      <Button variant="primary" onClick={() => setTab("evaluate")}>Paper done, enter marks</Button></li>
                  </ol>
                )}
              </Panel>
            ) : null}
            {left.length > 0 && (
              <Panel tone="warn" title="Test left" aside={<span className="t-meta">They can sit it later</span>}>
                <ul className="flex flex-col gap-2">
                  {left.map((l) => { const st = run.sittings?.[l.test]; const inApp = st && (st.share === "devices" || st.share === "desk"); return (
                    <li key={`${l.empId}-${l.test}`} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
                      <Clock className="size-5 text-warn-ink" /><span className="flex-1"><span className="font-semibold">{name(l.empId)}</span><span className="t-meta"> · Test {l.test + 1}</span></span>
                      {inApp ? <Button size="sm" variant="primary" onClick={() => setDesk({ test: l.test, emps: [l.empId] })}><Monitor /> Sit now</Button> : <Button size="sm" variant="primary" onClick={() => setWho({ emp: l.empId, test: l.test })}>Enter marks</Button>}
                      <Button size="sm" variant="ghost" onClick={() => A.score(run.id, l.empId, { subs: null, absent: true }, l.test)}><UserX /> Absent</Button>
                    </li>
                  ); })}
                </ul>
              </Panel>
            )}
          </>
        )}

        {step === "evaluate" && (
          <>
            <div className="card-b overflow-x-auto p-2">
              <table className="w-full min-w-[720px] border-separate border-spacing-0 text-left">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-surface px-3 py-2 t-meta font-semibold">Trainee</th>
                    {cols.map((i) => <th key={i} className="px-1 py-2 text-center t-meta font-semibold"><div>Test {i + 1}</div><div className="font-normal">{fmtDate(run.dates[i]).slice(0, 6)}</div></th>)}
                    <th className="px-3 py-2 text-center t-meta font-semibold">Average</th>
                    <th className="px-3 py-2 t-meta font-semibold">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const f = finalFor(run, p.id);
                    return (
                      <tr key={p.id} className="border-t border-line">
                        <td className="sticky left-0 z-10 bg-surface px-3 py-2 font-semibold">{p.name}</td>
                        {cols.map((i) => <td key={i} className="px-1 py-1.5 text-center"><Cell run={run} emp={p} i={i} cur={cur} onScore={() => !noSheet && setWho({ emp: p.id, test: i })} /></td>)}
                        <td className="px-3 py-2 text-center font-bold">{f.avg === null ? "–" : `${Math.round(f.avg)}%`}</td>
                        <td className="px-3 py-2">{f.verdict === "pass" ? <Badge tone="ok">Passed</Badge> : f.verdict === "fail" ? <Badge tone="bad" title={f.why}>Failed</Badge> : <Badge>Running</Badge>}
                          {f.verdict === "fail" && f.why && <div className="t-meta mt-0.5 max-w-[200px] truncate" title={f.why}>{f.why}</div>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2"><Badge tone="ok">Pass</Badge><Badge tone="bad">Fail</Badge><Badge tone="warn">Absent</Badge><Badge tone="info">Test left</Badge></div>
            {cur !== null && !sitOpen && run.def.mode === "okng" && <div className="flex justify-end"><Button variant="primary" onClick={() => finishSitting(run.id)}><Check /> Finish test {cur + 1}</Button></div>}
            {cur !== null && sitOpen && <div className="flex justify-end">{finishBtn}</div>}
          </>
        )}

        {step === "approve" && <ApproveStep run={run} left={left.length} me={me} onTest={() => setTab("test")} />}
      </div>
      {start && cur !== null && <StartTest run={run} test={cur} paper={paper} onClose={() => setStart(false)} />}
      {who && <ScoreSheet run={run} emp={rows.find((p) => p.id === who.emp)!} test={who.test} onClose={() => setWho(null)} />}
    </Page>
  );
}

/* Approve: after the last test the results go to the approvers of the assessment, one after the other. */
function ApproveStep({ run, left, me, onTest }: { run: Run; left: number; me: { roleIds: string[] }; onTest: () => void }) {
  const A = useAssessments.getState();
  if (!run.approvals) {
    const why = !run.done ? [`Test ${run.closed + 1} of ${run.def.count} is still to give`] : left ? [`${left} test${left === 1 ? "" : "s"} left: sit it or mark absent`] : [];
    return (
      <Panel tone="ai" title="Approval">
        <p className="text-fg-2">When every test is done, the results go to {run.def.approverRoles.map(roleName).join(", then ") || "nobody (final straight away)"}.</p>
        <div className="flex items-center justify-end gap-3"><WhyOff reasons={why} />{left > 0 && <Button variant="ghost" onClick={onTest}>See who is left</Button>}<Button variant="primary" size="lg" disabled={why.length > 0} onClick={() => A.sendResults(run.id)}>Send results for approval</Button></div>
      </Panel>
    );
  }
  const pending = run.approvals.find((s) => s.status === "pending");
  const mine = !!pending && (me.roleIds.includes(pending.roleId) || me.roleIds.includes("central"));
  return (
    <Panel tone="ai" title={run.final ? "Approved" : "Waiting for approval"}>
      <ol className="flex flex-col gap-2">
        {run.approvals.map((s, i) => (
          <li key={i} className={cn("flex items-center gap-3 rounded-[16px] bg-subtle px-3 py-3", s.status === "pending" && "shadow-[inset_0_0_0_2px_var(--primary)]")}>
            <span className={cn("grid size-9 place-items-center rounded-full text-white", s.status === "approved" ? "bg-ok" : s.status === "pending" ? "bg-primary" : "bg-line-strong")}>{s.status === "approved" ? <Check className="size-5" strokeWidth={3} /> : <UserCheck className="size-5" />}</span>
            <span className="flex-1"><span className="block font-semibold">{roleName(s.roleId)}</span><span className="t-meta">{s.status === "approved" ? "Approved" : s.status === "pending" ? "To decide now" : "Next"}</span></span>
          </li>
        ))}
      </ol>
      {!run.final && pending && (mine ? <div><Button variant="primary" size="lg" onClick={() => A.approveRun(run.id)}><Check /> Approve results</Button></div>
        : <p className="rounded-[14px] bg-subtle px-3 py-2.5 text-fg-2">Waiting for <b>{roleName(pending.roleId)}</b>.{__LOCAL_DATA__ && " Switch user (top right) to approve as them."}</p>)}
      {run.final && <p className="flex items-center gap-2 text-ok"><CircleCheck className="size-5" />Results are final and on each trainee's profile.</p>}
    </Panel>
  );
}

function Cell({ run, emp, i, cur, onScore }: { run: Run; emp: Employee; i: number; cur: number | null; onScore: () => void }) {
  const st = cellState(run, emp.id, i);
  const closed = i < run.closed;
  const sealed = !!run.approvals;
  if (!closed && i !== cur) return <span className="inline-grid h-10 min-w-12 place-items-center rounded-lg bg-subtle text-fg-3">–</span>;
  if (st === "absent") return <span className="inline-grid h-10 min-w-12 place-items-center rounded-lg bg-warn-soft px-2 text-[0.875em] font-semibold text-warn-ink">Absent</span>;
  if (st === "left") return sealed ? <span className="inline-grid h-10 min-w-12 place-items-center rounded-lg bg-info-soft px-2 text-[0.875em] font-semibold text-info">Left</span>
    : <button type="button" title="Test left: enter marks" onClick={onScore} className="inline-grid h-10 min-w-12 place-items-center rounded-lg bg-info-soft px-2 text-[0.875em] font-semibold text-info hover:brightness-95">Test left</button>;
  if (st === "answering") return <span className="inline-grid h-10 min-w-12 place-items-center rounded-lg bg-info-soft px-2 text-[0.875em] font-semibold text-info">Answering</span>;
  if (st === "open") return <Button variant="primary" size="sm" onClick={onScore}>Score</Button>;
  const r = testResult(run, emp.id, i);
  const tone = r.verdict === "pass" ? "bg-ok-soft text-ok-ink" : "bg-bad-soft text-bad-ink";
  const text = <>{Math.round(r.avg ?? 0)}</>;
  const title = r.verdict === "fail" ? r.why : undefined;
  return closed || sealed
    ? <span title={title} className={cn("inline-grid h-10 min-w-12 place-items-center rounded-lg font-semibold", tone)}>{text}</span>
    : <button type="button" title="Change" onClick={onScore} className={cn("inline-grid h-10 min-w-12 place-items-center rounded-lg font-semibold hover:brightness-95", tone)}>{text}</button>;
}

/* Start test: how it is taken (same four ways as a training test), then the optional time limit. A test in the app opens the test monitor. */
function StartTest({ run, test, paper, onClose }: { run: Run; test: number; paper?: import("@/store/content").PaperDoc | null; onClose: () => void }) {
  const [share, setShare] = useState<ShareMode>("desk");
  const [limit, setLimit] = useState<number | undefined>(undefined);
  const go = () => {
    if (!paper || !useAssessments.getState().openSitting(run.id, share, paper, limit)) return;
    onClose();
    if (share === "paper" || share === "screen") openSittingPaper(useAssessments.getState().runs[run.id], test, share === "paper" ? "print" : "screen");
    else navigate(monitorPath(run.id));
  };
  return (
    <Dialog open onClose={onClose} title={`Start test ${test + 1}`} description="How will they take it?" width={620}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go}><Play /> Start test</Button></>}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          {SHARE.map((s) => (
            <button key={s.id} type="button" aria-pressed={share === s.id} onClick={() => setShare(s.id)} className={cn("flex items-center gap-3 rounded-[18px] px-4 py-3 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", share === s.id && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
              <s.icon className="size-6 text-primary-text" />
              <span className="flex-1"><span className="block font-semibold">{s.label}</span><span className="t-meta">{s.note}</span></span>
              {share === s.id && <Check className="size-5 text-primary-text" />}
            </button>
          ))}
        </div>
        <LimitPick value={limit} onChange={setLimit} />
        <p className="t-meta">{run.def.subtopics.length} sub-topics · each person gets their own questions · {limit ? `${limit} min each` : "no time limit"}. The limit cannot be changed once the test starts.</p>
      </div>
    </Dialog>
  );
}

/* The score sheet of one person for one test (the current one, or an earlier one they sit later). */
function ScoreSheet({ run, emp, test, onClose }: { run: Run; emp: Employee; test: number; onClose: () => void }) {
  const A = useAssessments.getState();
  const a = run.def, def = defOf(a);
  const later = test !== currentTest(run) ? test : undefined;
  const prev = run.scores[emp.id]?.[test];
  const [marks, setMarks] = useState<Record<string, number>>(() => ({ ...(prev?.subs ?? Object.fromEntries(a.subtopics.map((s) => [s.id, 0]))) }));
  const [answers, setAnswers] = useState<Record<string, "OK" | "NG">>(() => ({ ...(prev?.answers ?? {}) }));
  const okng = a.mode === "okng";
  const subs = okng ? subsFromSheet(a, answers) : marks;
  const unanswered = okng ? a.points.filter((p) => !answers[p.id]).length : 0;
  const live = scoreSubs(def, Object.keys(subs).length ? subs : null, meetsMark);
  const save = () => { A.score(run.id, emp.id, { subs: okng ? subsFromSheet(a, answers) : marks, answers: okng ? answers : undefined }, later); onClose(); };
  const group = (g: GroupScore) => <span className={cn("t-meta font-semibold", g.ok ? "text-ok-ink" : "text-bad-ink")}>{g.pct === null ? "–" : `${Math.round(g.pct)}%`} (needs {g.pass}%)</span>;
  return (
    <Sheet open onClose={onClose} title={emp.name} subtitle={`Test ${test + 1} of ${run.def.count} · ${fmtDate(run.dates[test])}`} width={520}
      footer={<div className="flex w-full items-center justify-between gap-2">
        <Button onClick={() => { A.score(run.id, emp.id, { subs: null, absent: true }, later); onClose(); }}><UserX /> Absent</Button>
        <div className="flex items-center gap-3"><WhyOff reasons={unanswered ? [`${unanswered} points not marked`] : []} /><Button variant="primary" disabled={unanswered > 0} onClick={save}>Save</Button></div>
      </div>}>
      <div className="flex flex-col gap-5">
        {def.groups.map((g, gi) => (
          <section key={g.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between"><h3 className="t-title">{g.name}</h3>{group(live.groups[gi])}</div>
            {g.subIds.map((sid) => {
              const s = def.subtopics.find((x) => x.id === sid)!;
              return okng ? (
                <div key={sid} className="rounded-xl bg-subtle p-3">
                  <div className="mb-2 font-semibold">{s.title}</div>
                  {a.points.filter((p) => p.subId === sid).map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 py-1">
                      <span className="min-w-0 flex-1">{p.title} <span className="t-meta">{p.marks} {p.marks === 1 ? "mark" : "marks"}</span></span>
                      <Segmented<"OK" | "NG"> size="sm" value={(answers[p.id] ?? "") as "OK"} onChange={(v) => setAnswers((x) => ({ ...x, [p.id]: v }))} options={[{ value: "OK", label: "OK" }, { value: "NG", label: "NG" }]} />
                    </div>
                  ))}
                </div>
              ) : (
                <div key={sid} className="flex items-center justify-between gap-3"><span>{s.title}</span><Stepper value={marks[sid] ?? 0} min={0} max={100} suffix="%" onChange={(v) => setMarks((x) => ({ ...x, [sid]: v }))} /></div>
              );
            })}
          </section>
        ))}
        <div className={cn("flex items-center justify-between rounded-xl px-4 py-3 font-semibold", live.ok ? "bg-ok-soft text-ok-ink" : "bg-bad-soft text-bad-ink")}>
          <span>{live.pct === null ? "Total" : `Total ${Math.round(live.pct)}%`}</span>
          <span>{live.ok ? "Pass" : live.failed.length ? `${live.failed.join(", ")} below its mark` : "Below the total mark"}</span>
        </div>
      </div>
    </Sheet>
  );
}
