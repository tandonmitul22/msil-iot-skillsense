import { useState } from "react";
import { Check, CircleCheck, ClipboardList, Download, FileSpreadsheet, TriangleAlert } from "lucide-react";
import { cellText, downloadCsv } from "@/lib/sheets";
import { plural } from "@/lib/util";
import { toast } from "@/store/core";
import { attendanceOf, currentTest, judgedTopicsOf, scoreOf, useEvaluation, type Batch } from "@/store/evaluation";
import { usePeople, type Employee } from "@/store/people";
import type { Training } from "@/store/trainings";
import { Badge, Button } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { BulkUploadButton, FailedToProcess, numberProblem, readRows } from "../shared/BulkUpload";

/* Excel for the marks of the current test (24 Dec): a pre-filled template, and an upload that is checked row by row
   before anything is applied. One "Score (%)" column, or one column per sub-topic of the test (the score is then
   their average). A row with every score empty means absent. Rows starting with # are skipped. */

/** The score columns of the current test: its sub-topics, or one overall score. The pre-test has one score (it is
    only shown, it never decides the pass). */
const columnsOf = (b: Batch, t: Training, pre = false) => {
  const topics = t.subtopics.length && !pre ? judgedTopicsOf(b, t) : [];
  return topics.length ? topics : [];
};
const colName = (s: string) => `${s} (%)`;
const SCORE = "Score (%)";

export function downloadTemplate(b: Batch, t: Training, trainees: Employee[], pre = false) {
  const topics = columnsOf(b, t, pre);
  const head = ["Employee ID", "Employee name", ...(topics.length ? topics.map(colName) : [SCORE])];
  const cur = currentTest(b);
  // Pre-filled: every trainee of the batch, and any score already in the app (so it can be checked and changed).
  const rows = trainees.map((p) => {
    const s = scoreOf(b, p.id, pre);
    const absent = (pre ? b.manualPre : b.manual)?.[p.id] === -1;
    const vals = topics.length ? topics.map((x) => (absent || !s ? "" : String(s.subs[x] ?? s.pct))) : [absent || !s ? "" : String(s.pct)];
    return [p.empId, p.name, ...vals];
  });
  const example = ["# EMP-0000", "Example: type 0-100 in each score. Leave all scores empty if absent. Rows starting with # are skipped.", ...(topics.length ? topics.map((_, i) => String(80 - i * 5)) : ["80"])];
  downloadCsv(`${b.id}-${pre ? "pre-test" : (cur?.name ?? "test").replace(/\s+/g, "-")}-marks.csv`, [head, example, ...rows]);
  toast("Template downloaded: fill the scores, then upload it", { tone: "ok" });
}

/** Attendance: attended = took the test. One column per test held, then how many were attended. */
export function downloadAttendance(b: Batch, t: Training, trainees: Employee[]) {
  const cols = attendanceOf(b);
  const head = ["Employee ID", "Employee name", ...cols.map((c) => `${c.name} (${new Date(c.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })})`), "Attended (sat the test)"];
  const rows = trainees.map((p) => { const marks = cols.map((c) => (c.present(p.id) ? "Present" : "Absent")); return [p.empId, p.name, ...marks, `${marks.filter((m) => m === "Present").length} of ${cols.length}`]; });
  downloadCsv(`${b.id}-${t.name.replace(/\s+/g, "-")}-attendance.csv`, [head, ...rows]);
  toast(cols.length ? "Attendance downloaded" : "No test or pre-test held yet: the sheet lists the trainees only", { tone: cols.length ? "ok" : "info" });
}

/** The attendance sheet in the app (24 Dec): one row per trainee, one column per test held (attended = took the
    test), and how many they attended. Download gives the same sheet as a file. */
export function AttendanceDialog({ b, t, trainees, onClose }: { b: Batch; t: Training; trainees: Employee[]; onClose: () => void }) {
  const cols = attendanceOf(b);
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const present = (id: string) => cols.filter((c) => c.present(id)).length;
  return (
    <Dialog open onClose={onClose} width={Math.min(1000, 560 + cols.length * 130)} icon={<ClipboardList />} title="Attendance: attended = sat the test" description={`${b.name === t.name ? t.name : `${t.name} · ${b.name}`} · from ${day(b.date)} · ${cols.length ? `${plural(cols.length, "test")} held, pre-test included` : "no test held yet"}`}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => downloadAttendance(b, t, trainees)}><Download /> Download</Button></>}>
      {!cols.length && <p className="mb-3 rounded-[14px] bg-subtle px-3 py-2 text-fg-2">Attended = sat the test. The pre-test counts. This fills in once the first test or pre-test is held.</p>}
      <div className="max-h-[60vh] overflow-auto rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)]">
        <table className="w-full">
          <thead className="sticky top-0 z-1 bg-subtle"><tr>
            <th className="t-label px-3 py-2 text-left font-bold">Trainee</th>
            {cols.map((c, i) => <th key={i} className="t-label px-3 py-2 text-center font-bold"><span className="block">{c.name}</span><span className="t-meta font-normal">{day(c.at)}</span></th>)}
            {cols.length > 0 && <th className="t-label px-3 py-2 text-right font-bold">Attended (sat the test)</th>}
          </tr></thead>
          <tbody>
            {trainees.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-3 py-2"><span className="block font-semibold">{p.name}</span><span className="t-meta whitespace-nowrap">{p.empId}</span></td>
                {cols.map((c, i) => <td key={i} className="px-3 py-2 text-center">{c.present(p.id) ? <Badge tone="ok"><Check /> Present</Badge> : <Badge tone="bad">Absent</Badge>}</td>)}
                {cols.length > 0 && <td className="num px-3 py-2 text-right font-bold whitespace-nowrap">{present(p.id)} of {cols.length}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}

type Row = { empId: string; id: string; name: string; absent: boolean; vals: number[] };
type Check = { errors: string[]; warnings: string[]; rows: Row[]; topics: string[] };
/** Checks a marks file against this batch. Nothing is applied while there are errors. */
export const checkFile = (cells: unknown[][], b: Batch, t: Training, people: Employee[], pre = false): Check => {
  const topics = columnsOf(b, t, pre);
  const errors: string[] = [], warnings: string[] = [];
  const rows = cells.map((r) => r.map(cellText));
  const h = rows.findIndex((r) => r.some((c) => /employee\s*id|emp\s*id/i.test(c)));
  if (h < 0) return { errors: ["No \"Employee ID\" column. Use the template."], warnings, rows: [], topics };
  const head = rows[h];
  // Columns as in the template: Employee ID, Employee name and the score columns (score columns are checked below).
  head.forEach((c) => { const n = c.trim(); if (n && !/\(%\)\s*$/.test(n) && !/^(employee\s*id|emp\s*id|employee\s*name|name|score)$/i.test(n)) errors.push(`Column "${n}" is not in the template`); });
  if (head.filter((c) => /employee\s*id|emp\s*id/i.test(c)).length > 1) errors.push(`Column "Employee ID" is in the file twice`);
  const idCol = head.findIndex((c) => /employee\s*id|emp\s*id/i.test(c));
  const pct = head.map((c, i) => ({ c: c.replace(/\s*\(%\)\s*$/, "").trim(), i, isPct: /\(%\)\s*$/.test(c) || /^score$/i.test(c.trim()) })).filter((x) => x.isPct);
  const overall = pct.find((x) => /^score$/i.test(x.c));
  const byTopic = pct.filter((x) => !/^score$/i.test(x.c));
  byTopic.filter((x) => !topics.includes(x.c)).forEach((x) => errors.push(`Column "${head[x.i]}" is not a sub-topic of this test`));
  const use: { name: string; i: number }[] = topics.length && byTopic.length ? topics.map((s) => ({ name: s, i: byTopic.find((x) => x.c === s)?.i ?? -1 })) : overall ? [{ name: SCORE, i: overall.i }] : [];
  use.filter((x) => x.i < 0).forEach((x) => errors.push(`Column "${colName(x.name)}" is missing`));
  if (!use.length) errors.push(topics.length ? `No score columns. Add ${topics.map((s) => `"${colName(s)}"`).join(", ")} or one "${SCORE}"` : `No "${SCORE}" column`);
  const seen = new Set<string>();
  const out: Row[] = [];
  rows.slice(h + 1).forEach((r, k) => {
    const line = h + k + 2;
    if (!r.some(Boolean) || r[0]?.startsWith("#")) return;
    const empId = (r[idCol] ?? "").trim();
    if (!empId) return errors.push(`Row ${line}: no employee ID`);
    const key = empId.toLowerCase();
    if (seen.has(key)) return errors.push(`Row ${line}: ${empId} is in the file twice`);
    seen.add(key);
    const e = people.find((p) => p.empId.toLowerCase() === key);
    if (!e) return errors.push(`Row ${line}: ${empId} is not an employee`);
    if (!b.employeeIds.includes(e.id)) return errors.push(`Row ${line}: ${empId} (${e.name}) is not in this batch`);
    const raw = use.map((x) => (x.i >= 0 ? (r[x.i] ?? "").trim() : ""));
    if (raw.every((v) => !v)) return out.push({ empId, id: e.id, name: e.name, absent: true, vals: [] });
    if (raw.some((v) => !v)) return errors.push(`Row ${line}: ${empId} has some scores empty. Fill all, or leave all empty for absent`);
    const vals = raw.map((v) => Number(v.replace("%", "")));
    // Every wrong cell is named: row, column and why (not a number, or outside 0-100).
    const badCells = raw.flatMap((v, i) => { const p = numberProblem(v, 0, 100); return p ? [`Row ${line}, ${use[i].name === SCORE ? SCORE : colName(use[i].name)} (${empId}): ${p}`] : []; });
    if (badCells.length) return errors.push(...badCells);
    out.push({ empId, id: e.id, name: e.name, absent: false, vals: vals.map((v) => Math.round(v)) });
  });
  const missing = b.employeeIds.filter((id) => !out.some((r) => r.id === id));
  if (missing.length) warnings.push(`${plural(missing.length, "trainee")} not in the file: left as they are`);
  if (!out.length && !errors.length) errors.push("No trainee rows in the file");
  return { errors, warnings, rows: out, topics: use.length && use[0].name !== SCORE ? use.map((x) => x.name) : [] };
};

/** Template + upload buttons for the marks of the current test, and the check before applying. */
export function MarksFiles({ b, t, trainees, disabled, pre }: { b: Batch; t: Training; trainees: Employee[]; disabled?: boolean; pre?: boolean }) {
  const people = usePeople((s) => s.people);
  const [check, setCheck] = useState<(Check & { file: string }) | null>(null);
  // A file that cannot be read fails the same way as one with wrong values: the reason is shown, nothing is added.
  const upload = async (f: File) => {
    try { setCheck({ ...checkFile(await readRows(f), b, t, people, pre), file: f.name }); }
    catch (e) { setCheck({ errors: [(e as Error).message], warnings: [], rows: [], topics: [], file: f.name }); }
  };
  const apply = () => {
    if (!check) return;
    const E = useEvaluation.getState();
    check.rows.forEach((r) => {
      if (pre) return E.setManualPre(b.id, r.id, r.absent ? -1 : r.vals[0]);
      if (r.absent) return E.setManual(b.id, r.id, -1);
      if (check.topics.length) check.topics.forEach((s, i) => E.setManualSub(b.id, r.id, s, r.vals[i]));
      else E.setManual(b.id, r.id, r.vals[0]);
    });
    E.update(b.id, (x) => x, `${pre ? "Pre-test marks" : "Marks"} uploaded from ${check.file} (${plural(check.rows.length, "trainee")})`);
    toast(`${plural(check.rows.filter((r) => !r.absent).length, "score")} added${check.rows.some((r) => r.absent) ? `, ${check.rows.filter((r) => r.absent).length} absent` : ""}`, { tone: "ok" });
    setCheck(null);
  };
  const cols = check?.topics.length ? check.topics : ["Score"];
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => downloadTemplate(b, t, trainees, pre)}><Download /> Template</Button>
      <BulkUploadButton disabled={disabled} onFile={upload} />
      {check && (
        <Dialog open onClose={() => setCheck(null)} width={check.errors.length ? 680 : Math.min(920, 480 + cols.length * 110)} icon={<FileSpreadsheet />} title={check.errors.length ? "Failed to process" : "Ready to add the marks"} description={check.file}
          footer={check.errors.length ? <Button variant="primary" onClick={() => setCheck(null)}>Close</Button> : <><Button variant="ghost" onClick={() => setCheck(null)}>Cancel</Button><Button variant="primary" onClick={apply}><CircleCheck /> Add {plural(check.rows.length, "row")}</Button></>}>
          <div className="flex flex-col gap-3">
            <FailedToProcess bare errors={check.errors} />
            {!check.errors.length && check.warnings.map((x) => <p key={x} className="flex items-center gap-2 text-warn-ink"><TriangleAlert className="size-4" />{x}</p>)}
            {/* One row per trainee, one column per score: names and numbers stay lined up. */}
            {!check.errors.length && (
              <div className="max-h-[360px] overflow-auto rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)]">
                <table className="w-full">
                  <thead className="sticky top-0 z-1 bg-subtle"><tr>
                    <th className="t-label px-3 py-2 text-left align-bottom font-bold">Employee</th>
                    {cols.map((c) => <th key={c} className="t-label min-w-[88px] px-3 py-2 text-right align-bottom font-bold">{c}</th>)}
                  </tr></thead>
                  <tbody>
                    {check.rows.map((r) => (
                      <tr key={r.id} className="border-t border-line">
                        <td className="px-3 py-2"><span className="block font-semibold">{r.name}</span><span className="t-meta whitespace-nowrap">{r.empId}</span></td>
                        {r.absent ? <td colSpan={cols.length} className="px-3 py-2 text-right"><Badge tone="warn">Absent</Badge></td>
                          : r.vals.map((v, i) => <td key={i} className="num px-3 py-2 text-right font-semibold whitespace-nowrap">{v}%</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
