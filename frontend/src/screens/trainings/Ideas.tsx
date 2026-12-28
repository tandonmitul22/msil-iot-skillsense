import { useState } from "react";
import { ArrowLeft, ChevronRight, ListChecks, MapPin, Plus, Settings2, Sparkles, Store, UserRound, X } from "lucide-react";
import { navigate } from "@/lib/router";
import { fmtHours, plural } from "@/lib/util";
import { toast } from "@/store/core";
import { categoryById, roleName, useShopStations } from "@/store/masters";
import { adoptTraining, critLabel, methodLabel, paperTypeOf, repeatLabel, rewardNames, shopOf, subCritLabel, useHeads, useTrainings, type Suggestion } from "@/store/trainings";
import { PLANTS, SHOPS, plantOf, shopById, type Shop } from "@/data/org";
import { Badge, Button } from "@/ui";
import { Sheet } from "@/ui/overlay";
import { FormatTile } from "../shared/bits";

/* Ideas from other shops: list → look inside one → add it as a draft (or not).
   Adding only creates a draft in this shop; the user checks or changes it on the training page
   and then sends the Add request, as for any new training. */

export function IdeasSheet({ open, onClose, sugs, shopId, can, ai }: { open: boolean; onClose: () => void; sugs: Suggestion[]; shopId: string; can: boolean; ai: boolean }) {
  const shop = shopById(shopId);
  const [viewId, setViewId] = useState<string | null>(null);
  const s = sugs.find((x) => x.sugId === viewId);
  const close = () => { setViewId(null); onClose(); };
  const add = (x: Suggestion) => {
    const id = adoptTraining(shopId, x, `From ${x.sourceDetail ?? x.source}`, { source: x.source, sourceDetail: x.sourceDetail });
    // Not dismissed: the draft hides the idea (same name), and "Don't add" on the draft brings it back.
    toast(`${x.name} added as a draft. Check it, then send it.`, { tone: "ok" });
    close();
    navigate(`/trainings/${encodeURIComponent(id)}`);
  };
  const notNow = (x: Suggestion) => { useTrainings.getState().dismiss(shopId, x.sugId); toast(`${x.name} will not be suggested again`); setViewId(null); };
  const icon = <span className="grid size-10 place-items-center rounded-[14px] bg-ai-soft text-ai"><Sparkles className="size-5" /></span>;
  // An idea's shop = the shop its training comes from (ids are "<shop>:<code>").
  const groups = [
    ...PLANTS.flatMap((p) => SHOPS.filter((sh) => sh.plantId === p.id)).map((sh) => ({ key: sh.id, shop: sh as Shop | undefined, items: sugs.filter((x) => x.source !== "WIS engine" && shopOf(x.id) === sh.id) })),
    { key: "wis", shop: undefined as Shop | undefined, items: sugs.filter((x) => x.source === "WIS engine" || !SHOPS.some((sh) => sh.id === shopOf(x.id))) },
  ].filter((g) => g.items.length);

  if (s) return (
    <Sheet open={open} onClose={close} width={520} icon={<FormatTile format={s.format} size={40} />} title={s.name} subtitle={s.reason}
      footer={can ? <>
        <Button variant="ghost" onClick={() => setViewId(null)}>Not now</Button>
        <Button variant="danger" onClick={() => notNow(s)}><X /> Don't suggest again</Button>
        <Button variant="primary" className="ml-auto" onClick={() => add(s)}><Plus /> Add as draft</Button>
      </> : <Button variant="ghost" onClick={() => setViewId(null)}><ArrowLeft /> All ideas</Button>}>
      <Preview s={s} shopId={shopId} onBack={() => setViewId(null)} />
    </Sheet>
  );

  return (
    <Sheet open={open} onClose={close} width={480} icon={icon} title="Ideas from other shops" subtitle={`Trainings other ${shop.group} shops use that ${shop.name} does not have. Open one to see what is in it.`}>
      {!sugs.length && <p className="text-fg-3">No ideas right now.</p>}
      {/* Grouped Location → Plant → Shop by the shop the idea comes from; WIS ideas come last. */}
      <div className="flex flex-col gap-3">
        {groups.map((g) => (
          <section key={g.key} className="flex flex-col gap-1.5">
            <h3 className="flex items-center gap-1.5 px-1 font-bold">{g.shop ? <><MapPin className="size-4 text-primary-text" /><span>{plantOf(g.shop).location}</span><ChevronRight className="size-3.5 text-fg-3" /><span>{plantOf(g.shop).name}</span><ChevronRight className="size-3.5 text-fg-3" /><span className="text-primary-text">{g.shop.name}</span></> : <><Sparkles className="size-4 text-ai" /><span>From work instructions (WIS)</span></>}</h3>
      <ul className="flex flex-col gap-2">
        {g.items.map((x) => (
          <li key={x.sugId}>
            <button type="button" onClick={() => setViewId(x.sugId)} className="flex w-full items-center gap-3 rounded-[16px] bg-subtle px-3 py-3 text-left hover:bg-hover">
              <FormatTile format={x.format} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{x.name}</span>
                <span className="block truncate text-[0.8em] text-fg-3">{x.reason}</span>
              </span>
              <Badge tone={x.source === "WIS engine" ? "ai" : "primary"}>{x.source === "WIS engine" ? <Sparkles /> : <Store />}{x.source === "WIS engine" ? "From WIS" : "Other shop"}</Badge>
              <ChevronRight className="size-5 shrink-0 text-fg-3" />
            </button>
          </li>
        ))}
      </ul>
          </section>
        ))}
      </div>
      {!ai && <p className="mt-3 text-[0.8em] text-fg-3">Turn AI on to also get ideas from the station work instructions (WIS).</p>}
    </Sheet>
  );
}

const Section = ({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="t-sub flex items-center gap-2 [&_svg]:size-4">{icon}{title}</h3>
    {children}
  </section>
);
const Fact = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="rounded-[14px] bg-subtle px-3 py-2"><div className="text-[0.8em] font-semibold text-fg-3">{label}</div><div className="font-bold">{value}</div></div>
);

/** Read-only look at a suggested training: what it teaches and the rules it would start with. */
function Preview({ s, shopId, onBack }: { s: Suggestion; shopId: string; onBack: () => void }) {
  const heads = useHeads(shopId);
  const stations = useShopStations(shopById(shopId));
  const head = heads.find((h) => h.id === s.headId);
  const reward = rewardNames(s.rules);
  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={onBack} className="flex w-fit items-center gap-1.5 rounded-full px-2 py-1 font-bold text-primary-text hover:bg-primary-soft"><ArrowLeft className="size-4" /> All ideas</button>
      <div className="grid grid-cols-3 gap-2">
        <Fact label="List section" value={head?.name ?? "Not set"} />
        <Fact label="Applies to" value={s.categories.map((c) => categoryById(c)?.name ?? c).join(", ") || "Pick after adding"} />
        <Fact label="Duration" value={s.hours > 8 ? `${Math.ceil(s.hours / 8)} days` : fmtHours(s.hours)} />
      </div>

      <Section icon={<ListChecks />} title={`What it teaches · ${plural(s.subtopics.length, "sub-topic")}`}>
        <ol className="flex flex-col gap-1.5">
          {s.subtopics.map((x, i) => (
            <li key={x.id} className="flex items-center gap-2.5 rounded-[14px] bg-subtle px-3 py-2">
              <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-surface text-[12px] shadow-card">{i + 1}</span>
              <span className="flex-1 font-semibold">{x.title}</span>
              <Badge tone="ok">{x.criterion.type === "None" ? subCritLabel(x.criterion) : `Pass ${subCritLabel(x.criterion)}`}</Badge>
            </li>
          ))}
          {!s.subtopics.length && <p className="text-fg-3">No sub-topics.</p>}
        </ol>
      </Section>

      {s.stations.length > 0 && (
        <Section icon={<span className="num text-[12px]">ST</span>} title={`Stations in your shop · ${s.stations.length}`}>
          <div className="flex flex-wrap gap-1.5">{s.stations.map((c) => <Badge key={c} tone="d">{c} {stations.find((x) => x.code === c)?.name ?? ""}</Badge>)}</div>
        </Section>
      )}

      <Section icon={<Settings2 />} title="How it is tested">
        <div className="grid grid-cols-2 gap-2">
          <Fact label="Pass mark" value={critLabel(s.rules.criterion)} />
          <Fact label="Test" value={methodLabel(s.rules)} />
          <Fact label="How often" value={repeatLabel(s.rules)} />
          <Fact label="Reward" value={reward || "None"} />
        </div>
      </Section>

      <Section icon={<UserRound />} title="Who">
        <div className="grid grid-cols-2 gap-2">
          <Fact label="Evaluates" value={roleName(s.evaluatorRole)} />
          <Fact label="Approves results" value={s.approverRoles.map(roleName).join(" → ") || "Nobody"} />
          <Fact label="Writes the questions" value={paperTypeOf(s.paperType).owner} />
        </div>
      </Section>
      <p className="rounded-[14px] bg-primary-soft px-3 py-2.5 text-[0.875em] text-primary-text">Adding makes a draft in your shop. You can change anything before you send it for approval.</p>
    </div>
  );
}
