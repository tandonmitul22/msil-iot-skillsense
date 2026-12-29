import { useMemo, useState } from "react";
import { Gauge } from "lucide-react";
import { Badge, Button, Input, Select } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { fmtDate } from "@/lib/util";
import type { Employee } from "@/store/people";
import { stationShop, askLevelChange, levelOf, levelRequestWaiting, useCtx, useStations } from "@/store/stations";

/** Profile block: the stations where the person is level 3 or 4, the latest level events, and "Change level" (sent to the shop manager). */
export function StationLevels({ e, can }: { e: Employee; can: boolean }) {
  const c = useCtx();
  const events = useStations((s) => s.levels).filter((l) => l.empId === e.id);
  const [open, setOpen] = useState(false);
  const codes = useMemo(() => [...new Set(c.seats.filter((s) => s.kind === "station").map((s) => s.code))], [c.seats]);
  const mine = codes.map((code) => ({ code, lvl: levelOf(c, e.id, code) })).filter((x) => x.lvl >= 3);
  if (e.shopId !== stationShop() || e.categoryId === "SUP") return null;
  return (
    <div className="rounded-[var(--r-lg)] bg-surface p-4">
      <div className="mb-2 flex items-center gap-2"><Gauge className="size-5" /><h3 className="t-section flex-1">Station levels</h3><Button size="sm" disabled={!can} onClick={() => setOpen(true)}>Change level</Button></div>
      <div className="flex flex-wrap gap-1.5">{mine.length ? mine.map((x) => <Badge key={x.code} tone={x.lvl >= 4 ? "primary" : "ok"}>{x.code} L{x.lvl}</Badge>) : <span className="text-fg-3">Not level 3 at any station yet</span>}</div>
      {events.slice(0, 3).map((l) => <div key={l.id} className="t-meta mt-1">{fmtDate(l.at)}: {l.code} {l.to ? `L${l.to}` : "removed"}{l.source === "manual" ? ` (by hand${l.note ? `: ${l.note}` : ""})` : ""}</div>)}
      {open && <ChangeLevel e={e} codes={codes} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ChangeLevel({ e, codes, onClose }: { e: Employee; codes: string[]; onClose: () => void }) {
  const [code, setCode] = useState(codes[0] ?? "");
  const [to, setTo] = useState(3);
  const [reason, setReason] = useState("");
  const waiting = levelRequestWaiting(e.id, code);
  return (
    <Dialog open onClose={onClose} width={480} title={`Change level: ${e.name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!reason.trim() || waiting} onClick={() => { askLevelChange(e.id, code, to, reason.trim()); onClose(); }}>Send to shop manager</Button></>}>
      <div className="flex flex-col gap-2.5">
        <label className="flex items-center gap-3"><span className="w-24 font-bold">Station</span><Select value={code} onChange={(x) => setCode(x.target.value)}>{codes.map((k) => <option key={k} value={k}>{k}</option>)}</Select></label>
        <label className="flex items-center gap-3"><span className="w-24 font-bold">New level</span><Select value={to} onChange={(x) => setTo(Number(x.target.value))}><option value={0}>Not skilled</option><option value={3}>L3</option><option value={4}>L4</option></Select></label>
        <label className="flex items-center gap-3"><span className="w-24 font-bold">Reason</span><Input value={reason} onChange={(x) => setReason(x.target.value)} placeholder="Why" /></label>
        {waiting && <div className="text-warn-ink">A change is already waiting</div>}
      </div>
    </Dialog>
  );
}
