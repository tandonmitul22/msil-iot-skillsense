import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CalendarDays, CalendarRange, Info, Layers, Wand2, X } from "lucide-react";
import { HOURS_PER_DAY, autoSchedule, placeItem, viewItems } from "@/store/pathways";
import { useTrainings } from "@/store/trainings";
import { Badge, Button, Segmented, Stepper } from "@/ui";
import { Field, FormatTile } from "../shared/bits";
import type { StepProps } from "./Builder";
import { LaneDot } from "./parts";
import { Timeline, type View } from "./Timeline";

export function StepSchedule({ doc, locked, seq }: StepProps) {
  const tr = useTrainings((s) => s.docs);
  const items = useMemo(() => viewItems(doc), [doc, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = useState<View>("day");
  const [sel, setSel] = useState<string | null>(null);
  const item = items.find((i) => i.trainingId === sel);
  const dayList = item ? items.filter((i) => i.span === 1 && i.startDay === item.startDay) : [];
  const idx = item ? dayList.findIndex((i) => i.trainingId === item.trainingId) : -1;
  const move = (id: string, day: number, index?: number) => {
    const name = items.find((i) => i.trainingId === id)?.training.name ?? "Training";
    seq((list) => placeItem(list, id, day, index), `${name} → Day ${day}${index !== undefined ? `, #${index + 1}` : ""}`);
  };
  return (
    <div className="flex h-full min-h-0 gap-3">
      <section className="card-b flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
          <Segmented value={view} onChange={setView} options={[{ value: "day", label: <><CalendarDays />Day</> }, { value: "week", label: <><CalendarRange />Week</> }, { value: "month", label: <><Layers />Month</> }]} />
          <Badge tone="ok">No approval · kept in history</Badge>
          <span className="flex items-center gap-1.5 text-[0.8em] font-semibold text-fg-3"><Info className="size-4" />Default plan. Each batch can move sub-topics to other days.</span>
          {!locked && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => seq((list) => autoSchedule(list), "Schedule re-planned")}><Wand2 /> Auto-plan</Button>}
        </div>
        <div className="min-h-0 flex-1"><Timeline items={items} selected={sel} onSelect={setSel} onMove={move} locked={locked} view={view} onOpenDay={() => setView("day")} /></div>
      </section>
      {item && (
        <aside className="card-b flex w-[320px] shrink-0 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex items-start gap-3">
            <FormatTile format={item.training.format} />
            <div className="min-w-0 flex-1"><div className="truncate font-display text-[1.125em]">{item.training.name}</div><div className="flex items-center gap-1.5 text-[0.8em] text-fg-3"><LaneDot lane={item.lane} className="size-5 text-[12px]" />{item.training.hours} h</div></div>
            <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setSel(null)}><X /></Button>
          </div>
          <fieldset disabled={locked} className="flex flex-col gap-4">
            <Field label="Start day"><Stepper value={item.startDay} min={1} max={180} onChange={(d) => move(item.trainingId, d)} label="Day" /></Field>
            {item.span === 1 && (
              <Field label="Order in the day">
                <span className="flex items-center gap-2"><span className="num w-14 text-center text-[1.25em]">{idx + 1} / {dayList.length}</span>
                  <Button size="icon-sm" aria-label="Earlier" disabled={idx === 0} onClick={() => move(item.trainingId, item.startDay, idx - 1)}><ArrowUp /></Button>
                  <Button size="icon-sm" aria-label="Later" disabled={idx >= dayList.length - 1} onClick={() => move(item.trainingId, item.startDay, idx + 1)}><ArrowDown /></Button></span>
              </Field>
            )}
            <Field label="Duration">
              <div className="flex flex-col gap-2">
                <Segmented value={item.durationUnit} onChange={(u) => seq((list) => list.map((i) => (i.trainingId === item.trainingId ? { ...i, durationUnit: u, days: u === "Days" ? Math.max(1, Math.ceil(item.training.hours / HOURS_PER_DAY)) : i.days } : i)), `${item.training.name} in ${u.toLowerCase()}`)} options={[{ value: "Hours", label: "Hours" }, { value: "Days", label: "Whole days" }]} />
                {item.durationUnit === "Days" ? <Stepper value={item.days} min={1} max={60} suffix="d" onChange={(days) => seq((list) => list.map((i) => (i.trainingId === item.trainingId ? { ...i, days } : i)), `${item.training.name}: ${days} days`)} label="Days" /> : <span className="num text-[1.25em]">{item.training.hours} h <span className="text-[max(12px,0.75em)] font-semibold text-fg-3">from the training</span></span>}
              </div>
            </Field>
          </fieldset>
          {item.training.subtopics.length > 0 && (
            <Field label="Sub-topics · default day">
              <ul className="flex flex-col gap-1">{item.training.subtopics.map((s) => <li key={s.id} className="flex items-center gap-2 rounded-[12px] bg-subtle px-2.5 py-1.5"><span className="flex-1 truncate font-semibold">{s.title}</span><Badge>Day {item.startDay}</Badge></li>)}</ul>
              <p className="mt-1.5 text-[0.8em] text-fg-3">The batch planner can move each sub-topic to another day.</p>
            </Field>
          )}
        </aside>
      )}
    </div>
  );
}
