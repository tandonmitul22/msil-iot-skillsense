import { useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { LANGS, type Lang } from "@/data/org";
import { cn } from "@/lib/cn";
import { downloadCsv } from "@/lib/sheets";
import { toast } from "@/store/core";
import { TEMPLATE_HEADERS, TEMPLATE_ROWS, rowsToQuestions, type PaperDoc, type Question } from "@/store/content";
import { Badge, Button, Segmented } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { TYPE_META } from "./QuestionEditor";
import { FailedToProcess, checkColumns, numberProblem, readRows } from "../shared/BulkUpload";

type Parsed = { file: string; questions: (Question & { groupName?: string })[]; skipped: string[]; groupNames: string[] };

/** Every problem in a question file (24 Dec): columns as in the template, a type for every question, options and the
    right answer that fit the type, marks 1-100, sub-topics of this training. Any problem = nothing is imported. */
export const questionFileProblems = (rows: string[][], subtopics: string[]): string[] => {
  const h = rows.findIndex((r) => r.some(Boolean));
  const head = rows[h] ?? [];
  const { errors, index } = checkColumns(head, ["Question", "Question Type", "Marks"], TEMPLATE_HEADERS.filter((x) => !["Question", "Question Type", "Marks"].includes(x)).concat(["Option E", "Option F", "Mandatory", "Skills", "Group"]),
    { "Answer Key": "Correct Answer", "Hinglish": "Hinglish text", "Operator text": "Hinglish text", "Hindi": "Hindi text" });
  if (errors.length) return errors;
  const get = (r: string[], name: string) => (index[name] !== undefined ? (r[index[name]] ?? "").trim() : "");
  const letters = "ABCDEF";
  rows.slice(h + 1).forEach((r, k) => {
    if (!r.some(Boolean) || r[0]?.startsWith("#")) return;
    const row = `Row ${h + k + 2}`;
    const bad = (col: string, why: string) => errors.push(`${row}, ${col}: ${why}`);
    if (!get(r, "Question")) bad("Question", "is empty");
    const qt = get(r, "Question Type").toLowerCase().replace(/[\s/-]/g, "");
    const type = qt.startsWith("single") || qt === "mcq" ? "single" : qt.startsWith("multi") ? "multi" : qt === "okng" ? "okng" : qt.startsWith("subj") ? "subjective" : null;
    if (!qt) bad("Question Type", "is empty");
    else if (!type) bad("Question Type", `"${get(r, "Question Type")}" must be Single, Multi, OK/NG or Subjective`);
    const lang = get(r, "Language");
    if (lang && !LANGS.some((l) => l.toLowerCase() === lang.toLowerCase())) bad("Language", `"${lang}" must be ${LANGS.join(", ")}`);
    const inp = get(r, "Question Input");
    if (inp && !/^(text|image|audio)$/i.test(inp)) bad("Question Input", `"${inp}" must be Text, Image or Audio`);
    const ai = get(r, "Answer Input");
    if (ai && !/^(text|written|voice|both)$/i.test(ai)) bad("Answer Input", `"${ai}" must be Text, Voice or Both`);
    const m = numberProblem(get(r, "Marks"), 1, 100, true);
    if (m) bad("Marks", m);
    const sub = get(r, "Sub-topic");
    if (sub && subtopics.length && !subtopics.includes(sub)) bad("Sub-topic", `"${sub}" is not a sub-topic of this training (${subtopics.join(", ")})`);
    const opts = [...letters].map((l) => get(r, `Option ${l}`));
    const correct = get(r, "Correct Option").toUpperCase();
    if (type === "single" || type === "multi") {
      if (opts.filter(Boolean).length < 2) bad("Options", `${type === "single" ? "Single" : "Multi"} needs at least 2 options (Option A, Option B …)`);
      const picks = correct.split(/[,;/ ]+/).filter(Boolean);
      if (!picks.length) bad("Correct Option", "is empty: give the letter of the right option, e.g. B");
      else if (picks.some((p) => p.length !== 1 || !letters.includes(p))) bad("Correct Option", `"${get(r, "Correct Option")}" must be option letters A to F`);
      else if (picks.some((p) => !opts[letters.indexOf(p)])) bad("Correct Option", `"${correct}" points to an empty option`);
      else if (type === "single" && picks.length > 1) bad("Correct Option", `"${correct}": a Single question has one right option (use Multi for more)`);
    }
    if (type === "okng" && !/^(OK|NG)$/.test(correct)) bad("Correct Option", `"${get(r, "Correct Option")}" must be OK or NG`);
  });
  if (!errors.length && !rows.slice(h + 1).some((r) => r.some(Boolean) && !r[0]?.startsWith("#"))) errors.push("No question rows in the file");
  return errors;
};

/** Excel / CSV import of questions (v4 template + a Group column). Works with AI off. */
export function ImportDialog({ paper, subtopics, lang, onClose, onDone }: { paper: PaperDoc; subtopics: string[]; lang: Lang; onClose: () => void; onDone: (p: PaperDoc) => void }) {
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [failed, setFailed] = useState<{ file: string; errors: string[] } | null>(null);
  const [mode, setMode] = useState<"add" | "replace">(paper.questions.length ? "add" : "replace");
  const read = async (f?: File) => {
    if (!f) return;
    setFailed(null); setParsed(null);
    let rows: string[][];
    try { rows = await readRows(f); } catch (e) { return setFailed({ file: f.name, errors: [(e as Error).message] }); }
    const errors = questionFileProblems(rows, subtopics);
    if (errors.length) return setFailed({ file: f.name, errors });
    const h = rows.findIndex((r) => r.some(Boolean));
    setParsed({ file: f.name, ...rowsToQuestions(rows.slice(h).filter((r, i) => i === 0 || !r[0]?.startsWith("#")), lang, subtopics) });
  };
  const apply = () => {
    if (!parsed) return;
    const qs = parsed.questions.map(({ groupName: _g, ...q }) => q);
    onDone({ ...paper, groups: [], questions: mode === "replace" ? qs : [...paper.questions, ...qs] });
    toast(`${qs.length} questions imported from ${parsed.file}`);
    onClose();
  };
  return (
    <Dialog open onClose={onClose} width={760} icon={<FileSpreadsheet />} title="Bulk upload questions" description="Fill the template, then upload it. The file is checked before anything is added."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!parsed?.questions.length} onClick={apply}><Upload /> Import {parsed?.questions.length ?? ""}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => { downloadCsv("question_template.csv", [TEMPLATE_HEADERS, ...TEMPLATE_ROWS]); toast("Template downloaded"); }} className="press flex items-center gap-3 rounded-[18px] bg-surface p-4 text-left shadow-[inset_0_0_0_1.5px_var(--line),0_var(--press)_0_var(--line)] hover:bg-hover">
            <span className="grid size-12 place-items-center rounded-[14px] bg-ok-soft text-ok"><Download className="size-6" /></span>
            <span><span className="block font-bold">1 · Template</span><span className="text-[0.8em] text-fg-3">Question, translation, options, answer, marks, sub-topic</span></span>
          </button>
          <label className="press flex cursor-pointer items-center gap-3 rounded-[18px] bg-surface p-4 shadow-[inset_0_0_0_1.5px_var(--line),0_var(--press)_0_var(--line)] hover:bg-hover"
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); read(e.dataTransfer.files[0]); }}>
            <span className="grid size-12 place-items-center rounded-[14px] bg-primary-soft text-primary-text"><Upload className="size-6" /></span>
            <span><span className="block font-bold">2 · Upload</span><span className="text-[0.8em] text-fg-3">.xlsx or .csv · drop here</span></span>
            <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => read(e.target.files?.[0])} />
          </label>
        </div>
        {failed && <FailedToProcess file={failed.file} errors={failed.errors} />}
        {parsed && parsed.questions.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="ok">{parsed.questions.length} questions</Badge>
              {parsed.skipped.length > 0 && <Badge tone="warn">{parsed.skipped.length} notes</Badge>}
              {paper.questions.length > 0 && <Segmented size="sm" className="ml-auto" value={mode} onChange={setMode} options={[{ value: "add", label: "Add to paper" }, { value: "replace", label: "Replace paper" }]} />}
            </div>
            <ul className="flex max-h-[240px] flex-col gap-1 overflow-y-auto">
              {parsed.questions.map((q, i) => { const I = TYPE_META[q.type].icon; return (
                <li key={q.id} className="flex items-center gap-2.5 rounded-[12px] bg-subtle px-3 py-2">
                  <span className="num w-6 text-fg-3">{i + 1}</span><I className="size-4 text-fg-3" />
                  <span className="min-w-0 flex-1 truncate font-medium">{q.text}</span>
                  {q.subtopic && <Badge>{q.subtopic}</Badge>}<span className="num text-fg-3">{q.marks}</span>
                </li>
              ); })}
            </ul>
            {parsed.skipped.length > 0 && <ul className={cn("flex flex-col gap-0.5 rounded-[14px] bg-warn-soft px-3 py-2 text-[0.875em] text-warn")}>{parsed.skipped.map((s) => <li key={s}>{s}</li>)}</ul>}
          </>
        )}
      </div>
    </Dialog>
  );
}
