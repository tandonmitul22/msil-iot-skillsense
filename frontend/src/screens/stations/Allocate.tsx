import { useMemo } from "react";
import { Button, Badge, EmptyState } from "@/ui";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { toast } from "@/store/core";
import type { Group } from "@/store/stationData";
import { SENIOR_LABEL, l4Of, nameOf, rankFor, seatLabel, startOjt, traineeOf, useCtx, useStations } from "@/store/stations";
import { MARU_LINK, VerdictBadge, who } from "./bits";

/** Step 2: pick a seat on the left, then everyone ranked for it on the right. Shows the L4 people and the trainee of the station. */
export function Allocate({ group, can }: { group: Group; can: boolean }) {
  const c = useCtx();
  const q = useQuery();
  const seats = c.seats.filter((s) => s.group === group);
  const seat = seats.find((s) => s.id === q.get("seat")) ?? seats[0];
  const ranked = useMemo(() => (seat ? rankFor(c, seat) : []), [c, seat]);
  const pick = (id: string) => navigate(`/stations/allocate?seat=${encodeURIComponent(id)}`, { replace: true });
  if (!seat) return <EmptyState title="No seats loaded" />;
  const ojt = (empId: string, code?: string) => { const to = startOjt(seat.id, empId, code); if (to) { toast("Training started"); navigate(to); } };
  const l4 = seat.kind === "station" ? l4Of(c, group, seat.code) : [];
  const trainee = seat.kind === "station" ? traineeOf(c, group, seat.code) : undefined;
  return (
    <div className="grid grid-cols-[260px_1fr] gap-4">
      <div className="flex flex-col gap-1.5">
        {seats.map((s) => (
          <button key={s.id} type="button" onClick={() => pick(s.id)} className={cn("flex flex-col rounded-[14px] px-3 py-2 text-left", s.id === seat.id ? "bg-primary text-primary-fg" : "bg-surface hover:bg-hover")}>
            <span className="num font-bold">{seatLabel(s)}</span>
            <span className={cn("truncate", s.id === seat.id ? "opacity-90" : "text-fg-3")}>{who(s.empId)}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3 rounded-[var(--r-lg)] bg-surface p-4">
          <h2 className="t-section">{seatLabel(seat)}</h2>
          <span className="text-fg-3">{seat.kind === "station" ? c.stations.find((x) => x.code === seat.code)?.name : "Spare, covers other stations"}</span>
          <span className="flex-1" />
          {seat.kind === "station" && (
            <div className="text-right">
              <div><span className="font-bold" title="Level 4, the experts of this station">{SENIOR_LABEL}:</span> {l4.length ? l4.map((e) => e.name).join(", ") : "nobody yet"}</div>
              <div className="t-meta">{trainee ? `Trainee: ${nameOf(trainee.empId)}` : "No trainee now (one at a time)"}</div>
            </div>
          )}
        </div>
        <div className="flex max-h-[58vh] flex-col gap-1.5 overflow-y-auto pr-1">
          {ranked.map(({ e, v, at }) => {
            const here = seat.empId === e.id;
            return (
              <div key={e.id} className="flex shrink-0 items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{e.name}</div>
                  <div className="t-meta">{here ? "Sits here now" : at ? `Now on ${seatLabel(at)}, group ${at.group}` : "No seat yet"}</div>
                </div>
                <VerdictBadge v={v} />
                {here ? <Button size="sm" disabled={!can} onClick={() => useStations.getState().free(seat.id)}>Make seat empty</Button>
                  : v.kind === "ok" ? <Button size="sm" variant="primary" disabled={!can} onClick={() => { useStations.getState().allocate(seat.id, e.id); toast(`${e.name} is on ${seatLabel(seat)}`); }}>Put here</Button>
                  : v.kind === "ojt" ? <Button size="sm" disabled={!can} onClick={() => ojt(e.id, v.missing[0])}>Train at {seat.kind === "station" ? seat.code : v.missing[0]}</Button>
                  : v.kind === "nomentor" ? <span className="t-meta max-w-48 text-right">{v.reason}</span>
                  : <Button size="sm" onClick={() => navigate(MARU_LINK)}>Take the basic test</Button>}
              </div>
            );
          })}
          {!ranked.length && <Badge>No people in this shop</Badge>}
        </div>
      </div>
    </div>
  );
}
