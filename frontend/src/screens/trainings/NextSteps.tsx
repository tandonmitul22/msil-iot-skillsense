import type { ReactNode } from "react";
import { CircleAlert, FilePlus2, GitBranch } from "lucide-react";
import { navigate } from "@/lib/router";
import { useCan, useMyCaps } from "@/store/masters";
import { ownerCap, trainingPaperKey, usePapers } from "@/store/papers";
import { isOjt, noEval, trainingById, type Training } from "@/store/trainings";
import { Button } from "@/ui";
import { Dialog } from "@/ui/overlay";

export type NeedRow = { icon: ReactNode; title: string; note: string; action: ReactNode | null };

/** Issues 11, 12, 15, 18: the one "still needs" pop-up after something is made (a training, a pathway, a paper).
    A row's button shows only to people allowed to make that thing; others see the note and who to ask. */
export function StillNeeds({ title, rows, onLater }: { title: string; rows: NeedRow[]; onLater: () => void }) {
  return (
    <Dialog open onClose={onLater} width={560} icon={<CircleAlert />} title={title} footer={<Button variant="ghost" onClick={onLater}>Later</Button>}>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.title} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
            <span className="text-warn-ink [&>svg]:size-5">{r.icon}</span>
            <span className="min-w-0 flex-1"><b className="block">{r.title}</b><span className="t-meta">{r.note}</span>{!r.action && <span className="t-meta block">Ask someone who can make it.</span>}</span>
            {r.action}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Where "Write paper" goes: the training's paper; a station training has one per station, so the papers to write. */
export const paperLink = (t: Training) => (isOjt(t) && t.stations.length !== 1 ? "/papers?todo=1" : `/papers/${encodeURIComponent(trainingPaperKey(t.id.split(":")[0], t.code, isOjt(t) ? t.stations[0] : undefined))}`);

/** The rows a training still needs: a workflow, and (with an evaluation) its paper. Shared by every create. */
export function useTrainingNeeds(t: Training | undefined, go: (to: string) => void): NeedRow[] {
  const canFlow = useCan("workflows");
  const caps = useMyCaps();
  const papers = usePapers((s) => s.docs);
  if (!t) return [];
  const key = trainingPaperKey(t.id.split(":")[0], t.code, isOjt(t) ? t.stations[0] : undefined);
  const hasPaper = !!(papers[key]?.live || papers[key]?.draft);
  return [
    !t.flow && {
      icon: <GitBranch />, title: "No workflow yet", note: "Who teaches, evaluates and approves comes from its workflow.",
      action: canFlow ? <Button size="sm" variant="primary" onClick={() => go(`/workflows/training-${encodeURIComponent(t.id)}`)}>Create workflow</Button> : null,
    },
    !noEval(t) && !hasPaper && {
      icon: <FilePlus2 />, title: "No paper yet", note: "The test questions for this training.",
      action: caps.has(ownerCap(t, "first")) ? <Button size="sm" onClick={() => go(paperLink(t))}>Write paper</Button> : null,
    },
  ].filter(Boolean) as NeedRow[];
}

/** After a training is made: what it still needs, else straight to the training. */
export function NextSteps({ id, onClose }: { id: string; onClose: () => void }) {
  const t = trainingById(id);
  const go = (to: string) => { onClose(); navigate(to); };
  const rows = useTrainingNeeds(t, go);
  if (!t) return null;
  const page = `/trainings/${encodeURIComponent(id)}`;
  if (!rows.length) { onClose(); navigate(page); return null; }
  return <StillNeeds title={`${t.name} still needs`} rows={rows} onLater={() => go(page)} />;
}
