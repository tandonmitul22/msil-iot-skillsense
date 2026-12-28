import { ListChecks } from "lucide-react";
import { Link } from "@/lib/router";
import { fmtDate } from "@/lib/util";
import { currentTest, finalFor, useAssessments, type Run } from "@/store/assessments";
import { useShop } from "@/store/core";
import { Badge } from "@/ui";
import { HeadBar } from "@/ui/b";

/* Small pieces that put assessments on other screens: Evaluator (runs in progress), Overview (counts), Profile (one person).
   Assessments sit beside the pathway, never inside it: no stage waits for one. Their results stay in the assessments store. */

const runPath = (r: Run) => `/training/assessment/${encodeURIComponent(r.id)}`;
const useRuns = () => { const runs = useAssessments((s) => s.runs); return Object.values(runs); };

/** Evaluator: runs of this shop that still have tests to hold. */
export function AssessmentsStrip() {
  const shop = useShop();
  const open = useRuns().filter((r) => r.shopId === shop.id && !r.done);
  if (!open.length) return null;
  return (
    <section className="card-b overflow-hidden">
      <HeadBar tone="lane-c"><ListChecks className="size-5" /><h2 className="t-section flex-1">Assessments</h2></HeadBar>
      <div className="divide-y divide-line">
        {open.map((r) => { const i = currentTest(r)!; return (
          <Link key={r.id} to={runPath(r)} className="flex items-center gap-4 px-5 py-3 hover:bg-subtle">
            <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
            <span className="t-meta">{r.employeeIds.length} people</span>
            <Badge tone="primary">Test {i + 1} of {r.def.count} · {fmtDate(r.dates[i])}</Badge>
          </Link>
        ); })}
      </div>
    </section>
  );
}

/** Overview: how many people pass, fail or are still running in this shop's assessments. */
export function AssessmentOverview() {
  const shop = useShop();
  const runs = useRuns().filter((r) => r.shopId === shop.id);
  if (!runs.length) return null;
  const tally = { pass: 0, fail: 0, running: 0 };
  runs.forEach((r) => r.employeeIds.forEach((e) => { tally[finalFor(r, e).verdict]++; }));
  return (
    <section className="card-b overflow-hidden">
      <HeadBar tone="lane-c"><ListChecks className="size-5" /><h2 className="t-section flex-1">Assessments</h2></HeadBar>
      <div className="flex flex-wrap items-center gap-6 px-5 py-4">
        <span><span className="num text-[1.875em]">{runs.length}</span> <span className="t-meta">runs</span></span>
        <span><span className="num text-[1.875em] text-ok-ink">{tally.pass}</span> <span className="t-meta">passed</span></span>
        <span><span className="num text-[1.875em] text-bad-ink">{tally.fail}</span> <span className="t-meta">failed</span></span>
        <span><span className="num text-[1.875em]">{tally.running}</span> <span className="t-meta">running</span></span>
        <span className="flex-1" />
        {runs.map((r) => <Link key={r.id} to={runPath(r)} className="font-semibold text-primary-text hover:underline">{r.name}</Link>)}
      </div>
    </section>
  );
}

/** Employee profile: each assessment the person sits, with the average and each group. */
export function ProfileAssessments({ empId }: { empId: string }) {
  const mine = useRuns().filter((r) => r.employeeIds.includes(empId));
  if (!mine.length) return null;
  return (
    <section className="card-b col-span-2 overflow-hidden">
      <HeadBar tone="lane-c"><ListChecks className="size-5" /><h2 className="t-section flex-1">Assessments</h2></HeadBar>
      <div className="divide-y divide-line">
        {mine.map((r) => {
          const f = finalFor(r, empId);
          return (
            <Link key={r.id} to={runPath(r)} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-subtle">
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="t-meta">{r.closed} of {r.def.count} tests done</span></span>
              {f.overall?.groups.map((g) => <Badge key={g.id} tone={g.ok ? "ok" : "bad"} title={`Needs ${g.pass}%`}>{g.name} {g.pct === null ? "·" : `${Math.round(g.pct)}%`}</Badge>)}
              <span className="num w-14 text-right font-bold">{f.avg === null ? "·" : `${Math.round(f.avg)}%`}</span>
              {f.verdict === "pass" ? <Badge tone="ok">Passed</Badge> : f.verdict === "fail" ? <Badge tone="bad" title={f.why}>Failed</Badge> : <Badge>Running</Badge>}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
