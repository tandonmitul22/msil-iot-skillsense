import { useState } from "react";
import { Plus, Route, UserRoundX } from "lucide-react";
import { Page } from "@/app/Page";
import { shopById } from "@/data/org";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { fmtAgo, plural } from "@/lib/util";
import { useMe, useMyShops } from "@/store/core";
import { useMasters } from "@/store/masters";
import { usePathwayGroups, type MissingPathway } from "@/store/pathwayGroups";
import { pathwayName, usePathways, usePathwaySummaries } from "@/store/pathways";
import { usePeople } from "@/store/people";
import { Avatar, Badge, Button, EmptyState, Segmented, Select } from "@/ui";
import { NewPathway } from "./NewPathway";

/* Give people a pathway again after theirs was deleted (the central team's to-do).
   Same pathway for all, or one per person; an existing pathway of the shop, or a new one. */

const NEW = "__new";
export default function Assign() {
  const query = useQuery();
  const me = useMe();
  const shops = useMyShops().map((s) => s.id);
  const central = me.roleIds.includes("central");
  const all = usePathwayGroups((s) => s.missing).filter((m) => m.empIds.length && (central || shops.includes(m.shopId)));
  const sel = all.find((m) => m.id === query.get("m")) ?? all[0];
  return (
    <Page crumbs={[{ label: "Pathways", to: "/pathways" }, { label: "Give people a pathway" }]} title="Give people a pathway" icon={<Route />}>
      {!sel ? <EmptyState icon={<Route />} title="Everyone has a pathway" /> : (
        <div className="grid grid-cols-[320px_minmax(0,1fr)] gap-3">
          <ul className="card-b flex flex-col gap-1 self-start p-2">
            {all.map((m) => (
              <li key={m.id}><button type="button" onClick={() => navigate(`/pathways/assign?m=${m.id}`, { replace: true })} className={cn("flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left hover:bg-subtle", sel.id === m.id && "bg-primary-soft hover:bg-primary-soft")}>
                <span className="grid size-9 place-items-center rounded-full bg-bad-soft text-bad"><UserRoundX className="size-5" /></span>
                <span className="min-w-0 flex-1"><span className="block truncate font-bold">{m.name}</span><span className="t-meta block truncate">{shopById(m.shopId).name} · deleted {fmtAgo(m.at)}</span></span>
                <Badge tone="bad">{m.empIds.length}</Badge>
              </button></li>
            ))}
          </ul>
          <AssignOne key={sel.id} m={sel} />
        </div>
      )}
    </Page>
  );
}

function AssignOne({ m }: { m: MissingPathway }) {
  const people = usePeople((s) => s.people).filter((e) => m.empIds.includes(e.id));
  const list = usePathwaySummaries(m.shopId);
  const docs = usePathways((s) => s.docs);
  const cats = useMasters((s) => s.categories);
  const [mode, setMode] = useState<"all" | "each">("all");
  const [allTo, setAllTo] = useState("");
  const [each, setEach] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState<string[] | null>(null); // people the new pathway is for
  const G = usePathwayGroups.getState();
  const catOf = (key: string) => (docs[key]?.live ?? docs[key]?.draft)?.scope.categoryId;
  const options = <>{list.map((p) => <option key={p.key} value={p.key}>{pathwayName(p.scope)}</option>)}<option value={NEW}>+ New pathway…</option></>;
  const give = (empIds: string[], key: string) => { if (key === NEW) { setCreating(empIds); return; } const c = catOf(key); if (c) G.assign(m.id, empIds, c); };
  const saveEach = () => {
    const byKey = new Map<string, string[]>();
    people.forEach((e) => { const k = each[e.id]; if (k) byKey.set(k, [...(byKey.get(k) ?? []), e.id]); });
    [...byKey].forEach(([k, ids]) => give(ids, k));
  };
  return (
    <section className="card-b flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="t-section">{m.name} was deleted</h2>
          <p className="text-fg-2">{plural(people.length, "person")} on a Temporary pathway{m.inTraining ? ` · ${m.inTraining} were in training for it` : ""} · by {m.by}</p>
        </div>
        <Segmented value={mode} onChange={setMode} options={[{ value: "all", label: "Same for all" }, { value: "each", label: "One per person" }]} />
      </div>
      {mode === "all" ? (
        <div className="flex items-center gap-2 rounded-[16px] bg-subtle p-3">
          <span className="font-semibold text-fg-2">Give all {people.length}</span>
          <Select className="w-72" aria-label="Pathway for all" value={allTo} onChange={(e) => setAllTo(e.target.value)}><option value="">Pick a pathway…</option>{options}</Select>
          <Button variant="primary" disabled={!allTo} onClick={() => give(people.map((e) => e.id), allTo)}>{allTo === NEW ? <><Plus /> Create and give</> : "Give pathway"}</Button>
        </div>
      ) : (
        <div className="flex items-center justify-end gap-2">
          <Button onClick={() => setCreating(people.filter((e) => each[e.id] === NEW).map((e) => e.id))} disabled={!people.some((e) => each[e.id] === NEW)}><Plus /> New pathway for the marked</Button>
          <Button variant="primary" disabled={!people.some((e) => each[e.id] && each[e.id] !== NEW)} onClick={saveEach}>Save</Button>
        </div>
      )}
      <ul className="flex flex-col gap-1.5">
        {people.map((e) => (
          <li key={e.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
            <Avatar name={e.name} />
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{e.name}</span><span className="t-meta">{e.empId} · was {cats.find((c) => c.id === e.categoryId)?.name ?? e.categoryId}</span></span>
            <Badge tone="warn">Temporary pathway</Badge>
            {mode === "each" && <Select className="w-64" aria-label={`Pathway for ${e.name}`} value={each[e.id] ?? ""} onChange={(ev) => setEach({ ...each, [e.id]: ev.target.value })}><option value="">Pick a pathway…</option>{options}</Select>}
          </li>
        ))}
      </ul>
      {creating && <NewPathway shopId={m.shopId} preset={{ categoryId: m.categoryId }} onClose={() => setCreating(null)}
        onCreated={(k) => { const d = usePathways.getState().docs[k]; const c = (d?.live ?? d?.draft)?.scope.categoryId; if (c) G.assign(m.id, creating, c); }} />}
    </section>
  );
}
