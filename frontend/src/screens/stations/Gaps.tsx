import { useMemo, useState } from "react";
import { CircleCheck, Wand2 } from "lucide-react";
import { Badge, Button, EmptyState } from "@/ui";
import { navigate } from "@/lib/router";
import { toast } from "@/store/core";
import type { Group } from "@/store/stationData";
import { gapsOf, nameOf, propose, seatLabel, seatRows, startOjt, useCtx, type Gap } from "@/store/stations";
import { AutoAllocate } from "./AutoAllocate";
import { maruLink } from "./bits";

/** Step 3: only the seats that need something, one card each with one next step. "Fill seats for me" is the one auto button. */
export function Gaps({ group, can }: { group: Group; can: boolean }) {
  const c = useCtx();
  const [auto, setAuto] = useState(false);
  const rows = useMemo(() => seatRows(c, group), [c, group]);
  const gaps = useMemo(() => gapsOf(c, group), [c, group]);
  const plan = useMemo(() => propose(c, group), [c, group]);
  const ojt = (seatId: string, empId: string, code?: string) => { const to = startOjt(seatId, empId, code); if (to) { toast("Training started"); navigate(to); } };
  /** The next step for one gap. */
  const step = (g: Gap) => {
    if (g.step === "none") return null;
    if (g.step === "maru") return <Button size="sm" onClick={() => navigate(maruLink())}>Take the basic test</Button>;
    if (g.step === "ojt") return <Button size="sm" disabled={!can || !g.seat.empId} onClick={() => ojt(g.seat.id, g.seat.empId!)}>Start training</Button>;
    // An open seat: someone is ready (put them), or the best person needs training / the basic test.
    if (plan.fills.some((f) => f.seat.id === g.seat.id)) return <Button size="sm" onClick={() => navigate(`/stations/allocate?seat=${encodeURIComponent(g.seat.id)}`)}>Pick a person</Button>;
    const left = plan.left.find((l) => l.seat.id === g.seat.id);
    if (left?.step === "ojt" && left.empId) return <Button size="sm" disabled={!can} onClick={() => ojt(g.seat.id, left.empId!, left.code)}>Train {nameOf(left.empId)}</Button>;
    return <Button size="sm" onClick={() => navigate(maruLink())}>Take the basic test</Button>;
  };
  if (!rows.length) return <EmptyState title="No seats loaded" />;
  const bad = rows.filter((r) => gaps.some((g) => g.seat.id === r.seat.id));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={!can || !bad.length} onClick={() => setAuto(true)}><Wand2 /> Fill seats for me</Button>
        <span className="text-fg-3">Shows what it would do first. Nothing changes until you accept.</span>
      </div>
      {!bad.length && <div className="flex items-center gap-2 rounded-[var(--r-lg)] bg-surface p-4 text-[1.1em] font-bold"><CircleCheck className="size-5 text-ok-ink" /> All seats are covered in group {group}</div>}
      {bad.map((r) => {
        const mine = gaps.filter((g) => g.seat.id === r.seat.id);
        return (
          <div key={r.seat.id} className="flex flex-wrap items-center gap-3 rounded-[var(--r-lg)] bg-surface p-4">
            <span className="num w-32 text-[1.1em] font-bold">{seatLabel(r.seat)}</span>
            <span className="flex-1 text-fg-3">{r.occupant ? `${nameOf(r.occupant)} sits here` : "Nobody sits here"}</span>
            <div className="flex flex-wrap gap-1.5">{mine.map((g) => <Badge key={g.id} tone={g.kind === "no-l4" ? "warn" : "bad"}>{g.text}</Badge>)}</div>
            <div className="flex gap-1.5">{mine.map((g) => <span key={g.id}>{step(g)}</span>)}</div>
          </div>
        );
      })}
      {auto && <AutoAllocate group={group} onClose={() => setAuto(false)} />}
    </div>
  );
}
