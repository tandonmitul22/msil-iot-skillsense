import { Fragment, useState } from "react";
import { ArrowRight, CalendarRange, Check, ChevronLeft, ChevronRight, CircleCheck, CircleDashed, ClipboardList, Clock, Download, KeyRound, Lock, Monitor, Pencil, Plus, Presentation, Printer, QrCode, RotateCcw, Search, Send, Sparkles, Trash2, TriangleAlert, Undo2, UserCheck, Users, UserX } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { downloadCsv } from "@/lib/sheets";
import { plural } from "@/lib/util";
import { toast, useMe } from "@/store/core";
import { currentTest, finalScoreOf, isManualMode, testLabel, testTopicsOf, testsOf, topicsLabel } from "@/store/evaluation";
import { STATUS_LABEL, STATUS_TONE, answerMarks, autoMarks, batchMissingPaper, batchPaperKey, refresherReason, sheetQuestions, untaughtFor, approverName, judgedTopicsOf, partialRetest, askToStart, attemptsOf, seedOf, batchPath, batchQuestions, canApprove, canRun, conductRole, currentApproval, daysFrom, eligibleFor, missLabel, missText, missesOf, topicDays, batchDay, passMark, preCount, prePending, preTestQuestions, subMarkOf, usesOkNg, resultRoles, scoreOf, secondTestAllowed, stationChecklist, stationFor, useEvaluation, usesPaper, type Batch, type ShareMode } from "@/store/evaluation";
import { roleName, useMasters } from "@/store/masters";
import { usePeople, type Employee } from "@/store/people";
import { isOjt, noEval, trainingById, type Training } from "@/store/trainings";
import { StationChecks } from "./StationChecks";
import { OkNgChecks } from "./OkNgChecks";
import { qText } from "@/store/content";
import { Badge, Button, EmptyState, Input, Segmented, Stepper, Textarea } from "@/ui";
import { QrView, testLink } from "../shared/QrView";
import { batchTestCode } from "@/api/slices/exam";
import { DayShell } from "../shared/ScheduleDays";
import { CatBadge, HeadBar, StepBubble } from "@/ui/b";
import { Dialog, HoldButton, Sheet } from "@/ui/overlay";
import { Field } from "../shared/bits";
import { LimitPick } from "../shared/LimitPick";
import { CatDots, SlidesViewer, batchFacts, evaluatorName, fmtDay, usePeopleById } from "./shared";
import { DeskTest } from "./DeskTest";
import { LiveTest, ServerDesk } from "./LiveTest";
import { isApi } from "@/api/mode";
import { ScheduleDialog } from "./DayPlan";
import { openTestPaper } from "./PrintPaper";
import { AttendanceDialog, MarksFiles } from "./ScoreFiles";
import { PaperMissing } from "./PaperMissing";
import { usePapers } from "@/store/papers";

type Tab = "plan" | "test" | "results" | "approval";
const TABS: { id: Tab; label: string }[] = [{ id: "plan", label: "Teach" }, { id: "test", label: "Test" }, { id: "results", label: "Evaluate" }, { id: "approval", label: "Approve" }];
const isOpen = (b: Batch) => b.status === "Test open" || b.status === "Pre-test open";
const editable = (b: Batch) => !["Scoring", "Approval", "Done"].includes(b.status);
const firstTab = (b: Batch): Tab => (b.status === "Planned" || b.status === "Training" ? "plan" : isOpen(b) ? "test" : b.status === "Scoring" ? "results" : b.status === "Approval" ? "approval" : "results");

export default function BatchPage({ id }: { id: string }) {
  const b = useEvaluation((s) => s.batches.find((x) => x.id === id));
  const cats = useMasters((s) => s.categories);
  const people = usePeopleById();
  const [tab, setTab] = useState<Tab | null>(null);
  const [slides, setSlides] = useState(false);
  const [desk, setDesk] = useState(false);
  const [roster, setRoster] = useState(false);
  const [attendance, setAttendance] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const me = useMe();
  usePapers((s) => s.docs); // the missing-paper alert goes once the paper is live
  if (!b) return <Page crumbs={[{ label: "Training Evaluator", to: "/training" }, { label: "Not found" }]}><EmptyState title="This batch does not exist" action={<Button onClick={() => navigate("/training")}>All batches</Button>} /></Page>;
  const f = batchFacts(b);
  const t = f.t;
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? id;
  const tab0 = tab ?? firstTab(b);
  const cur = tab0 === "test" && batchMissingPaper(b) ? "plan" : tab0;
  const trainees = b.employeeIds.map((e) => people.get(e)).filter(Boolean) as Employee[];
  const done: Record<Tab, boolean> = { plan: ["Test open", "Scoring", "Approval", "Done"].includes(b.status), test: ["Scoring", "Approval", "Done"].includes(b.status), results: ["Approval", "Done"].includes(b.status), approval: b.status === "Done" };
  // Teach, test and score belong to the batch's evaluator (or the conducting role, shop admin, central team).
  const run = canRun(b, me);
  if (desk && run) return isApi() ? <ServerDesk b={b} onExit={() => setDesk(false)} /> : <DeskTest b={b} trainees={trainees} onExit={() => setDesk(false)} />;
  // No paper yet (question bank or OK/NG paper): the alert stays, and the test cannot be opened.
  const paperGap = batchMissingPaper(b);
  // A short note under each step: which day is next, which test, how far marking and approval are.
  const nextDay = nextDayOf(b, t);
  const curTest = currentTest(b);
  const taughtAll = taughtOf(b, t).map((s) => s.title);
  const stepNote: Record<Tab, string> = {
    plan: done.plan ? "Done" : b.days > 1 && nextDay ? `Day ${nextDay} of ${b.days}` : taughtAll.length ? `${taughtAll.filter((s) => b.delivered.includes(s)).length} of ${taughtAll.length} taught` : "",
    test: isOpen(b) ? `${f.submitted} of ${trainees.length} submitted` : done.test ? "Done" : prePending(b, t) ? "Pre-test first" : curTest && !noEval(t) ? `${t.rules.testPlan === "prepost" && preCount(b) > 0 ? `Pre-test done · ${preCount(b)} of ${trainees.length} · ` : ""}${curTest.name} · ${fmtDay(batchDay(b, Math.min(curTest.day, b.days)))}` : "",
    results: b.status === "Scoring" ? "Marking now" : done.results ? "Done" : "",
    approval: b.status === "Approval" ? "Waiting" : b.status === "Done" ? "Approved" : "",
  };

  return (
    <Page crumbs={[{ label: "Training Evaluator", to: "/training" }, { label: b.name }]}
      meta={<><Badge tone={STATUS_TONE[b.status]}>{STATUS_LABEL[b.status]}</Badge>{b.kind === "refresher" && <Badge tone="d"><RotateCcw />Refresher</Badge>}{t.rules.testPlan === "prepost" && <Badge tone="accent">Pre-test + post-test</Badge>}</>}
      actions={<>
        {/* Attended = took the test; a missed test shows Absent. */}
        {/* Opens the attendance sheet in the app; Download is inside it. */}
        {!noEval(t) && <Button variant="ghost" onClick={() => setAttendance(true)}><ClipboardList /> Attendance</Button>}
        <Button onClick={() => setRoster(true)}><Users /> Trainees {trainees.length}</Button>
        {run && b.status === "Planned" && <HoldButton variant="ghost" onDone={() => { useEvaluation.getState().remove(b.id); navigate("/training"); }}>Delete batch</HoldButton>}
        {run && b.status !== "Done" && b.status !== "Cancelled" && <Button variant="ghost" onClick={() => { setReason(""); setCancelling(true); }}>Cancel batch</Button>}
      </>}>
      {cancelling && (
        <Dialog open onClose={() => setCancelling(false)} width={440} title="Cancel this batch" description="The batch stops. Its people are free for another batch."
          footer={<><Button variant="ghost" onClick={() => setCancelling(false)}>Keep batch</Button><Button variant="primary" disabled={!reason.trim()} onClick={() => { useEvaluation.getState().cancel(b.id, reason.trim()); setCancelling(false); }}><Check /> Cancel batch</Button></>}>
          <Field label="Reason"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} /></Field>
        </Dialog>
      )}
      <div className="flex w-full flex-col gap-3">
        {/* The batch at a glance, as short labels. The schedule itself lives on the Teach step only. */}
        <div className="flex flex-wrap items-center gap-2 px-1">
          <span className="inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1 font-semibold shadow-card"><CalendarRange className="size-4 text-primary-text" />{fmtDay(b.date)}{b.days > 1 ? ` → ${fmtDay(batchDay(b, b.days))} · ${b.days} days` : ""}</span>
          <span className="inline-flex items-center gap-2 rounded-full bg-surface py-1 pr-3 pl-1.5 font-semibold shadow-card"><CatDots ids={b.categoryIds} size={22} />{plural(trainees.length, "trainee")} · {b.categoryIds.map(catName).join(", ")}</span>
          <span className="rounded-full bg-surface px-3 py-1 font-semibold shadow-card">Shift {b.shift}</span>
          <span className="rounded-full bg-surface px-3 py-1 font-semibold shadow-card">{b.venue}</span>
          <span className="inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1 font-semibold shadow-card"><UserCheck className="size-4 text-fg-3" />{evaluatorName(b)}</span>
        </div>
        {/* Where the batch is: four steps with a line between them and a short note under each. */}
        <nav className="card-b flex items-center px-4 py-3" aria-label="Batch steps">
          {TABS.map((x, k) => (
            <Fragment key={x.id}>
              {k > 0 && <span aria-hidden className={cn("mx-3 h-[3px] min-w-6 flex-1 rounded-full", done[TABS[k - 1].id] ? "bg-ok" : "bg-line")} />}
              <button type="button" disabled={x.id === "test" && !!paperGap && !noEval(t)} title={x.id === "test" && paperGap ? "Waiting for the paper" : undefined} onClick={() => setTab(x.id)} aria-current={cur === x.id ? "step" : undefined} className={cn("flex shrink-0 items-center gap-2.5 rounded-[18px] px-3 py-1.5 text-left enabled:hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-45", cur === x.id && "bg-primary-soft enabled:hover:bg-primary-soft")}>
                <StepBubble n={k + 1} state={cur === x.id ? "current" : done[x.id] ? "done" : "todo"} />
                <span><span className={cn("block text-[1.05em] font-bold", cur === x.id && "text-primary-text")}>{x.id === "test" && noEval(t) ? "Attendance" : x.label}</span>{(x.id === "test" && paperGap ? "Waiting for the paper" : stepNote[x.id]) && <span className="t-meta block">{x.id === "test" && paperGap ? "Waiting for the paper" : stepNote[x.id]}</span>}</span>
              </button>
            </Fragment>
          ))}
        </nav>

        {/* The paper is missing: shown until it is live; the Test step stays off. */}
        {paperGap && <PaperMissing compact t={t} shopId={b.shopId} paperKey={paperGap} batch={b.name} b={b} />}
        {/* Workflows › Forming a batch: teaching starts only after the batch is approved. */}
        {b.hold && (b.hold.status === "pending"
          ? <div className="flex items-center gap-3 rounded-[14px] bg-info-soft px-4 py-2.5 text-info"><Clock className="size-4 shrink-0" /><b className="flex-1">Waiting for approval to start</b><Button size="sm" onClick={() => navigate(`/approvals/${b.hold!.requestId}`)}>Open</Button></div>
          : <div className="flex items-center gap-3 rounded-[14px] bg-warn-soft px-4 py-2.5 text-warn-ink"><Undo2 className="size-4 shrink-0" /><span className="flex-1"><b>Sent back</b>{b.hold.note ? ` · ${b.hold.note}` : ""}</span><Button size="sm" variant="primary" onClick={() => askToStart(b.id)}><Send /> Send again</Button></div>)}
        {!run && !b.hold && cur !== "approval" && (
          <p className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2.5 text-fg-2"><Lock className="size-4 shrink-0" />View only. <b>{evaluatorName(b)}</b> ({roleName(conductRole(b))}) runs this batch.{__LOCAL_DATA__ && " Switch user (top right) to act as them."}</p>
        )}
        {/* A disabled fieldset switches off every button and field inside it for people who may not run the batch. */}
        <fieldset disabled={!run} className="contents">
          {cur === "plan" && <PlanTab b={b} t={t} run={run} onSlides={() => setSlides(true)} onNext={() => setTab("test")} />}
          {cur === "test" && <TestTab b={b} t={t} trainees={trainees} onDesk={() => setDesk(true)} onPlan={() => setTab("plan")} onClosed={(pre) => setTab(pre ? "plan" : "results")} />}
        </fieldset>
        {cur === "results" && <ResultsTab b={b} t={t} trainees={trainees} run={run} onSent={() => setTab("approval")} />}
        {cur === "approval" && <ApprovalTab b={b} t={t} />}
      </div>
      <Roster open={roster} onClose={() => setRoster(false)} b={b} trainees={trainees} catName={catName} run={run} />
      {attendance && <AttendanceDialog b={b} t={t} trainees={trainees} onClose={() => setAttendance(false)} />}
      <SlidesViewer open={slides} onClose={() => setSlides(false)} material={t.material} title={t.name} />
    </Page>
  );
}

const Panel = ({ title, aside, tone = "primary", children }: { title: React.ReactNode; aside?: React.ReactNode; tone?: string; children: React.ReactNode }) => (
  <section className="card-b flex flex-col gap-3 p-5">
    <HeadBar tone={tone} className="-mx-5 -mt-5 flex-wrap"><h2 className="t-section flex-1">{title}</h2>{aside}</HeadBar>
    {children}
  </section>
);

/* ---------- Teach: the schedule as one timeline (24 Dec, option A) ----------
   Each day of the batch: its date, the sub-topics to tick as taught, and the tests held that day. The schedule is edited
   here (Edit schedule) and shown nowhere else: Test, Evaluate and Approve show only their own work. */
/** The sub-topics a batch teaches (a re-training batch only its focus) and the ones planned on one day. */
const taughtOf = (b: Batch, t: Training) => (b.focus?.length ? t.subtopics.filter((s) => b.focus!.includes(s.title)) : t.subtopics);
const topicsOnDay = (b: Batch, t: Training, d: number) => taughtOf(b, t).filter((s) => b.days <= 1 || topicDays(b, s.title).includes(d));
/** The first day with something still to do (a sub-topic to teach or a test to hold); undefined when all are done. */
const nextDayOf = (b: Batch, t: Training) => {
  const held = (id: string) => (b.taken ?? []).some((y) => y.testId === id);
  const tests = testsOf(b);
  for (let d = 1; d <= Math.max(1, b.days); d++) if (topicsOnDay(b, t, d).some((s) => !b.delivered.includes(s.title)) || tests.some((x) => Math.min(x.day, b.days) === d && !held(x.id))) return d;
  return undefined;
};
function PlanTab({ b, t, run, onSlides, onNext }: { b: Batch; t: Training; run: boolean; onSlides: () => void; onNext: () => void }) {
  const f = batchFacts(b);
  const locked = !editable(b) || isOpen(b);
  const E = useEvaluation.getState();
  const [editing, setEditing] = useState(false);
  // Issue 13: Teach Day N opens that day's sub-topics on their own, in schedule order.
  const [teach, setTeach] = useState<number | null>(null);
  const countFor = (s: string) => (f.paper?.questions ?? []).filter((q) => q.subtopic === s).length;
  const toggle = (s: string) => E.update(b.id, (x) => ({ ...x, delivered: x.delivered.includes(s) ? x.delivered.filter((y) => y !== s) : [...x.delivered, s] }));
  const all = taughtOf(b, t).map((s) => s.title);
  const doneCount = all.filter((s) => b.delivered.includes(s)).length;
  const pres = preCount(b);
  const preFirst = prePending(b, t);
  const tests = testsOf(b);
  const cur = currentTest(b);
  const held = (id: string) => (b.taken ?? []).some((y) => y.testId === id);
  const days = Array.from({ length: Math.max(1, b.days) }, (_, i) => i + 1);
  const next = nextDayOf(b, t);
  const missing = untaughtFor(b, t);
  const goLabel = noEval(t) ? "Mark attendance" : isOjt(t) ? "Go to station checks" : usesOkNg(t) ? "Go to OK/NG check" : "Go to test";
  const canEdit = run && !["Approval", "Done"].includes(b.status);
  const tickAll = () => E.update(b.id, (x) => ({ ...x, delivered: doneCount === all.length ? x.delivered.filter((s) => !all.includes(s)) : [...new Set([...x.delivered, ...all])] }));
  if (teach !== null) return <TeachDay b={b} t={t} day={teach} locked={locked} onSlides={onSlides} onClose={() => setTeach(null)} />;
  return (
    <Panel tone="ok" title="Schedule" aside={<>
      {all.length > 0 && <span className="t-meta">{doneCount} of {all.length} sub-topics taught</span>}
      <Button size="sm" onClick={onSlides}><Presentation /> Present slides</Button>
      {!locked && all.length > 1 && <Button size="sm" variant="ghost" onClick={tickAll}>{doneCount === all.length ? "Untick all" : "Tick all"}</Button>}
      {canEdit && <Button size="sm" onClick={() => setEditing(true)}><Pencil /> Edit schedule</Button>}
    </>}>
      {b.focus?.length ? <div className="flex items-center gap-2 rounded-[14px] bg-accent-soft px-3 py-2 text-accent-ink"><RotateCcw className="size-4" />Re-training: only {b.focus.join(", ")}.</div>
        : b.retestOnly ? <div className="flex items-center gap-2 rounded-[14px] bg-accent-soft px-3 py-2 text-accent-ink"><RotateCcw className="size-4" />Re-training: whole training. Each person retests only what they failed.</div> : null}
      {preFirst && <div className="flex items-center gap-2 rounded-[14px] bg-info-soft px-3 py-2 text-info"><Clock className="size-4" /><span className="flex-1">Pre-test first, before teaching. Complete the pre-test before marking topics taught.</span>{batchMissingPaper(b) ? <span className="font-semibold">Waiting for the paper</span> : <Button size="sm" variant="primary" onClick={onNext}>Go to pre-test</Button>}</div>}
      {pres > 0 && !preFirst && doneCount === 0 && <div className="flex items-center gap-2 rounded-[14px] bg-ok-soft px-3 py-2 text-ok-ink"><CircleCheck className="size-4" />Pre-test done by {plural(pres, "person", "people")}. Now teach.</div>}
      <ol className="flex flex-col">
        {days.map((d, i) => {
          const date = batchDay(b, d);
          const list = topicsOnDay(b, t, d);
          const dayTests = tests.filter((x) => Math.min(Math.max(1, x.day), days.length) === d);
          const done = next === undefined || d < next;
          const now = d === next;
          return (
            <DayShell key={d} index={i} last={d >= days.length} date={date} prevDate={i > 0 ? batchDay(b, d - 1) : undefined} state={done ? "done" : now ? "now" : "todo"} label={`Day ${d}`}>
              <>
                  {now && !locked && !preFirst && list.length > 0 && (
                    <div className="flex"><Button variant="primary" onClick={() => setTeach(d)}><Presentation /> {b.days > 1 ? `Teach Day ${d}` : "Teach"}</Button></div>
                  )}
                  {list.map((s) => {
                    const on = b.delivered.includes(s.title);
                    const parts = b.days > 1 ? topicDays(b, s.title) : [];
                    const meta = [parts.length > 1 && `Part ${parts.indexOf(d) + 1} of ${parts.length}`, usesPaper(t) && plural(countFor(s.title), "question")].filter(Boolean).join(" · ");
                    return (
                      <button key={s.id} type="button" aria-pressed={on} disabled={locked} onClick={() => toggle(s.title)} className={cn("flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-3 text-left enabled:hover:bg-hover", on && "bg-ok-soft enabled:hover:bg-ok-soft")}>
                        <span className={cn("grid size-6 shrink-0 place-items-center rounded-[8px] shadow-[inset_0_0_0_2px_var(--line-strong)]", on && "bg-ok text-white shadow-none")}>{on && <Check className="size-4" strokeWidth={3} />}</span>
                        <span className="min-w-0 flex-1 font-semibold">{s.title}</span>
                        {meta && <span className="t-meta shrink-0">{meta}</span>}
                      </button>
                    );
                  })}
                  {!list.length && !dayTests.length && <p className="py-3 text-fg-3">Nothing planned on this day.</p>}
                  {dayTests.map((x) => {
                    const h = held(x.id);
                    const isCur = cur?.id === x.id;
                    const noPaper = !!batchMissingPaper(b);
                    const ready = isCur && !preFirst && !missing.length && !noPaper && (b.status === "Planned" || b.status === "Training");
                    const last = tests.length > 1 && x.id === tests[tests.length - 1].id;
                    return (
                      <div key={x.id} className={cn("flex flex-wrap items-center gap-3 rounded-[14px] bg-surface px-3 py-2.5", h ? "shadow-[inset_0_0_0_1.5px_var(--ok)]" : "shadow-[inset_0_0_0_1.5px_var(--primary)]")}>
                        {h ? <CircleCheck className="size-5 text-ok" /> : <ClipboardList className="size-5 text-primary-text" />}
                        <b className={h ? "text-ok-ink" : "text-primary-text"}>{noEval(t) ? "Attendance" : x.name}</b>
                        {!noEval(t) && <span className="t-meta">{topicsLabel(x)}{last ? ` · passed by ${(b.finalBy ?? "final") === "average" ? "the average of all tests" : "this test"}` : ""}</span>}
                        <span className="ml-auto">
                          {h ? <Badge tone="ok">Held</Badge>
                            : ready ? <Button size="sm" variant="primary" onClick={onNext}>{goLabel} <ArrowRight /></Button>
                            : isCur && isOpen(b) ? <Button size="sm" onClick={onNext}>Open now <ArrowRight /></Button>
                            : isCur && noPaper ? <span className="t-meta font-semibold text-warn-ink">Waiting for the paper</span>
                            : isCur && preFirst ? <span className="t-meta">After the pre-test</span>
                            : isCur && missing.length ? <span className="t-meta">After {missing.join(", ")} {missing.length === 1 ? "is" : "are"} ticked</span>
                            : null}
                        </span>
                      </div>
                    );
                  })}
              </>
            </DayShell>
          );
        })}
      </ol>
      {taughtOf(b, t).length === 0 && <p className="text-fg-3">This training has no sub-topics{usesPaper(t) ? ", so the whole paper is used" : ""}.</p>}
      {editing && <ScheduleDialog b={b} t={t} onClose={() => setEditing(false)} />}
    </Panel>
  );
}

/** Issue 13: one day of teaching. That day's sub-topics in schedule order (a sub-topic over several days shows its
    part), Present slides, a tick per sub-topic, and "Day N taught" to tick them all and go back to the schedule. */
function TeachDay({ b, t, day, locked, onSlides, onClose }: { b: Batch; t: Training; day: number; locked: boolean; onSlides: () => void; onClose: () => void }) {
  const E = useEvaluation.getState();
  const list = topicsOnDay(b, t, day);
  const titles = list.map((s) => s.title);
  const left = titles.filter((s) => !b.delivered.includes(s));
  const toggle = (s: string) => E.update(b.id, (x) => ({ ...x, delivered: x.delivered.includes(s) ? x.delivered.filter((y) => y !== s) : [...x.delivered, s] }));
  const finish = () => { if (left.length) E.update(b.id, (x) => ({ ...x, delivered: [...new Set([...x.delivered, ...titles])] })); toast(`${b.days > 1 ? `Day ${day}` : "Teaching"} marked taught`, { tone: "ok" }); onClose(); };
  return (
    <Panel tone="ok" title={b.days > 1 ? `Day ${day} · ${fmtDay(batchDay(b, day))}` : "Teach"} aside={<>
      <Button size="sm" onClick={onSlides}><Presentation /> Present slides</Button>
      <Button size="sm" variant="ghost" onClick={onClose}><ChevronLeft /> Back to the schedule</Button>
    </>}>
      <ol className="flex flex-col gap-2">
        {list.map((s, k) => {
          const on = b.delivered.includes(s.title);
          const parts = b.days > 1 ? topicDays(b, s.title) : [];
          return (
            <li key={s.id}>
              <button type="button" aria-pressed={on} disabled={locked} onClick={() => toggle(s.title)} className={cn("flex w-full items-center gap-4 rounded-[16px] bg-subtle px-4 py-4 text-left enabled:hover:bg-hover", on && "bg-ok-soft enabled:hover:bg-ok-soft")}>
                <span className="num grid size-9 shrink-0 place-items-center rounded-full bg-surface font-bold shadow-card">{k + 1}</span>
                <span className="min-w-0 flex-1"><span className="block text-[1.25em] font-bold">{s.title}</span>{parts.length > 1 && <span className="t-meta">Part {parts.indexOf(day) + 1} of {parts.length}</span>}</span>
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-[8px] shadow-[inset_0_0_0_2px_var(--line-strong)]", on && "bg-ok text-white shadow-none")}>{on && <Check className="size-4" strokeWidth={3} />}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {!locked && <div className="flex justify-end"><Button variant="primary" size="lg" onClick={finish}><Check /> {b.days > 1 ? `Day ${day} taught` : "All taught"}</Button></div>}
    </Panel>
  );
}

/* ---------- Test: pre-test (when asked) and post-test, on trainees' devices or this desktop ---------- */
/** Phones and this desktop are scored by themselves; paper and screen are marked by the evaluator (typed or Excel). */
export const SHARE: { id: ShareMode; label: string; note: string; icon: typeof QrCode }[] = [
  { id: "devices", label: "Trainees' phones", note: "They scan the QR · scored by itself", icon: QrCode },
  { id: "desk", label: "On this desktop", note: "One at a time · scored by itself", icon: Monitor },
  { id: "paper", label: "Printed paper", note: "You type the marks or upload Excel", icon: Printer },
  { id: "screen", label: "Shown on the screen", note: "You type the marks or upload Excel", icon: Presentation },
];
function TestTab({ b, t, trainees, onDesk, onPlan, onClosed }: { b: Batch; t: Training; trainees: Employee[]; onDesk: () => void; onPlan: () => void; onClosed: (pre: boolean) => void }) {
  const f = batchFacts(b);
  const E = useEvaluation.getState();
  const [share, setShare] = useState<ShareMode>(b.share);
  // The evaluator picks the time limit just before starting each test; it is not remembered for the next one.
  const [limit, setLimit] = useState<number | undefined>(undefined);
  // Pre-test + post-test works with every way of scoring; the pre-test comes first, before teaching.
  const preNext = prePending(b, t);
  if (noEval(t)) return <AttendanceOnly b={b} t={t} trainees={trainees} onClosed={() => onClosed(false)} />;
  // No test (or check) of a sub-topic before it is taught. The pre-test comes before teaching, so it is not held back.
  const missing = !preNext && (b.status === "Planned" || b.status === "Training") ? untaughtFor(b, t) : [];
  if (missing.length) {
    const cur = currentTest(b);
    return (
      <Panel title={cur && testsOf(b).length > 1 ? `${testLabel(b)} · ${topicsLabel(cur)}` : "Test"}>
        <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-warn-ink">
          <TriangleAlert className="size-5 shrink-0" />
          <span className="min-w-0 flex-1"><b>Teach {missing.length === 1 ? missing[0] : `${missing.length} sub-topics`} first.</b>{missing.length > 1 && <span className="block">{missing.join(", ")}</span>}</span>
          <Button variant="primary" onClick={onPlan}>Go to Teach <ArrowRight /></Button>
        </div>
      </Panel>
    );
  }
  if (isOjt(t)) return <StationChecks b={b} t={t} trainees={trainees} pre={preNext} onClosed={() => onClosed(preNext)} />;
  if (usesOkNg(t)) return <OkNgChecks b={b} t={t} trainees={trainees} pre={preNext} onClosed={() => onClosed(preNext)} />;
  if (!usesPaper(t)) return <ManualResults b={b} t={t} trainees={trainees} pre={preNext} onClosed={() => onClosed(preNext)} />;
  const gap = batchMissingPaper(b);
  if (!f.paper || gap) return <Panel title="Test"><PaperMissing compact t={t} shopId={b.shopId} paperKey={gap ?? batchPaperKey(b)} batch={b.name} b={b} /></Panel>;

  if (b.status === "Planned" || b.status === "Training") {
    const qs = preNext ? preTestQuestions(f.paper) : batchQuestions(f.paper, testTopicsOf(b));
    const blocked = !qs.length;
    const cur = currentTest(b);
    // The pre-test has the same four ways as the post-test (24 Dec); its score is only shown, it never decides the pass.
    const modes = SHARE;
    const mode = modes.some((s) => s.id === share) ? share : modes[0].id;
    const open = () => {
      E.openTest(b.id, mode, limit);
      // A test taken in the app stays here: the open Test tab is the live test (attendance, start, who submitted).
      if (mode === "paper") openTestPaper(b, t, "print", preNext, limit);
      if (mode === "screen") openTestPaper(b, t, "screen", preNext, limit);
      // A post-test on paper / the screen goes straight to marking; a pre-test's marks are entered here, then teaching starts.
      if (isManualMode(mode) && !preNext) onClosed(false);
    };
    return (
      <Panel title={preNext ? "Pre-test, before the training" : `${testLabel(b)}${cur ? ` · ${topicsLabel(cur)}` : ""}`} aside={<>
        {(b.preAttempts || preCount(b) > 0) && <Badge tone="ok"><Check />Pre-test done</Badge>}
        <Button size="sm" disabled={blocked} onClick={() => openTestPaper(b, t, "print", preNext)}><Printer /> Print paper</Button>
      </>}>
        <p className="text-fg-2">How will trainees take it?</p>
        <div className="grid grid-cols-2 gap-2">
          {modes.map((s) => ({ ...s, on: mode === s.id })).map((s) => (
            <button key={s.id} type="button" aria-pressed={s.on} onClick={() => setShare(s.id)} className={cn("flex items-center gap-3 rounded-[18px] px-4 py-3 text-left shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-hover", s.on && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
              <span className="grid size-11 place-items-center rounded-[14px] bg-surface text-primary-text shadow-card"><s.icon className="size-6" /></span>
              <span className="flex-1"><span className="block font-semibold">{s.label}</span><span className="t-meta">{s.note}</span></span>
              {s.on && <Check className="size-5 text-primary-text" />}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-5 rounded-[14px] bg-subtle px-4 py-2.5 text-fg-2"><span><b className="num text-fg">{qs.length}</b> questions{preNext ? " (objective, whole paper)" : cur?.topics.length ? " on this test's sub-topics that were taught" : " on the topics taught"}</span><span><b className="num text-fg">{trainees.length}</b> trainees</span></div>
        <LimitPick value={limit} onChange={setLimit} />
        {!preNext && !qs.length && <div className="flex items-center gap-2 rounded-[14px] bg-warn-soft px-3 py-2 text-warn"><TriangleAlert className="size-4" /><span className="flex-1">{cur?.topics.length ? `Tick ${cur.topics.join(", ")} as taught first.` : "No topics taught yet."}</span><Button size="sm" onClick={onPlan}>Topics taught</Button></div>}
        <div className="flex justify-end"><Button variant="primary" size="lg" disabled={blocked || !trainees.length} onClick={open}>{isManualMode(mode) ? <><Pencil /> {mode === "paper" ? "Print and enter marks" : "Show and enter marks"}</> : <><Send /> {preNext ? "Open pre-test" : "Open test"}</>}</Button></div>
      </Panel>
    );
  }
  if (!isOpen(b)) return <Panel title="Test closed"><p className="text-fg-2">The test is closed. See Results.</p></Panel>;
  // A pre-test on paper or on the screen: the evaluator marks the papers with the answer key and types each score.
  if (b.status === "Pre-test open" && isManualMode(b.share)) return <ManualResults b={b} t={t} trainees={trainees} pre onClosed={() => onClosed(true)} />;
  const close = () => { const pre = b.status === "Pre-test open"; E.closeTest(b.id); onClosed(pre); };
  // Issue 42 (api): phones or this desktop run on the server: attendance, start, live list, auto close.
  if (isApi() && (b.share === "devices" || b.share === "desk")) return <LiveTest b={b} t={t} onDesk={onDesk} onClose={close} onClosed={onClosed} />;
  const state = (p: Employee) => {
    const a = b.attempts[p.id];
    if (!a) return { label: "Not joined", tone: "text-fg-3", icon: CircleDashed };
    if (a.status === "Submitted") return { label: "Submitted", tone: "text-ok", icon: CircleCheck };
    return { label: `Answering · ${Object.keys(a.answers).length} of ${f.questions.length}`, tone: "text-info", icon: Clock };
  };
  return (
    <div className="grid grid-cols-[380px_minmax(0,1fr)] gap-3">
      <Panel title={b.status === "Pre-test open" ? "Pre-test is open" : "Test is open"}>
        {b.share === "devices" ? (
          <div className="flex flex-col items-center gap-2 rounded-[18px] bg-subtle p-4">
            <QrView value={testLink(batchTestCode(b.id, b.employeeIds.length))} size={260} />
            <span className="t-label">Test code</span>
            <span className="num text-[2.2em] tracking-[0.3em]">{batchTestCode(b.id, b.employeeIds.length)}</span>
          </div>
        ) : <div className="flex items-center gap-3 rounded-[18px] bg-subtle p-4"><Monitor className="size-8 text-fg-3" /><span className="font-semibold">Trainees take it here, one at a time.</span></div>}
        {b.limit && <p className="t-meta">Time limit: {b.limit.min} minutes each{b.share === "desk" ? ", counted from the first question" : ""}.</p>}
        <Button variant="secondary" onClick={onDesk}><Monitor /> Take it on this desktop</Button>
        {__LOCAL_DATA__ && <Button variant="ai" onClick={() => E.simulateAll(b.id)}><Sparkles /> Simulate answers (prototype)</Button>}
      </Panel>
      <Panel tone="lane-c" title={`${f.submitted} of ${trainees.length} submitted`} aside={<Button variant="primary" onClick={close}><Check /> {b.status === "Pre-test open" ? "Close pre-test" : "Close test"}</Button>}>
        <ul className="grid grid-cols-2 gap-1.5">
          {trainees.map((p) => { const s = state(p); return (
            <li key={p.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5"><s.icon className={cn("size-5", s.tone)} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span><span className={cn("text-[0.875em] font-semibold", s.tone)}>{s.label}</span></li>
          ); })}
        </ul>
      </Panel>
    </div>
  );
}

/** No evaluation: there is no test. The trainer marks who attended; attending is the pass. */
function AttendanceOnly({ b, t, trainees, onClosed }: { b: Batch; t: Training; trainees: Employee[]; onClosed: () => void }) {
  const E = useEvaluation.getState();
  const locked = !editable(b);
  return (
    <Panel tone="accent" title="Mark who attended" aside={<span className="t-meta">No evaluation · {roleName(t.evaluatorRole)}</span>}>
      <ul className="flex flex-col gap-1.5">
        {trainees.map((p) => { const v = b.manual?.[p.id]; return (
          <li key={p.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
            <Button size="sm" variant={v !== undefined && v >= 0 ? "primary" : "secondary"} disabled={locked} onClick={() => E.setManual(b.id, p.id, 100)}><Check /> Attended</Button>
            <Button size="sm" variant={v === -1 ? "primary" : "ghost"} disabled={locked} onClick={() => E.setManual(b.id, p.id, -1)}><UserX /> Absent</Button>
          </li>
        ); })}
      </ul>
      {!locked && <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => trainees.forEach((p) => b.manual?.[p.id] === undefined && E.setManual(b.id, p.id, 100))}>Mark the rest attended</Button>
        <Button variant="primary" disabled={!trainees.every((p) => b.manual?.[p.id] !== undefined)} onClick={() => { E.update(b.id, (x) => ({ ...x, status: "Scoring", delivered: x.delivered.length ? x.delivered : t.subtopics.map((s) => s.title) }), "Attendance entered"); onClosed(); }}>Done, see results <ArrowRight /></Button>
      </div>}
    </Panel>
  );
}

/** A system (API) or an Excel upload: the result of each trainee is typed in (the prototype has no
    live system). With sub-topics: marks per sub-topic, the result is their average and each needs its own minimum.
    `pre`: the pre-test score, before teaching (it never decides the pass). */
function ManualResults({ b, t, trainees, pre, onClosed }: { b: Batch; t: Training; trainees: Employee[]; pre: boolean; onClosed: () => void }) {
  const E = useEvaluation.getState();
  const locked = !editable(b) && b.status !== "Test open";
  const mark = passMark(t);
  const source = t.rules.method === "API" ? `From ${t.rules.api.system}` : `Marks typed in or from Excel · ${roleName(t.evaluatorRole)}`;
  const toScoring = (what: string) => { E.update(b.id, (x) => ({ ...x, status: "Scoring", delivered: x.delivered.length ? x.delivered : t.subtopics.map((s) => s.title) }), what); onClosed(); };
  // A pre-test given on paper or on the screen: the same marking as a post-test (answer key, typed score or Excel).
  const onPaper = usesPaper(t) && isManualMode(b.share);
  if (pre) return (
    <Panel tone="accent" title={onPaper ? `Pre-test ${b.share === "paper" ? "on paper" : "on the screen"} · enter the scores` : "Pre-test, before the training"} aside={onPaper ? <>
      <span className="t-meta">Only shown, never counts for the result</span>
      <Button size="sm" onClick={() => openTestPaper(b, t, "key", true)}><KeyRound /> Answer key</Button>
      {!locked && <MarksFiles b={b} t={t} trainees={trainees} pre />}
    </> : <span className="t-meta">{source} · only the post-test decides the pass</span>}>
      <ul className="flex flex-col gap-1.5">
        {trainees.map((p) => { const v = b.manualPre?.[p.id]; return (
          <li key={p.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
            <Button size="sm" variant={v === -1 ? "primary" : "ghost"} disabled={locked} onClick={() => E.setManualPre(b.id, p.id, v === -1 ? undefined : -1)}><UserX /> Absent</Button>
            <Stepper disabled={locked || v === -1} value={v !== undefined && v >= 0 ? v : 0} min={0} max={100} step={5} suffix="%" onChange={(n) => E.setManualPre(b.id, p.id, n)} label={`${p.name} pre-test score`} />
          </li>
        ); })}
      </ul>
      {!locked && <div className="flex justify-end"><Button variant="primary" disabled={!trainees.every((p) => b.manualPre?.[p.id] !== undefined)} onClick={() => { E.endPre(b.id); onClosed(); }}>Pre-test done, start teaching <ArrowRight /></Button></div>}
    </Panel>
  );
  // With sub-topics: marks per sub-topic; the result is their average, and each must reach its own minimum.
  if (t.subtopics.length) {
    // Each person gets marks only for what their retest covers (same rule as the score).
    const subsOf = (p: Employee) => (partialRetest(b, p.id) ? t.subtopics.filter((s) => judgedTopicsOf(b, t, p.id).includes(s.title)) : t.subtopics);
    const done = (p: Employee) => b.manual?.[p.id] === -1 || subsOf(p).every((s) => b.manualSubs?.[p.id]?.[s.title] !== undefined);
    return (
      <Panel tone="accent" title="Enter marks" aside={<span className="t-meta">{source} · pass from {mark}% average · each sub-topic its own minimum</span>}>
        <ul className="flex flex-col gap-2">
          {trainees.map((p) => { const v = b.manual?.[p.id]; const own = b.manualSubs?.[p.id] ?? {}; return (
            <li key={p.id} className="flex flex-col gap-2 rounded-[14px] bg-subtle px-3 py-2.5">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
                {v !== undefined && v >= 0 && <Badge tone={v >= mark ? "ok" : "bad"}>Average {v}%</Badge>}
                <Button size="sm" variant={v === -1 ? "primary" : "ghost"} disabled={locked} onClick={() => E.setManual(b.id, p.id, v === -1 ? undefined : -1)}><UserX /> Absent</Button>
              </div>
              {v !== -1 && <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2">
                {subsOf(p).map((s) => { const m = own[s.title]; const min = subMarkOf(t, s.title); return (
                  <span key={s.id} className={cn("flex items-center gap-2 rounded-[12px] bg-surface px-2.5 py-1.5", m !== undefined && m < min && "shadow-[inset_0_0_0_1.5px_var(--bad)]")}>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[0.875em] font-semibold">{s.title}</span><span className="t-meta">{min > 0 ? `min ${min}%` : "No criteria"}</span></span>
                    <Stepper disabled={locked} value={m ?? 0} min={0} max={100} step={5} suffix="%" onChange={(n) => E.setManualSub(b.id, p.id, s.title, n)} label={`${s.title} marks`} />
                  </span>
                ); })}
              </div>}
            </li>
          ); })}
        </ul>
        {!locked && <div className="flex justify-end"><Button variant="primary" disabled={!trainees.every(done)} onClick={() => toScoring("Marks entered")}>Done, see results <ArrowRight /></Button></div>}
      </Panel>
    );
  }
  return (
    <Panel tone="accent" title="Enter results" aside={<span className="t-meta">{source} · pass from {mark}%</span>}>
      <ul className="flex flex-col gap-1.5">
        {trainees.map((p) => {
          const v = b.manual?.[p.id];
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></span>
              <Button size="sm" variant={v === -1 ? "primary" : "ghost"} disabled={locked} onClick={() => E.setManual(b.id, p.id, v === -1 ? undefined : -1)}><UserX /> Absent</Button>
              {v !== undefined && v >= 0 && <Badge tone={v >= mark ? "ok" : "bad"}>{v >= mark ? "Pass" : "Not yet"}</Badge>}
              <Stepper disabled={locked || v === -1} value={v !== undefined && v >= 0 ? v : 0} min={0} max={100} step={5} suffix="%" onChange={(n) => E.setManual(b.id, p.id, n)} label={`${p.name} score`} />
            </li>
          );
        })}
      </ul>
      {!locked && <div className="flex justify-end"><Button variant="primary" disabled={!trainees.every((p) => b.manual?.[p.id] !== undefined)} onClick={() => toScoring("Results entered")}>Done, see results <ArrowRight /></Button></div>}
    </Panel>
  );
}

/* ---------- Results: score written answers, retest, download, send for approval ---------- */
function ResultsTab({ b, t, trainees, run, onSent }: { b: Batch; t: Training; trainees: Employee[]; run: boolean; onSent: () => void }) {
  const f = batchFacts(b);
  const E = useEvaluation.getState();
  const [open, setOpen] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveDate, setMoveDate] = useState(daysFrom(1));
  const batches = useEvaluation((s) => s.batches);
  // Several tests: while a test is marked the rows are that test; once every test is saved they are the batch result.
  const cur = currentTest(b);
  const multi = testsOf(b).length > 1;
  const scoring = b.status === "Scoring" && !!cur;
  const summary = multi && (b.taken?.length ?? 0) > 0 ? <TestsTable b={b} t={t} trainees={trainees} /> : null;
  if (!["Scoring", "Approval", "Done"].includes(b.status)) return <Panel tone="accent" title="Results">{summary ?? <p className="text-fg-3">Results appear after the test is closed.</p>}</Panel>;
  // Marks are typed (or uploaded) for a test given on paper or on the screen, and can replace any automatic score.
  const typed = scoring && run && !isOjt(t) && !usesOkNg(t) && !noEval(t);
  // A trainee's answer sheet (paper tests): their answers, or the marks typed / uploaded for them.
  const sheetFor = (id: string) => !isOjt(t) && !usesOkNg(t) && !noEval(t) && (scoring || !!b.attempts[id] || b.manual?.[id] !== undefined);
  const rows = trainees.map((p) => ({ p, s: scoring ? scoreOf(b, p.id) : finalScoreOf(b, p.id), pre: scoreOf(b, p.id, true) }));
  const more = scoring && testsOf(b).indexOf(cur!) < testsOf(b).length - 1;
  const passed = rows.filter((r) => r.s?.pass).length, failed = rows.filter((r) => r.s?.pass === false).length, toScore = rows.filter((r) => r.s && r.s.pending > 0).length;
  // Issue 42: marked present but nothing submitted = 0, "Not submitted"; never absent, never moved as an absentee.
  const notSub = (id: string) => scoring && !!b.present?.[id];
  const absent = rows.filter((r) => !r.s && !notSub(r.p.id)).length, unsent = rows.filter((r) => !r.s && notSub(r.p.id)).length;
  const gains = rows.filter((r) => r.s && r.pre).map((r) => r.s!.pct - r.pre!.pct);
  const gain = gains.length ? Math.round(gains.reduce((a, c) => a + c, 0) / gains.length) : null;
  // Written questions differ per trainee when the paper draws from a bank.
  const writtenOf = (empId: string) => batchQuestions(f.paper, b.delivered, seedOf(b, empId)).filter((q) => q.type === "subjective");
  const exportCsv = () => downloadCsv(`${b.id}-${t.name}-results.csv`, [["Employee ID", "Name", "Training", "Category", "Date", "Pre-test (%)", "Score (%)", "Result", "Why not yet", "Attempts"], ...rows.map(({ p, s, pre }) => [p.empId, p.name, t.name, p.categoryId, b.date, pre ? String(pre.pct) : "", s ? String(s.pct) : "", !s ? "Absent" : s.pass === null ? "To score" : s.pass ? "Pass" : "Not yet", s?.pass === false ? missText(missesOf(t, s.subs)) : "", String((b.earlier?.[p.id]?.length ?? 0) + (s ? 1 : 0))])]);
  return (
    <Panel tone="accent" title={scoring && multi ? `Evaluate · ${testLabel(b)}` : "Evaluate"} aside={<>
      {/* The results file only once the evaluation is complete (sent for approval or approved). */}
      {(b.status === "Approval" || b.status === "Done") && <Button size="sm" variant="ghost" onClick={exportCsv}><Download /> Download results</Button>}
      {/* Paper / screen tests: the answer key of the very paper handed out, to mark it. */}
      {scoring && isManualMode(b.share) && usesPaper(t) && <Button size="sm" onClick={() => openTestPaper(b, t, "key")}><KeyRound /> Answer key</Button>}
      {typed && <MarksFiles b={b} t={t} trainees={trainees} />}
      {more && run && <Button variant="primary" disabled={toScore > 0} title={toScore ? "Score the written answers first" : undefined} onClick={() => { E.saveTest(b.id); toast(`${cur!.name} saved. Teaching goes on until the next test.`, { tone: "ok" }); }}><Check /> Save {cur!.name}</Button>}
      {!more && b.status === "Scoring" && run && <Button variant="primary" disabled={toScore > 0} title={toScore ? "Score the written answers first" : undefined} onClick={() => { E.sendForApproval(b.id); onSent(); }}><Send /> Send for approval</Button>}
    </>}>
      {summary}
      {scoring && isManualMode(b.share) && <p className="flex items-center gap-2 rounded-[14px] bg-info-soft px-3 py-2 text-info"><Pencil className="size-4" />Given {b.share === "paper" ? "on paper" : "on the screen"}: type each trainee's marks, or upload them from Excel.</p>}
      <div className="flex flex-wrap gap-2">
        <Badge tone="ok">{passed} passed</Badge>{failed > 0 && <Badge tone="bad">{failed} not yet</Badge>}{toScore > 0 && <Badge tone="warn">{toScore} to mark</Badge>}{unsent > 0 && <Badge tone="bad">{unsent} not submitted</Badge>}{absent > 0 && <Badge>{absent} absent</Badge>}
        {gain !== null && <Badge tone="primary">{gain >= 0 ? "+" : ""}{gain} points from pre-test</Badge>}
        <span className="t-meta">{b.paper ? `Paper v${b.paper.version} (fixed when the test opened) · ` : ""}Pass mark {passMark(t, f.paper)}%{f.paper?.groups.length ? ` and every group's own mark (${f.paper.groups.map((g) => `${g.name} ${g.pass}%`).join(", ")})` : ""}</span>
      </div>
      {/* With several tests a missed test counts 0 instead: absentees stay in the batch. */}
      {absent > 0 && !multi && !isManualMode(b.share) && (
        <div className="flex items-center gap-3 rounded-[14px] bg-warn-soft px-3 py-2.5">
          <UserX className="size-5 text-warn" />
          <span className="min-w-0 flex-1"><b>{plural(absent, "person", "people")} absent</b><span className="t-meta block truncate">{rows.filter((r) => !r.s && !notSub(r.p.id)).map((r) => r.p.name).join(", ")}: no test result</span></span>
          <Button disabled={!run} onClick={() => setMoving(true)}><Plus /> Move {absent === 1 ? "the absentee" : `all ${absent} absentees`} to a new batch</Button>
        </div>
      )}
      {(b.moved ?? []).map((m) => { const nb = batches.find((x) => x.id === m.to); return (
        <div key={m.to} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
          <ArrowRight className="size-5 text-fg-3" />
          <span className="flex-1">{plural(m.empIds.length, "absentee")} moved to <b>{nb?.name ?? m.to}</b></span>
          {nb && <Button size="sm" onClick={() => navigate(batchPath(nb))}>Open</Button>}
        </div>
      ); })}
      {/* One line per trainee; their answer sheet opens on a click. With several tests, once all are saved the
          table above already shows every score and the result. */}
      {(!multi || scoring) && <ul className="flex flex-col gap-1">
        {rows.map(({ p, s, pre }) => {
          const mine = writtenOf(p.id);
          const toMark = mine.filter((q) => answerMarks(q, b.attempts[p.id]?.answers[q.id]) === null).length;
          const sheet = sheetFor(p.id);
          return (
            <li key={p.id}>
              <button type="button" disabled={!sheet} onClick={() => setOpen(p.id)} className="flex w-full items-center gap-3 rounded-[16px] bg-subtle px-3 py-2.5 text-left enabled:hover:bg-hover">
                <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="truncate font-semibold">{p.name}</span>{scoring && b.edited?.includes(p.id) && <Badge tone="info">Changed</Badge>}</span><span className="t-meta">{p.empId}</span></span>
                {pre && <span className="t-meta w-24 text-right">pre-test {pre.pct}%</span>}
                {isOjt(t) && b.checks?.[p.id] && <NgSteps b={b} empId={p.id} />}
                {s?.pass === false && missesOf(t, s.subs).length > 0 && <span className="t-meta max-w-[260px] truncate text-bad" title={`Not yet: ${missText(missesOf(t, s.subs))}`}>Not yet: {missLabel(missesOf(t, s.subs))}</span>}
                <span className="w-28 text-right">{!s ? null : toMark > 0 ? <Badge tone="warn">{toMark} to mark</Badge> : mine.length > 0 && b.attempts[p.id] ? <span className="t-meta">All marked</span> : null}</span>
                {/* B2.6: marks got of the paper's total (server score). */}
                {b.attempts[p.id]?.seeded?.marksTotal ? <span className="t-meta num w-20 text-right">{b.attempts[p.id]!.seeded!.marksGot ?? 0} / {b.attempts[p.id]!.seeded!.marksTotal} marks</span> : null}
                <span className="num w-14 text-right text-[1.25em]">{s ? `${s.pct}%` : "–"}</span>
                <span className="w-24">{!s ? (notSub(p.id) ? <Badge tone="bad">Not submitted</Badge> : <Badge>Absent</Badge>) : s.pass === null ? (toMark ? null : <Badge tone="warn">To score</Badge>) : s.pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Not yet</Badge>}</span>
                {sheet ? <ChevronRight className="size-5 shrink-0 text-fg-3" /> : <span className="w-5" />}
              </button>
            </li>
          );
        })}
      </ul>}
      {open && <AnswerSheet key={open} b={b} t={t} trainees={trainees} empId={open} canMark={scoring && run} typed={typed} onMove={setOpen} onClose={() => setOpen(null)} />}
      {moving && (
        <Dialog open onClose={() => setMoving(false)} width={440} title="Move absentees to a new batch" description={`${plural(absent, "person", "people")} for ${t.name}. They leave this batch.`}
          footer={<><Button variant="ghost" onClick={() => setMoving(false)}>Cancel</Button><Button variant="primary" disabled={!moveDate} onClick={() => { E.moveAbsentees(b.id, moveDate); setMoving(false); }}><Check /> Form new batch</Button></>}>
          <Field label="New batch date"><Input type="date" value={moveDate} onChange={(e) => setMoveDate(e.target.value)} /></Field>
        </Dialog>
      )}
    </Panel>
  );
}

/** Type one trainee's marks for the current test (a test on paper or on the screen): one % or one per sub-topic of
    the test (the score is their average). Absent is set on the answer sheet. */
function MarksEditor({ b, t, empId, disabled }: { b: Batch; t: Training; empId: string; disabled?: boolean }) {
  const E = useEvaluation.getState();
  const topics = t.subtopics.length ? judgedTopicsOf(b, t, empId) : [];
  const v = b.manual?.[empId];
  const s = scoreOf(b, empId);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {topics.length ? topics.map((x) => (
        <span key={x} className="flex items-center gap-2 rounded-[12px] bg-subtle px-2.5 py-1.5">
          <span className="text-[0.875em] font-semibold">{x}</span>
          <Stepper disabled={disabled} value={b.manualSubs?.[empId]?.[x] ?? s?.subs[x] ?? 0} min={0} max={100} step={5} suffix="%" onChange={(n) => E.setManualSub(b.id, empId, x, n)} label={`${x} marks`} />
        </span>
      )) : (
        <span className="flex items-center gap-2 rounded-[12px] bg-subtle px-2.5 py-1.5"><span className="text-[0.875em] font-semibold">Score</span>
          <Stepper disabled={disabled} value={v !== undefined && v >= 0 ? v : s?.pct ?? 0} min={0} max={100} step={5} suffix="%" onChange={(n) => E.setManual(b.id, empId, n)} label="Score" /></span>
      )}
    </div>
  );
}

/** Marks as one-click pills (0 … max); bigger papers get a number box. */
function MarksPick({ value, max, onChange, disabled, label }: { value: number | undefined; max: number; onChange: (m: number) => void; disabled?: boolean; label: string }) {
  if (max > 10) return <Stepper disabled={disabled} value={value ?? 0} min={0} max={max} onChange={onChange} label={label} />;
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1">
      {Array.from({ length: max + 1 }, (_, m) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} disabled={disabled} onClick={() => onChange(m)}
          className={cn("num grid h-9 min-w-9 place-items-center rounded-full px-2 font-bold shadow-[inset_0_0_0_1.5px_var(--line)] enabled:hover:bg-hover disabled:opacity-60", value === m && "bg-primary text-white shadow-none enabled:hover:bg-primary")}>{m}</button>
      ))}
    </span>
  );
}

/** One trainee's answer sheet (24 Dec): written answers to mark next to the paper's correct answer, written answers
    already marked, and the answers the app scored by itself (the evaluator may change their marks). Absent is set here.
    A test on paper or on the screen has no answers in the app: its marks are typed here (or uploaded from Excel). */
type SheetView = "mark" | "marked" | "auto";
function AnswerSheet({ b, t, trainees, empId, canMark, typed, onMove, onClose }: { b: Batch; t: Training; trainees: Employee[]; empId: string; canMark: boolean; typed: boolean; onMove: (id: string) => void; onClose: () => void }) {
  const E = useEvaluation.getState();
  const p = trainees.find((x) => x.id === empId);
  const i = trainees.findIndex((x) => x.id === empId);
  const at = b.attempts[empId];
  const qs = at && !at.seeded ? sheetQuestions(b, empId) : [];
  const ans = (qid: string) => at?.answers[qid];
  const written = qs.filter((q) => q.type === "subjective");
  const objective = qs.filter((q) => q.type !== "subjective");
  const open = (q: (typeof qs)[number]) => answerMarks(q, ans(q.id)) === null;
  // "To mark" keeps the answers that were open when the sheet opened, so a marked one does not jump away.
  const [first] = useState(() => written.filter(open).map((q) => q.id));
  const [view, setView] = useState<SheetView>(first.length ? "mark" : written.length ? "marked" : "auto");
  if (!p) return null;
  const s = scoreOf(b, empId);
  const absent = b.manual?.[empId] === -1;
  const manual = isManualMode(b.share);
  const overTyped = !manual && !absent && b.manual?.[empId] !== undefined;
  const left = written.filter(open).length;
  const list = view === "mark" ? written.filter((q) => first.includes(q.id)) : view === "marked" ? written.filter((q) => !first.includes(q.id) && !open(q)) : objective;
  const views = [
    ...(written.length ? [{ value: "mark" as const, label: `To mark · ${left}` }, { value: "marked" as const, label: `Marked · ${written.length - left}` }] : []),
    ...(objective.length ? [{ value: "auto" as const, label: `Scored by the app · ${objective.length}` }] : []),
  ];
  const go = (k: number) => { const n = trainees[(i + k + trainees.length) % trainees.length]; if (n) onMove(n.id); };
  return (
    <Sheet open onClose={onClose} width={880} icon={<ClipboardList className="size-5" />} title={p.name} subtitle={`${p.empId}${testsOf(b).length > 1 ? ` · ${testLabel(b)}` : ""}`}
      actions={<span className="flex items-center gap-2"><span className="num text-[1.5em] font-bold">{s ? `${s.pct}%` : "–"}</span>{!s ? (b.present?.[empId] ? <Badge tone="bad">Not submitted</Badge> : <Badge>Absent</Badge>) : s.pass === null ? <Badge tone="warn">{left} to mark</Badge> : s.pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Not yet</Badge>}</span>}
      footer={<>
        <Button variant="ghost" disabled={trainees.length < 2} onClick={() => go(-1)}><ChevronLeft /> Previous</Button>
        <span className="flex-1" />
        <Button variant="primary" disabled={trainees.length < 2} onClick={() => go(1)}>Next trainee <ChevronRight /></Button>
      </>}>
      <div className="flex flex-col gap-4">
        {/* Absent: set by hand (also for someone who opened the test). It counts 0 and shows absent in the attendance sheet. */}
        <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-subtle px-4 py-3">
          <UserX className="size-5 text-fg-3" />
          <span className="flex-1 font-semibold">{absent ? "Marked absent. Counts 0." : at?.status === "Submitted" ? "Submitted the test" : b.present?.[empId] ? "Present, did not submit. Counts 0." : !at && !manual ? "Did not take the test." : "Present"}</span>
          {/* Issue 38: someone who submitted, or whom the evaluator marked present, is never absent. */}
          {canMark && at?.status !== "Submitted" && !b.present?.[empId] && <Button size="sm" variant={absent ? "primary" : "ghost"} onClick={() => E.setManual(b.id, empId, absent ? undefined : -1)}>{absent ? <><Undo2 /> Not absent</> : <><UserX /> Mark absent</>}</Button>}
        </div>
        {!absent && manual && (
          <section className="flex flex-col gap-2">
            <h3 className="t-sub">Marks</h3>
            <MarksEditor b={b} t={t} empId={empId} disabled={!canMark || !typed} />
          </section>
        )}
        {!absent && overTyped && (
          <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-info-soft px-4 py-3 text-info">
            <Pencil className="size-5" /><span className="flex-1">Marks typed or uploaded from Excel: <b>{b.manual?.[empId]}%</b>. They count instead of the answers.</span>
            {canMark && <Button size="sm" onClick={() => E.setManual(b.id, empId, undefined)}><RotateCcw /> Use the answers</Button>}
          </div>
        )}
        {!absent && at?.seeded && <p className="text-fg-3">The answers of this sample batch are not kept. Score {at.seeded.pct}%.</p>}
        {!absent && !overTyped && qs.length > 0 && (
          <>
            {views.length > 1 && <Segmented value={view} onChange={setView} options={views} className="w-fit" />}
            {view === "mark" && !left && first.length > 0 && <p className="flex items-center gap-2 font-semibold text-ok-ink"><CircleCheck className="size-5" />All written answers are marked.</p>}
            {!list.length && view !== "mark" && <p className="text-fg-3">Nothing here.</p>}
            <ol className="flex flex-col gap-3">
              {list.map((q) => {
                const a = ans(q.id);
                const n = qs.indexOf(q) + 1;
                const head = <div className="flex items-start gap-3"><span className="num grid size-7 shrink-0 place-items-center rounded-full bg-subtle text-[12px] font-bold">{n}</span><span className="flex-1 font-semibold">{qText(q)}</span><span className="t-meta shrink-0">{plural(q.marks, "mark")}</span></div>;
                if (q.type === "subjective") {
                  const has = !!a?.text?.trim();
                  return (
                    <li key={q.id} className="rounded-[18px] bg-surface p-4 shadow-card">
                      {head}
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div><div className="t-label mb-1">Trainee's answer</div><div className="min-h-[72px] rounded-[12px] bg-subtle px-3 py-2 whitespace-pre-wrap">{has ? a!.text : <span className="text-fg-3">No answer</span>}</div></div>
                        <div><div className="t-label mb-1">Correct answer</div><div className="min-h-[72px] rounded-[12px] bg-ok-soft px-3 py-2 whitespace-pre-wrap text-ok-ink">{q.key?.trim() || <span className="text-fg-3">Not given in the paper</span>}</div></div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <span className="t-label">Marks</span>
                        {has ? <><MarksPick disabled={!canMark} value={a!.marks} max={q.marks} onChange={(m) => E.setMarks(b.id, empId, q.id, m)} label={`Marks for question ${n}`} />{a!.marks === undefined ? <Badge tone="warn">Not marked</Badge> : <Badge tone="ok"><Check /> Marked</Badge>}</> : <span className="t-meta">0 · no answer</span>}
                      </div>
                    </li>
                  );
                }
                // Scored by the app: the trainee's choice next to the right one; the evaluator may change the marks.
                const auto = autoMarks(q, a) ?? 0;
                const now = answerMarks(q, a) ?? 0;
                return (
                  <li key={q.id} className="rounded-[18px] bg-surface p-4 shadow-card">
                    {head}
                    {q.type === "okng" ? (
                      <div className="mt-3 flex flex-wrap gap-2"><span className="rounded-full bg-subtle px-3 py-1">Answered <b>{a?.okng ?? "nothing"}</b></span><span className="rounded-full bg-ok-soft px-3 py-1 text-ok-ink">Right answer <b>{q.okng}</b></span></div>
                    ) : (
                      <ul className="mt-3 grid grid-cols-2 gap-1.5">
                        {q.options.map((o, k) => {
                          const chose = !!a?.choice?.includes(k), right = q.correct.includes(k);
                          return (
                            <li key={k} className={cn("flex items-center gap-2 rounded-[12px] px-3 py-1.5 shadow-[inset_0_0_0_1.5px_var(--line)]", right && "bg-ok-soft text-ok-ink shadow-[inset_0_0_0_1.5px_var(--ok)]", chose && !right && "bg-bad-soft text-bad-ink shadow-[inset_0_0_0_1.5px_var(--bad)]")}>
                              <span className="text-[0.875em] font-extrabold">{String.fromCharCode(65 + k)}</span><span className="min-w-0 flex-1">{o}</span>
                              {chose && <Badge tone={right ? "ok" : "bad"}>Chosen</Badge>}{right && !chose && <Check className="size-4" />}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <span className="t-label">Marks</span>
                      <MarksPick disabled={!canMark} value={now} max={q.marks} onChange={(m) => E.changeMarks(b.id, empId, q.id, m === auto ? undefined : m)} label={`Marks for question ${n}`} />
                      {a?.override ? <><Badge tone="info">Changed from {auto}</Badge>{canMark && <Button size="sm" variant="ghost" onClick={() => E.changeMarks(b.id, empId, q.id, undefined)}><Undo2 /> Undo</Button>}</> : <span className="t-meta">{auto === q.marks ? "Right, scored by the app" : "Wrong, scored by the app"}</span>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Every test of the batch: each trainee's score per test held (Absent = 0), and the batch result. */
function TestsTable({ b, t, trainees }: { b: Batch; t: Training; trainees: Employee[] }) {
  const tests = testsOf(b);
  const taken = b.taken ?? [];
  const done = !currentTest(b);
  return (
    <div className="edge-fade-x overflow-x-auto rounded-[16px] shadow-[inset_0_0_0_1px_var(--line)]">
      <table className="w-full">
        <thead className="border-b border-line bg-subtle/60"><tr>
          <th className="t-label px-3 py-2 text-left font-bold">Trainee</th>
          {tests.map((x) => <th key={x.id} className="t-label px-2 py-2 text-center font-bold"><span className="block">{x.name}</span><span className="t-meta font-normal">{topicsLabel(x)}</span></th>)}
          <th className="t-label px-3 py-2 text-center font-bold">{(b.finalBy ?? "final") === "average" ? "Average" : "Final test"}</th>
        </tr></thead>
        <tbody>
          {trainees.map((p) => {
            const f = finalScoreOf(b, p.id);
            return (
              <tr key={p.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2"><span className="block font-semibold">{p.name}</span><span className="t-meta">{p.empId}</span></td>
                {tests.map((x) => {
                  const r = taken.find((y) => y.testId === x.id)?.scores[p.id];
                  return <td key={x.id} className="num px-2 py-2 text-center">{!r ? <span className="text-fg-3">–</span> : r.absent ? <Badge>Absent · 0</Badge> : `${r.pct}%`}</td>;
                })}
                <td className="px-3 py-2 text-center">{!f ? <Badge>Absent</Badge> : <span className="inline-flex items-center gap-2"><b className="num">{f.pct}%</b>{done && (f.pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Not yet</Badge>)}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!done && <p className="t-meta px-3 py-2">Pass is decided after the last test. {t.subtopics.length ? "Sub-topic marks count across the tests that covered them." : ""}</p>}
    </div>
  );
}

/** The batch's trainees: remove someone, or add people who can join this training. */
function Roster({ open, onClose, b, trainees, catName, run }: { open: boolean; onClose: () => void; b: Batch; trainees: Employee[]; catName: (id: string) => string; run: boolean }) {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const cats = useMasters((s) => s.categories);
  const [q, setQ] = useState("");
  const E = useEvaluation.getState();
  const can = run && (b.status === "Planned" || b.status === "Training");
  // Issue 23: a person can leave a started batch too, until scoring. Their past attendance and test stay in history.
  const canRemove = run && !["Scoring", "Approval", "Done", "Cancelled"].includes(b.status);
  // A refresher training's batch: people who passed the main training and whose refresher is due.
  const mainId = trainingById(b.trainingId)?.refresherFor;
  const able = mainId ? people.filter((p) => p.shopId === b.shopId && !p.pending && !refresherReason(p, mainId, batches, results)) : eligibleFor(people, batches, results, b.shopId, b.trainingId).map((x) => x.e);
  const pool = can ? able.filter((p) => `${p.name} ${p.empId}`.toLowerCase().includes(q.trim().toLowerCase())) : [];
  const Row = ({ p, children }: { p: Employee; children: React.ReactNode }) => { const c = cats.find((x) => x.id === p.categoryId); return (
    <li className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">{c && <CatBadge name={c.name} color={c.color} size={26} />}<span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="t-meta">{p.empId} · {catName(p.categoryId)}</span></span>{children}</li>
  ); };
  return (
    <Sheet open={open} onClose={onClose} width={540} icon={<Users className="size-5" />} title={`Trainees · ${trainees.length}`} subtitle={can ? "Add or remove people before the test." : !run ? "Only the batch's evaluator can change the list." : "The test has started, so the list is fixed."}>
      <ul className="flex flex-col gap-1.5">
        {trainees.map((p) => <Row key={p.id} p={p}>{canRemove && <HoldButton size="icon-sm" variant="ghost" label={`Remove ${p.name}`} onDone={() => E.removePerson(b.id, p.id)}><Trash2 /></HoldButton>}</Row>)}
      </ul>
      {can && (
        <>
          <h3 className="t-sub mt-5 mb-2">Can join</h3>
          <div className="relative mb-2"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or employee ID" className="rounded-full pl-9" /></div>
          <ul className="flex flex-col gap-1.5">
            {pool.map((p) => <Row key={p.id} p={p}><Button size="sm" onClick={() => E.addPeople(b.id, [p.id])}><Plus /> Add</Button></Row>)}
            {!pool.length && <p className="text-fg-3">Nobody else is waiting for this training.</p>}
          </ul>
        </>
      )}
    </Sheet>
  );
}

/** OJT: the steps marked Not OK, so the evaluator sees why. */
function NgSteps({ b, empId }: { b: Batch; empId: string }) {
  const st = stationFor(b, empId);
  const steps = (st ? stationChecklist(b, st).checklist?.steps : []) ?? [];
  const ng = steps.filter((s) => b.checks?.[empId]?.[s.id] === "NG");
  return <span className="t-meta max-w-[320px] truncate" title={ng.map((s) => s.title).join(", ")}>{st} · {ng.length ? `Not OK: ${ng.map((s) => s.title).join(", ")}` : "all steps OK"}</span>;
}

/* ---------- Approval: the training's approvers in order; an approver can order one second test ---------- */
function ApprovalTab({ b, t }: { b: Batch; t: Training }) {
  const me = useMe();
  const E = useEvaluation.getState();
  const [second, setSecond] = useState(false);
  const [note, setNote] = useState("");
  void t;
  if (b.status !== "Approval" && b.status !== "Done") return <Panel tone="ai" title="Approval"><p className="text-fg-3">Send the results for approval from Evaluate. They go to {resultRoles(b).map(roleName).join(" → ") || "nobody (final straight away)"}.</p></Panel>;
  const cur = currentApproval(b);
  const mine = canApprove(b, me.roleIds, me.id);
  // A second test is only for people who did not pass and still have an attempt left.
  const failed = b.employeeIds.filter((e) => finalScoreOf(b, e)?.pass === false && attemptsOf(b, e).left > 0).length;
  return (
    <Panel tone="ai" title={b.status === "Done" ? "Approved" : "Waiting for approval"}>
      <ol className="flex flex-col gap-2">
        {b.approvals.map((s, i) => (
          <li key={i} className={cn("flex items-center gap-3 rounded-[16px] bg-subtle px-3 py-3", s.status === "pending" && "shadow-[inset_0_0_0_2px_var(--primary)]")}>
            <span className={cn("grid size-9 place-items-center rounded-full text-white", s.status === "approved" ? "bg-ok" : s.status === "pending" ? "bg-primary" : "bg-line-strong")}>{s.status === "approved" ? <Check className="size-5" strokeWidth={3} /> : <UserCheck className="size-5" />}</span>
            <span className="flex-1"><span className="block font-semibold">{roleName(s.roleId)} · {approverName(s, b.shopId)}</span><span className="t-meta">{s.status === "approved" ? `Approved ${s.at ? fmtDay(s.at) : ""}${s.note ? ` · ${s.note}` : ""}` : s.status === "pending" ? "To decide now" : "Next"}</span></span>
          </li>
        ))}
      </ol>
      {b.status === "Approval" && cur && (mine ? (
        <div className="flex items-center gap-2">
          <Button variant="primary" size="lg" onClick={() => E.approve(b.id)}><Check /> Approve results</Button>
          {secondTestAllowed(b) && failed > 0 && <Button onClick={() => setSecond(true)}><Undo2 /> Order a second test ({failed})</Button>}
          {b.secondTest && <span className="t-meta">A second test was already held for this batch{resultRoles(b).length ? `, so ${resultRoles(b).map(roleName).join(" → ")} gives the final approval` : ""}.</span>}
        </div>
      ) : <p className="rounded-[14px] bg-subtle px-3 py-2.5 text-fg-2">Waiting for <b>{approverName(cur, b.shopId)}</b> ({roleName(cur.roleId)}).{__LOCAL_DATA__ && " Switch user (top right) to approve as them."}</p>)}
      {b.status === "Done" && <p className="flex items-center gap-2 text-ok"><CircleCheck className="size-5" />Results are final and on each trainee's profile.</p>}
      {second && (
        <Dialog open onClose={() => setSecond(false)} width={480} title="Order a second test" description={`For the ${plural(failed, "person", "people")} who did not pass. Allowed once per batch.`}
          footer={<><Button variant="ghost" onClick={() => setSecond(false)}>Cancel</Button><Button variant="primary" disabled={!note.trim()} onClick={() => { E.orderSecondTest(b.id, note.trim()); setSecond(false); }}>Open second test</Button></>}>
          <Field label="Reason"><Textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Torquing was taught again on the floor" /></Field>
        </Dialog>
      )}
    </Panel>
  );
}
