import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { useCan } from "@/store/masters";
import type { Group } from "@/store/stationData";
import { gapsOf, syncLevels, useCtx } from "@/store/stations";
import { Segmented } from "@/ui";
import { Allocate } from "./Allocate";
import { Gaps } from "./Gaps";
import { OjtTab } from "./OjtTab";
import { StationList } from "./StationList";

type Tab = "stations" | "allocate" | "gaps" | "ojt";

/** Stations as four steps: the line, who sits where, empty seats, new people in training. Group = the crew on the line. */
export default function StationsScreen({ tab }: { tab?: string }) {
  const t = (["stations", "allocate", "gaps", "ojt"].includes(tab ?? "") ? tab : "stations") as Tab;
  const [group, setGroup] = useState<Group>("A");
  const can = useCan("people");
  const c = useCtx();
  const open = gapsOf(c, group).length;
  const inOjt = c.placements.filter((p) => p.status === "ojt" && p.group === group).length;
  // A passed training writes its level event and closes its placement (safe to run again).
  useEffect(() => { syncLevels(); }, [c.batches, c.results]);
  const steps: { id: Tab; label: string; ask: string; n?: number }[] = [
    { id: "stations", label: "The line", ask: "These are the stations on your line, in order. A station is one work spot." },
    { id: "allocate", label: "Who sits where", ask: "Pick a seat, then pick a person for it." },
    { id: "gaps", label: "Empty seats", ask: "These seats still need something.", n: open },
    { id: "ojt", label: "New people", ask: "People learning a station now, with an L4 of the station. One trainee per station.", n: inOjt },
  ];
  const cur = steps.find((s) => s.id === t)!;
  return (
    <Page title="Stations" icon={<MapPin />}
      actions={<Segmented value={group} onChange={setGroup} options={[{ value: "A", label: "Group A" }, { value: "B", label: "Group B" }]} />}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {steps.map((s, i) => (
          <div key={s.id} className="flex items-center gap-2">
            {i > 0 && <span className="text-fg-3">→</span>}
            <button type="button" onClick={() => navigate(`/stations/${s.id}`, { replace: true })}
              className={cn("flex items-center gap-2 rounded-full px-4 py-2 font-bold", s.id === t ? "bg-primary text-primary-fg" : "bg-surface hover:bg-hover")}>
              <span className="grid size-6 place-items-center rounded-full bg-white/25 text-[0.9em]">{i + 1}</span>
              {s.label}
              {!!s.n && <span className={cn("rounded-full px-2 text-[0.85em]", s.id === t ? "bg-white/25" : "bg-primary text-primary-fg")}>{s.n}</span>}
            </button>
          </div>
        ))}
      </div>
      <p className="mb-4 text-[1.1em] text-fg-3">{cur.ask} <span className="text-[0.9em]">Group {group} is one crew on the line.</span></p>
      {t === "stations" && <StationList group={group} can={can} />}
      {t === "allocate" && <Allocate group={group} can={can} />}
      {t === "gaps" && <Gaps group={group} can={can} />}
      {t === "ojt" && <OjtTab group={group} can={can} />}
    </Page>
  );
}

