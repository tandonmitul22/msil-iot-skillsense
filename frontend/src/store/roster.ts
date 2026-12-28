import { create } from "zustand";
import { ASSIGNMENTS, syncPerson, type RoleScope } from "@/data/org";
import { getMe, logActivity, toast } from "./core";
import { bumpRoster, roleName, useMasters } from "./masters";
import { isApi } from "@/api/mode";
import { useRemote } from "@/api/remote";
import { remoteRoster } from "@/api/slices/roster";

/* ---------- Roster: who holds which role in which shop ----------
   Plant control and the central team may change any role. A shop admin may add or remove people
   only for shop-level roles in their own shops, and never for the shop admin role itself. */

type State = { v: number; add: (personId: string, roleId: string, shopId: string) => void; remove: (personId: string, roleId: string, shopId: string) => void };
export const useRoster = create<State>((set) => ({
  v: 0,
  add: (personId, roleId, shopId) => {
    if (ASSIGNMENTS.some((a) => a.personId === personId && a.roleId === roleId && a.shopId === shopId)) return;
    ASSIGNMENTS.push({ personId, roleId, shopId });
    syncPerson(personId);
    set((s) => ({ v: s.v + 1 })); bumpRoster();
    logActivity({ verb: "added", what: `a person to ${roleName(roleId)}`, shopId, to: "/masters/roles" });
    if (isApi()) remoteRoster.add(personId, roleId, shopId);
  },
  remove: (personId, roleId, shopId) => {
    const i = ASSIGNMENTS.findIndex((a) => a.personId === personId && a.roleId === roleId && a.shopId === shopId);
    if (i < 0) return;
    ASSIGNMENTS.splice(i, 1);
    syncPerson(personId);
    set((s) => ({ v: s.v + 1 })); bumpRoster();
    logActivity({ verb: "removed", what: `a person from ${roleName(roleId)}`, shopId, to: "/masters/roles" });
    if (isApi()) remoteRoster.remove(personId, roleId, shopId);
  },
}));
// api mode: the org slice reload rewrites the roster lists; draw the screens that read them again.
if (isApi()) useRemote.subscribe((r, prev) => { if (r.slices.org?.at !== prev.slices.org?.at) { useRoster.setState((s) => ({ v: s.v + 1 })); bumpRoster(); } });
/** Re-render when the roster changes (people per role are read straight from the data). */
export const useRosterVersion = () => useRoster((s) => s.v);

const SHOP_SCOPES: RoleScope[] = ["Shop"];
/** Whether the signed-in person may add or remove people for this role in this shop. */
export const canEditHolders = (roleId: string, shopId: string) => {
  const me = getMe();
  if (me.roleIds.includes("central")) return true;
  if (me.roleIds.includes("pctl") && me.shopIds.includes(shopId)) return true;
  const role = useMasters.getState().roles.find((r) => r.id === roleId);
  const shopAdmin = ASSIGNMENTS.some((a) => a.personId === me.id && a.roleId === "sadmin" && a.shopId === shopId);
  return shopAdmin && !!role && SHOP_SCOPES.includes(role.scope) && roleId !== "sadmin";
};
export const blockedHolderEdit = () => toast("Only plant control or the central team can change this role", { tone: "info" });
