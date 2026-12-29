/* Pathway groups slice: a shop's own pathway categories, which pathway sits in which, and deleted pathways whose
   people wait for a new one (missing pathways). Placement comes with the pathway list (pathways slice). */

import type { MissingPathway, PathwayGroup } from "@/store/pathwayGroups";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId, apiIdOpt, categoryKeys, shopKeys } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { pathwayUuid, placements } from "./pathways";

// Theme colours of store/pathwayGroups.ts GROUP_COLORS, by position, for groups the server stores without one.
const COLORS = ["var(--primary)", "var(--lane-c)", "var(--lane-d)", "var(--accent)", "var(--ai)", "var(--ok)", "var(--lane-a)"];

const toMissing = (m: S.MissingPathway): MissingPathway => ({
  id: m.id,
  key: m.pathway_key ?? "",
  shopId: shopKeys.fromApi(m.shop_id),
  categoryId: categoryKeys.fromApi(m.category_id ?? ""),
  name: m.name,
  at: m.at ?? "",
  by: m.by ?? "",
  empIds: m.employee_ids,
  inTraining: m.in_training ?? 0,
});

type Loaded = { groups: Record<string, PathwayGroup[]>; placed: Record<string, string>; missing: MissingPathway[] };

export async function loadPathwayGroups(): Promise<Loaded> {
  const p = plantId();
  const [groups, missing] = await Promise.all([readAll((q) => api.listPathwayGroups(p, q)), readAll((q) => api.listMissingPathways(p, q))]);
  const byShop: Record<string, PathwayGroup[]> = {};
  for (const g of groups) {
    const list = (byShop[shopKeys.fromApi(g.shop_id)] ??= []);
    list.push({ id: g.id, name: g.name, color: g.color ?? COLORS[list.length % COLORS.length] });
  }
  return { groups: byShop, placed: Object.fromEntries(placements), missing: missing.filter((m) => m.employee_ids.length).map(toMissing) };
}

const reload = { reload: ["pathwayGroups" as SliceName] };

export const remotePathwayGroups = {
  addGroup(localId: string, shopId: string, name: string): void {
    sendWrite("Adding the category", () => api.createPathwayGroup(plantId(), { shop_id: shopKeys.toApi(shopId), name }), {
      ...reload,
      reloadOnDone: true,
      onDone: (res) => followId(localId, res.id),
    });
  },
  renameGroup(id: string, name: string): void {
    sendWrite("Renaming the category", () => api.renamePathwayGroup(plantId(), apiId("pathway group", id), { name }), { ...reload, coalesce: `pg:${id}` });
  },
  removeGroup(id: string): void {
    sendWrite("Removing the category", () => api.deletePathwayGroup(plantId(), apiId("pathway group", id)), { reload: ["pathwayGroups", "pathways"] });
  },
  place(key: string, groupId: string | undefined): void {
    sendWrite("Moving the pathway", () => api.placePathway(plantId(), pathwayUuid(key), { pathway_group_id: apiIdOpt("pathway group", groupId) }), { reload: ["pathways", "pathwayGroups"] });
  },
  /** The server sets the people's category and clears their placeholder. */
  assign(missingId: string, empIds: string[], categoryId: string): void {
    sendWrite("Giving people a pathway", () => api.assignPathway(plantId(), apiId("missing-pathway list", missingId), { employee_ids: empIds.map((e) => apiId("person", e)), category_id: categoryKeys.toApi(categoryId) }), {
      reload: ["pathwayGroups", "people"],
      reloadOnDone: true,
    });
  },
};
