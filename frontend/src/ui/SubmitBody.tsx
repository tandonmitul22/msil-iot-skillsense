import { useState, type ReactNode } from "react";
import { OctagonAlert, Send, TriangleAlert } from "lucide-react";
import { plural } from "@/lib/util";
import type { DiffRow } from "@/store/approvals";
import { Button, Textarea } from "./index";
import { DiffList } from "./DiffList";

/* ---------- Submit dialog body ----------
   The reason is optional everywhere (23 Dec). `requireNote` is kept for a screen that may need it again. */
export function SubmitBody({ diff, blocking, warnings, onCancel, onSubmit, placeholder = "What changed and why", requireNote, parts, label = "Reason" }: {
  diff: DiffRow[]; blocking: string[]; warnings: number | string[]; onCancel: () => void; onSubmit: (note: string) => void; placeholder?: string; requireNote?: boolean; parts?: ReactNode; label?: string;
}) {
  const [note, setNote] = useState("");
  const warnList = Array.isArray(warnings) ? warnings : [];
  const warnCount = Array.isArray(warnings) ? warnings.length : warnings;
  const missingNote = requireNote && !note.trim();
  return (
    <div className="flex flex-col gap-4">
      {parts}
      {blocking.length > 0 && (
        <div className="rounded-[16px] bg-bad-soft p-3.5 text-bad">
          <div className="mb-1 flex items-center gap-2 font-bold"><OctagonAlert className="size-5" /> Fix first</div>
          <ul className="list-disc pl-6">{blocking.map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      )}
      {warnCount > 0 && !blocking.length && (
        <div className="rounded-[16px] bg-warn-soft p-3 text-warn">
          <div className="flex items-center gap-2 font-bold"><TriangleAlert className="size-5" /> {plural(warnCount, "warning")} · you can still submit</div>
          {warnList.length > 0 && <ul className="mt-1 list-disc pl-6 text-[0.875em]">{warnList.slice(0, 5).map((b) => <li key={b}>{b}</li>)}{warnList.length > 5 && <li>{warnList.length - 5} more</li>}</ul>}
        </div>
      )}
      <label>
        <span className="mb-1.5 flex items-center gap-2 text-[0.875em] font-bold text-fg-2">{label}{!requireNote && !/optional/i.test(label) && <span className="font-semibold text-fg-3">(optional)</span>}{requireNote && <span className="rounded-full bg-bad-soft px-2 text-[0.875em] text-bad">Required</span>}</span>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={placeholder} />
      </label>
      <div>
        <div className="mb-2 font-display">Changes <span className="num text-fg-3">{diff.length}</span></div>
        <div className="max-h-[300px] overflow-y-auto pr-1"><DiffList rows={diff} /></div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={blocking.length > 0 || !diff.length || missingNote} onClick={() => onSubmit(note.trim())}><Send /> Send for approval</Button>
      </div>
    </div>
  );
}
