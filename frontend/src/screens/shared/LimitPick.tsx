import { useState } from "react";
import { Timer } from "lucide-react";
import { Input, Segmented } from "@/ui";

const QUICK = [15, 30, 45, 60];
type Pick = "none" | "15" | "30" | "45" | "60" | "other";
export const MAX_LIMIT = 240;

/** "Time limit" row of Start test (training and assessment): No limit, 15, 30, 45, 60 or Other minutes. Per person. */
export function LimitPick({ value, onChange }: { value?: number; onChange: (min?: number) => void }) {
  const [other, setOther] = useState(false);
  const pick: Pick = other ? "other" : !value ? "none" : QUICK.includes(value) ? (String(value) as Pick) : "other";
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-subtle px-4 py-2.5">
      <span className="flex items-center gap-1.5 font-semibold"><Timer className="size-4" /> Time limit</span>
      <Segmented<Pick> size="sm" value={pick} onChange={(v) => { setOther(v === "other"); onChange(v === "none" ? undefined : v === "other" ? value : Number(v)); }}
        options={[{ value: "none", label: "No limit" }, ...QUICK.map((m) => ({ value: String(m) as Pick, label: `${m} min` })), { value: "other", label: "Other" }]} />
      {pick === "other" && (
        <span className="flex items-center gap-1.5"><Input type="number" min={1} max={MAX_LIMIT} value={value ?? ""} onChange={(e) => { const n = Math.floor(Number(e.target.value)); onChange(n > 0 ? Math.min(MAX_LIMIT, n) : undefined); }} className="h-9 w-24" placeholder="minutes" /> <span className="t-meta">minutes each</span></span>
      )}
    </div>
  );
}
