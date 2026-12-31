import { useEffect, useMemo, useRef, useState } from "react";
import { AlertOctagon, CircleCheck, ClipboardList, Clock, Copy, Eye, FilePlus2, FileSpreadsheet, FileText, History, Info, ListChecks, RefreshCw, Route, Send, Settings2, Shuffle, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Page } from "@/app/Page";
import { shopById } from "@/data/org";
import { cn } from "@/lib/cn";
import { Link, navigate } from "@/lib/router";
import { toast, useAi } from "@/store/core";
import { chainText } from "@/store/approvals";
import { checklistIssues, drawTotal, paperDiff, paperIssues, totalMarks, type PaperDoc, type PaperKind } from "@/store/content";
import { useCan, useMasters } from "@/store/masters";
import { findCopySource, ownerCap, ownerLabel, paperChain, paperKey, paperLabel, parsePaperKey, shopOfKey, usePaperDoc, usePapers } from "@/store/papers";
import { usePathways, viewItems } from "@/store/pathways";
import { trainingById, useTrainings } from "@/store/trainings";
import { docState, working } from "@/store/versioned";
import { Badge, Button, EmptyState } from "@/ui";
import { CatBadge, Tile } from "@/ui/b";
import { Dialog, HoldButton } from "@/ui/overlay";
import { HistorySheet } from "@/ui/HistorySheet";
import { SubmitBody } from "@/ui/SubmitBody";
import { Panel } from "../shared/bits";
import { ChecklistEditor } from "./ChecklistEditor";
import { DrawPanel } from "./DrawPanel";
import { GenerateDialog } from "./GenerateDialog";
import { ImportDialog } from "./ImportDialog";
import { PreviewDialog } from "./PreviewDialog";
import { QuestionEditor } from "./QuestionEditor";
import { StillNeeds, useTrainingNeeds } from "../trainings/NextSteps";

/* A paper holds only what a test needs (23 Dec): the questions (with translations), each question's sub-topic and
   marks, and two settings: random questions and shuffle. The pass mark lives in the training's rules.
   A training judged by an OK/NG check has an OK/NG paper: check points, no marks, sub-topics optional. */
export default function PaperPage({ id }: { id: string }) {
  const ref = parsePaperKey(id);
  const shopId = shopOfKey(ref.pathwayKey);
  const d = usePaperDoc(id);
  const allPapers = usePapers((s) => s.docs);
  const pathways = usePathways((s) => s.docs);
  useTrainings((s) => s.docs);
  const cats = useMasters((s) => s.categories);
  const ai = useAi();
  const t = trainingById(`${shopId}:${ref.trainingCode}`);
  // The pathways (categories) that use this training share this one paper.
  const using = Object.entries(pathways).filter(([, x]) => { const w0 = x.draft ?? x.live; return !!w0 && w0.scope.shopId === shopId && !!t && (viewItems(w0).some((i) => i.trainingId === t.id) || t.forAll || t.categories.includes(w0.scope.categoryId)); });
  const pd = using[0]?.[1];
  const pdoc = pd ? pd.draft ?? pd.live : null;
  const catNames = using.map(([, x]) => cats.find((c) => c.id === (x.draft ?? x.live)!.scope.categoryId)?.name).filter(Boolean).join(", ");
  const can = useCan(t ? ownerCap(t, ref.variant) : "paper.classroom");
  const [sel, setSel] = useState<string | null>(null);
  const [hist, setHist] = useState(false);
  const [send, setSend] = useState(false);
  const [importing, setImporting] = useState(false);
  const [gen, setGen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [random, setRandom] = useState(false);
  const started = useRef(false);
  // Issue 15: once a paper is started here, say what its training still needs (workflow), permission-aware.
  const begunHere = useRef(false);
  const [needs, setNeeds] = useState(false);
  const begin = (from?: string) => { begunHere.current = true; usePapers.getState().start(id, from); };
  const needRows = useTrainingNeeds(t, (to) => { setNeeds(false); navigate(to); }).filter((r) => r.title !== "No paper yet"); // this page is the paper
  const source = useMemo(() => findCopySource(id, allPapers, pathways), [id, allPapers, pathways]);
  const w = working(d);
  const locked = !can || !!d.requestId;
  // A new category's paper starts as a copy of the same training's paper in another category.
  useEffect(() => {
    if (started.current || w || !can || !source) return;
    started.current = true;
    begin(source.key);
    toast(`Started as a copy of ${source.label}`, { tone: "info", action: { label: "Start blank", run: () => { usePapers.getState().discard(id); usePapers.getState().start(id); } } });
  }, [w, can, source, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (begunHere.current && w) { begunHere.current = false; setNeeds(true); } }, [w]);
  // A refresher training has no categories: no pathway uses it, but its batches need its paper.
  const main = t?.refresherFor ? trainingById(t.refresherFor) : undefined;
  if (!t || (!pdoc && !main)) return <Page crumbs={[{ label: "Papers", to: "/papers" }, { label: "Not found" }]}><EmptyState icon={<FileText />} title="This paper is not needed by any pathway" action={<Button onClick={() => navigate("/papers")}>Back to Papers</Button>} /></Page>;
  const cat = pdoc ? cats.find((c) => c.id === pdoc.scope.categoryId) : undefined;
  const draftPathway = using.find(([, x]) => !!x.draft && !x.requestId);
  const ojt = !!ref.station;
  const kind: PaperKind = t.rules.method === "OkNg" ? "okng" : "test";
  const okng = kind === "okng";
  const subtopics = t.subtopics.map((s) => s.title);
  const issues = w ? (ojt ? checklistIssues(w.checklist) : paperIssues(w, subtopics, kind)) : [];
  const blocking = issues.filter((i) => i.block);
  const state = docState(d);
  const P = usePapers.getState();
  const edit = (fn: (p: PaperDoc) => PaperDoc) => !locked && P.edit(id, fn);
  const pathwayDraft = !!draftPathway;
  const siblings = ojt ? t.stations.map((st) => ({ st, key: paperKey({ ...ref, station: st }) })) : [];
  const title = `${t.name}${ref.variant === "refresher" ? " · refresher" : ""}`;

  return (
    <Page crumbs={[{ label: "Papers", to: "/papers" }, { label: title }]} icon={cat ? <CatBadge name={cat.name} color={cat.color} size={44} /> : undefined}
      meta={<>{main ? <Badge tone="primary"><RefreshCw />Refresher of {main.name}</Badge> : <span title={catNames}><Badge tone="primary">For {using.length > 2 ? `${using.length} categories` : catNames}</Badge></span>}{okng && !ojt && <Badge tone="accent"><ListChecks />OK/NG paper</Badge>}{ref.station && <Badge tone="d"><ClipboardList />{ref.station}</Badge>}<Badge tone={state === "review" ? "info" : state === "changes" ? "warn" : state === "live" ? "ok" : state === "draft" ? "neutral" : "bad"}>{state === "new" ? "Missing" : state === "review" ? "In review" : state === "changes" ? "Returned" : state === "draft" ? (d.live ? `Draft v${d.version + 1}` : "Draft") : `v${d.version}`}</Badge></>}
      actions={<>
        {w && !ojt && !okng && w.questions.length > 0 && <Button variant="ghost" onClick={() => setPreview(true)}><Eye /> Preview</Button>}
        <Button variant="ghost" onClick={() => setHist(true)}><History /> History</Button>
        {!locked && !ojt && !okng && w && <Button onClick={() => setImporting(true)}><FileSpreadsheet /> Bulk upload</Button>}
        {__LOCAL_DATA__ && !locked && !ojt && !okng && w && ai && <Button variant="ai" onClick={() => setGen(true)}><Sparkles /> From PPT</Button>}
        {can && d.draft && !d.requestId && <HoldButton variant="ghost" onDone={() => P.discard(id)} label="Discard the draft"><Trash2 /> Discard</HoldButton>}
        {can && d.draft && !d.requestId && <Button variant="primary" size="lg" onClick={() => setSend(true)}><Send /> Send</Button>}
        {d.requestId && <Link to={`/approvals/${d.requestId}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-info-soft px-4 font-bold text-info"><Clock className="size-4" /> In review</Link>}
      </>}>
      <div className="flex flex-col gap-2">
        {w?.copiedFrom && d.draft && !d.live && <div className="flex items-center gap-3 rounded-[18px] bg-accent-soft px-4 py-2.5 text-accent-ink"><Copy className="size-5" /><span className="flex-1"><b>Started as a copy</b> of {w.copiedFrom}. Change what differs in {shopById(shopId).name}.</span>{!locked && <Button size="sm" onClick={() => { P.discard(id); P.start(id); }}>Start blank</Button>}</div>}
        {d.sentBack && <div className="flex items-center gap-3 rounded-[18px] bg-warn-soft px-4 py-2.5 text-warn"><Undo2 className="size-5" /><span><b>Returned by {d.sentBack.by}:</b> {d.sentBack.note}</span></div>}
        {pathwayDraft && d.draft && !d.requestId && <div className="flex items-center gap-3 rounded-[18px] bg-primary-soft px-4 py-2.5 text-primary-text"><Route className="size-5" /><span className="flex-1">A pathway that uses this training has unsent changes too. Send both as one approval.</span><Button size="sm" variant="primary" onClick={() => navigate(`/pathways/${encodeURIComponent(draftPathway![0])}?step=5&review=1`)}>Send with pathway</Button></div>}
        {!can && <div className="flex items-center gap-2 rounded-[18px] bg-subtle px-4 py-2.5 text-fg-2"><Info className="size-5" />{ownerLabel(t, ref.variant)} writes this paper. You can view it.</div>}
      </div>

      {!w ? (
        <StartPanel can={can} owner={ownerLabel(t, ref.variant)} ojt={ojt} okng={okng} ai={ai} source={source}
          onBlank={() => begin()} onCopy={() => source && begin(source.key)} onImport={() => { begin(); setImporting(true); }} onGen={() => { begin(); setGen(true); }} />
      ) : ojt ? (
        <div className="mt-2 grid grid-cols-[260px_minmax(0,1fr)] gap-3">
          <Panel title={`Stations · ${siblings.length}`} tone="lane-d" pad>
            <ul className="flex flex-col gap-1">
              {siblings.map((s) => { const sd = allPapers[s.key]; const sw = sd ? sd.draft ?? sd.live : null; const st = useMasters.getState().stations.find((x) => x.code === s.st); const old = !!(sw?.checklist && st && st.wisRev > sw.checklist.wisRev); return (
                <li key={s.key}><button type="button" onClick={() => navigate(`/papers/${encodeURIComponent(s.key)}`, { replace: true })} className={cn("flex w-full items-center gap-2 rounded-[14px] px-2.5 py-2 text-left hover:bg-subtle", s.key === id && "bg-primary-soft hover:bg-primary-soft")}>
                  <span className="num w-14">{s.st}</span><span className="min-w-0 flex-1 truncate text-[0.875em] text-fg-2">{st?.name}</span>
                  {old ? <Badge tone="d"><RefreshCw /></Badge> : sw?.checklist?.steps.length ? <Badge tone={sd?.live && !sd.draft ? "ok" : "neutral"}>{sw.checklist.steps.length}</Badge> : <Badge tone="bad">0</Badge>}
                </button></li>
              ); })}
            </ul>
          </Panel>
          <ChecklistEditor station={ref.station!} checklist={w.checklist} locked={locked} onChange={(checklist) => edit((p) => ({ ...p, checklist }))} />
        </div>
      ) : (
        <div className="mt-2">
          <QuestionEditor mediaKey={id} paper={w} kind={kind} subtopics={subtopics} issues={issues} locked={locked} sel={sel} setSel={setSel} onChange={(p) => edit(() => p)}
            emptyActions={!okng && <><Button variant="primary" onClick={() => setImporting(true)}><FileSpreadsheet /> Bulk upload</Button>{__LOCAL_DATA__ && ai && <Button variant="ai" onClick={() => setGen(true)}><Sparkles /> From PPT</Button>}</>}
            toolbar={<>
              <span className="font-semibold text-fg-2"><span className="num text-fg">{w.questions.length}</span> {okng ? (w.questions.length === 1 ? "check point" : "check points") : (w.questions.length === 1 ? "question" : "questions")}{!okng && <> · <span className="num text-fg">{totalMarks(w.questions)}</span> marks</>}</span>
              {!okng && <>
                <Button size="sm" variant="secondary" onClick={() => setRandom(true)}><Settings2 /> Paper settings{w.draw?.on ? ` · bank, ${drawTotal(w)} per test` : ""}{w.draw?.totalMarks ? ` · ${w.draw.totalMarks} marks` : ""}</Button>
              </>}
              {/* One status: green when ready to send; otherwise how many to fix (each problem shows on its own question). */}
              {blocking.length ? <Button size="sm" variant="danger" onClick={() => setSel(blocking.find((i) => i.qId)?.qId ?? null)}><AlertOctagon /> {blocking.length} to fix</Button>
                : <span className="flex items-center gap-1.5 font-semibold text-ok-ink"><CircleCheck className="size-4" /> Ready to send</span>}
            </>} />
        </div>
      )}
      <HistorySheet open={hist} onClose={() => setHist(false)} title={paperLabel(id)} doc={d} diff={(a, b) => paperDiff(a, b)} onRestore={can ? (snap) => P.restore(id, snap) : undefined} />
      {random && w && (
        <Dialog open onClose={() => setRandom(false)} width={620} icon={<Shuffle />} title="Paper settings" footer={<Button variant="primary" onClick={() => setRandom(false)}>Done</Button>}>
          <DrawPanel paper={w} subtopics={subtopics} locked={locked} onChange={(p) => edit(() => p)} />
        </Dialog>
      )}
      {send && w && (
        <Dialog open onClose={() => setSend(false)} width={680} icon={<Send />} title="Send paper" description={pathwayDraft ? "Tip: send it with the pathway's changes for one approval." : chainText(paperChain([id]))}>
          <SubmitBody diff={paperDiff(d.live, d.draft)} blocking={blocking.map((i) => i.msg)} warnings={issues.filter((i) => !i.block).map((i) => i.msg)} onCancel={() => setSend(false)} onSubmit={(note) => { P.submit([id], note); setSend(false); }} label="Note" />
        </Dialog>
      )}
      {importing && w && <ImportDialog paper={w} subtopics={subtopics} lang={w.settings.outLang} onClose={() => setImporting(false)} onDone={(p) => edit(() => p)} />}
      {__LOCAL_DATA__ && gen && w && <GenerateDialog training={t} paper={w} onClose={() => setGen(false)} onGoMaterial={() => navigate(`/trainings/${encodeURIComponent(t.id)}`)} onAccept={(qs) => edit((p) => ({ ...p, questions: [...p.questions, ...qs] }))} />}
      {needs && needRows.length > 0 && <StillNeeds title={`${t.name} still needs`} rows={needRows} onLater={() => setNeeds(false)} />}
      {preview && w && <PreviewDialog paper={w} title={title} order={subtopics} onClose={() => setPreview(false)} />}
    </Page>
  );
}

function StartPanel({ can, owner, ojt, okng, ai, source, onBlank, onCopy, onImport, onGen }: { can: boolean; owner: string; ojt: boolean; okng: boolean; ai: boolean; source?: { key: string; label: string }; onBlank: () => void; onCopy: () => void; onImport: () => void; onGen: () => void }) {
  if (!can) return <EmptyState icon={<FileText />} title="Not written yet" body={`${owner} writes it.`} />;
  const simple = ojt || okng;
  return (
    <div className="mx-auto mt-6 w-full max-w-[720px] card-b p-6">
      <h2 className="t-section mb-4">Start this {ojt ? "checklist" : okng ? "OK/NG paper" : "paper"}</h2>
      <div className="grid grid-cols-2 gap-2">
        {source && <Tile on={false} onClick={onCopy} icon={<Copy />} label="Copy another category's" note={source.label} />}
        {!simple && <Tile on={false} onClick={onImport} icon={<FileSpreadsheet />} label="Bulk upload" note="Fill the template" />}
        {__LOCAL_DATA__ && !simple && ai && <Tile on={false} onClick={onGen} icon={<Sparkles />} label="From the PPT" note="AI writes, you check" tone="ai" />}
        <Tile on={false} onClick={onBlank} icon={<FilePlus2 />} label={ojt ? "Build from WIS" : "Start blank"} note={ojt ? "Steps from the station's WIS" : okng ? "Add check points yourself" : "Add questions yourself"} />
      </div>
    </div>
  );
}
