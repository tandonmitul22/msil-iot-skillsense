import { useMemo } from "react";
import { create } from "zustand";
import { ASSIGNMENTS, CATEGORIES, OUTCOMES, PERMISSIONS, ROLES, STATIONS, TRIGGERS, type Cap, type Category, type Outcome, type Role, type Shop, type Station, type Trigger } from "@/data/org";
import { useMe, useSession, getMe } from "./core";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadMasters, remoteMasters } from "@/api/slices/masters";

/* Editable master lists and permissions. Changes apply immediately (no approval) and are logged. */

export type MasterKey = "roles" | "categories" | "outcomes" | "triggers" | "stations";
type Lists = { roles: Role[]; categories: Category[]; outcomes: Outcome[]; triggers: Trigger[]; stations: Station[] };
type MastersState = Lists & {
  perms: Record<string, Cap[]>;
  set: <K extends MasterKey>(key: K, fn: (list: Lists[K]) => Lists[K]) => void;
  setPerms: (fn: (p: Record<string, Cap[]>) => Record<string, Cap[]>) => void;
};

export const useMasters = create<MastersState>((set) => ({
  roles: ROLES,
  categories: CATEGORIES,
  outcomes: OUTCOMES,
  triggers: TRIGGERS,
  stations: STATIONS,
  perms: PERMISSIONS,
  set: (key, fn) => {
    const before = useMasters.getState()[key];
    set((s) => ({ [key]: fn(s[key]) }) as Partial<MastersState>);
    if (isApi()) remoteMasters.set(key, before, useMasters.getState()[key]);
  },
  setPerms: (fn) => {
    const before = useMasters.getState().perms;
    set((s) => ({ perms: fn(s.perms) }));
    if (isApi()) remoteMasters.setPerms(before, useMasters.getState().perms);
  },
}));
if (isApi()) registerSlice("masters", async () => useMasters.setState(await loadMasters()));

const m = () => useMasters.getState();
export const roleName = (id?: string) => m().roles.find((r) => r.id === id)?.name ?? "Not set";
export const categoryById = (id: string) => m().categories.find((c) => c.id === id);
export const outcomeById = (id?: string) => m().outcomes.find((o) => o.id === id);
export const triggerById = (id?: string) => m().triggers.find((t) => t.id === id);
export const stationByCode = (code: string) => m().stations.find((s) => s.code === code);
export const stationsForShop = (s: Shop) => m().stations.filter((x) => x.group === s.group);
/** Hook form of stationsForShop that re-renders when stations change. */
export const useShopStations = (s: Shop) => useMasters((x) => x.stations).filter((x) => x.group === s.group);

/** Whether the signed-in person may do `cap` in the current shop. */
export const useCan = (cap: Cap) => {
  const me = useMe();
  const shopId = useSession((s) => s.shopId);
  const perms = useMasters((s) => s.perms);
  useRosterTick();
  return rolesIn(me.id, shopId).some((r) => perms[r]?.includes(cap));
};
/** Everything the signed-in person may do in the current shop (same rule as useCan). */
export const useMyCaps = () => {
  const me = useMe();
  const shopId = useSession((s) => s.shopId);
  const perms = useMasters((s) => s.perms);
  const v = useRosterTick();
  return useMemo(() => { void v; return new Set(rolesIn(me.id, shopId).flatMap((r) => perms[r] ?? [])); }, [me.id, shopId, perms, v]);
};
export const can = (cap: Cap) => {
  const me = getMe();
  return rolesIn(me.id, useSession.getState().shopId).some((r) => m().perms[r]?.includes(cap));
};
/** The roles a person holds in ONE shop (a shop admin in Shop 1 is not one in Shop 2). Central team holds its role everywhere. */
export const rolesIn = (personId: string, shopId: string) =>
  [...new Set(ASSIGNMENTS.filter((a) => a.personId === personId && (a.shopId === shopId || a.roleId === "central")).map((a) => a.roleId))];
/** Re-render when people are added to or removed from roles. */
const rosterTick = create<{ v: number }>(() => ({ v: 0 }));
export const bumpRoster = () => rosterTick.setState((s) => ({ v: s.v + 1 }));
const useRosterTick = () => rosterTick((s) => s.v);
/** Roles that hold a capability (e.g. who owns L4 papers). */
export const holders = (cap: Cap) => m().roles.filter((r) => m().perms[r.id]?.includes(cap) && r.id !== "central");
