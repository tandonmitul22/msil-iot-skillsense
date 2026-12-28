import { ApplyButton, onEnter, useApplied } from "@/lib/applied";
import { useMemo, useState } from "react";
import { Presentation, Search } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/util";
import { useShop } from "@/store/core";
import { runsOn, today, useEvaluation } from "@/store/evaluation";
import { useHeads, useLiveTrainings, type Training } from "@/store/trainings";
import { Badge, Input, buttonClass } from "@/ui";
import { HeadBar, headTone } from "@/ui/b";
import { SlideThumb } from "../trainings/Material";
import { SlidesViewer } from "./shared";

/** Every training's slides in the shop, by list section. Trainings taught in today's batches come first in their section, highlighted. */
export default function Slides() {
  const shop = useShop();
  const trainings = useLiveTrainings(shop.id);
  const heads = useHeads(shop.id);
  const batches = useEvaluation((s) => s.batches);
  const Q = useApplied(""); // the search runs on Apply or Enter
  const q = Q.value;
  const [show, setShow] = useState<Training | null>(null);
  const t0 = today();
  // Today's batches that still have teaching to do, by training.
  const todayBy = useMemo(() => {
    const m = new Map<string, string[]>();
    batches.filter((b) => b.shopId === shop.id && runsOn(b, t0) && b.status !== "Done").forEach((b) => m.set(b.trainingId, [...(m.get(b.trainingId) ?? []), b.name]));
    return m;
  }, [batches, shop.id, t0]);
  const match = (t: Training) => t.name.toLowerCase().includes(q.trim().toLowerCase());
  const shown = trainings.filter(match).sort((a, b) => Number(todayBy.has(b.id)) - Number(todayBy.has(a.id)) || a.name.localeCompare(b.name));

  return (
    <Page crumbs={[{ label: "Training Evaluator", to: "/training" }, { label: "Slides" }]}
      actions={<div className="flex items-center gap-2"><div className="relative w-72"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={Q.draft} onChange={(e) => Q.setDraft(e.target.value)} onKeyDown={onEnter(Q.apply)} placeholder="Search a training" className="rounded-full pl-9" /></div><ApplyButton dirty={Q.dirty} onApply={Q.apply} /></div>}>
      <div className="flex w-full flex-col gap-3">
        {heads.map((h, i) => {
          const list = shown.filter((t) => t.headId === h.id);
          if (!list.length) return null;
          return (
            <section key={h.id} className="card-b overflow-hidden">
              <HeadBar tone={headTone(i)}><Presentation className="size-5 text-fg-2" /><h2 className="t-section flex-1">{h.name}</h2><span className="t-meta">{plural(list.length, "training")}</span></HeadBar>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3 p-4">
                {list.map((t) => <SlideCard key={t.id} t={t} note={todayBy.get(t.id)?.join(", ")} today={todayBy.has(t.id)} onOpen={() => setShow(t)} />)}
              </div>
            </section>
          );
        })}
      </div>
      <SlidesViewer open={!!show} onClose={() => setShow(null)} material={show?.material ?? null} title={show?.name ?? ""} />
    </Page>
  );
}

function SlideCard({ t, note, today, onOpen }: { t: Training; note?: string; today?: boolean; onOpen: () => void }) {
  const m = t.material;
  return (
    <button type="button" disabled={!m} onClick={onOpen} className={cn("flex flex-col gap-2 rounded-[18px] bg-subtle p-3 text-left enabled:hover:shadow-pop disabled:opacity-60", today && "bg-ok-soft")}>
      <span className="block overflow-hidden rounded-[12px]">{m?.slides[0] ? <SlideThumb s={m.slides[0]} /> : <span className="grid aspect-[16/9] place-items-center bg-surface text-fg-3">No slides yet</span>}</span>
      <span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>{today && <Badge tone="ok">Today</Badge>}</span>
      <span className="t-meta truncate">{m ? `${m.file} · v${m.v} · ${plural(m.slides.length, "slide")}` : "Upload slides on the training in Trainings"}</span>
      {note && <span className="t-meta truncate text-ok">Today: {note}</span>}
      {m && <span className={cn(buttonClass(today ? "primary" : "secondary", "sm"), "self-start")}><Presentation /> Present</span>}
    </button>
  );
}
