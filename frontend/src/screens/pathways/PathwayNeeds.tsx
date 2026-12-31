/* Issue 12: after a pathway is made, the one "still needs" pop-up (B's StillNeeds) lists each of its trainings that
   has no paper (a training with an evaluation) or no workflow yet. Nothing missing: no pop-up. */

import { useEffect } from "react";
import { FilePlus2, GitBranch } from "lucide-react";
import { navigate } from "@/lib/router";
import { useCan, useMyCaps } from "@/store/masters";
import { ownerCap, trainingPaperKey, usePapers } from "@/store/papers";
import type { PathwayDoc } from "@/store/pathways";
import { isOjt, noEval, trainingById } from "@/store/trainings";
import { Button } from "@/ui";
import { paperLink, StillNeeds, type NeedRow } from "../trainings/NextSteps";

export function PathwayNeeds({ doc, onClose }: { doc: PathwayDoc; onClose: () => void }) {
  const canFlow = useCan("workflows");
  const caps = useMyCaps();
  const papers = usePapers((s) => s.docs);
  const go = (to: string) => { onClose(); navigate(to); };
  const rows: NeedRow[] = [];
  for (const it of doc.items) {
    const t = trainingById(it.trainingId);
    if (!t) continue;
    const key = trainingPaperKey(t.id.split(":")[0], t.code, isOjt(t) ? t.stations[0] : undefined);
    if (!noEval(t) && !(papers[key]?.live || papers[key]?.draft)) {
      rows.push({
        icon: <FilePlus2 />, title: `${t.name}: no paper yet`, note: "The test questions for this training.",
        action: caps.has(ownerCap(t, "first")) ? <Button size="sm" onClick={() => go(paperLink(t))}>Write paper</Button> : null,
      });
    }
    if (!t.flow) {
      rows.push({
        icon: <GitBranch />, title: `${t.name}: no workflow yet`, note: "Who teaches, evaluates and approves comes from its workflow.",
        action: canFlow ? <Button size="sm" onClick={() => go(`/workflows/training-${encodeURIComponent(t.id)}`)}>Create workflow</Button> : null,
      });
    }
  }
  const empty = !rows.length;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);
  if (empty) return null;
  return <StillNeeds title="This pathway still needs" rows={rows} onLater={onClose} />;
}
