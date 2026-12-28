import { useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { downloadCsv } from "@/lib/sheets";
import { toast } from "@/store/core";
import { blankQuestion, type PaperDoc, type Question } from "@/store/content";
import { Badge, Button, Segmented } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { FailedToProcess, checkColumns, numberProblem, readRows } from "../shared/BulkUpload";

/* Bulk upload of the points of an OK/NG sheet: one row per point, with its sub-topic and marks. Same rule as the
   question upload: the whole file is checked first and any problem means nothing is added. */
const HEAD = ["Sub-topic", "Point", "Marks"];

export const pointFileProblems = (rows: string[][], subtopics: string[]): string[] => {
  const h = rows.findIndex((r) => r.some(Boolean));
  const { errors, index } = checkColumns(rows[h] ?? [], HEAD);
  if (errors.length) return errors;
  const body = rows.slice(h + 1).filter((r) => r.some(Boolean) && !r[0]?.startsWith("#"));
  body.forEach((r, k) => {
    const row = `Row ${h + k + 2}`;
    const sub = (r[index["Sub-topic"]] ?? "").trim();
    if (!sub) errors.push(`${row}, Sub-topic: is empty`);
    else if (!subtopics.includes(sub)) errors.push(`${row}, Sub-topic: "${sub}" is not a sub-topic of this assessment (${subtopics.join(", ")})`);
    if (!(r[index["Point"]] ?? "").trim()) errors.push(`${row}, Point: is empty`);
    const m = numberProblem(r[index["Marks"]] ?? "", 1, 100, true);
    if (m) errors.push(`${row}, Marks: ${m}`);
  });
  if (!errors.length && !body.length) errors.push("No point rows in the file");
  return errors;
};

export function PointsImport({ paper, subtopics, onClose, onDone }: { paper: PaperDoc; subtopics: string[]; onClose: () => void; onDone: (p: PaperDoc) => void }) {
  const [parsed, setParsed] = useState<{ file: string; points: Question[] } | null>(null);
  const [failed, setFailed] = useState<{ file: string; errors: string[] } | null>(null);
  const [mode, setMode] = useState<"add" | "replace">(paper.questions.length ? "add" : "replace");
  const read = async (f?: File) => {
    if (!f) return;
    setFailed(null); setParsed(null);
    let rows: string[][];
    try { rows = await readRows(f); } catch (e) { return setFailed({ file: f.name, errors: [(e as Error).message] }); }
    const errors = pointFileProblems(rows, subtopics);
    if (errors.length) return setFailed({ file: f.name, errors });
    const h = rows.findIndex((r) => r.some(Boolean));
    const { index } = checkColumns(rows[h], HEAD);
    const points = rows.slice(h + 1).filter((r) => r.some(Boolean) && !r[0]?.startsWith("#"))
      .map((r) => ({ ...blankQuestion("okng", paper.settings.outLang, r[index["Sub-topic"]].trim()), text: r[index["Point"]].trim(), marks: Number(r[index["Marks"]]) }));
    setParsed({ file: f.name, points });
  };
  const apply = () => {
    if (!parsed) return;
    onDone({ ...paper, questions: mode === "replace" ? parsed.points : [...paper.questions, ...parsed.points] });
    toast(`${parsed.points.length} points imported from ${parsed.file}`);
    onClose();
  };
  return (
    <Dialog open onClose={onClose} width={680} icon={<FileSpreadsheet />} title="Bulk upload points" description="Fill the template, then upload it. The file is checked before anything is added."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!parsed?.points.length} onClick={apply}><Upload /> Import {parsed?.points.length ?? ""}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => { downloadCsv("points_template.csv", [HEAD, [subtopics[0] ?? "Torque", "Bolt is tightened to the torque on the sheet", "2"]]); toast("Template downloaded"); }} className="press flex items-center gap-3 rounded-[18px] bg-surface p-4 text-left shadow-[inset_0_0_0_1.5px_var(--line),0_var(--press)_0_var(--line)] hover:bg-hover">
            <span className="grid size-12 place-items-center rounded-[14px] bg-ok-soft text-ok"><Download className="size-6" /></span>
            <span><span className="block font-bold">1 · Template</span><span className="text-[0.8em] text-fg-3">Sub-topic, point, marks</span></span>
          </button>
          <label className="press flex cursor-pointer items-center gap-3 rounded-[18px] bg-surface p-4 shadow-[inset_0_0_0_1.5px_var(--line),0_var(--press)_0_var(--line)] hover:bg-hover"
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); read(e.dataTransfer.files[0]); }}>
            <span className="grid size-12 place-items-center rounded-[14px] bg-primary-soft text-primary-text"><Upload className="size-6" /></span>
            <span><span className="block font-bold">2 · Upload</span><span className="text-[0.8em] text-fg-3">.xlsx or .csv · drop here</span></span>
            <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => read(e.target.files?.[0])} />
          </label>
        </div>
        {failed && <FailedToProcess file={failed.file} errors={failed.errors} />}
        {parsed && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="ok">{parsed.points.length} points</Badge>
              {paper.questions.length > 0 && <Segmented size="sm" className="ml-auto" value={mode} onChange={setMode} options={[{ value: "add", label: "Add to sheet" }, { value: "replace", label: "Replace sheet" }]} />}
            </div>
            <ul className="flex max-h-[240px] flex-col gap-1 overflow-y-auto">
              {parsed.points.map((q, i) => (
                <li key={q.id} className="flex items-center gap-2.5 rounded-[12px] bg-subtle px-3 py-2">
                  <span className="num w-6 text-fg-3">{i + 1}</span><span className="min-w-0 flex-1 truncate font-medium">{q.text}</span>
                  <Badge>{q.subtopic}</Badge><span className="num text-fg-3">{q.marks}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
