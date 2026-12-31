import { useState } from "react";
import { AlertOctagon, CircleCheck, Clock, Eye, FilePlus2, FileSpreadsheet, FileText, History, ListChecks, Plus, Send, Shuffle, Trash2, Undo2, X } from "lucide-react";
import { Page } from "@/app/Page";
import { Link, navigate } from "@/lib/router";
import { chainText } from "@/store/approvals";
import { blankQuestion, drawTotal, paperDiff, paperIssues, totalMarks, type PaperDoc, type PaperIssue } from "@/store/content";
import { useCan } from "@/store/masters";
import { assessmentOfKey, paperChain, paperLabel, usePaperDoc, usePapers } from "@/store/papers";
import { useAssessments, type Assessment } from "@/store/assessments";
import { docState, working } from "@/store/versioned";
import { Badge, Button, EmptyState, Input, Stepper, Switch } from "@/ui";
import { Tile } from "@/ui/b";
import { Dialog, HoldButton } from "@/ui/overlay";
import { HistorySheet } from "@/ui/HistorySheet";
import { SubmitBody } from "@/ui/SubmitBody";
import { DrawPanel } from "./DrawPanel";
import { ImportDialog } from "./ImportDialog";
import { PointsImport } from "./PointsImport";
import { PreviewDialog } from "./PreviewDialog";
import { QuestionEditor } from "./QuestionEditor";

/* The paper of an assessment (Papers tab).
   Test assessment: a question bank like a training's, every question tagged with a sub-topic of the assessment.
   OK/NG assessment: one fixed sheet, the same for everyone: points with marks under each sub-topic. */
export default function AssessmentPaperPage({ id }: { id: string }) {
  useAssessments((s) => s.docs);
  const a = assessmentOfKey(id);
  const d = usePaperDoc(id);
  const can = useCan("paper.classroom");
  const [sel, setSel] = useState<string | null>(null);
  const [hist, setHist] = useState(false);
  const [send, setSend] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState(false);
  const [random, setRandom] = useState(false);
  if (!a) return <Page crumbs={[{ label: "Papers", to: "/papers" }, { label: "Not found" }]}><EmptyState icon={<FileText />} title="This assessment does not exist" action={<Button onClick={() => navigate("/papers")}>Back to Papers</Button>} /></Page>;
  const okng = a.mode === "okng";
  const subtopics = a.subtopics.map((s) => s.title);
  const w = working(d);
  const locked = !can || !!d.requestId;
  const issues = w ? (okng ? sheetIssues(w, a) : paperIssues(w, subtopics, "test")) : [];
  const blocking = issues.filter((i) => i.block);
  const state = docState(d);
  const P = usePapers.getState();
  const edit = (fn: (p: PaperDoc) => PaperDoc) => !locked && P.edit(id, fn);
  const title = a.name || a.code;
  return (
    <Page crumbs={[{ label: "Papers", to: "/papers" }, { label: title }]} icon={<ListChecks className="size-8 text-primary-text" />}
      meta={<><Badge tone="primary">Assessment</Badge><Badge tone="accent">{okng ? "OK/NG sheet" : "Question bank"}</Badge><Badge tone={state === "review" ? "info" : state === "changes" ? "warn" : state === "live" ? "ok" : state === "draft" ? "neutral" : "bad"}>{state === "new" ? "Missing" : state === "review" ? "In review" : state === "changes" ? "Returned" : state === "draft" ? (d.live ? `Draft v${d.version + 1}` : "Draft") : `v${d.version}`}</Badge></>}
      actions={<>
        {w && !okng && w.questions.length > 0 && <Button variant="ghost" onClick={() => setPreview(true)}><Eye /> Preview</Button>}
        <Button variant="ghost" onClick={() => setHist(true)}><History /> History</Button>
        {!locked && w && <Button onClick={() => setImporting(true)}><FileSpreadsheet /> Bulk upload</Button>}
        {can && d.draft && !d.requestId && <HoldButton variant="ghost" onDone={() => P.discard(id)} label="Discard the draft"><Trash2 /> Discard</HoldButton>}
        {can && d.draft && !d.requestId && <Button variant="primary" size="lg" onClick={() => setSend(true)}><Send /> Send</Button>}
        {d.requestId && <Link to={`/approvals/${d.requestId}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-info-soft px-4 font-bold text-info"><Clock className="size-4" /> In review</Link>}
      </>}>
      {d.sentBack && <div className="mb-2 flex items-center gap-3 rounded-[18px] bg-warn-soft px-4 py-2.5 text-warn"><Undo2 className="size-5" /><span><b>Returned by {d.sentBack.by}:</b> {d.sentBack.note}</span></div>}
      {!w ? (
        can ? (
          <div className="mx-auto mt-6 w-full max-w-[720px] card-b p-6">
            <h2 className="t-section mb-4">Start this {okng ? "sheet" : "paper"}</h2>
            <div className="grid grid-cols-2 gap-2">
              <Tile on={false} onClick={() => P.start(id)} icon={<FilePlus2 />} label="Start blank" note={okng ? "Add the points yourself" : "Add questions yourself"} />
              <Tile on={false} onClick={() => { P.start(id); setImporting(true); }} icon={<FileSpreadsheet />} label="Bulk upload" note="Fill the template" />
            </div>
          </div>
        ) : <EmptyState icon={<FileText />} title="Not written yet" body="Classroom papers owners write it." />
      ) : okng ? (
        <SheetEditor a={a} paper={w} issues={issues} locked={locked} onChange={(p) => edit(() => p)} />
      ) : (
        <QuestionEditor mediaKey={id} paper={w} kind="test" subtopics={subtopics} issues={issues} locked={locked} sel={sel} setSel={setSel} onChange={(p) => edit(() => p)}
          emptyActions={<Button variant="primary" onClick={() => setImporting(true)}><FileSpreadsheet /> Bulk upload</Button>}
          toolbar={<>
            <span className="font-semibold text-fg-2"><span className="num text-fg">{w.questions.length}</span> {w.questions.length === 1 ? "question" : "questions"} · <span className="num text-fg">{totalMarks(w.questions)}</span> marks</span>
            <Button size="sm" variant={w.draw?.on ? "soft" : "secondary"} disabled={locked && !w.draw?.on} onClick={() => setRandom(true)}><Shuffle /> {w.draw?.on ? `Random: ${drawTotal(w)} per test` : "Select random questions"}</Button>
            <label className="flex items-center gap-2 font-semibold">Shuffle questions<Switch disabled={locked} checked={w.settings.shuffle} onChange={(shuffle) => edit((p) => ({ ...p, settings: { ...p.settings, shuffle } }))} label="Shuffle questions" /></label>
            {blocking.length ? <Button size="sm" variant="danger" onClick={() => setSel(blocking.find((i) => i.qId)?.qId ?? null)}><AlertOctagon /> {blocking.length} to fix</Button>
              : <span className="flex items-center gap-1.5 font-semibold text-ok-ink"><CircleCheck className="size-4" /> Ready to send</span>}
          </>} />
      )}
      <HistorySheet open={hist} onClose={() => setHist(false)} title={paperLabel(id)} doc={d} diff={(x, y) => paperDiff(x, y)} onRestore={can ? (snap) => P.restore(id, snap) : undefined} />
      {random && w && (
        <Dialog open onClose={() => setRandom(false)} width={620} icon={<Shuffle />} title="Random questions" footer={<Button variant="primary" onClick={() => setRandom(false)}>Done</Button>}>
          <DrawPanel paper={w} subtopics={subtopics} locked={locked} onChange={(p) => edit(() => p)} />
        </Dialog>
      )}
      {send && w && (
        <Dialog open onClose={() => setSend(false)} width={680} icon={<Send />} title="Send paper" description={chainText(paperChain([id]))}>
          <SubmitBody diff={paperDiff(d.live, d.draft)} blocking={blocking.map((i) => i.msg)} warnings={issues.filter((i) => !i.block).map((i) => i.msg)} onCancel={() => setSend(false)} onSubmit={(note) => { P.submit([id], note); setSend(false); }} label="Note" />
        </Dialog>
      )}
      {importing && w && okng && <PointsImport paper={w} subtopics={subtopics} onClose={() => setImporting(false)} onDone={(p) => edit(() => p)} />}
      {importing && w && !okng && <ImportDialog paper={w} subtopics={subtopics} lang={w.settings.outLang} onClose={() => setImporting(false)} onDone={(p) => edit(() => p)} />}
      {preview && w && <PreviewDialog paper={w} title={title} order={subtopics} onClose={() => setPreview(false)} />}
    </Page>
  );
}

/** What stops an OK/NG sheet from being sent: every sub-topic needs a written point with marks. */
const sheetIssues = (p: PaperDoc, a: Assessment): PaperIssue[] => {
  const out: PaperIssue[] = [];
  const titles = a.subtopics.map((s) => s.title.trim());
  p.questions.forEach((q, i) => {
    if (!q.text.trim()) out.push({ check: "content", qId: q.id, msg: `P${i + 1}: write the point`, block: true });
    if (!(q.marks > 0)) out.push({ check: "weightage", qId: q.id, msg: `P${i + 1}: give at least 1 mark`, block: true });
    if (q.subtopic && !titles.includes(q.subtopic.trim())) out.push({ check: "content", qId: q.id, msg: `P${i + 1}: sub-topic "${q.subtopic}" is no longer in the assessment`, block: true });
  });
  a.subtopics.forEach((s) => { if (!p.questions.some((q) => q.subtopic?.trim() === s.title.trim() && q.text.trim() && q.marks > 0)) out.push({ check: "content", msg: `"${s.title}" needs a point with marks`, block: true }); });
  return out;
};

/* The fixed sheet: the same points for everyone. Each sub-topic holds its points; OK earns the point's marks, NG earns 0. */
function SheetEditor({ a, paper, issues, locked, onChange }: { a: Assessment; paper: PaperDoc; issues: PaperIssue[]; locked: boolean; onChange: (p: PaperDoc) => void }) {
  const qs = paper.questions;
  const setQ = (id: string, patch: Partial<PaperDoc["questions"][number]>) => onChange({ ...paper, questions: qs.map((q) => (q.id === id ? { ...q, ...patch } : q)) });
  const total = qs.reduce((n, q) => n + (q.marks > 0 ? q.marks : 0), 0);
  const bad = issues.filter((i) => i.block).length;
  return (
    <fieldset disabled={locked} className="mt-2 grid min-w-0 grid-cols-2 items-start gap-3">
      {a.subtopics.map((s) => {
        const mine = qs.filter((q) => q.subtopic?.trim() === s.title.trim());
        return (
          <section key={s.id} className="card-b p-5">
            <div className="mb-3 flex items-center justify-between gap-3"><h2 className="t-section min-w-0 truncate">{s.title}</h2><span className="t-meta shrink-0">{mine.reduce((n, q) => n + q.marks, 0)} marks</span></div>
            <div className="flex flex-col gap-2">
              {mine.map((q) => (
                <div key={q.id} className="flex items-center gap-2">
                  <Input value={q.text} onChange={(e) => setQ(q.id, { text: e.target.value })} placeholder="Point to check" aria-label="Point to check" />
                  <Stepper value={q.marks} min={1} max={100} suffix="marks" onChange={(marks) => setQ(q.id, { marks })} />
                  <Button variant="ghost" size="sm" aria-label="Remove point" onClick={() => onChange({ ...paper, questions: qs.filter((x) => x.id !== q.id) })}><X /></Button>
                </div>
              ))}
              <div><Button size="sm" onClick={() => onChange({ ...paper, questions: [...qs, { ...blankQuestion("okng", paper.settings.outLang, s.title), marks: 1 }] })}><Plus /> Add point</Button></div>
            </div>
          </section>
        );
      })}
      <div className="col-span-2 flex items-center gap-3 font-semibold text-fg-2">
        <span><span className="num text-fg">{qs.length}</span> points · <span className="num text-fg">{total}</span> marks</span>
        {bad ? <span className="flex items-center gap-1.5 text-bad-ink"><AlertOctagon className="size-4" /> {bad} to fix: {issues.find((i) => i.block)?.msg}</span> : <span className="flex items-center gap-1.5 text-ok-ink"><CircleCheck className="size-4" /> Ready to send</span>}
      </div>
    </fieldset>
  );
}
