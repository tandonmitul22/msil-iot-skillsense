import { Badge } from "@/ui";
import { MARU_ID, nameOf, type Verdict } from "@/store/stations";

export const MARU_LINK = `/training/new?t=${encodeURIComponent(MARU_ID)}`;
export const lvl = (n: number) => `L${n}`;

/** One chip per verdict, in plain words: ready (with the level), needs training, needs the basic (Maru) test first. */
export function VerdictBadge({ v }: { v: Verdict }) {
  if (v.kind === "ok") return <Badge tone="ok">Ready, {lvl(v.level)}</Badge>;
  if (v.kind === "ojt") return <Badge tone="warn">Needs training</Badge>;
  if (v.kind === "nomentor") return <Badge tone="warn">{v.reason}</Badge>;
  return <Badge tone="bad">Basic test first</Badge>;
}

export const who = (empId: string | null) => (empId ? nameOf(empId) : "Nobody");
export const th = "px-4 py-3 text-left text-[0.875em] font-bold text-fg-3";
export const td = "px-4 py-3 align-middle";
