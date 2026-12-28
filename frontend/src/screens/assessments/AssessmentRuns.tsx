import { useMemo, useState } from "react";
import { navigate } from "@/lib/router";
import { useAssessments } from "@/store/assessments";
import { assessmentPaperKey, usePapers } from "@/store/papers";
import { sheetPoints } from "@/lib/assessmentMath";
import { AssessmentPaperMissing } from "../training/PaperMissing";
import { usePeople } from "@/store/people";
import { Button, Input, Select } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { MultiSelect } from "@/ui/MultiSelect";
import { today } from "@/store/evaluation";

/* New run: a pop-up on the Evaluator (New > New run). A run = the people sitting one assessment. */
export function NewRun({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const docs = useAssessments((s) => s.docs);
  const live = Object.values(docs).filter((d) => d.live?.shopId === shopId).map((d) => d.live!);
  const people = usePeople((s) => s.people);
  const [aid, setAid] = useState(live[0]?.id ?? "");
  const [start, setStart] = useState(today());
  const a = live.find((x) => x.id === aid);
  const eligible = useMemo(() => people.filter((p) => p.shopId === shopId && (!a || a.categoryIds.includes(p.categoryId))), [people, shopId, a]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const ids = picked ?? eligible.map((p) => p.id);
  const paper = usePapers((s) => (a ? s.docs[assessmentPaperKey(a)]?.live : undefined));
  const go = () => { if (!a || !paper) return; const id = useAssessments.getState().startRun(aid, { employeeIds: ids, start, points: a.mode === "okng" ? sheetPoints(paper.questions, a.subtopics) : undefined }); if (id) navigate(`/training/assessment/${encodeURIComponent(id)}`); onClose(); };
  return (
    <Dialog open onClose={onClose} title="New assessment run" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!a || !paper || !ids.length} onClick={go}>Start</Button></>}>
      {live.length === 0 ? <p className="t-meta">No live assessment yet. Add one in Setup.</p> : (
        <div className="flex flex-col gap-4">
          {a && !paper && <AssessmentPaperMissing a={a} />}
          <Select value={aid} onChange={(e) => { setAid(e.target.value); setPicked(null); }} aria-label="Assessment">{live.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <label className="flex flex-col gap-1"><span className="t-label">First test on</span><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <div className="flex flex-col gap-1"><span className="t-label">People</span>
            <MultiSelect options={eligible.map((p) => ({ value: p.id, label: p.name }))} value={ids} onChange={setPicked} aria-label="People" /></div>
        </div>
      )}
    </Dialog>
  );
}
