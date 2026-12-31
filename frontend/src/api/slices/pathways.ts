/* Pathways slice: pathway documents (scope, items, journey). The store key is the pathway key built from the scope
   (same formula as pathwayKey in store/pathways.ts); pathwayKeys holds the uuid.
   Every editor field of a stage and an item is on the wire since W2-8. The server stores attempts as {max: n};
   on-fail and escalate-to are stage fields of their own. A stage's batch workflow is the workflow uuid. */

import { PLANTS, SHOPS } from "@/data/org";
import type { Journey, PathwayDoc, PathwayItem, Scope, Stage } from "@/store/pathways";
import type { Versioned } from "@/store/versioned";
import { plantId } from "../auth";
import { readAll, rememberEtag } from "../client";
import * as api from "../endpoints";
import { categoryKeys, paperKeys, pathwayKeys, realId, shopKeys, trainingKeys } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { ifMatch, toVersioned, versionOfSnapshot } from "./docs";
import { workflowKeys } from "./workflows";

/** Workflow store id (key or uuid) <-> wire uuid. */
const wfIn = (id: string | null | undefined): string | undefined => (id ? workflowKeys.fromApi(id) : undefined);
const wfOut = (id: string | undefined): string | null => (id ? workflowKeys.toApi(realId(id)) : null);

/** Same as pathwayKey() in store/pathways.ts (kept here: a value import from the store would be an import cycle). */
export const keyOfScope = (s: Scope): string => {
  const shop = SHOPS.find((x) => x.id === s.shopId);
  const location = PLANTS.find((p) => p.id === shop?.plantId)?.location ?? "";
  return [s.categoryId, s.vertical, location, s.plantId, s.shopGroup, s.shopId, s.area, s.uniqueGroup].join("|");
};
export const pathwayUuid = (key: string): string => pathwayKeys.toApi(realId(key));
const path = (key: string) => `/plants/${plantId()}/pathways/${pathwayUuid(key)}`;

/* ---------- wire to store ---------- */

const toScope = (s: S.PathwayScope): Scope => {
  const shop = SHOPS.find((x) => x.id === shopKeys.fromApi(s.shop_id));
  return {
    categoryId: categoryKeys.fromApi(s.category_id),
    vertical: (s.vertical as Scope["vertical"]) ?? shop?.vertical ?? "Production",
    plantId: shop?.plantId ?? "",
    shopGroup: s.shop_group ?? shop?.group ?? "",
    shopId: shopKeys.fromApi(s.shop_id),
    area: s.area ?? "Functional",
    uniqueGroup: s.unique_group ?? "Group 1",
    uniqueName: s.unique_name ?? "",
  };
};
const toItem = (i: S.PathwayItem): PathwayItem => ({
  trainingId: trainingKeys.fromApi(i.training_id),
  lane: i.lane,
  req: i.req,
  condition: i.condition ?? undefined,
  weightage: i.weightage ?? undefined,
  durationUnit: i.duration_unit ?? "Hours",
  days: i.duration ?? 1,
  startDay: i.start_day ?? 1,
  order: i.order ?? 0,
  assignees: i.assignees ?? undefined,
});
// Older rows (W2-6) sent {count, on_fail, escalate_to}; the server answers {max}.
type Attempts = { max?: number; count?: number; on_fail?: Stage["onFail"]; escalate_to?: string };
const toStage = (s: S.PathwayStage): Stage => {
  const a = (s.attempts ?? {}) as Attempts;
  // role_code on the wire; rows saved before 30 Dec have the store's roleId.
  const evaluators: Stage["evaluators"] = (s.evaluators ?? []).map((x) => ({ id: String(x.id ?? ""), roleId: String(x.role_code ?? x.roleId ?? ""), mode: x.mode as Stage["evaluators"][number]["mode"] }));
  return {
    id: s.stage_key,
    name: s.name,
    type: s.type,
    conductedBy: s.conducted_by ?? "",
    decidedBy: s.decided_by ?? undefined,
    paperBy: s.paper_by ?? undefined,
    sections: (s.sections ?? []).map((x) => ({ id: String(x.id ?? ""), name: String(x.name ?? ""), roleId: String(x.role_code ?? x.roleId ?? "") })),
    evaluators: evaluators.length || !s.eval_mode || !s.conducted_by ? evaluators : [{ id: `ev-${s.stage_key}`, roleId: s.conducted_by, mode: s.eval_mode }],
    trainingIds: (s.training_ids ?? []).map((x) => trainingKeys.fromApi(x)),
    minDays: s.min_days ?? 0,
    attempts: a.max ?? a.count ?? 3,
    onFail: s.on_fail ?? a.on_fail ?? "Retest",
    escalateTo: s.escalate_to ?? a.escalate_to ?? undefined,
    decisions: s.decisions ?? [],
    needsPrevious: s.needs_previous ?? true,
    inOrder: s.in_order || undefined,
    retriggers: s.retriggers ?? [],
    onRefresherFail: s.on_refresher_fail ?? "No change",
    batchWorkflow: wfIn(s.batch_workflow_id),
  };
};
export const toPathway = (c: S.PathwayContent): PathwayDoc => ({
  scope: toScope(c.scope),
  items: c.items.map(toItem),
  journey: {
    startTrigger: c.journey.start_trigger ?? "",
    stationType: c.journey.station_type ?? undefined,
    resultsWorkflow: wfIn(c.journey.results_workflow_id),
    stages: c.journey.stages.map(toStage),
  },
});

/* Read with the pathway list, used by the groups, delete and gates slices: group placement and open delete request
   per pathway key, and which pathway (uuid) each stage key belongs to. */
export const placements = new Map<string, string>();
export const deleteRequests = new Map<string, string>();
export const stagePathway = new Map<string, string>();

export const toPathwayDoc = (d: S.PathwayDocument): [string, Versioned<PathwayDoc>] => {
  const v = toVersioned(d, toPathway);
  const key = keyOfScope((v.draft ?? v.live)!.scope);
  pathwayKeys.set(key, d.id);
  if (d.pathway_group_id) placements.set(key, d.pathway_group_id); else placements.delete(key);
  if (d.delete_request_id) deleteRequests.set(key, d.delete_request_id); else deleteRequests.delete(key);
  [v.live, v.draft].forEach((x) => x?.journey.stages.forEach((s) => stagePathway.set(s.id, d.id)));
  rememberEtag(`/plants/${d.plant_id}/pathways/${d.id}`, d.meta.etag);
  return [key, v];
};

export async function loadPathways(): Promise<{ docs: Record<string, Versioned<PathwayDoc>> }> {
  const docs = await readAll((q) => api.listPathways(plantId(), q));
  return { docs: Object.fromEntries(docs.filter((d) => d.live || d.draft).map(toPathwayDoc)) };
}

/* ---------- store to wire ---------- */

const scopeBody = (s: Scope): S.PathwayScope => ({
  shop_id: shopKeys.toApi(s.shopId),
  category_id: categoryKeys.toApi(s.categoryId),
  vertical: s.vertical,
  shop_group: s.shopGroup,
  area: s.area,
  unique_group: s.uniqueGroup,
  unique_name: s.uniqueName,
});
const itemBody = (i: PathwayItem): S.PathwayItem => ({
  training_id: trainingKeys.toApi(realId(i.trainingId)),
  lane: i.lane,
  req: i.req,
  condition: i.condition ?? null,
  weightage: i.weightage ?? null,
  duration_unit: i.durationUnit,
  duration: i.days,
  start_day: i.startDay,
  order: i.order,
  assignees: i.assignees ?? null,
});
const stageBody = (s: Stage): S.PathwayStage => ({
  stage_key: s.id,
  name: s.name,
  type: s.type,
  conducted_by: s.conductedBy || undefined,
  decided_by: s.decidedBy ?? null,
  training_ids: s.trainingIds.map((x) => trainingKeys.toApi(realId(x))),
  needs_previous: s.needsPrevious,
  eval_mode: s.evaluators[0]?.mode,
  attempts: { max: s.attempts } satisfies Attempts,
  paper_by: s.paperBy ?? null,
  sections: s.sections.map((x) => ({ id: x.id, name: x.name, role_code: x.roleId })),
  evaluators: s.evaluators.map((x) => ({ id: x.id, role_code: x.roleId, mode: x.mode })),
  min_days: s.minDays,
  on_fail: s.onFail,
  escalate_to: s.escalateTo ?? null,
  decisions: s.decisions,
  in_order: !!s.inOrder,
  retriggers: s.retriggers,
  on_refresher_fail: s.onRefresherFail,
  batch_workflow_id: wfOut(s.batchWorkflow),
});
const journeyBody = (j: Journey): S.PathwayContent["journey"] => ({
  start_trigger: j.startTrigger || undefined,
  station_type: j.stationType ?? null,
  results_workflow_id: wfOut(j.resultsWorkflow),
  stages: j.stages.map(stageBody),
});
export const pathwayBody = (d: PathwayDoc): S.PathwayContent => ({ scope: scopeBody(d.scope), items: d.items.map(itemBody), journey: journeyBody(d.journey) });

/* ---------- writes ---------- */

const reload = { reload: ["pathways" as SliceName] };
// Submitting a pathway can carry training and paper drafts and start a workflow.
const RELOAD_SUBMIT: SliceName[] = ["pathways", "trainings", "papers", "approvals"];
const keep = (res: S.PathwayDocument) => void rememberEtag(`/plants/${res.plant_id}/pathways/${res.id}`, res.meta.etag);
const adopt = (localKey: string) => (res: S.PathwayDocument) => {
  const [key] = toPathwayDoc(res);
  followId(localKey, key);
};

export const remotePathways = {
  create(key: string, doc: PathwayDoc): void {
    sendWrite("Starting the pathway", () => api.createPathway(plantId(), { content: pathwayBody(doc) }), { ...reload, reloadOnDone: true, onDone: adopt(key) });
  },
  /** Live pathway: a minor version without approval; never-live: the same call edits the draft. */
  sequence(key: string, items: PathwayItem[], note: string): void {
    sendWrite("Saving the schedule", () => api.changePathwaySequence(plantId(), pathwayUuid(key), { items: items.map(itemBody), note }, { ifMatch: ifMatch(path(key)) }), {
      ...reload,
      coalesce: `pathway-seq:${key}`,
      onDone: keep,
    });
  },
  /** edit() and put(): the whole draft (coalesced). A draft equal to live again is discarded. */
  save(key: string, draft: PathwayDoc | null): void {
    if (!draft) return remotePathways.discard(key);
    sendWrite("Saving the pathway", () => api.savePathwayDraft(plantId(), pathwayUuid(key), pathwayBody(draft), { ifMatch: ifMatch(path(key)) }), {
      ...reload,
      coalesce: `pathway:${key}`,
      onDone: keep,
    });
  },
  rekey(key: string, newKey: string, scope: Scope): void {
    // The new key names the same pathway; set it once the old key's uuid is known (the create may still be in flight).
    sendWrite("Changing the pathway scope", () => {
      const uuid = pathwayUuid(key);
      pathwayKeys.set(newKey, uuid);
      return api.rekeyPathway(plantId(), uuid, { scope: scopeBody(scope) }, { ifMatch: ifMatch(`/plants/${plantId()}/pathways/${uuid}`) });
    }, { ...reload, onDone: keep });
  },
  discard(key: string): void {
    sendWrite("Discarding the draft", () => api.discardPathwayDraft(plantId(), pathwayUuid(key), { ifMatch: ifMatch(path(key)) }), { ...reload, reloadOnDone: true });
  },
  restore(key: string, d: Versioned<PathwayDoc> | undefined, snap: PathwayDoc): void {
    const v = versionOfSnapshot(d, snap);
    if (!v) return; // browser-only history entry: the local draft stays until reload
    sendWrite("Restoring the version", () => api.restorePathwayVersion(plantId(), pathwayUuid(key), v), { ...reload, onDone: keep });
  },
  submit(key: string, note: string, paperIds: string[]): void {
    sendWrite("Sending the pathway", () => api.submitPathway(plantId(), pathwayUuid(key), { note, paper_ids: paperIds.map((p) => paperKeys.toApi(realId(p))) }), {
      reload: RELOAD_SUBMIT,
      reloadOnDone: true,
    });
  },
  copy(fromKey: string, to: Scope, toKey: string): void {
    sendWrite("Copying the pathway", () => api.copyPathway(plantId(), pathwayUuid(fromKey), { scope: scopeBody(to) }), {
      reload: ["pathways", "trainings"],
      reloadOnDone: true,
      onDone: (res) => pathwayKeys.set(toKey, res.pathway_id),
    });
  },
};
