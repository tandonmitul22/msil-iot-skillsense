import { useState } from "react";
import { ArrowLeft, ArrowRight, ListChecks } from "lucide-react";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { issuesOf, blankAssessment, defOf, useAssessments, type Assessment } from "@/store/assessments";
import { Button, StepPane, WhyOff } from "@/ui";
import { StepBubble } from "@/ui/b";
import { Dialog } from "@/ui/overlay";
import { When, Who, HowMarked, Tested, Groups, PassMarks, STEPS, TITLES, testedIssues } from "./AssessmentSetup";

/** Pop-up that adds an assessment in guided steps (like Add training). Create sends it and opens its one-page view. */
export function AddAssessment({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const [a, setA] = useState<Assessment>(() => blankAssessment(shopId, "NEW"));
  const [step, setStep] = useState(0);
  const set = (fn: (x: Assessment) => Assessment) => setA(fn);
  const issues = issuesOf(a.name, defOf(a));
  const blockers = [
    [...(a.name.trim() ? [] : ["Give it a name"]), ...(a.categoryIds.length ? [] : ["Choose who sits it"])],
    [],
    testedIssues(a),
    issues.filter((i) => /group|eight|sub-topic is in/.test(i)),
    issues.filter((i) => /Pass marks/.test(i)),
    [...(a.count >= 1 ? [] : ["Set how many tests"]), ...issues.slice(0, 1)],
  ];
  const last = step === STEPS.length - 1;
  const create = () => {
    const A = useAssessments.getState();
    const id = A.create(shopId, a);
    A.publish(id);
    onClose();
    navigate(`/assessments/${encodeURIComponent(id)}`);
  };
  return (
    <Dialog open onClose={onClose} width={860} icon={<ListChecks />} title="Add an assessment"
      footer={<>
        <span className="mr-auto flex min-w-0 items-center gap-2">
          {STEPS.map((s, i) => <span key={s} title={s} className="flex shrink-0 items-center gap-2"><StepBubble n={i + 1} state={i < step ? "done" : i === step ? "current" : "todo"} />{i === step && <span className={cn("font-semibold whitespace-nowrap")}>{s}</span>}</span>)}
        </span>
        <WhyOff reasons={blockers[step]} />
        {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}><ArrowLeft /> Back</Button>}
        {last ? <Button variant="primary" disabled={issues.length > 0 || !a.categoryIds.length} onClick={create}>Create</Button>
          : <Button variant="primary" disabled={blockers[step].length > 0} onClick={() => setStep(step + 1)}>Next <ArrowRight /></Button>}
      </>}>
      <h2 className="t-section mb-4">{TITLES[step]}</h2>
      <StepPane step={step}>
        {step === 0 && <Who a={a} set={set} />}
        {step === 1 && <HowMarked a={a} set={set} />}
        {step === 2 && <Tested a={a} set={set} />}
        {step === 3 && <Groups a={a} set={set} />}
        {step === 4 && <PassMarks a={a} set={set} />}
        {step === 5 && <When a={a} set={set} />}
      </StepPane>
    </Dialog>
  );
}
