import { useState } from "react";
import { ChevronRight, CircleAlert, Plus, Route, Search, TriangleAlert } from "lucide-react";
import { Page } from "@/app/Page";
import { navigate, useQuery } from "@/lib/router";
import { useShop } from "@/store/core";
import { useCan, useMasters } from "@/store/masters";
import { usePathwaySummaries, type PathwaySummary } from "@/store/pathways";
import { Badge, Button, EmptyState } from "@/ui";
import { CatBadge } from "@/ui/b";
import { NewPathway } from "./NewPathway";

export default function PathwayList() {
  const shop = useShop();
  const cats = useMasters((s) => s.categories);
  const can = useCan("pathway");
  const list = usePathwaySummaries(shop.id);
  const query = useQuery();
  // "Use as template" on Browse pathways comes back here with ?new=1&from=<key>&cat=<category>.
  const [creating, setCreating] = useState<{ categoryId?: string; from?: string; groupId?: string } | null>(() =>
    query.get("new") === "1" ? { from: query.get("from") ?? undefined, categoryId: query.get("cat") ?? undefined } : null);
  const close = () => { setCreating(null); if (query.get("new")) navigate("/pathways", { replace: true }); };
  const withPath = cats.filter((c) => list.some((x) => x.scope.categoryId === c.id)).map((c) => ({ c, p: list.find((x) => x.scope.categoryId === c.id)! }));
  return (
    <Page title="Pathways" icon={<Route />}
      actions={<>
        <Button onClick={() => navigate("/pathways/browse")}><Search /> Browse pathways</Button>
        {can && <Button variant="primary" onClick={() => setCreating({})}><Plus /> Add pathway</Button>}
      </>}>
      {!withPath.length && <EmptyState icon={<Route />} title="No pathways in this shop yet" action={can ? <Button variant="primary" onClick={() => setCreating({})}><Plus /> Add pathway</Button> : undefined} />}
      <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {withPath.map(({ c, p }) => <PathwayCard key={c.id} p={p} cat={c} />)}
      </div>
      {creating && <NewPathway shopId={shop.id} preset={creating} onClose={close} />}
    </Page>
  );
}

/** Squarish card: category on top, the three numbers in the middle, status at the bottom. The whole card opens it. */
function PathwayCard({ p, cat }: { p: PathwaySummary; cat: { name: string; color: string } }) {
  return (
    <div className="card-b flex min-h-[230px] flex-col gap-2 p-0 transition-shadow hover:shadow-pop">
    <button type="button" onClick={() => navigate(`/pathways/${encodeURIComponent(p.key)}`)}
      className="flex flex-1 flex-col justify-between gap-3 p-4 text-left">
      <div className="flex items-start gap-3">
        <CatBadge name={cat.name} color={cat.color} size={48} />
        <div className="t-section min-w-0 flex-1 !text-[1.2em] leading-snug break-words" title={cat.name}>{cat.name}</div>
        {p.blocking > 0 ? <span role="img" aria-label="Needs action" title="Needs action" className="grid size-7 shrink-0 place-items-center rounded-full bg-bad text-white"><CircleAlert className="size-4" /></span> : p.warnings > 0 ? <Badge tone="warn"><TriangleAlert />{p.warnings}</Badge> : null}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {([[p.trainings, "Trainings"], [p.mandatory, "Must do"], [p.days, "Days"]] as const).map(([n, l]) => (
          <div key={l} className="min-w-0 rounded-[14px] bg-subtle px-2 py-2.5 text-center">
            <div className="num text-[1.6em] leading-none font-bold">{n}</div>
            <div className="mt-1 truncate text-[0.8em] font-semibold text-fg-2">{l}</div>
          </div>
        ))}
      </div>
      <span className="flex items-center justify-between"><Badge tone={p.badge.tone}>{p.badge.label}</Badge><ChevronRight className="size-5 text-fg-3" /></span>
    </button>
    </div>
  );
}
