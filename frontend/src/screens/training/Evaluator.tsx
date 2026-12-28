import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ClipboardCheck, ListChecks, Plus, Presentation, RefreshCcw, RotateCcw, CalendarDays } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { useMe, useShop } from "@/store/core";
import { STATUS_LABEL, batchPath, checkBatchDeadlines, dayOfBatch, daysFrom, formRetrain, runsOn, today, useEvaluation, useRefreshersDue, useRetrainDue, batchDay, type Batch, type RefresherDue, type RetrainDue } from "@/store/evaluation";
import { useRefreshers } from "@/store/refreshers";
import { makeRefresherTraining, trainingById } from "@/store/trainings";
import { roleName } from "@/store/masters";
import { Badge, Button, Segmented } from "@/ui";
import { HeadBar } from "@/ui/b";
import { Help, Menu } from "@/ui/overlay";
import { CalendarPick, scheduleTitle } from "./CalendarPick";
import { currentTest as runTest, useAssessments, type Run } from "@/store/assessments";
import { NewRun } from "../assessments/AssessmentRuns";
import { CatDots, STEPS, StepDots, fmtDay, nextAction } from "./shared";

/* Training Evaluator, three tables:
   1. the picked day's schedule (batch name, start date, batch size, step, start teaching),
   2. refresher training due (only shown while something is due),
   3. every batch, current and completed.
   A batch is one training; its trainees can come from several categories. */

const Th = ({ children, className }: { children?: ReactNode; className?: string }) => <th className={cn("t-label px-4 py-2.5 text-left font-bold", className)}>{children}</th>;
const Td = ({ children, className }: { children?: ReactNode; className?: string }) => <td className={cn("px-4 py-2.5", className)}>{children}</td>;
const Table = ({ head, children }: { head: ReactNode; children: ReactNode }) => (
  <table className="w-full table-fixed">
    <thead className="border-b border-line bg-subtle/60"><tr>{head}</tr></thead>
    <tbody className="stagger [&>tr]:border-b [&>tr]:border-line [&>tr:last-child]:border-0">{children}</tbody>
  </table>
);
const Section = ({ title, icon, aside, tone, children }: { title: ReactNode; icon: ReactNode; aside?: ReactNode; tone: string; children: ReactNode }) => (
  <section className="card-b">
    <HeadBar tone={tone}><span style={{ color: `var(--${tone === "primary" ? "primary-text" : tone})` }}>{icon}</span><h2 className="t-section flex-1">{title}</h2>{aside}</HeadBar>
    <div className="overflow-hidden rounded-b-[inherit]">{children}</div>
  </section>
);
const Name = ({ b }: { b: Batch }) => (
  <span className="flex min-w-0 items-center gap-2"><span className="truncate font-semibold">{b.name}</span>{b.kind === "refresher" && <Badge tone="d"><RotateCcw />Refresher</Badge>}{b.hold && <Badge tone={b.hold.status === "pending" ? "info" : "warn"}>{b.hold.status === "pending" ? "Waiting for approval" : "Sent back"}</Badge>}</span>
);
/** An assessment run on the same tables as the batches: shown on the dates of its tests. */
const runPath = (r: Run) => `/training/assessment/${encodeURIComponent(r.id)}`;
const RunName = ({ r }: { r: Run }) => <span className="flex min-w-0 items-center gap-2"><span className="truncate font-semibold">{r.name}</span><Badge tone="primary"><ListChecks />Assessment</Badge></span>;
const RunStep = ({ r }: { r: Run }) => { const i = runTest(r); return <span className="flex flex-col gap-0.5"><span className="font-semibold">{i === null ? "All tests done" : `Test ${i + 1} of ${r.def.count}`}</span><span className="t-meta">{r.final ? "Approved" : r.approvals ? "Waiting for approval" : i === null ? "Send for approval" : r.sittings?.[i]?.status === "open" ? "Test open" : "Not started"}</span></span>; };
const runAction = (r: Run) => { const i = runTest(r); return i === null ? (r.final ? "Open" : r.approvals ? "Approval" : "Evaluate") : r.sittings?.[i]?.status === "open" ? "Continue" : "Start test"; };
const Step = ({ b }: { b: Batch }) => <span className="flex flex-col gap-1"><StepDots b={b} /><span className="t-meta">{STATUS_LABEL[b.status]}</span></span>;
/** Grey step dots for a refresher that has no batch yet. */
const NoBatch = () => (
  <span className="flex flex-col gap-1">
    <span className="flex items-center gap-1">{STEPS.map((s) => <span key={s} className="h-1.5 w-6 rounded-full bg-subtle shadow-[inset_0_0_0_1px_var(--line)]" />)}</span>
    <span className="t-meta">Batch not formed</span>
  </span>
);

export default function Evaluator() {
  const shop = useShop();
  const me = useMe();
  const all = useEvaluation((s) => s.batches);
  const refreshers = useRefreshersDue(shop.id);
  // Refresher workflow: when a step will be done by itself.
  const rTasks = useRefreshers((s) => s.tasks);
  const autoOf = (r: RefresherDue) => { const x = rTasks.find((k) => k.status === "open" && k.trainingId === r.trainingId && k.groupKey === r.key); return x?.autoOn ? `Formed by itself on ${fmtDay(x.autoOn)}` : ""; };
  // Time limits on result approvals are checked when this screen opens.
  useEffect(() => { checkBatchDeadlines(); }, []);
  // Failed trainees, grouped per training and what they re-train (one batch each).
  const dueList = useRetrainDue(shop.id);
  const retrain = useMemo(() => {
    const m = new Map<string, { key: string; trainingId: string; name: string; focus: string[]; round: number; decide?: string; due: RetrainDue[] }>();
    dueList.forEach((d) => {
      const key = `${d.trainingId}|${d.focus.length ? "part" : "whole"}`;
      const g = m.get(key) ?? { key, trainingId: d.trainingId, name: trainingById(d.trainingId)?.name ?? d.trainingId, focus: [], round: 0, due: [] };
      g.due.push(d); g.focus = [...new Set([...g.focus, ...d.focus])]; g.round = Math.max(g.round, d.round); if (d.decideRole) g.decide = d.decideRole;
      m.set(key, g);
    });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [dueList]);
  const [day, setDay] = useState(today());
  const [which, setWhich] = useState<"current" | "completed" | "all">("current");
  const [newRun, setNewRun] = useState(false);
  const allRuns = useAssessments((s) => s.runs);
  const runs = Object.values(allRuns).filter((r) => r.shopId === shop.id);
  const runsToday = runs.filter((r) => r.dates.includes(day)).sort((a, b) => a.name.localeCompare(b.name));
  const runsListed = runs.filter((r) => (which === "all" ? true : which === "current" ? !r.final : !!r.final));
  const batches = all.filter((b) => b.shopId === shop.id);
  const todays = batches.filter((b) => runsOn(b, day)).sort((a, b) => a.name.localeCompare(b.name));
  const listed = batches.filter((b) => (which === "all" ? true : which === "current" ? b.status !== "Done" : b.status === "Done")).sort((a, b) => b.date.localeCompare(a.date));
  // Every working day a batch runs on, for the calendar dots.
  const marks = useMemo(() => {
    const m = new Map<string, number>();
    batches.forEach((b) => { for (let d = 1; d <= b.days; d++) { const k = batchDay(b, d); m.set(k, (m.get(k) ?? 0) + 1); } });
    runs.forEach((r) => r.dates.forEach((k) => m.set(k, (m.get(k) ?? 0) + 1)));
    return m;
  }, [batches, runs]);
  const t0 = today();

  return (
    <Page>
      <div className="flex w-full flex-col gap-5">
        {/* Glass header that stays on top while the tables scroll under it. */}
        <header className="glass glass-bar sticky top-0 z-(--z-sticky) flex items-center gap-3 rounded-xl px-5 py-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-[16px] bg-primary-soft text-primary-text [&_svg]:size-6"><ClipboardCheck /></span>
          <h1 className="t-page">Training Evaluator</h1>
          <Help>A batch is one training. Teach, test, evaluate, then the results go for approval. Whoever misses the test counts as absent.</Help>
          <span className="flex-1" />
          <Button size="lg" onClick={() => navigate("/training/slides")}><Presentation /> Slides</Button>
          <Menu trigger={({ toggle }) => <Button variant="primary" size="lg" onClick={toggle}><Plus /> New <ChevronDown /></Button>} items={[
            { label: "Training batch", icon: <ClipboardCheck />, onSelect: () => navigate("/training/new") },
            { label: "Assessment run", icon: <ListChecks />, onSelect: () => setNewRun(true) },
          ]} />
        </header>

        <div className="flex flex-col gap-3">
          <Section tone="ok" title={scheduleTitle(day)} icon={<CalendarDays className="size-5" />}
            aside={<span className="flex items-center gap-2">{day !== t0 && <Button size="sm" variant="ghost" onClick={() => setDay(t0)}>Today</Button>}<CalendarPick value={day} onChange={setDay} marks={marks} /></span>}>
            {todays.length || runsToday.length ? (
              <Table head={<><Th className="w-[34%]">Batch name</Th><Th>Start date</Th><Th className="w-[110px]">Batch size</Th><Th className="w-[190px]">Step</Th><Th className="w-[230px] text-right" /></>}>
                {todays.map((b) => {
                  const d = b.days > 1 ? dayOfBatch(b, day) : 0;
                  return (
                    <tr key={b.id} className="hover:bg-subtle">
                      <Td><button type="button" className="min-w-0 max-w-full text-left hover:text-primary-text" onClick={() => navigate(batchPath(b))}><Name b={b} /></button></Td>
                      <Td className="text-fg-2">{fmtDay(b.date)}{d > 0 && <Badge tone="ai" className="ml-2">Day {d} of {b.days}</Badge>}</Td>
                      <Td className="num">{b.employeeIds.length}</Td>
                      <Td><Step b={b} /></Td>
                      <Td className="text-right">
                        {b.status === "Planned"
                          ? <Button variant="soft" onClick={() => navigate(batchPath(b))}>Start teaching</Button>
                          : <Button size="sm" variant={b.status === "Done" ? "ghost" : "secondary"} onClick={() => navigate(batchPath(b))}>{nextAction(b, me.roleIds)}</Button>}
                      </Td>
                    </tr>
                  );
                })}
                {runsToday.map((r) => { const i = r.dates.indexOf(day); return (
                  <tr key={r.id} className="hover:bg-subtle">
                    <Td><button type="button" className="min-w-0 max-w-full text-left hover:text-primary-text" onClick={() => navigate(runPath(r))}><RunName r={r} /></button></Td>
                    <Td className="text-fg-2">{fmtDay(r.dates[0])}<Badge tone="ai" className="ml-2">Test {i + 1} of {r.def.count}</Badge></Td>
                    <Td className="num">{r.employeeIds.length}</Td>
                    <Td><RunStep r={r} /></Td>
                    <Td className="text-right"><Button size="sm" variant="secondary" onClick={() => navigate(runPath(r))}>{runAction(r)}</Button></Td>
                  </tr>
                ); })}
              </Table>
            ) : <p className="px-5 py-4 text-fg-3">No batch or test on {fmtDay(day)}.</p>}
          </Section>

          {refreshers.length > 0 && (
            <Section tone="bad" title="Refresher training due" icon={<RotateCcw className="size-5" />}>
              <Table head={<><Th className="w-[34%]">Batch name</Th><Th>Refresher due</Th><Th className="w-[110px]">People</Th><Th className="w-[190px]">Step</Th><Th className="w-[230px] text-right" /></>}>
                {refreshers.map((r) => (
                  <tr key={r.key}>
                    <Td><span className="flex min-w-0 items-center gap-2"><span className="truncate font-semibold">{r.name}</span>{r.expiry && <Badge tone="warn" className="shrink-0">{r.expiry === "retest" ? "Expired · retest only" : "Expired · retrain and retest"}</Badge>}</span></Td>
                    <Td>{r.due < t0 ? <Badge tone="bad">Overdue {fmtDay(r.due)}</Badge> : <span className="text-fg-2">{fmtDay(r.due)}</span>}</Td>
                    <Td className="num">{r.empIds.length}</Td>
                    {/* The refresher is a training of its own: it must be live before its batch can be formed. */}
                    <Td><span className="flex flex-col gap-0.5">{r.ready ? <NoBatch /> : <Badge tone="warn" className="w-fit">{r.refresherId ? "Refresher training not live yet" : "No refresher training"}</Badge>}{autoOf(r) && <span className="t-meta">{autoOf(r)}</span>}</span></Td>
                    <Td className="text-right">{r.ready
                      ? <Button onClick={() => navigate(`/training/new?refresh=${encodeURIComponent(r.key)}`)}><Plus /> Form batch</Button>
                      : r.refresherId ? <Button variant="ghost" onClick={() => navigate(`/trainings/${encodeURIComponent(r.refresherId!)}`)}>Open training</Button>
                      : <Button onClick={() => { const id = makeRefresherTraining(r.trainingId); if (id) navigate(`/trainings/${encodeURIComponent(id)}`); }}><Plus /> Make refresher training</Button>}</Td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}

          {retrain.length > 0 && (
            <Section tone="accent" title="Re-training due" icon={<RefreshCcw className="size-5" />}>
              <Table head={<><Th className="w-[34%]">Training</Th><Th>Re-train</Th><Th className="w-[110px]">People</Th><Th className="w-[190px]">Round</Th><Th className="w-[230px] text-right" /></>}>
                {retrain.map((g) => (
                  <tr key={g.key}>
                    <Td><span className="block truncate font-semibold">{g.name}</span></Td>
                    <Td className="text-fg-2">{g.focus.length ? g.focus.join(", ") : "Whole training"}</Td>
                    <Td className="num">{g.due.length}</Td>
                    <Td>{g.decide ? <Badge tone="warn">Last round · {roleName(g.decide)} decides</Badge> : <span className="text-fg-2">Round {g.round}</span>}</Td>
                    <Td className="text-right"><Button onClick={() => navigate(batchPath({ id: formRetrain(shop.id, g.trainingId, g.due, daysFrom(1)) }))}><Plus /> Form batch</Button></Td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}

          <Section tone="primary" title="All batches and runs" icon={<ClipboardCheck className="size-5" />}
            aside={<Segmented value={which} onChange={setWhich} options={[{ value: "current", label: "Current" }, { value: "completed", label: "Completed" }, { value: "all", label: "All" }]} />}>
            {listed.length || runsListed.length ? (
              <Table head={<><Th className="w-[34%]">Batch name</Th><Th>Categories</Th><Th>Start date</Th><Th className="w-[90px]">Size</Th><Th className="w-[190px]">Step</Th><Th className="w-[170px] text-right" /></>}>
                {listed.map((b) => (
                  <tr key={b.id} onClick={() => navigate(batchPath(b))} className="cursor-pointer hover:bg-subtle">
                    <Td><Name b={b} /></Td>
                    <Td><CatDots ids={b.categoryIds} /></Td>
                    <Td className="text-fg-2">{fmtDay(b.date)}</Td>
                    <Td className="num">{b.employeeIds.length}</Td>
                    <Td><Step b={b} /></Td>
                    <Td className="text-right"><Button size="sm" variant={b.status === "Done" ? "ghost" : "secondary"}>{nextAction(b, me.roleIds)}</Button></Td>
                  </tr>
                ))}
                {runsListed.map((r) => (
                  <tr key={r.id} onClick={() => navigate(runPath(r))} className="cursor-pointer hover:bg-subtle">
                    <Td><RunName r={r} /></Td>
                    <Td><CatDots ids={r.def.categoryIds} /></Td>
                    <Td className="text-fg-2">{fmtDay(r.dates[0])}</Td>
                    <Td className="num">{r.employeeIds.length}</Td>
                    <Td><RunStep r={r} /></Td>
                    <Td className="text-right"><Button size="sm" variant={r.final ? "ghost" : "secondary"}>{runAction(r)}</Button></Td>
                  </tr>
                ))}
              </Table>
            ) : <p className="px-5 py-4 text-fg-3">No {which === "completed" ? "completed" : which === "current" ? "current" : ""} batches.</p>}
          </Section>
        </div>
      </div>
      {newRun && <NewRun shopId={shop.id} onClose={() => setNewRun(false)} />}
    </Page>
  );
}
