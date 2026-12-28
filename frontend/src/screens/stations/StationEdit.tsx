import { useState } from "react";
import { Dialog } from "@/ui/overlay";
import { Button, Input, Select } from "@/ui";
import type { Station } from "@/data/org";
import { useMasters } from "@/store/masters";
import { askArea, newStation } from "@/store/stations";

/** Edit or add one station. Saving sends one request through the shop's set-up workflow; the station changes when it is approved. */
export function StationEdit({ code, onClose }: { code?: string; onClose: () => void }) {
  const old = useMasters((s) => s.stations).find((x) => x.group === "Assembly" && x.code === code);
  const [f, setF] = useState({ code: old?.code ?? "", name: old?.name ?? "", line: old?.line ?? "", area: old?.area ?? "", maru: (old?.maru ?? "") as Station["maru"], fourM: old?.fourM ?? "" });
  const taken = !old && useMasters.getState().stations.some((x) => x.group === "Assembly" && x.code.toLowerCase() === f.code.trim().toLowerCase());
  const ok = f.code.trim() && f.name.trim() && !taken;
  const save = () => {
    const n = { ...f, code: f.code.trim(), name: f.name.trim() };
    const next: Station = old ? { ...old, name: n.name, line: n.line, area: n.area, maru: n.maru, fourM: n.fourM } : newStation(n);
    askArea([next], [], old ? `Edit station ${n.code}` : `Add station ${n.code}`);
    onClose();
  };
  const row = (label: string, el: React.ReactNode) => <label className="flex items-center gap-3"><span className="w-28 font-bold">{label}</span><span className="min-w-0 flex-1">{el}</span></label>;
  return (
    <Dialog open onClose={onClose} width={520} title={old ? `Edit station ${old.code}` : "Add a station"}
      footer={<>{old && <Button className="mr-auto" onClick={() => { askArea([], [old.code], `Retire station ${old.code}`); onClose(); }}>Remove this station</Button>}<Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={save}>Send for approval</Button></>}>
      <div className="flex flex-col gap-2.5">
        {row("Station code", <Input value={f.code} disabled={!!old} onChange={(e) => setF({ ...f, code: e.target.value })} />)}
        {taken && <div className="text-bad-ink">This code is already used</div>}
        {row("Name", <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />)}
        {row("Line name", <Input value={f.line} onChange={(e) => setF({ ...f, line: e.target.value })} />)}
        {row("Area", <Input value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} />)}
        {row("Maru test", <Select value={f.maru} onChange={(e) => setF({ ...f, maru: e.target.value as Station["maru"] })}><option value="">None</option><option value="A">A</option><option value="A/AR">A/AR</option></Select>)}
        {row("4M check", <Input value={f.fourM} onChange={(e) => setF({ ...f, fourM: e.target.value })} />)}
      </div>
    </Dialog>
  );
}

