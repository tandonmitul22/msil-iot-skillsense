import { useRef } from "react";
import { CircleAlert, FileSpreadsheet } from "lucide-react";
import { cellText, readSheetFile } from "@/lib/sheets";
import { plural } from "@/lib/util";
import { Button } from "@/ui";

/* ---------- Bulk upload (24 Dec): one name and one set of checks for every Excel / CSV upload ----------
   A file is checked in full before anything is applied: its columns must match the template, every value must have
   the right type and be within range. If anything is wrong, nothing is added and the exact reasons are listed
   ("Row 4, Marks: "abc" is not a number"). */

export const BULK_LABEL = "Bulk upload";

/** The "Bulk upload" button with its hidden file picker (.xlsx or .csv). */
export function BulkUploadButton({ onFile, disabled, size = "sm", variant = "secondary" }: { onFile: (f: File) => void; disabled?: boolean; size?: "sm" | "md"; variant?: "secondary" | "primary" }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size={size} variant={variant} disabled={disabled} onClick={() => input.current?.click()}><FileSpreadsheet /> {BULK_LABEL}</Button>
      <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </>
  );
}

/** Reads an .xlsx / .csv file as rows of text, or throws with the reason. */
export const readRows = async (f: File): Promise<string[][]> => {
  if (!/\.(xlsx|csv)$/i.test(f.name)) throw new Error(`"${f.name}" is not an .xlsx or .csv file. Upload the template.`);
  let rows: unknown[][];
  try { rows = await readSheetFile(f); } catch { throw new Error(`"${f.name}" could not be read. Save it again as .xlsx or .csv from the template.`); }
  const text = rows.map((r) => r.map(cellText));
  if (!text.some((r) => r.some(Boolean))) throw new Error("The file is empty.");
  return text;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
/** Column check against the template: `required` must be there; anything not in `required` / `optional` is unknown.
    `alias` maps other accepted names to a template column. Returns the errors and the column index of each name. */
export const checkColumns = (head: string[], required: string[], optional: string[] = [], alias: Record<string, string> = {}) => {
  const errors: string[] = [];
  const index: Record<string, number> = {};
  const known = [...required, ...optional];
  head.forEach((h, i) => {
    if (!h.trim()) return;
    const n = norm(h);
    const name = known.find((k) => norm(k) === n) ?? Object.entries(alias).find(([a]) => norm(a) === n)?.[1];
    if (!name) return errors.push(`Column "${h.trim()}" is not in the template`);
    if (index[name] !== undefined) return errors.push(`Column "${name}" is in the file twice`);
    index[name] = i;
  });
  required.filter((r) => index[r] === undefined).forEach((r) => errors.push(`Column "${r}" is missing. Use the template.`));
  return { errors, index };
};

/** A number within range, or the reason it is not one ("" = empty). */
export const numberProblem = (v: string, min: number, max: number, whole = false) => {
  const n = Number(v.replace("%", "").trim());
  if (!v.trim()) return "is empty";
  if (!Number.isFinite(n)) return `"${v}" is not a number`;
  if (whole && !Number.isInteger(n)) return `"${v}" must be a whole number`;
  if (n < min || n > max) return `"${v}" must be from ${min} to ${max}`;
  return null;
};

/** The reasons a file failed, in full. Nothing was added. */
export function FailedToProcess({ file, errors, max = 40, bare }: { file?: string; errors: string[]; max?: number; /** The pop-up's title already says "Failed to process". */ bare?: boolean }) {
  if (!errors.length) return null;
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-[16px] bg-bad-soft px-4 py-3 text-bad-ink">
      {!bare && <div className="flex items-center gap-2"><CircleAlert className="size-5 shrink-0" /><b className="text-[1.05em]">Failed to process{file ? ` ${file}` : ""}</b></div>}
      <p>Nothing was added. Fix {errors.length === 1 ? "this" : `these ${errors.length} problems`} in the file and upload it again:</p>
      <ul className="flex max-h-[280px] list-disc flex-col gap-0.5 overflow-y-auto pl-6">
        {errors.slice(0, max).map((e, i) => <li key={i}>{e}</li>)}
        {errors.length > max && <li>… and {plural(errors.length - max, "more problem")}</li>}
      </ul>
    </div>
  );
}
