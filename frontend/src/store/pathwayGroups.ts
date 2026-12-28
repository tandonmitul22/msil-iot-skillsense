import { create } from "zustand";
import { uid } from "@/lib/util";
import { getMe, logActivity, toast } from "./core";
import { usePathways } from "./pathways";
import { usePeople } from "./people";

/* ---------- Pathway categories and deleted pathways ----------
   A shop sorts its pathways into categories it defines itself (e.g. "Production", "Supervisory").
   When a pathway is deleted, its people get a placeholder ("Temporary pathway") and the central team is told
   to give them a pathway again: an existing one or a new one, the same for all or one per person. */

export type PathwayGroup = { id: string; name: string; color: string };
/** Colours come from the app theme, in this order. */
export const GROUP_COLORS = ["var(--primary)", "var(--lane-c)", "var(--lane-d)", "var(--accent)", "var(--ai)", "var(--ok)", "var(--lane-a)"];
export type MissingPathway = { id: string; key: string; shopId: string; categoryId: string; name: string; at: string; by: string; empIds: string[]; inTraining: number };

type State = {
  groups: Record<string, PathwayGroup[]>;
  /** pathway key -> group id */
  placed: Record<string, string>;
  missing: MissingPathway[];
  addGroup: (shopId: string, name: string) => string;
  renameGroup: (shopId: string, id: string, name: string) => void;
  removeGroup: (shopId: string, id: string) => void;
  place: (key: string, groupId: string | undefined) => void;
  /** Records a deleted pathway and puts its people on the placeholder. */
  deleted: (m: Omit<MissingPathway, "id" | "at" | "by">) => void;
  /** Gives people a pathway again: they take the target pathway's employee category. */
  assign: (missingId: string, empIds: string[], categoryId: string) => void;
};

const SEED_GROUPS: Record<string, PathwayGroup[]> = {
  "PA-AS1": [{ id: "pg-prod", name: "Production", color: GROUP_COLORS[0] }, { id: "pg-sup", name: "Supervisory", color: GROUP_COLORS[1] }],
};
const SEED_PLACED = (keys: { key: string; categoryId: string; shopId: string }[]) =>
  Object.fromEntries(keys.filter((k) => k.shopId === "PA-AS1").map((k) => [k.key, k.categoryId === "SUP" || k.categoryId === "GET" ? "pg-sup" : "pg-prod"]));

export const usePathwayGroups = create<State>((set, get) => ({
  groups: SEED_GROUPS,
  placed: {},
  missing: [],
  addGroup: (shopId, name) => {
    const list = get().groups[shopId] ?? [];
    const id = uid("pg");
    set((s) => ({ groups: { ...s.groups, [shopId]: [...list, { id, name, color: GROUP_COLORS[list.length % GROUP_COLORS.length] }] } }));
    return id;
  },
  renameGroup: (shopId, id, name) => set((s) => ({ groups: { ...s.groups, [shopId]: (s.groups[shopId] ?? []).map((g) => (g.id === id ? { ...g, name } : g)) } })),
  removeGroup: (shopId, id) => set((s) => ({ groups: { ...s.groups, [shopId]: (s.groups[shopId] ?? []).filter((g) => g.id !== id) }, placed: Object.fromEntries(Object.entries(s.placed).filter(([, g]) => g !== id)) })),
  place: (key, groupId) => set((s) => { const p = { ...s.placed }; if (groupId) p[key] = groupId; else delete p[key]; return { placed: p }; }),
  deleted: (m) => {
    const at = new Date().toISOString();
    const rec: MissingPathway = { ...m, id: uid("miss"), at, by: getMe().name };
    m.empIds.forEach((id) => usePeople.getState().update(id, { pathwayHold: { from: m.name, at } }));
    set((s) => ({ missing: [rec, ...s.missing], placed: Object.fromEntries(Object.entries(s.placed).filter(([k]) => k !== m.key)) }));
    logActivity({ verb: "deleted", what: `${m.name}; ${m.empIds.length} people need a pathway`, to: `/pathways/assign?m=${rec.id}`, shopId: m.shopId });
  },
  assign: (missingId, empIds, categoryId) => {
    empIds.forEach((id) => usePeople.getState().update(id, { categoryId, pathwayHold: undefined }));
    set((s) => ({ missing: s.missing.map((m) => (m.id === missingId ? { ...m, empIds: m.empIds.filter((x) => !empIds.includes(x)) } : m)) }));
    toast(`${empIds.length} ${empIds.length === 1 ? "person" : "people"} given a pathway`, { tone: "ok" });
  },
}));
// Seed: Assembly Shop 1's pathways sit in its two categories; other shops have none yet, so they are asked to define them.
usePathwayGroups.setState({ placed: SEED_PLACED(Object.entries(usePathways.getState().docs).map(([key, d]) => { const sc = (d.live ?? d.draft)!.scope; return { key, categoryId: sc.categoryId, shopId: sc.shopId }; })) });
