/* Masters slice: roles, categories, outcomes, trigger events, stations and role permissions (Masters screen).
   `useMasters.set(key, fn)` is a generic setter, so the store hands over the list before and after the change and
   this file sends one request per added, changed or removed row. */

import type { Cap, Category, Outcome, Role, Station, Trigger } from "@/data/org";
import { plantId } from "../auth";
import { readAll } from "../client";
import { listDiff } from "../diff";
import * as api from "../endpoints";
import { categoryKeys, outcomeKeys, roleKeys, stationKeys, triggerKeys } from "../idmap";
import { sendWrite } from "../remote";
import type * as S from "../schema";

type Lists = { roles: Role[]; categories: Category[]; outcomes: Outcome[]; triggers: Trigger[]; stations: Station[] };
type Loaded = Lists & { perms: Record<string, Cap[]> };

export const toRole = (r: S.Role): Role => ({ id: r.code, name: r.name, scope: r.scope });
export const toCategory = (c: S.Category): Category => ({ id: c.code, name: c.name, note: c.note ?? "", headcount: c.headcount ?? 0, color: c.color ?? "#2563eb" });
export const toOutcome = (o: S.Outcome): Outcome => ({ id: o.code, name: o.name, kind: o.kind, order: o.order ?? 0, validityMonths: o.validity_months ?? 0 });
export const toTrigger = (t: S.TriggerEvent): Trigger => ({ id: t.code, name: t.name, source: t.source });
const MARU = ["", "A", "A/AR"] as const;
export const toStation = (s: S.Station): Station => ({
  code: s.code,
  name: s.name,
  group: s.group_name ?? "",
  line: s.line ?? "",
  area: s.area ?? "",
  wisRev: s.wis_rev ?? 1,
  wis: [...(s.wis_steps ?? [])].sort((a, b) => a.seq - b.seq).map((w) => ({ text: w.text, kind: w.kind })),
  changed: s.changed_steps?.length ? s.changed_steps : undefined,
  maru: MARU.find((m) => m === s.maru),
  fourM: s.four_m ?? undefined,
});

export async function loadMasters(): Promise<Loaded> {
  const p = plantId();
  const [roles, categories, outcomes, triggers, stations] = await Promise.all([
    readAll((q) => api.listRoles(p, q)),
    readAll((q) => api.listCategories(p, q)),
    readAll((q) => api.listOutcomes(p, q)),
    readAll((q) => api.listTriggerEvents(p, q)),
    readAll((q) => api.listStations(p, q)),
  ]);
  roles.forEach((x) => roleKeys.set(x.code, x.id));
  categories.forEach((x) => categoryKeys.set(x.code, x.id));
  outcomes.forEach((x) => outcomeKeys.set(x.code, x.id));
  triggers.forEach((x) => triggerKeys.set(x.code, x.id));
  stations.forEach((x) => stationKeys.set(x.code, x.id));
  return {
    roles: roles.map(toRole),
    categories: categories.map(toCategory),
    outcomes: outcomes.map(toOutcome),
    triggers: triggers.map(toTrigger),
    stations: stations.filter((s) => !s.retired_at).map(toStation),
    perms: Object.fromEntries(roles.map((r) => [r.code, withSwitchCaps(r.caps) as typeof r.caps])),
  };
}

/* A role set up on the admin Roles screen holds switches ("scr:<screen>", "fn:<function>", mark "fn:_set").
   The screens still ask for the older caps, so give each switch the old cap it stands for. */
const OLD_CAPS: [string, string[]][] = [
  ["fn:trainings.", ["trainings"]],
  ["fn:trainings.edit", ["sections"]],
  ["fn:pathways.", ["pathway"]],
  ["fn:pathways.assign", ["scope"]],
  ["fn:workflows.", ["workflows"]],
  ["fn:masters.", ["masters"]],
  ["fn:stations.files", ["masters"]],
  ["fn:employees.", ["people"]],
  ["fn:papers.write", ["paper.classroom", "paper.ojt", "paper.l4", "paper.wis", "paper.refresher", "paper.msta"]],
];
export function withSwitchCaps(caps: string[]): string[] {
  if (!caps.includes("fn:_set")) return caps;
  const out = new Set<string>();
  const on = (c: string) => { const screen = c.split(".")[0].slice(3); return screen === "other" || caps.includes(`scr:${screen}`); };
  for (const c of caps) {
    out.add(c);
    if (!c.startsWith("fn:") || c === "fn:_set" || !on(c)) continue;
    for (const [prefix, old] of OLD_CAPS) if (prefix.endsWith(".") ? c.startsWith(prefix) : c === prefix) old.forEach((x) => out.add(x));
  }
  return [...out];
}

const reload = { reload: ["masters" as const] };
const keepId = (keys: typeof roleKeys) => (r: { code: string; id: string }) => keys.set(r.code, r.id);

/** One request per row the setter added, changed or removed. Station rows: only WIS step edits go straight to the
    server; adding, changing or retiring a station is a station change request (stations slice). */
function sendList<K extends keyof Lists>(key: K, before: Lists[K], after: Lists[K]): void {
  const p = plantId();
  switch (key) {
    case "roles":
      return; // roles are made and changed in the Admin portal (#/admin, Roles), not here
    case "categories": {
      const d = listDiff(before as Category[], after as Category[], (c) => c.id);
      d.added.forEach((c) => sendWrite("Adding the category", () => api.createCategory(p, { code: c.id, name: c.name, note: c.note }), { ...reload, onDone: keepId(categoryKeys) }));
      d.changed.forEach(({ after: c }) => sendWrite("Saving the category", () => api.updateCategory(p, categoryKeys.toApi(c.id), { name: c.name, note: c.note }), { ...reload, coalesce: `category:${c.id}` }));
      d.removed.forEach((c) => sendWrite("Deleting the category", () => api.deleteCategory(p, categoryKeys.toApi(c.id)), reload));
      return;
    }
    case "outcomes": {
      const d = listDiff(before as Outcome[], after as Outcome[], (o) => o.id);
      const body = (o: Outcome) => ({ name: o.name, kind: o.kind, order: o.order, validity_months: o.validityMonths });
      d.added.forEach((o) => sendWrite("Adding the outcome", () => api.createOutcome(p, { code: o.id, ...body(o) }), { ...reload, onDone: keepId(outcomeKeys) }));
      d.changed.forEach(({ after: o }) => sendWrite("Saving the outcome", () => api.updateOutcome(p, outcomeKeys.toApi(o.id), body(o)), { ...reload, coalesce: `outcome:${o.id}` }));
      d.removed.forEach((o) => sendWrite("Deleting the outcome", () => api.deleteOutcome(p, outcomeKeys.toApi(o.id)), reload));
      return;
    }
    case "triggers": {
      const d = listDiff(before as Trigger[], after as Trigger[], (t) => t.id);
      d.added.forEach((t) => sendWrite("Adding the trigger", () => api.createTriggerEvent(p, { code: t.id, name: t.name, source: t.source }), { ...reload, onDone: keepId(triggerKeys) }));
      d.changed.forEach(({ after: t }) => sendWrite("Saving the trigger", () => api.updateTriggerEvent(p, triggerKeys.toApi(t.id), { name: t.name, source: t.source }), { ...reload, coalesce: `trigger:${t.id}` }));
      d.removed.forEach((t) => sendWrite("Deleting the trigger", () => api.deleteTriggerEvent(p, triggerKeys.toApi(t.id)), reload));
      return;
    }
    case "stations": {
      const d = listDiff(before as Station[], after as Station[], (s) => s.code);
      d.changed
        .filter(({ before: a, after: b }) => JSON.stringify(a.wis) !== JSON.stringify(b.wis))
        .forEach(({ after: s }) =>
          sendWrite("Saving the WIS steps", () => api.setWisSteps(p, stationKeys.toApi(s.code), { steps: s.wis.map((w, i) => ({ seq: i + 1, text: w.text, kind: w.kind })), changed_steps: s.changed }), { coalesce: `wis:${s.code}`, ...reload }));
      // Added / retired / other station fields: applied by the server when an `area` request is approved.
      return;
    }
  }
}

export const remoteMasters = {
  set: sendList,
  /** The screen toggles one cap of one role per call: send every role whose caps changed. */
  setPerms(before: Record<string, Cap[]>, after: Record<string, Cap[]>): void {
    const p = plantId();
    for (const role of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[role] ?? []) === JSON.stringify(after[role] ?? [])) continue;
      sendWrite("Saving the permissions", () => api.setRolePermissions(p, roleKeys.toApi(role), { caps: after[role] ?? [] }), { coalesce: `perms:${role}`, ...reload });
    }
  },
};
