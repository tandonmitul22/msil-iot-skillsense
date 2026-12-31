/* HR check (issues 31, 32): people the HR sync could not decide by itself. One pill that shows only when
   something waits; it opens one list, and each row has its own choice: the same person, add as new, or ignore. */

import { useCallback, useEffect, useState } from "react";
import { ShieldQuestion } from "lucide-react";
import { plantId } from "@/api/auth";
import { errorText } from "@/api/client";
import * as api from "@/api/endpoints";
import { categoryKeys, shopKeys } from "@/api/idmap";
import { isApi } from "@/api/mode";
import { reloadSoon } from "@/api/remote";
import type * as S from "@/api/schema";
import { SHOPS } from "@/data/org";
import { toast } from "@/store/core";
import { useMasters } from "@/store/masters";
import { usePeople } from "@/store/people";
import { Button, Select } from "@/ui";
import { Dialog } from "@/ui/overlay";

const KIND: Record<S.HrReview["kind"], string> = {
  status: "Unknown HR status",
  shop: "Unknown HR shop",
  category: "Unknown category",
  match: "Maybe a person with a temporary ID",
  id_change: "Employee ID clash",
};

/** The pill for the Employees list. Nothing shows when the list is empty or outside api mode. */
export function HrCheck() {
  const [list, setList] = useState<S.HrReview[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    if (!isApi()) return;
    api.listHrReviews(plantId(), { status: "open" }).then((r) => setList(r.data)).catch(() => setList([]));
  }, []);
  useEffect(load, [load]);
  if (!list.length) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-8 items-center gap-1.5 self-start rounded-full bg-warn px-3 text-[0.875em] font-semibold text-white">
        <ShieldQuestion className="size-4" /> HR check ({list.length})
      </button>
      {open && <HrCheckDialog list={list} onClose={() => setOpen(false)} onChanged={() => { load(); reloadSoon(["people"], 0); }} />}
    </>
  );
}

function HrCheckDialog({ list, onClose, onChanged }: { list: S.HrReview[]; onClose: () => void; onChanged: () => void }) {
  return (
    <Dialog open onClose={onClose} width={760} title="HR check" description="The HR sync was not sure about these people. Nothing changed for them yet."
      footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-3">
        {list.map((r) => <ReviewRow key={r.id} r={r} onDone={onChanged} />)}
      </div>
    </Dialog>
  );
}

function ReviewRow({ r, onDone }: { r: S.HrReview; onDone: () => void }) {
  const people = usePeople((s) => s.people);
  const cats = useMasters((s) => s.categories);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [shop, setShop] = useState(r.shop_id ? shopKeys.fromApi(r.shop_id) : "");
  const [cat, setCat] = useState("");
  const name = String(r.row.name ?? "");
  const candidates = r.candidate_ids.map((id) => people.find((p) => p.id === id)).filter((p) => !!p);
  const canAdd = r.kind === "shop" || r.kind === "category";
  const act = async (body: S.HrReviewResolve, done: string) => {
    setBusy(true); setErr("");
    try {
      await api.resolveHrReview(plantId(), r.id, body);
      toast(done, { tone: "ok" });
      onDone();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card-b flex flex-col gap-2 p-4">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[1.15em] font-bold">{name || r.emp_no}</h3>
        <span className="num text-fg-3">{r.emp_no}</span>
        <span className="ml-auto text-[0.875em] font-semibold text-warn">{KIND[r.kind]}</span>
      </div>
      <p className="text-fg-2">{r.reason}</p>
      {r.kind === "match" && candidates.map((p) => (
        <div key={p.id} className="flex items-center gap-2">
          <span className="flex-1">{p.name} <span className="num text-fg-3">{p.empId}</span></span>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void act({ action: "match", employee_id: p.id }, `${p.name} now has ID ${r.emp_no}`)}>Same person</Button>
        </div>
      ))}
      {canAdd && (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Shop" value={shop} onChange={(e) => setShop(e.target.value)}>
            <option value="">Shop</option>
            {SHOPS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Select aria-label="Employee category" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Category</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Button size="sm" variant="primary" disabled={busy || !shop || !cat}
            onClick={() => void act({ action: "new", shop_id: shopKeys.toApi(shop), category_id: categoryKeys.toApi(cat) }, `${name || r.emp_no} added`)}>Apply</Button>
        </div>
      )}
      <div className="flex items-center gap-2">
        {err && <span role="alert" className="flex-1 text-bad-ink">{err}</span>}
        <Button size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={() => void act({ action: "ignore" }, "Ignored")}>Ignore</Button>
      </div>
    </section>
  );
}
