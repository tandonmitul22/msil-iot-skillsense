/* Org slice: plants, shops, people who sign in, who holds which role where, and the signed-in session.
   The org arrays in data/org.ts are read synchronously all over the app, so the load replaces their contents in
   place. Store ids stay codes (shop "PA-AS1", role "sup"); idmap.ts keeps the uuids. */

import { ASSIGNMENTS, DIRECTORY, PEOPLE, PLANTS, SHOPS, STAFF, type Assignment, type Person, type Plant, type Shop } from "@/data/org";
import { plantId, useAuth } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { plantKeys, roleKeys, shopKeys } from "../idmap";
import { sendWrite } from "../remote";
import type * as S from "../schema";

const replace = <T,>(list: T[], next: T[]) => void list.splice(0, list.length, ...next);

export const toPlant = (p: S.Plant): Plant => ({ id: p.code, name: p.name, location: p.location ?? "" });
export const toShop = (s: S.Shop): Shop => ({
  id: s.code,
  plantId: plantKeys.fromApi(s.plant_id),
  group: s.group_name ?? "",
  name: s.name,
  vertical: s.vertical ?? "Production",
  short: s.short_name ?? s.code.slice(-2),
});

/** Training codes the Stations screens look for (Maru A / AR operator test, station OJT). The api build takes them
    from GET /me (set per plant on the developer admin page); local mode keeps the MSIL control numbers of the demo. */
export const stationCodes = { maru: __LOCAL_DATA__ ? "AS1-TE-022" : "", ojt: __LOCAL_DATA__ ? "TR-031" : "" };

/** Session fields the core store takes after the org load. */
export type OrgSession = { personId: string; shopId: string; ai: boolean };

/** Reads plants, shops, roles (for their codes), users and the roster; fills data/org.ts and the id maps. */
export async function loadOrg(): Promise<OrgSession> {
  const p = plantId();
  const me = useAuth.getState().me;
  const [plants, shops, roles, users, userRoles] = await Promise.all([
    readAll((q) => api.listPlants(q)),
    readAll((q) => api.listShops(p, q)),
    readAll((q) => api.listRoles(p, q)),
    readAll((q) => api.listUsers(p, q)),
    readAll((q) => api.listUserRoles(p, q)),
  ]);
  plants.forEach((x) => plantKeys.set(x.code, x.id));
  shops.forEach((x) => shopKeys.set(x.code, x.id));
  roles.forEach((x) => roleKeys.set(x.code, x.id));
  replace(PLANTS, plants.map(toPlant));
  replace(SHOPS, shops.map(toShop));

  // A plant or enterprise role (shop_id null) counts in every shop of the plant.
  const allShops = SHOPS.map((s) => s.id);
  const wide = new Set(roles.filter((x) => x.scope === "Plant" || x.scope === "Enterprise").map((x) => x.id)); // held in the first shop, counts in all
  const assignments: Assignment[] = userRoles.flatMap((r) =>
    (r.shop_id && !wide.has(r.role_id) ? [shopKeys.fromApi(r.shop_id)] : allShops).map((shopId) => ({ personId: r.user_id, roleId: roleKeys.fromApi(r.role_id), shopId })));
  rosterIds.clear();
  userRoles.forEach((r) => rosterIds.set(rosterKey(r.user_id, roleKeys.fromApi(r.role_id), r.shop_id ? shopKeys.fromApi(r.shop_id) : null), r.id));
  replace(ASSIGNMENTS, assignments);
  const people: Person[] = users.map((u) => {
    const own = assignments.filter((a) => a.personId === u.id);
    return { id: u.id, name: u.name, title: u.title ?? "", roleIds: [...new Set(own.map((a) => a.roleId))], shopIds: [...new Set(own.map((a) => a.shopId))] };
  });
  // The signed-in user may be a trainee (no user row in the list): add them so personById finds them.
  if (me && !people.some((x) => x.id === me.user.id)) {
    people.push({ id: me.user.id, name: me.user.name, title: me.user.title ?? "", roleIds: [...new Set(me.shops.flatMap((s) => s.role_codes))], shopIds: me.shops.map((s) => shopKeys.fromApi(s.shop_id)) });
  }
  replace(PEOPLE, people);
  replace(STAFF, []);
  replace(DIRECTORY, people);

  if (me?.station_codes) Object.assign(stationCodes, { maru: me.station_codes.maru_code, ojt: me.station_codes.ojt_code });
  const mine = me?.shops.map((s) => shopKeys.fromApi(s.shop_id)) ?? [];
  const pref = shopKeys.fromApiOpt(me?.preferences.current_shop_id);
  return {
    personId: me?.user.id ?? people[0]?.id ?? "",
    shopId: pref && mine.includes(pref) ? pref : mine[0] ?? SHOPS[0]?.id ?? "",
    ai: !!(me?.features.ai && me.preferences.ai_enabled),
  };
}

/* user_role ids, to remove one assignment (roster slice). Key: person|role|shop (shop "" for plant roles). */
const rosterIds = new Map<string, string>();
const rosterKey = (personId: string, roleId: string, shopId: string | null) => `${personId}|${roleId}|${shopId ?? ""}`;
export const userRoleId = (personId: string, roleId: string, shopId: string): string | undefined =>
  rosterIds.get(rosterKey(personId, roleId, shopId)) ?? rosterIds.get(rosterKey(personId, roleId, null));
export const keepUserRoleId = (r: S.UserRole): void =>
  void rosterIds.set(rosterKey(r.user_id, roleKeys.fromApi(r.role_id), r.shop_id ? shopKeys.fromApi(r.shop_id) : null), r.id);

/** Session writes: the shop picked in the top bar and the AI switch are personal preferences (PATCH /me). */
export const remoteSession = {
  setShop(shopId: string): void {
    sendWrite("Saving the shop", () => api.updateMe({ current_shop_id: shopKeys.toApi(shopId) }), { coalesce: "me.shop" });
  },
  setAi(on: boolean): void {
    sendWrite("Saving the AI switch", () => api.updateMe({ ai_enabled: on }), { coalesce: "me.ai" });
  },
};

/* Activity log (Setup home "Recent activity"): written by the server inside every logged write. */
export type ActivityRow = { id: string; at: string; by: string; verb: string; what: string; shopId: string; to?: string };
export async function loadActivity(): Promise<{ list: ActivityRow[] }> {
  const rows = await readAll((q) => api.listActivity(plantId(), q), 2);
  return {
    list: rows.map((a) => ({ id: a.id, at: a.at, by: a.by, verb: a.verb, what: a.what, shopId: shopKeys.fromApi(a.shop_id), to: a.link ?? undefined })),
  };
}
