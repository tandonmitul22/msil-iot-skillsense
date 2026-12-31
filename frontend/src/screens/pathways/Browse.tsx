import { useMemo } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, Copy, Eye, MapPin, Route, Search } from "lucide-react";
import { Page } from "@/app/Page";
import { PLANTS, SHOPS, plantOf, shopById } from "@/data/org";
import { ApplyButton, onEnter, useApplied } from "@/lib/applied";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { useCan, useMasters } from "@/store/masters";
import { useLibrary, usePathwayDoc } from "@/store/pathways";
import { Badge, Button, EmptyState, Input, Select, StepPane } from "@/ui";
import { CatBadge, StepBubble } from "@/ui/b";
import type { StepProps } from "./Builder";
import { StepJourney } from "./StepJourney";
import { StepTrainings } from "./StepTrainings";

/** "Browse pathways": every shop's live pathways, grouped Location → Plant → Shop.
    A card opens the pathway view only; "Use as template" starts a copy in this shop.
    `for` carries the category picked in the Add pathway dialog, so it comes back with the template. */
export default function Browse() {
  const query = useQuery();
  const view = query.get("view");
  const forCat = query.get("for") ?? "";
  return view ? <ViewPathway k={view} forCat={forCat} /> : <BrowseList forCat={forCat} />;
}

const useAsTemplate = (key: string, categoryId: string) =>
  navigate(`/pathways?new=1&from=${encodeURIComponent(key)}&cat=${encodeURIComponent(categoryId)}`);

function BrowseList({ forCat }: { forCat: string }) {
  const lib = useLibrary();
  const cats = useMasters((s) => s.categories);
  // Filters apply on "Apply" (or Enter). Every category is shown; `forCat` only says which category the copy is made for.
  const F = useApplied({ q: "", loc: "", plant: "", cat: "" });
  const f = F.draft;
  const set = (p: Partial<typeof f>) => F.setDraft({ ...f, ...p });
  const { q, loc, plant, cat } = F.value;
  const shown = useMemo(() => lib.filter((l) => (!loc || plantOf(l.shop).location === loc) && (!plant || l.shop.plantId === plant) && (!cat || l.scope.categoryId === cat)
    && `${l.shop.name} ${l.category?.name}`.toLowerCase().includes(q.toLowerCase())), [lib, q, loc, plant, cat]);
  const groups = PLANTS.flatMap((p) => SHOPS.filter((s) => s.plantId === p.id).map((s) => ({ p, s, rows: shown.filter((l) => l.shop.id === s.id) }))).filter((g) => g.rows.length);
  const open = (key: string) => navigate(`/pathways/browse?view=${encodeURIComponent(key)}${forCat ? `&for=${encodeURIComponent(forCat)}` : ""}`);
  return (
    <Page crumbs={[{ label: "Pathways", to: "/pathways" }, { label: "Browse pathways" }]} title="Browse pathways" icon={<Route />}
      actions={<Button variant="ghost" onClick={() => navigate(forCat ? `/pathways?new=1&cat=${encodeURIComponent(forCat)}` : "/pathways")}><ArrowLeft /> Back</Button>}>
      <div className="flex w-full flex-col gap-4">
        <div className="grid grid-cols-[1fr_180px_180px_200px_auto] gap-2">
          <label className="relative"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" /><Input value={f.q} onChange={(e) => set({ q: e.target.value })} onKeyDown={onEnter(F.apply)} placeholder="Shop or category" className="rounded-full pl-9" /></label>
          <Select aria-label="Location" value={f.loc} onChange={(e) => set({ loc: e.target.value, plant: "" })}><option value="">All locations</option>{[...new Set(PLANTS.map((p) => p.location))].map((l) => <option key={l}>{l}</option>)}</Select>
          <Select aria-label="Plant" value={f.plant} onChange={(e) => set({ plant: e.target.value })}><option value="">All plants</option>{PLANTS.filter((p) => !f.loc || p.location === f.loc).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <Select aria-label="Category" value={f.cat} onChange={(e) => set({ cat: e.target.value })}><option value="">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <ApplyButton dirty={F.dirty} onApply={F.apply} />
        </div>
        {!groups.length && <EmptyState icon={<Route />} title="No match" />}
        {groups.map(({ p, s, rows }) => (
          <section key={s.id} className="flex flex-col gap-2">
            <h2 className="t-section flex items-center gap-1.5"><MapPin className="size-5 text-primary-text" /><span>{p.location}</span><ChevronRight className="size-4 text-fg-3" /><span>{p.name}</span><ChevronRight className="size-4 text-fg-3" /><span className="text-primary-text">{s.name}</span></h2>
            <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
              {rows.map((l) => (
                <button key={l.key} type="button" onClick={() => open(l.key)} className="card-b flex min-h-[200px] flex-col justify-between gap-3 p-4 text-left transition-shadow hover:shadow-pop">
                  <div className="flex items-start gap-3">
                    {l.category && <CatBadge name={l.category.name} color={l.category.color} size={48} />}
                    <div className="t-section min-w-0 flex-1 !text-[1.2em] leading-snug break-words">{l.category?.name}</div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([[l.trainings, "Trainings"], [l.stages.length, "Stages"], [l.days, "Days"]] as const).map(([n, lb]) => (
                      <div key={lb} className="min-w-0 rounded-[14px] bg-subtle px-2 py-2.5 text-center">
                        <div className="num text-[1.6em] leading-none font-bold">{n}</div>
                        <div className="mt-1 truncate text-[0.8em] font-semibold text-fg-2">{lb}</div>
                      </div>
                    ))}
                  </div>
                  <span className="flex items-center justify-between"><Badge>v{l.version}</Badge><ChevronRight className="size-5 text-fg-3" /></span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}

const STEPS: { n: 2 | 3; label: string }[] = [{ n: 2, label: "Trainings" }, { n: 3, label: "Calendar" }];

/** The pathway as the Builder shows it, but view only (every step gets locked = true and no-op edits). */
function ViewPathway({ k, forCat }: { k: string; forCat: string }) {
  const d = usePathwayDoc(k);
  const cats = useMasters((s) => s.categories);
  const can = useCan("pathway");
  const query = useQuery();
  const step = Math.min(3, Math.max(2, Number(query.get("step") ?? 2) || 2));
  const pos = STEPS.findIndex((s) => s.n === step);
  const doc = d.live;
  const back = `/pathways/browse${forCat ? `?for=${encodeURIComponent(forCat)}` : ""}`;
  if (!doc) return <Page crumbs={[{ label: "Pathways", to: "/pathways" }, { label: "Browse pathways", to: back }, { label: "Not found" }]}><EmptyState title="This pathway is not live" action={<Button onClick={() => navigate(back)}>Back</Button>} /></Page>;
  const cat = cats.find((c) => c.id === doc.scope.categoryId);
  const shop = shopById(doc.scope.shopId);
  const plant = plantOf(shop);
  const props: StepProps = { pkey: k, doc, locked: true, shopId: doc.scope.shopId, live: d.live, edit: () => {}, seq: () => {} };
  const go = (n: number) => navigate(`/pathways/browse?view=${encodeURIComponent(k)}${forCat ? `&for=${encodeURIComponent(forCat)}` : ""}&step=${n}`, { replace: true });
  return (
    <Page fill crumbs={[{ label: "Pathways", to: "/pathways" }, { label: "Browse pathways", to: back }, { label: `${cat?.name ?? doc.scope.categoryId} · ${shop.name}` }]}
      icon={cat ? <CatBadge name={cat.name} color={cat.color} size={44} /> : undefined}
      meta={<><span className="t-meta">{plant.location} · {plant.name} · {shop.name}</span><Badge>v{d.version}</Badge><Badge tone="neutral"><Eye /> View only</Badge></>}
      actions={can ? <Button variant="primary" size="lg" onClick={() => useAsTemplate(k, forCat || doc.scope.categoryId)}><Copy /> Use as template</Button> : undefined}>
      <div className="flex h-full min-h-0 flex-col gap-2">
        <nav className="card-b flex items-center gap-1 px-3 py-2">
          {STEPS.map(({ n, label }, i) => (
            <button key={n} type="button" onClick={() => go(n)} className={cn("flex flex-1 items-center gap-2.5 rounded-[18px] px-3 py-2 text-left hover:bg-subtle", step === n && "bg-primary-soft hover:bg-primary-soft")}>
              <StepBubble n={i + 1} state={step === n ? "current" : "done"} />
              <span className={cn("min-w-0 flex-1 truncate font-bold", step === n && "text-primary-text")}>{label}</span>
              {i < STEPS.length - 1 && <ArrowRight className="size-4 text-line-strong" />}
            </button>
          ))}
        </nav>
        <StepPane step={step} className="min-h-0 flex-1">
          {step === 2 && <StepTrainings {...props} />}
          {step === 3 && <StepJourney {...props} />}
        </StepPane>
        <div className="flex items-center gap-2 px-1">
          {pos > 0 && <Button variant="ghost" onClick={() => go(STEPS[pos - 1].n)}><ArrowLeft /> {STEPS[pos - 1].label}</Button>}
          <span className="flex-1" />
          {pos < STEPS.length - 1 ? <Button onClick={() => go(STEPS[pos + 1].n)}>{STEPS[pos + 1].label} <ArrowRight /></Button>
            : can && <Button variant="primary" onClick={() => useAsTemplate(k, forCat || doc.scope.categoryId)}><Copy /> Use as template</Button>}
        </div>
      </div>
    </Page>
  );
}
