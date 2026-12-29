import { useState } from "react";
import { ArrowRight, FileUp, Pencil, Plus, TriangleAlert } from "lucide-react";
import { Badge, Button } from "@/ui";
import { isApi } from "@/api/mode";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import type { Group } from "@/store/stationData";
import { useMasters } from "@/store/masters";
import { useApprovals } from "@/store/approvals";
import { SENIOR_LABEL, l4Of, nameOf, seatLabel, traineeOf, useCtx, useStations } from "@/store/stations";
import { ImportFiles } from "./ImportFiles";
import { StationEdit } from "./StationEdit";

/** Step 1: the line as a simple picture. One box per station, in order, with who sits there. Click a box to change who sits. */
export function StationList({ group, can }: { group: Group; can: boolean }) {
  const c = useCtx();
  const checks = useStations((s) => s.checks);
  const confirmed = useStations((s) => s.confirmed);
  const stations = useMasters((s) => s.stations);
  const waiting = useApprovals((s) => s.list.filter((r) => r.kind === "area" && r.status === "pending").length);
  const [edit, setEdit] = useState<string | null | undefined>(undefined);
  const [imp, setImp] = useState(false);
  const seats = c.seats.filter((s) => s.group === group);
  const line = seats.filter((s) => s.kind === "station");
  const spare = seats.filter((s) => s.kind === "cover");
  const go = (id: string) => navigate(`/stations/allocate?seat=${encodeURIComponent(id)}`);
  return (
    <div className="flex flex-col gap-4">
      {checks.length > 0 && !confirmed && (
        <div className="rounded-[var(--r-lg)] bg-warn-soft p-4 text-warn-ink">
          <div className="flex items-center gap-2 text-[1.1em] font-bold"><TriangleAlert className="size-5" />{checks.length} things to confirm</div>
          <ul className="mt-2 max-h-40 list-disc overflow-y-auto pl-6">{checks.map((k) => <li key={k.id}>{k.text}</li>)}</ul>
          <Button className="mt-3" size="sm" disabled={!can} onClick={() => useStations.getState().confirm()}>Confirm all</Button>
        </div>
      )}
      <div className="flex flex-wrap items-stretch gap-2">
        {line.map((seat, i) => {
          const st = stations.find((x) => x.code === seat.code);
          const l4 = l4Of(c, group, seat.code).map((e) => nameOf(e.id));
          const trainee = traineeOf(c, group, seat.code);
          return (
            <div key={seat.id} className="flex items-center gap-2">
              {i > 0 && <ArrowRight className="size-5 text-fg-3" />}
              <div className="flex w-52 flex-col gap-1 rounded-[var(--r-lg)] bg-surface p-3">
                <button type="button" onClick={() => go(seat.id)} className="flex flex-col gap-1 text-left">
                  <span className="num text-[1.1em] font-bold">{seatLabel(seat)}</span>
                  <span className="truncate text-fg-3">{st?.name}</span>
                  <span className={cn("truncate font-bold", !seat.empId && "text-bad-ink")}>{seat.empId ? nameOf(seat.empId) : "Nobody sits here"}</span>
                  <span className="t-meta truncate" title={l4.join(", ")}>{SENIOR_LABEL}: {l4.length ? `${l4.length} ${l4.length === 1 ? "person" : "people"}` : "none"}</span>
                  {trainee && <span className="t-meta truncate">Trainee: {nameOf(trainee.empId)}</span>}
                </button>
                <Button size="sm" className="self-start" disabled={!can} onClick={() => setEdit(seat.code)}><Pencil /> Edit</Button>
              </div>
            </div>
          );
        })}
        <div className="flex items-center gap-2"><Plus className="size-5 text-fg-3" />
          <Button disabled={!can} onClick={() => setEdit(null)}>Add a station</Button></div>
      </div>
      {spare.length > 0 && (
        <div>
          <div className="mb-1.5 font-bold">Spare people, they cover when someone is away</div>
          <div className="flex flex-wrap gap-2">
            {spare.map((s) => <button key={s.id} type="button" onClick={() => go(s.id)} className="rounded-[var(--r-lg)] bg-surface px-3 py-2 text-left"><span className="font-bold">{seatLabel(s)}</span><span className="ml-2 text-fg-3">{s.empId ? nameOf(s.empId) : "Nobody"}</span></button>)}
          </div>
        </div>
      )}
      <div className="flex items-center gap-3">
        {/* api mode: the file import is not saved by the store, so it lives on the admin page (#/admin, Stations). */}
        {!isApi() && <Button size="sm" disabled={!can} onClick={() => setImp(true)}><FileUp /> Load stations from files</Button>}
        {waiting > 0 && <Badge tone="info">{waiting} station {waiting === 1 ? "change waits" : "changes wait"} for approval</Badge>}
      </div>
      {edit !== undefined && <StationEdit code={edit ?? undefined} onClose={() => setEdit(undefined)} />}
      {imp && <ImportFiles onClose={() => setImp(false)} />}
    </div>
  );
}
