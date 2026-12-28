import { useState } from "react";
import { ArrowRight, FileSpreadsheet } from "lucide-react";
import { navigate } from "@/lib/router";
import type { Assessment } from "@/store/assessments";
import { useCan } from "@/store/masters";
import { assessmentPaperKey, usePaperDoc, usePapers } from "@/store/papers";
import { docState, stateBadge, working } from "@/store/versioned";
import { Badge, Button } from "@/ui";
import { ImportDialog } from "../papers/ImportDialog";
import { PointsImport } from "../papers/PointsImport";

/** The question bank (OK/NG: the sheet of points) of an assessment, on its setup page. Open it, or fill it with a bulk upload. */
export function QuestionBank({ a }: { a: Assessment }) {
  const key = assessmentPaperKey(a);
  const d = usePaperDoc(key);
  const can = useCan("paper.classroom");
  const [importing, setImporting] = useState(false);
  const okng = a.mode === "okng";
  const w = working(d);
  const locked = !can || !!d.requestId;
  const n = w?.questions.length ?? 0;
  const st = docState(d);
  const badge = stateBadge(d);
  const subtopics = a.subtopics.map((s) => s.title);
  const P = usePapers.getState();
  const upload = () => { if (!w) P.start(key); setImporting(true); };
  const edit = (p: NonNullable<typeof w>) => P.edit(key, () => p);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 font-semibold">
        <span><span className="num">{n}</span> {okng ? (n === 1 ? "point" : "points") : (n === 1 ? "question" : "questions")}</span>
        {st !== "live" && st !== "new" && <Badge tone={badge.tone}>{badge.label}</Badge>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => navigate(`/papers/${encodeURIComponent(key)}`)}>Open <ArrowRight /></Button>
        {!locked && <Button onClick={upload}><FileSpreadsheet /> Bulk upload</Button>}
      </div>
      {importing && w && (okng
        ? <PointsImport paper={w} subtopics={subtopics} onClose={() => setImporting(false)} onDone={edit} />
        : <ImportDialog paper={w} subtopics={subtopics} lang={w.settings.outLang} onClose={() => setImporting(false)} onDone={edit} />)}
    </div>
  );
}
