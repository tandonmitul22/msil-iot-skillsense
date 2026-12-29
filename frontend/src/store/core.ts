import { create } from "zustand";
import { PEOPLE, SHOPS, personById, type Person } from "@/data/org";
import { hoursAgo, now, uid } from "@/lib/util";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadActivity, loadOrg, remoteSession } from "@/api/slices/org";

/* ---------- Session: who is signed in, which shop, and the prototype AI switch ---------- */

type Session = {
  personId: string;
  shopId: string;
  ai: boolean;
  setPerson: (id: string) => void;
  setShop: (id: string) => void;
  setAi: (on: boolean) => void;
};
export const useSession = create<Session>((set) => ({
  // Local mode signs in as the demo shop admin; the api build starts empty and the org load sets both.
  personId: __LOCAL_DATA__ ? "anil" : "",
  shopId: __LOCAL_DATA__ ? "PA-AS1" : "",
  ai: true,
  setPerson: (id) =>
    set((s) => {
      const p = personById(id)!;
      return { personId: id, shopId: p.shopIds.includes(s.shopId) ? s.shopId : p.shopIds[0] };
    }),
  setShop: (id) => { set({ shopId: id }); if (isApi()) remoteSession.setShop(id); },
  setAi: (ai) => { set({ ai }); if (isApi()) remoteSession.setAi(ai); },
}));
export const useMe = (): Person => personById(useSession((s) => s.personId))!;
// The hook is called once, outside find(): inside it, the number of hook calls changed with the shop's place in the list.
export const useShop = () => { const id = useSession((x) => x.shopId); return SHOPS.find((s) => s.id === id)!; };
export const useMyShops = () => {
  const me = useMe();
  return SHOPS.filter((s) => me.shopIds.includes(s.id));
};
/** Prototype switch: AI features on or off. The first release ships without AI. */
export const useAi = () => useSession((s) => s.ai);
export const getMe = () => personById(useSession.getState().personId)!;
export const getShopId = () => useSession.getState().shopId;

/* ---------- Toasts ---------- */

export type Toast = { id: string; text: string; tone?: "ok" | "bad" | "info"; action?: { label: string; run: () => void } };
type Toasts = { list: Toast[]; push: (t: Omit<Toast, "id">) => void; dismiss: (id: string) => void };
export const useToasts = create<Toasts>((set, get) => ({
  list: [],
  push: (t) => {
    const id = uid("toast");
    set((s) => ({ list: [...s.list.slice(-3), { ...t, id }] }));
    setTimeout(() => get().dismiss(id), 4200);
  },
  dismiss: (id) => set((s) => ({ list: s.list.filter((x) => x.id !== id) })),
}));
export const toast = (text: string, opts: Omit<Toast, "id" | "text"> = {}) => useToasts.getState().push({ text, ...opts });

/* ---------- Activity log (Setup home "Recent activity") ---------- */

export type Activity = { id: string; at: string; by: string; verb: string; what: string; shopId: string; to?: string };
type ActivityState = { list: Activity[]; log: (a: Omit<Activity, "id" | "at" | "by" | "shopId"> & { by?: string; shopId?: string }) => void };
export const useActivity = create<ActivityState>((set) => ({
  list: !__LOCAL_DATA__ ? [] : [
    { id: "a1", at: hoursAgo(2), by: "Sanjay Kumar", verb: "approved", what: "Line Walk Orientation v1", shopId: "PA-AS1", to: "/trainings" },
    { id: "a2", at: hoursAgo(5), by: "Sanjay Kumar", verb: "returned", what: "5S Workplace Basics (Edit)", shopId: "PA-AS1", to: "/trainings" },
    { id: "a3", at: hoursAgo(26), by: "Anil Kumar", verb: "moved", what: "Driving Skill to Day 2 in the FTE pathway", shopId: "PA-AS1", to: "/pathways" },
    { id: "a4", at: hoursAgo(74), by: "Corporate L&D", verb: "updated", what: "Basic Safety (enterprise)", shopId: "PA-AS1", to: "/trainings" },
    { id: "a5", at: hoursAgo(30), by: "Imran Khan", verb: "published", what: "Weld Shop 1 OJT", shopId: "PA-WE1", to: "/trainings" },
  ],
  log: (a) => set((s) => ({ list: [{ id: uid("act"), at: now(), by: a.by ?? getMe().name, shopId: a.shopId ?? getShopId(), ...a }, ...s.list] })),
}));
export const logActivity = (a: Parameters<ActivityState["log"]>[0]) => useActivity.getState().log(a);

/* api mode: the org slice fills the org lists and the session; the server writes the activity log inside each write
   (the local log line stays until the next reload replaces it). */
if (isApi()) {
  registerSlice("org", async () => useSession.setState(await loadOrg()));
  registerSlice("activity", async () => useActivity.setState(await loadActivity()));
}

export { PEOPLE };
