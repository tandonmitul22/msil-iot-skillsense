import { useMemo } from "react";
import { Badge, Button, Card, EmptyState } from "@/ui";
import { navigate } from "@/lib/router";
import { batchPath, useEvaluation } from "@/store/evaluation";
import type { Group } from "@/store/stationData";
import { SENIOR_LABEL, nameOf, stopPlacement, useStations } from "@/store/stations";
import { td, th } from "./bits";

const dayOf = (iso: string) => Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000) + 1);

/** Step 4: new people learning a station on the job (OJT) with their senior: station, senior, day, state, and a way into the training. */
export function OjtTab({ group, can }: { group: Group; can: boolean }) {
  const placements = useStations((s) => s.placements).filter((p) => p.group === group);
  const batches = useEvaluation((s) => s.batches);
  const rows = useMemo(() => placements.map((p) => ({ p, b: batches.find((x) => x.id === p.batchId) })), [placements, batches]);
  if (!rows.length) return <EmptyState title="Nobody is learning a station now" body="One trainee per station. To start, open Who sits where and pick Train." />;
  return (
    <Card>
      <table className="w-full">
        <thead><tr className="border-b border-line"><th className={th}>Person</th><th className={th}>Station</th><th className={th}>With {SENIOR_LABEL}</th><th className={th}>Day</th><th className={th}>Status</th><th className={th}></th></tr></thead>
        <tbody>
          {rows.map(({ p, b }) => (
            <tr key={p.id} className="border-b border-line last:border-0">
              <td className={`${td} font-bold`}>{nameOf(p.empId)}</td>
              <td className={`${td} num font-bold`}>{p.code}</td>
              <td className={td}>{nameOf(p.mentorId)}</td>
              <td className={td}>{p.status === "ojt" ? `Day ${dayOf(p.startedAt)}${b?.days ? ` of ${b.days}` : ""}` : ""}</td>
              <td className={td}><Badge tone={p.status === "passed" ? "ok" : p.status === "stopped" ? "neutral" : "info"}>{p.status === "ojt" ? (b?.status ?? "Learning") : p.status === "passed" ? "Passed, level 3" : "Stopped"}</Badge></td>
              <td className={`${td} text-right`}>
                <div className="flex justify-end gap-1.5">
                  {p.status === "ojt" && <Button size="sm" disabled={!can} onClick={() => stopPlacement(p.id)}>Stop</Button>}
                  {b && <Button size="sm" onClick={() => navigate(batchPath(b))}>Open</Button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

