import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import * as A from "@/api/admin";
import { errorText } from "@/api/client";
import { Badge, Button, Input, Label, Select, Switch } from "@/ui";
import { cn } from "@/lib/cn";
import { Confirm } from "@/ui/overlay";

/* Roles: left a chart of who reports to whom (a record only), right the selected role's switches.
   A screen switch shows the screen in the menu; the small switches are the actions on it. */

const SCOPES = [{ v: "Shop", l: "One shop" }, { v: "Plant", l: "Whole plant" }, { v: "Enterprise", l: "All plants" }];
const scopeLabel = (s: string) => SCOPES.find((x) => x.v === s)?.l ?? s;
const scr = (k: string) => `scr:${k}`;
const fn = (k: string) => `fn:${k}`;

type Draft = { name: string; scope: string; parent_id: string | null; switches: Set<string> };

export function RolesTab({ plantId }: { plantId: string }) {
  const [tree, setTree] = useState<A.RoleTree | null>(null);
  const [sel, setSel] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (keep?: string) => A.roleTree(plantId).then((t) => {
    setTree(t);
    const id = keep ?? (sel && sel !== "new" ? sel : t.roles[0]?.id ?? null);
    pick(t, id);
  }).catch((e) => setMsg({ ok: false, text: errorText(e) }));
  useEffect(() => { setSel(null); void load(); }, [plantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (t: A.RoleTree, id: string | null) => {
    const r = t.roles.find((x) => x.id === id);
    setSel(r ? r.id : null);
    setDraft(r ? { name: r.name, scope: r.scope, parent_id: r.parent_id, switches: new Set(r.switches) } : null);
  };
  const addUnder = (parent: string | null) => {
    const p = tree?.roles.find((r) => r.id === parent);
    setSel("new"); setMsg(null);
    setDraft({ name: "", scope: p?.scope === "Enterprise" ? "Plant" : "Shop", parent_id: parent, switches: new Set() });
  };

  // Rows of the chart: depth 0 = roles that report to nobody.
  const rows = useMemo(() => {
    if (!tree) return [];
    const ids = new Set(tree.roles.map((r) => r.id));
    const out: A.RoleNode[][] = [];
    let level = tree.roles.filter((r) => !r.parent_id || !ids.has(r.parent_id));
    const seen = new Set<string>();
    while (level.length) {
      level.forEach((r) => seen.add(r.id));
      out.push(level);
      const up = new Set(level.map((r) => r.id));
      level = tree.roles.filter((r) => r.parent_id && up.has(r.parent_id) && !seen.has(r.id));
    }
    return out;
  }, [tree]);

  const [asking, setAsking] = useState(false);
  if (!tree) return <p className="t-meta py-6 text-center">{msg?.text ?? "Loading"}</p>;
  const role = sel && sel !== "new" ? tree.roles.find((r) => r.id === sel) : undefined;
  const full = !!role?.full_access;
  const below = (id: string): Set<string> => { // a role can't report to itself or to a role under it
    const out = new Set([id]);
    let grew = true;
    while (grew) { grew = false; for (const r of tree.roles) if (r.parent_id && out.has(r.parent_id) && !out.has(r.id)) { out.add(r.id); grew = true; } }
    return out;
  };
  const blocked = role ? below(role.id) : new Set<string>();

  const toggle = (cap: string, on: boolean, also: string[] = []) => setDraft((d) => {
    if (!d) return d;
    const s = new Set(d.switches);
    for (const c of [cap, ...also]) { if (on) s.add(c); else s.delete(c); }
    return { ...d, switches: s };
  });
  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) { setMsg({ ok: false, text: "Give the role a name." }); return; }
    setBusy(true); setMsg(null);
    try {
      const meta = { name: draft.name.trim(), scope: draft.scope, parent_id: draft.parent_id };
      const r = sel === "new" ? await A.createRole(plantId, meta) : await A.updateRole(plantId, sel!, meta);
      if (!full) await A.setRoleSwitches(plantId, r.id, [...draft.switches]);
      await load(r.id);
      setMsg({ ok: true, text: "Saved" });
    } catch (e) { setMsg({ ok: false, text: errorText(e) }); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!role) return;
    setBusy(true); setMsg(null);
    try { await A.deleteRole(plantId, role.id); setSel(null); await load(""); } catch (e) { setMsg({ ok: false, text: errorText(e) }); } finally { setBusy(false); }
  };

  const others = tree.functions.filter((f) => !f.screen);
  return (
    <div className="flex flex-wrap items-start gap-4">
      <section className="card-b min-w-[320px] flex-1 p-5">
        <h2 className="font-display text-[1.6em]">Roles</h2>
        <p className="mb-4 text-fg-3">Who reports to whom</p>
        <div className="flex flex-col items-center">
          {rows.map((level, i) => (
            <div key={i} className="flex flex-col items-center">
              {i > 0 && <span className="h-4 w-0.5 bg-line" />}
              <div className="flex flex-wrap justify-center gap-2">
                {level.map((r) => (
                  <button key={r.id} type="button" onClick={() => { setMsg(null); pick(tree, r.id); }}
                    className={cn("min-w-[120px] rounded-[14px] border px-3 py-2 text-center", sel === r.id ? "border-primary bg-primary text-primary-fg" : "border-line bg-white hover:border-primary")}>
                    <span className="block font-semibold">{r.name}</span>
                    <span className={cn("block text-[0.8em]", sel === r.id ? "text-primary-fg" : "text-fg-3")}>{scopeLabel(r.scope)}</span>
                  </button>
                ))}
                {i === rows.length - 1 && null}
              </div>
            </div>
          ))}
          {rows.length === 0 && <p className="mb-3 text-fg-3">No roles yet. Add the first one.</p>}
          {rows.length > 0 && <span className="h-4 w-0.5 bg-line" />}
          <Button variant="secondary" onClick={() => addUnder(role?.id ?? null)}><Plus /> {role ? `Add role under ${role.name}` : "Add role"}</Button>
        </div>
      </section>

      {draft && (
        <section className="card-b min-w-[340px] flex-[1.3] p-5">
          <div className="mb-4 flex items-start gap-3">
            <div className="flex-1">
              <h2 className="font-display text-[1.6em]">{sel === "new" ? "New role" : role?.name}</h2>
              <p className="text-fg-3">{role ? `${role.people === 1 ? "1 person" : `${role.people} people`}` : "Not saved yet"}</p>
            </div>
            {full && <Badge tone="ok">Full access</Badge>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><Label>Name</Label><Input value={draft.name} disabled={full} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
            <div><Label>Reports to</Label>
              <Select value={draft.parent_id ?? ""} onChange={(e) => setDraft({ ...draft, parent_id: e.target.value || null })}>
                <option value="">Nobody</option>
                {tree.roles.filter((r) => !blocked.has(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select></div>
            <div><Label>Can see data of</Label>
              <Select value={draft.scope} disabled={full} onChange={(e) => setDraft({ ...draft, scope: e.target.value })}>
                {SCOPES.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
              </Select></div>
          </div>

          {!full && (
            <>
              <p className="mt-5 mb-2 text-[0.8em] font-bold tracking-wide text-fg-3 uppercase">Screens it can open</p>
              <div className="flex flex-col gap-2">
                {tree.screens.map((s) => {
                  const fns = tree.functions.filter((f) => f.screen === s.key);
                  const on = draft.switches.has(scr(s.key));
                  return (
                    <div key={s.key} className="rounded-[12px] border border-line bg-white px-3 py-2">
                      <div className="flex items-center justify-between font-bold">
                        <span className={on ? undefined : "text-fg-3"}>{s.label}</span>
                        <Switch checked={on} label={s.label} onChange={(v) => toggle(scr(s.key), v, v ? [] : fns.map((f) => fn(f.key)))} />
                      </div>
                      {on && fns.map((f) => (
                        <div key={f.key} className="flex items-center justify-between py-1 pl-4">
                          <span>{f.label}</span>
                          <Switch checked={draft.switches.has(fn(f.key))} label={f.label} onChange={(v) => toggle(fn(f.key), v)} />
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
              {others.length > 0 && (
                <>
                  <p className="mt-4 mb-2 text-[0.8em] font-bold tracking-wide text-fg-3 uppercase">Other actions</p>
                  <div className="rounded-[12px] border border-line bg-white px-3 py-2">
                    {others.map((f) => (
                      <div key={f.key} className="flex items-center justify-between py-1">
                        <span>{f.label}</span>
                        <Switch checked={draft.switches.has(fn(f.key))} label={f.label} onChange={(v) => toggle(fn(f.key), v)} />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          <div className="mt-5 flex items-center gap-2">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>Save</Button>
            {sel === "new" && <Button variant="ghost" onClick={() => pick(tree, tree.roles[0]?.id ?? null)}>Cancel</Button>}
            <span className="flex-1" />
            {role && !full && <Button variant="ghost" disabled={busy} onClick={() => setAsking(true)}><Trash2 /> Delete role</Button>}
              <Confirm open={asking} onClose={() => setAsking(false)} onConfirm={() => void remove()} danger confirm="Delete" title={`Delete the role ${role?.name ?? ""}?`} body="People must not hold it any more. This cannot be undone." />
          </div>
          {msg && <p role="status" className={cn("mt-3", msg.ok ? "text-ok-ink" : "text-bad-ink")}>{msg.text}</p>}
        </section>
      )}
    </div>
  );
}
