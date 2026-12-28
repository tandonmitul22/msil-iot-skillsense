import { useState } from "react";
import { useEvaluation } from "@/store/evaluation";
import { currentTest, useAssessments } from "@/store/assessments";
import { usePeople, type Employee } from "@/store/people";
import { sittingSections, submitSitting } from "../assessments/sitting";
import { DeskRunnerView } from "./DeskTest";
import { DeskTest } from "./DeskTest";

/* The page a trainee's phone opens from the QR code: /#/test/<code>.
   It finds the open test with that code (a training batch or an assessment run, taken "on trainees' phones") and shows the
   same screen as the desktop test: employee ID, one question per screen, the clock when a limit was set, Submit.
   It writes through the same store functions, so the evaluator's test monitor shows the person as submitted. */
const codeOf = (id: string, n: number) => `${id.slice(-2)}${String(n).padStart(2, "0")}`;

export default function PhoneTest({ code }: { code: string }) {
  const batches = useEvaluation((s) => s.batches);
  const runs = useAssessments((s) => s.runs);
  const people = usePeople((s) => s.people);
  const [out, setOut] = useState(false);
  const who = (ids: string[]) => ids.map((e) => people.find((p) => p.id === e)).filter((p): p is Employee => !!p);
  const b = batches.find((x) => (x.status === "Test open" || x.status === "Pre-test open") && x.share === "devices" && codeOf(x.id, x.employeeIds.length) === code);
  const run = Object.values(runs).find((r) => { const i = currentTest(r); return i !== null && r.sittings?.[i]?.status === "open" && r.sittings[i].share === "devices" && codeOf(r.id, r.employeeIds.length) === code; });
  const shell = (children: React.ReactNode) => <div data-theme="skillsense" className="grid min-h-dvh place-items-center bg-[var(--bg)] p-6 text-center">{children}</div>;
  if (out) return shell(<p className="t-page">Thank you. You can close this page.</p>);
  if (b) return <DeskTest b={b} trainees={who(b.employeeIds)} onExit={() => setOut(true)} backLabel="Close" />;
  if (run) {
    const i = currentTest(run)!, sit = run.sittings![i], A = useAssessments.getState();
    return <DeskRunnerView r={{
      title: `${run.name} · Test ${i + 1}`, trainees: who(run.employeeIds), attempts: sit.attempts, limitMin: sit.limitMin, backLabel: "Close", onExit: () => setOut(true),
      sectionsFor: (e) => sittingSections(run, i, e), answer: (e, q, a) => A.sittingAnswer(run.id, e, q, a, i), start: (e) => A.sittingStart(run.id, e, i), submit: (e) => submitSitting(run.id, e, i),
    }} />;
  }
  return shell(<div className="flex flex-col gap-2"><h1 className="t-page">No test is open</h1><p className="text-fg-2">Test code {code}. Ask the evaluator to start the test on phones.</p></div>);
}
