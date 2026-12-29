import { useMemo } from "react";
import { Wand2 } from "lucide-react";
import { Badge, Button } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { navigate } from "@/lib/router";
import { toast } from "@/store/core";
import type { Group } from "@/store/stationData";
import { nameOf, propose, seatLabel, startOjt, useCtx, useStations } from "@/store/stations";
import { maruLink, lvl, td, th } from "./bits";

/** The proposal for one group. Nothing is saved until Accept; Undo drops it. */
export function AutoAllocate({ group, onClose }: { group: Group; onClose: () => void }) {
  const c = useCtx();
  const plan = useMemo(() => propose(c, group), [c, group]);
  const none = !plan.fills.length && !plan.left.length;
  const accept = () => { useStations.getState().apply(plan.fills.map((f) => ({ seatId: f.seat.id, empId: f.empId }))); onClose(); };
  const ojt = (seatId: string, empId: string, code: string) => { const to = startOjt(seatId, empId, code); onClose(); if (to) { toast("Training started"); navigate(to); } };
  return (
    <Dialog open onClose={onClose} width={640} icon={<Wand2 />} title={`Fill seats for me, group ${group}`}
      footer={<><Button onClick={onClose}>{plan.fills.length ? "Cancel" : "Close"}</Button>{plan.fills.length > 0 && <Button variant="primary" onClick={accept}>Accept, fill {plan.fills.length === 1 ? "1 seat" : `${plan.fills.length} seats`}</Button>}</>}>
      {none && <div className="py-6 text-center text-[1.1em] font-bold">No open seats in group {group}</div>}
      {plan.fills.length > 0 && (
        <table className="mb-4 w-full">
          <thead><tr className="border-b border-line"><th className={th}>Seat</th><th className={th}>Person</th><th className={th}>Level</th></tr></thead>
          <tbody>{plan.fills.map((f) => <tr key={f.seat.id} className="border-b border-line last:border-0"><td className={`${td} num font-bold`}>{seatLabel(f.seat)}</td><td className={td}>{nameOf(f.empId)}</td><td className={td}><Badge tone="ok">{lvl(f.level)}</Badge></td></tr>)}</tbody>
        </table>
      )}
      {plan.left.length > 0 && (
        <>
          <h3 className="t-sub mb-1">Still empty, needs a next step</h3>
          <table className="w-full">
            <tbody>{plan.left.map((l) => (
              <tr key={l.seat.id} className="border-b border-line last:border-0">
                <td className={`${td} num font-bold`}>{seatLabel(l.seat)}</td>
                <td className={td}><Badge tone="bad">Nobody ready</Badge></td>
                <td className={`${td} text-right`}>{l.step === "nomentor" ? <span className="font-semibold text-warn-ink">{l.reason ?? `No L4 at ${l.code}`}</span> : l.step === "ojt" && l.empId ? <Button size="sm" onClick={() => ojt(l.seat.id, l.empId!, l.code)}>Train {nameOf(l.empId)}</Button> : <Button size="sm" onClick={() => { onClose(); navigate(maruLink()); }}>Take the basic test</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </>
      )}
    </Dialog>
  );
}

