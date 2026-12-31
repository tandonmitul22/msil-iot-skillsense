import { useState } from "react";
import { Copy, Plus, Route, Search, TriangleAlert } from "lucide-react";
import { CATEGORY_COLORS, shopById, shopLabel } from "@/data/org";
import { navigate } from "@/lib/router";
import { toast, useMyShops } from "@/store/core";
import { useMasters } from "@/store/masters";
import { usePathwayGroups } from "@/store/pathwayGroups";
import { blankJourney, copyPathway, copyPreview, pathwayKey, scopeFor, usePathways } from "@/store/pathways";
import { Button, Input, Select } from "@/ui";
import { CatBadge, Tile } from "@/ui/b";
import { Dialog } from "@/ui/overlay";
import { Field } from "../shared/bits";

const NAME_KEY = "skillsense.newPathwayName";
/** A shop has one pathway per employee category. Pick the category (and shop, when copying) and what to start from. */
export function NewPathway({ shopId, onClose, preset, onCreated }: { shopId: string; onClose: () => void; preset?: { categoryId?: string; from?: string; groupId?: string }; onCreated?: (key: string) => void }) {
  const cats = useMasters((s) => s.categories);
  const myShops = useMyShops();
  const docs = usePathways((s) => s.docs);
  const [target, setTarget] = useState(shopId);
  // A new pathway is always for a new employee category (categories are no longer kept in Masters).
  // The typed name is kept while the person picks a template on Browse pathways and comes back.
  const [name, setName] = useState(() => (preset?.from ? sessionStorage.getItem(NAME_KEY) ?? "" : ""));
  const from = preset?.from ?? "";
  const [mode, setMode] = useState<"blank" | "copy">(preset?.from ? "copy" : "blank");
  const clash = cats.some((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  // Added from a category on the Pathways page: the new pathway goes in that category.
  const placeIn = (k: string) => { if (preset?.groupId) usePathwayGroups.getState().place(k, preset.groupId); onCreated?.(k); };
  const create = () => {
    const n = name.trim();
    // The id must be new too: "get" must not land on the existing GET (Graduate Engineer Trainee) category.
    const base = n.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "CAT";
    let id = base;
    for (let k = 2; cats.some((c) => c.id === id) || usePathways.getState().docs[pathwayKey(scopeFor(shopById(target), id))]; k++) id = `${base}${k}`;
    useMasters.getState().set("categories", (l) => [...l, { id, name: n, note: n, headcount: 0, color: CATEGORY_COLORS[l.length % CATEGORY_COLORS.length] }]);
    const scope = scopeFor(shopById(target), id);
    if (mode === "copy" && from) {
      const r = copyPathway(from, scope);
      toast(`Copied ${r.matched} trainings${r.missing.length ? ` · not in this shop: ${r.missing.join(", ")}` : ""}`, { tone: r.missing.length ? "info" : "ok" });
      placeIn(r.key); navigate(`/pathways/${encodeURIComponent(r.key)}?step=2&made=1`);
    } else {
      // From scratch: no stages and no trainings yet; the first page asks for the stages.
      const k = usePathways.getState().create({ scope, items: [], journey: { ...blankJourney(), stages: [] } });
      placeIn(k); navigate(`/pathways/${encodeURIComponent(k)}?step=2&made=1`);
    }
    onClose();
  };
  const catName = (cid: string) => cats.find((c) => c.id === cid)?.name ?? cid;
  return (
    <Dialog open onClose={onClose} width={720} icon={<Route />} title={preset?.from ? "Copy pathway" : "New pathway"}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" size="lg" disabled={!name.trim() || clash || (mode === "copy" && !from)} onClick={create}>Create</Button></>}>
      <div className="flex flex-col gap-5">
        <Field label="Employee category" error={clash ? "This category already exists" : null}>
          <Input autoFocus aria-label="Employee category name" placeholder="e.g. GET, Apprentice, Contract Worker" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {myShops.length > 1 && (
          <Field label="Shop"><Select value={target} onChange={(e) => setTarget(e.target.value)}>{myShops.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.plantId}</option>)}</Select></Field>
        )}
        <Field label="Start from">
          <div className="grid grid-cols-2 gap-2">
            <Tile on={mode === "blank"} onClick={() => setMode("blank")} icon={<Plus />} label="Blank" note="Define stages, then add trainings" />
            <Tile on={mode === "copy"} onClick={() => setMode("copy")} icon={<Copy />} label="Copy a pathway" note="Order, days and journey" />
          </div>
          {mode === "copy" && (() => {
            // The template is picked on the Browse pathways screen; it comes back here with "Use as template".
            const src = from ? (docs[from]?.live ?? docs[from]?.draft) : null;
            const c = src ? cats.find((x) => x.id === src.scope.categoryId) : undefined;
            const browse = () => { sessionStorage.setItem(NAME_KEY, name); onClose(); navigate("/pathways/browse"); };
            return (
              <div className="mt-2 flex items-center gap-2.5 rounded-[16px] bg-subtle p-2.5">
                {src ? <>
                  {c && <CatBadge name={c.name} color={c.color} size={32} />}
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{catName(src.scope.categoryId)} pathway</span><span className="t-meta block truncate">{src.scope.shopId === shopId ? "This shop" : shopLabel(shopById(src.scope.shopId))}</span></span>
                  <Button size="sm" onClick={browse}><Search /> Change</Button>
                </> : <>
                  <span className="flex-1 font-semibold text-fg-2">No template picked</span>
                  <Button size="sm" variant="primary" onClick={browse}><Search /> Browse pathways</Button>
                </>}
              </div>
            );
          })()}
          {mode === "copy" && from && (() => { const pv = copyPreview(from, target); return (
            <div className="mt-2 flex flex-col gap-1.5 rounded-[14px] bg-subtle p-3">
              <span className="font-semibold text-ok">{pv.found.length} trainings will copy</span>
              {pv.missing.length > 0 && <span className="flex flex-col gap-1 rounded-[10px] bg-warn-soft p-2 text-warn-ink"><b className="flex items-center gap-1.5"><TriangleAlert className="size-4" />{pv.missing.length} not in this shop, left out:</b>{pv.missing.join(", ")}</span>}
            </div>
          ); })()}
        </Field>
      </div>
    </Dialog>
  );
}

