import { useState } from "react";
import { ChevronDown, ChevronRight, Database, Lock, Plus, Trash2, X } from "lucide-react";
import { Page } from "@/app/Page";
import { CAPS, CATEGORY_COLORS, DIRECTORY, SHOPS, peopleForRole, shopById, type Cap, type Outcome, type TriggerSource, type WisKind } from "@/data/org";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { uid } from "@/lib/util";
import { logActivity, toast, useMe, useShop } from "@/store/core";
import { useCan, useMasters } from "@/store/masters";
import { autoSchedule, blankJourney, copyPathway, defaultLane, newItem, scopeFor, usePathways, viewItems, type Req } from "@/store/pathways";
import { getLiveTrainings } from "@/store/trainings";
import { Badge, Button, Card, Checkbox, Input, Select, Stepper } from "@/ui";
import { canEditHolders, useRoster, useRosterVersion } from "@/store/roster";
import { CatBadge, REQ_LABEL } from "@/ui/b";
import { Confirm, Dialog, Tabs } from "@/ui/overlay";

type Tab = "roles" | "outcomes" | "triggers" | "stations";
const SOURCES: TriggerSource[] = ["HR", "MES", "Deployment master", "WIS", "Quality", "Attendance", "Schedule", "Manual"];
const KINDS: WisKind[] = ["safety", "torque", "quality", "normal"];

export default function MastersScreen({ tab }: { tab?: string }) {
  const t = (["roles", "outcomes", "triggers", "stations"].includes(tab ?? "") ? tab : "roles") as Tab;
  const can = useCan("masters");
  const shopAdmin = useCan("people") && useMe().roleIds.includes("sadmin");
  return (
    <Page title="Masters" icon={<Database />} meta={!can && <Badge><Lock /> {shopAdmin ? "People only" : "View only"}</Badge>}>
      <Tabs value={t} onChange={(v) => navigate(`/masters/${v}`, { replace: true })} className="mb-4"
        tabs={[{ value: "roles", label: "Roles & permissions" }, { value: "outcomes", label: "Levels & badges" }, { value: "triggers", label: "Triggers" }, { value: "stations", label: "Stations & WIS" }]} />
      {t === "roles" && <Roles can={can} />}
      <fieldset disabled={!can}>
        {t === "outcomes" && <Outcomes />}
        {t === "triggers" && <Triggers />}
        {t === "stations" && <Stations />}
      </fieldset>
    </Page>
  );
}

const th = "px-4 py-3 text-[0.875em] font-bold text-fg-3";
const set = useMasters.getState().set;

/** Kept for plant control: bulk copy of a new category to many shops. Not shown; Pathways › Add pathway replaces it. */
export function Categories() {
  const cats = useMasters((s) => s.categories);
  const me = useMe();
  const shop = useShop();
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState<string | null>(null);
  const central = me.roleIds.includes("central");
  const plantCtl = central || me.roleIds.includes("pctl");
  return (
    <>
      <div className="mb-3 flex items-center justify-end"><Button variant="primary" onClick={() => setAdding(true)}><Plus /> Add category</Button></div>
      <Card>
        <table className="w-full text-left">
          <thead><tr className="border-b border-line">{["", "Category", "Description", "Headcount", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.id} className="h-row border-b border-line last:border-0">
                <td className="pl-4"><CatBadge name={c.name} color={c.color} size={34} /></td>
                <td className="px-4"><Input aria-label={`Name of ${c.name || "category"}`} value={c.name} onChange={(e) => set("categories", (l) => l.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))} /></td>
                <td className="px-4"><Input aria-label={`Description of ${c.name}`} value={c.note} onChange={(e) => set("categories", (l) => l.map((x) => (x.id === c.id ? { ...x, note: e.target.value } : x)))} /></td>
                <td className="num px-4">{c.headcount.toLocaleString("en-IN")}</td>
                <td className="px-4 text-right"><Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => setDel(c.id)}><Trash2 /></Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {adding && <AddCategory onClose={() => setAdding(false)} plantCtl={plantCtl} central={central} shopId={shop.id} />}
      <Confirm open={!!del} onClose={() => setDel(null)} danger confirm="Delete" title="Delete this category?" body="Its pathways in every shop stop being used. History is kept."
        onConfirm={() => { set("categories", (l) => l.filter((x) => x.id !== del)); logActivity({ verb: "deleted", what: "an employee category" }); toast("Category deleted"); }} />
    </>
  );
}

/** New category: no approval for the category itself. Optionally a pathway template is copied into every shop in scope as drafts. */
function AddCategory({ onClose, plantCtl, central, shopId }: { onClose: () => void; plantCtl: boolean; central: boolean; shopId: string }) {
  const cats = useMasters((s) => s.categories);
  const pathways = usePathways((s) => s.docs);
  const me = useMe();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [tpl, setTpl] = useState(plantCtl);
  const own = Object.entries(pathways).filter(([, d]) => (d.live ?? d.draft)?.scope.shopId === shopId);
  const [from, setFrom] = useState(own.find(([, d]) => d.live)?.[0] ?? "enterprise");
  const [report, setReport] = useState<{ shopId: string; key: string; matched: number; missing: string[] }[] | null>(null);
  const plantId = shopById(shopId).plantId;
  const scope = SHOPS.filter((s) => central || (s.plantId === plantId && me.shopIds.includes(s.id))).map((s) => s.id);
  const src = from === "enterprise" ? null : pathways[from];
  const srcItems = src ? viewItems(src.live ?? src.draft).map((i) => ({ code: i.training.code, name: i.training.name, req: i.req as Req })) : getLiveTrainings(shopId).filter((t) => t.source === "Enterprise").map((t) => ({ code: t.code, name: t.name, req: "Mandatory" as Req }));
  const [reqs, setReqs] = useState<Record<string, Req | "">>({});
  const rows = srcItems.map((r) => ({ ...r, req: (reqs[r.code] ?? r.req) as Req | "" }));
  const create = () => {
    const id = name.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || uid("cat");
    set("categories", (l) => [...l, { id, name: name.trim(), note: note.trim() || name.trim(), headcount: 0, color: CATEGORY_COLORS[l.length % CATEGORY_COLORS.length] }]);
    logActivity({ verb: "added", what: `employee category ${name.trim()}`, to: "/masters/categories" });
    if (!tpl) { toast(`${name.trim()} added. Build its pathway in Pathways.`); onClose(); return; }
    const keep = new Map(rows.filter((r) => r.req).map((r) => [r.code, r.req as Req]));
    const rep = scope.map((sid) => {
      const sc = scopeFor(shopById(sid), id);
      if (src) {
        const r = copyPathway(from, sc);
        usePathways.getState().edit(r.key, (d) => ({ ...d, items: d.items.filter((i) => keep.has(i.trainingId.split(":")[1])).map((i) => ({ ...i, req: keep.get(i.trainingId.split(":")[1])! })) }));
        return { shopId: sid, key: r.key, matched: r.matched, missing: r.missing };
      }
      const ent = getLiveTrainings(sid).filter((t) => keep.has(t.code));
      const items = autoSchedule(ent.map((t) => newItem(t, defaultLane(t))));
      const key = usePathways.getState().create({ scope: sc, items, journey: { ...blankJourney(), stages: blankJourney().stages.map((s) => ({ ...s, trainingIds: items.map((i) => i.trainingId) })) } });
      return { shopId: sid, key, matched: ent.length, missing: [...keep.keys()].filter((c) => !ent.some((t) => t.code === c)) };
    });
    setReport(rep);
  };
  return (
    <Dialog open onClose={onClose} width={700} icon={<Plus />} title={report ? "Category created" : "Add an employee category"} description={report ? undefined : "No approval for the category. Template copies land in each shop as drafts."}
      footer={report ? <Button variant="primary" onClick={() => { onClose(); navigate("/pathways"); }}>Open Pathways</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={create}>{tpl ? `Create and copy to ${scope.length} shops` : "Create"}</Button></>}>
      {report ? (
        <div className="flex flex-col gap-2">
          <p className="text-fg-2">Draft pathways were created. Each shop checks and sends theirs. Papers start as copies of another category's when opened.</p>
          {report.map((r) => (
            <div key={r.shopId} className="rounded-[16px] bg-subtle p-3">
              <div className="flex items-center gap-2"><span className="font-bold">{shopById(r.shopId).name}</span><span className="text-fg-3">{shopById(r.shopId).plantId}</span><Badge tone="ok" className="ml-auto">{r.matched} trainings</Badge>{r.missing.length > 0 && <Badge tone="warn">{r.missing.length} not in this shop</Badge>}</div>
              {r.missing.length > 0 && <p className="mt-1 text-[0.8em] text-fg-3">Missing: {r.missing.join(", ")}</p>}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <label><span className="mb-1.5 block text-[0.875em] font-bold text-fg-2">Name</span><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GET" /></label>
            <label><span className="mb-1.5 block text-[0.875em] font-bold text-fg-2">Description</span><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Graduate Engineer Trainee" /></label>
          </div>
          {plantCtl ? (
            <div className="rounded-[18px] bg-subtle p-3.5">
              <Checkbox checked={tpl} onChange={setTpl}><span className="font-bold">Copy a pathway template into {central ? "all shops" : "every shop in the plant"} ({scope.length})</span></Checkbox>
              {tpl && (
                <div className="mt-3 flex flex-col gap-3">
                  <label className="flex items-center gap-2"><span className="font-semibold text-fg-2">Start from</span><Select className="w-80" value={from} onChange={(e) => { setFrom(e.target.value); setReqs({}); }}><option value="enterprise">Enterprise trainings only</option>{own.map(([k, d]) => { const sc = (d.live ?? d.draft)!.scope; return <option key={k} value={k}>{cats.find((c) => c.id === sc.categoryId)?.name} pathway</option>; })}</Select></label>
                  <div className="max-h-[260px] overflow-y-auto rounded-[14px] bg-surface">
                    {rows.map((r) => (
                      <div key={r.code} className="flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-0">
                        <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
                        <Select aria-label={`Requirement for ${r.code}`} className="w-36" value={r.req} onChange={(e) => setReqs((x) => ({ ...x, [r.code]: e.target.value as Req | "" }))}><option value="">Leave out</option>{(["Mandatory", "Optional", "Conditional"] as Req[]).map((q) => <option key={q} value={q}>{REQ_LABEL[q]}</option>)}</Select>
                      </div>
                    ))}
                  </div>
                  <p className="text-[0.8em] text-fg-3">Trainings are matched in each shop by code, then by name. {src && "Rules and the journey are copied too."}</p>
                </div>
              )}
            </div>
          ) : <p className="text-fg-3">Only the central team or plant control can copy a template into many shops.</p>}
        </div>
      )}
    </Dialog>
  );
}

function Roles({ can }: { can: boolean }) {
  useRosterVersion();
  const shop = useShop();
  const roles = useMasters((s) => s.roles);
  const perms = useMasters((s) => s.perms);
  const toggle = (r: string, c: Cap) => useMasters.getState().setPerms((p) => ({ ...p, [r]: p[r]?.includes(c) ? p[r].filter((x) => x !== c) : [...(p[r] ?? []), c] }));
  const groups = [...new Set(CAPS.map((c) => c.group))];
  return (
    <>
      <div className="mb-3 flex items-center justify-between"><p className="text-fg-2">People shown for {shop.name}.</p>{can && <Button onClick={() => set("roles", (l) => [...l, { id: uid("role"), name: "New role", scope: "Shop" }])}><Plus /> Add role</Button>}</div>
      <Card className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-line"><th className={th} rowSpan={2}>Role</th><th className={th} rowSpan={2}>People</th>{groups.map((g) => <th key={g} colSpan={CAPS.filter((c) => c.group === g).length} className={cn(th, "border-l border-line text-center")}>{g}</th>)}</tr>
            <tr className="border-b border-line">{CAPS.map((c, i) => <th key={c.id} className={cn("px-2 py-2 text-center text-[0.875em] font-bold text-fg-3", (i === 0 || CAPS[i - 1].group !== c.group) && "border-l border-line")}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0 hover:bg-subtle">
                <td className="px-4 py-1.5">{can ? <Input aria-label="Role name" value={r.name} onChange={(e) => set("roles", (l) => l.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))} className="w-48" /> : <span className="font-semibold">{r.name}</span>}</td>
                <td className="min-w-[260px] px-4 py-1.5"><Holders roleId={r.id} shopId={shop.id} /></td>
                {CAPS.map((c, i) => <td key={c.id} className={cn("text-center", (i === 0 || CAPS[i - 1].group !== c.group) && "border-l border-line")}><span className="inline-flex"><Checkbox disabled={!can} checked={!!perms[r.id]?.includes(c.id)} onChange={() => toggle(r.id, c.id)} /></span></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

/** People holding a role in this shop. Plant control and central can change any role; a shop admin only shop roles (not shop admin). */
function Holders({ roleId, shopId }: { roleId: string; shopId: string }) {
  const R = useRoster.getState();
  const ok = canEditHolders(roleId, shopId);
  const have = peopleForRole(roleId, shopId);
  const others = DIRECTORY.filter((p) => !have.some((h) => h.id === p.id) && p.roleIds.length);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {have.map((p) => <span key={p.id} className="inline-flex h-7 items-center gap-1 rounded-full bg-subtle pr-1 pl-2.5 text-[0.875em] font-semibold">{p.name}{ok && <button type="button" aria-label={`Remove ${p.name}`} onClick={() => R.remove(p.id, roleId, shopId)} className="grid size-5 place-items-center rounded-full hover:bg-hover"><X className="size-3" /></button>}</span>)}
      {!have.length && <span className="text-fg-3">Nobody</span>}
      {ok && <Select aria-label="Add a person" className="h-7 w-32 text-[0.875em]" value="" onChange={(e) => e.target.value && R.add(e.target.value, roleId, shopId)}><option value="">+ Add</option>{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
    </div>
  );
}

function Outcomes() {
  const list = useMasters((s) => s.outcomes);
  return (
    <Card>
      <table className="w-full text-left">
        <thead><tr className="border-b border-line">{["Name", "Kind", "Valid for", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {list.map((o) => (
            <tr key={o.id} className="h-row border-b border-line last:border-0">
              <td className="px-4"><Input aria-label="Outcome name" value={o.name} onChange={(e) => set("outcomes", (l) => l.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))} /></td>
              <td className="px-4"><Select aria-label={`Kind of ${o.name}`} value={o.kind} onChange={(e) => set("outcomes", (l) => l.map((x) => (x.id === o.id ? { ...x, kind: e.target.value as Outcome["kind"] } : x)))}><option>Level</option><option>Badge</option><option>Certificate</option></Select></td>
              <td className="px-4"><Stepper value={o.validityMonths} min={0} max={60} suffix="mo" label="Validity" onChange={(validityMonths) => set("outcomes", (l) => l.map((x) => (x.id === o.id ? { ...x, validityMonths } : x)))} /> <span className="ml-1 text-fg-3">{o.validityMonths ? "" : "no expiry"}</span></td>
              <td className="px-4 text-right"><Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => set("outcomes", (l) => l.filter((x) => x.id !== o.id))}><Trash2 /></Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="p-3"><Button size="sm" onClick={() => set("outcomes", (l) => [...l, { id: uid("o"), name: "New badge", kind: "Badge", order: 20, validityMonths: 12 }])}><Plus /> Add</Button></div>
    </Card>
  );
}

function Triggers() {
  const list = useMasters((s) => s.triggers);
  return (
    <Card>
      <table className="w-full text-left">
        <thead><tr className="border-b border-line">{["Event", "Comes from", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id} className="h-row border-b border-line last:border-0">
              <td className="px-4"><Input aria-label="Trigger name" value={t.name} onChange={(e) => set("triggers", (l) => l.map((x) => (x.id === t.id ? { ...x, name: e.target.value } : x)))} /></td>
              <td className="px-4"><Select aria-label={`Source of ${t.name}`} value={t.source} onChange={(e) => set("triggers", (l) => l.map((x) => (x.id === t.id ? { ...x, source: e.target.value as TriggerSource } : x)))}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</Select></td>
              <td className="px-4 text-right"><Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => set("triggers", (l) => l.filter((x) => x.id !== t.id))}><Trash2 /></Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="p-3"><Button size="sm" onClick={() => set("triggers", (l) => [...l, { id: uid("tr"), name: "New trigger", source: "Manual" }])}><Plus /> Add</Button></div>
    </Card>
  );
}

function Stations() {
  const shop = useShop();
  const list = useMasters((s) => s.stations).filter((s) => s.group === shop.group);
  const [open, setOpen] = useState<string | null>(null);
  const editWis = (code: string, fn: (w: { text: string; kind: WisKind }[]) => { text: string; kind: WisKind }[], idx?: number) =>
    set("stations", (l) => l.map((s) => (s.code === code ? { ...s, wis: fn(s.wis), wisRev: s.changed?.length && s.wisRev ? s.wisRev : s.wisRev + 1, changed: [...new Set([...(s.changed ?? []), ...(idx !== undefined ? [idx] : [])])] } : s)));
  return (
    <>
      <p className="mb-3 text-fg-2">{shop.group} stations. Editing a WIS step raises the revision; OJT checklists made on an older revision show "WIS changed" in Papers.</p>
      <Card>
        {list.map((s) => (
          <div key={s.code} className="border-b border-line last:border-0">
            <button type="button" onClick={() => setOpen(open === s.code ? null : s.code)} className="flex h-row w-full items-center gap-3 px-4 text-left hover:bg-subtle">
              {open === s.code ? <ChevronDown className="size-4 text-fg-3" /> : <ChevronRight className="size-4 text-fg-3" />}
              <span className="num w-16">{s.code}</span><span className="flex-1 font-semibold">{s.name}</span><span className="text-fg-3">{s.line} · {s.area}</span><Badge tone="d">WIS Rev {s.wisRev}</Badge><span className="w-20 text-right text-fg-3">{s.wis.length} steps</span>
            </button>
            {open === s.code && (
              <div className="flex flex-col gap-2 bg-subtle px-4 py-3">
                {s.wis.map((w, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="num w-6 text-right text-fg-3">{i + 1}</span>
                    <Input aria-label="Work instruction" value={w.text} onChange={(e) => editWis(s.code, (l) => l.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)), i)} />
                    <Select aria-label="Instruction kind" className="w-28" value={w.kind} onChange={(e) => editWis(s.code, (l) => l.map((x, k) => (k === i ? { ...x, kind: e.target.value as WisKind } : x)), i)}>{KINDS.map((k) => <option key={k}>{k}</option>)}</Select>
                    {s.changed?.includes(i) && <Badge tone="d">Changed</Badge>}
                  </div>
                ))}
                <Button size="sm" className="w-fit" onClick={() => editWis(s.code, (l) => [...l, { text: "New step", kind: "normal" }], s.wis.length)}><Plus /> Add step</Button>
              </div>
            )}
          </div>
        ))}
      </Card>
    </>
  );
}
