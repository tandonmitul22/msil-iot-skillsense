import { useMemo, useState } from "react";
import { Award, BookOpenCheck, CalendarX2, Check, ClipboardCheck, UserRoundX, UserRoundCheck } from "lucide-react";
import { pathwayTrainingsOf } from "@/store/evaluation";
import { outcomeById, useMasters } from "@/store/masters";
import { usePathways } from "@/store/pathways";
import { DESKILL_WHEN, rewardsOf, shopOf, useTrainings, type ExpiryPlan, type Rules } from "@/store/trainings";
import { Button, Checkbox } from "@/ui";
import { Tile } from "@/ui/b";
import { Dialog } from "@/ui/overlay";

/** The pathways a training is in (in its shop), with the rewards available there: the rewards of every training of
    that pathway. Rules are the same in every pathway, so the pathway's rewards are those of its trainings. */
export const usePathwayRewards = (trainingId?: string) => {
  const cats = useMasters((s) => s.categories);
  const pw = usePathways((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  return useMemo(() => {
    void pw; void tr;
    if (!trainingId) return [];
    const shop = shopOf(trainingId);
    return cats.flatMap((c) => {
      const items = pathwayTrainingsOf(shop, c.id);
      if (!items.some((i) => i.trainingId === trainingId)) return [];
      return [{ id: c.id, name: c.name, rewards: [...new Set(items.flatMap((i) => rewardsOf(i.eff)))] }];
    });
  }, [cats, pw, tr, trainingId]);
};

/** Guided steps for an expiring qualification, one small dialog: retest or retrain, deskill or not, when, which rewards. */
export function ExpiryDialog({ value, trainingId, onSave, onClose }: { value: Rules; trainingId?: string; onSave: (plan: ExpiryPlan) => void; onClose: () => void }) {
  const [plan, setPlan] = useState<ExpiryPlan>(value.expiryPlan ?? { action: "retest" });
  const [step, setStep] = useState(0);
  const paths = usePathwayRewards(trainingId);
  useMasters((s) => s.outcomes);
  const own = rewardsOf(value);
  const dk = plan.deskill;
  // Steps: 0 retest or retrain, 1 deskill?, 2 when, 3 rewards per pathway (only when the training is in a pathway).
  const last = step === 0 ? false : step === 1 ? !dk : step === 2 ? !paths.length : true;
  const ticked = (c: string) => dk?.rewards?.[c] ?? own;
  const toggle = (c: string, r: string, on: boolean) => {
    const cur = ticked(c);
    setPlan({ ...plan, deskill: { ...dk!, rewards: { ...dk?.rewards, [c]: on ? [...new Set([...cur, r])] : cur.filter((x) => x !== r) } } });
  };
  const titles = ["When the qualification expires, what happens?", "Take rewards away (deskill)?", "Deskill when?", "Which rewards are taken away?"];
  return (
    <Dialog open onClose={onClose} width={520} icon={<CalendarX2 className="size-5" />} title={titles[step]} description={`Step ${step + 1}`}
      footer={<>
        <Button variant="ghost" onClick={step ? () => setStep(step - 1) : onClose}>{step ? "Back" : "Cancel"}</Button>
        {last ? <Button variant="primary" onClick={() => onSave(plan)}><Check /> Done</Button> : <Button variant="primary" onClick={() => setStep(step + 1)}>Next</Button>}
      </>}>
      {step === 0 && (
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          <Tile on={plan.action === "retest"} onClick={() => setPlan({ ...plan, action: "retest" })} icon={<ClipboardCheck />} label="Retest only" note="A test, no teaching" />
          <Tile on={plan.action === "retrain"} onClick={() => setPlan({ ...plan, action: "retrain" })} icon={<BookOpenCheck />} label="Retrain and retest" note="Teaching, then a test" />
        </div>
      )}
      {step === 1 && (
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          <Tile on={!!dk} onClick={() => setPlan({ ...plan, deskill: dk ?? { when: "missed" } })} icon={<UserRoundX />} label="Yes" tone="bad" />
          <Tile on={!dk} onClick={() => setPlan({ action: plan.action })} icon={<UserRoundCheck />} label="No" tone="ok" />
        </div>
      )}
      {step === 2 && dk && (
        <div role="radiogroup" className="grid grid-cols-3 gap-2">
          {DESKILL_WHEN.map((w) => <Tile key={w.value} compact on={dk.when === w.value} onClick={() => setPlan({ ...plan, deskill: { ...dk, when: w.value } })} label={w.label} note={w.value === "missed" ? "Retest not sat by the expiry date" : w.value === "failed" ? "Retest failed" : "Either one"} />)}
        </div>
      )}
      {step === 3 && (
        <div className="flex flex-col gap-3">
          {paths.map((p) => (
            <section key={p.id} className="flex flex-col gap-2 rounded-[14px] bg-subtle p-3">
              <h4 className="font-bold">{p.name}</h4>
              <div className="flex flex-col gap-1.5">
                {p.rewards.map((r) => (
                  <Checkbox key={r} checked={ticked(p.id).includes(r)} onChange={(on) => toggle(p.id, r, on)}>
                    <span className="inline-flex items-center gap-1.5"><Award className="size-4 text-award" />{outcomeById(r)?.name ?? r}{own.includes(r) && <span className="t-meta">· this training</span>}</span>
                  </Checkbox>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}
