import { ArrowRight, Minus, Pencil, Plus } from "lucide-react";
import type { DiffRow } from "@/store/approvals";

/** Readable list of changes grouped by section, used in submit dialogs, history and approvals. */
export function DiffList({ rows, empty = "No changes" }: { rows: DiffRow[]; empty?: string }) {
  if (!rows.length) return <p className="text-fg-3">{empty}</p>;
  const sections = [...new Set(rows.map((r) => r.section ?? "Changes"))];
  return (
    <div className="flex flex-col gap-4">
      {sections.map((s) => (
        <div key={s}>
          <div className="mb-1.5 font-display text-[1em] text-fg-2">{s}</div>
          <div className="flex flex-col gap-1.5">
            {rows.filter((r) => (r.section ?? "Changes") === s).map((r, i) => (
              <div key={i} className="grid grid-cols-[28px_170px_1fr] items-start gap-2 rounded-[14px] bg-subtle px-2.5 py-2">
                <span className={`grid size-6 place-items-center rounded-full [&_svg]:size-3.5 ${r.kind === "added" ? "bg-ok text-white" : r.kind === "removed" ? "bg-bad text-white" : "bg-primary text-white"}`}>
                  {r.kind === "added" ? <Plus strokeWidth={3} /> : r.kind === "removed" ? <Minus strokeWidth={3} /> : <Pencil strokeWidth={2.5} />}
                </span>
                <span className="truncate pt-0.5 font-semibold" title={r.label}>{r.label}</span>
                {r.kind === "changed" ? (
                  <span className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="rounded-[8px] bg-bad-soft px-1.5 text-bad line-through decoration-bad/40">{r.before}</span>
                    <ArrowRight className="size-3.5 text-fg-3" />
                    <span className="rounded-[8px] bg-ok-soft px-1.5 font-medium text-ok">{r.after}</span>
                  </span>
                ) : r.kind === "added" ? (
                  <span className="pt-0.5 text-ok">{r.after ?? "Added"}</span>
                ) : (
                  <span className="pt-0.5 text-bad">{r.before ?? "Removed"}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
