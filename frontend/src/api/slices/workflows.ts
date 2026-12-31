/* Workflows slice: approval workflows (Make / Review / Approve / Inform steps) and each shop's workflow set-up.
   Workflows are not versioned on the screen: a save is live at once. Store ids: the server's workflow_key when it
   has one ("w-results", "paper@PA-AS1"), else the uuid; the map below holds the uuid. */

import type { FlowUse, MraStep, Setup, Workflow } from "@/store/workflows";
import type { Versioned } from "@/store/versioned";
import { plantId } from "../auth";
import { isApiError, readAll } from "../client";
import * as api from "../endpoints";
import { KeyMap, realId, shopKeys } from "../idmap";
import { followId, sendWrite } from "../remote";
import { headCodeOf, headUuidOf } from "./trainings";
import type * as S from "../schema";

export const workflowKeys = new KeyMap("workflow");
const uuidOf = (id: string) => workflowKeys.toApi(realId(id));
type WireUse = S.Workflow["use"];
const toUse = (u: WireUse): FlowUse => (u === "pathway_delete" ? "pathwayDelete" : u);
const fromUse = (u: FlowUse): WireUse => (u === "pathwayDelete" ? "pathway_delete" : u);
const USES: FlowUse[] = ["pathway", "configuration", "content", "paper", "batch", "employee", "pathwayDelete", "stage"];

const toStep = (s: S.WorkflowStep): MraStep => ({
  id: s.step_key,
  action: s.action,
  roleId: s.role_code,
  people: s.people,
  name: s.name ?? undefined,
  sign: s.sign,
  n: s.n ?? undefined,
  skipSelf: s.skip_self,
  due: s.due ? { days: s.due.days, then: s.due.then, to: s.due.to_role_code } : undefined,
  onlyIf: s.only_if,
  with: s.with_roles?.map((w) => ({ roleId: w.role_code ?? "", people: w.people })),
});
export const toWorkflow = (w: S.Workflow): Workflow => ({
  type: "mra",
  name: w.name,
  use: toUse(w.use),
  steps: w.steps.map(toStep),
  shopId: shopKeys.fromApiOpt(w.shop_id),
  defaultFor: w.default_for ? { ...w.default_for, heads: (w.default_for.heads as string[] | null | undefined)?.map(headCodeOf) } as Workflow["defaultFor"] : undefined,
  backTo: w.back_to ?? undefined,
  due: w.due ? { days: w.due.days, then: w.due.then, to: w.due.to_role_code } : undefined,
  skipSelf: w.skip_self,
});
const toSetup = (s: S.WorkflowSetup): Setup => ({
  done: s.done,
  on: Object.fromEntries(USES.map((u) => [u, s.on[fromUse(u)] ?? true])) as Setup["on"],
});

export async function loadWorkflows(): Promise<{ docs: Record<string, Versioned<Workflow>>; setup: Record<string, Setup> }> {
  const p = plantId();
  const rows = await readAll((q) => api.listWorkflows(p, q));
  const setups = await Promise.all(shopKeys.entries().map(async ([code, uuid]) => {
    try {
      return [code, toSetup(await api.getWorkflowSetup(p, uuid))] as const;
    } catch (e) {
      if (isApiError(e) && e.status === 404) return null; // not set up yet: the screen shows the default
      throw e;
    }
  }));
  const docs = Object.fromEntries(rows.map((w) => {
    const id = w.workflow_key ?? w.id;
    workflowKeys.set(id, w.id);
    const doc: Versioned<Workflow> = { live: toWorkflow(w), version: w.version ?? 1, draft: null, history: [] };
    return [id, doc];
  }));
  return { docs, setup: Object.fromEntries(setups.filter((x) => x !== null)) };
}

const stepBody = (s: MraStep): S.WorkflowStep => ({
  step_key: s.id,
  action: s.action,
  role_code: s.roleId,
  people: s.people,
  name: s.name ?? null,
  sign: s.sign ?? (s.all ? "all" : undefined),
  n: s.n ?? null,
  skip_self: s.skipSelf,
  due: s.due ? { days: s.due.days, then: s.due.then, to_role_code: s.due.to } : null,
  only_if: s.onlyIf,
  with_roles: s.with?.map((w) => ({ role_code: w.roleId, people: w.people })),
});
/* A plant-wide workflow (no shop) is sent with shop_id null. */
export const workflowBody = (w: Workflow): S.WorkflowInput => ({
  shop_id: w.shopId ? shopKeys.toApi(w.shopId) : null,
  name: w.name,
  use: fromUse(w.use),
  steps: w.steps.map(stepBody),
  // The server keeps list sections (heads) by uuid; the store uses head codes.
  default_for: w.defaultFor ? { ...w.defaultFor, heads: w.defaultFor.heads?.map(headUuidOf).filter((x): x is string => !!x) } : null,
  back_to: w.backTo,
  due: w.due ? { days: w.due.days, then: w.due.then, to_role_code: w.due.to } : null,
  skip_self: w.skipSelf,
});

const reload = { reload: ["workflows" as const] };
const adopt = (localId: string) => (res: S.Workflow) => {
  const id = res.workflow_key ?? res.id;
  workflowKeys.set(localId, res.id);
  workflowKeys.set(id, res.id);
  followId(localId, id);
};

export const remoteWorkflows = {
  /** edit() and save(): the whole workflow, live at once. An id the server does not know yet is created first. */
  save(id: string, w: Workflow | null): void {
    if (!w) return;
    sendWrite("Saving the workflow", () => (workflowKeys.has(realId(id)) ? api.saveWorkflow(plantId(), uuidOf(id), workflowBody(w)) : api.createWorkflow(plantId(), workflowBody(w))), {
      ...reload,
      coalesce: `workflow:${id}`,
      onDone: (res) => { if (!workflowKeys.has(realId(id))) adopt(id)(res); },
    });
  },
  create(localId: string, w: Workflow): void {
    sendWrite("Adding the workflow", () => api.createWorkflow(plantId(), workflowBody(w)), { ...reload, reloadOnDone: true, onDone: adopt(localId) });
  },
  remove(id: string): void {
    sendWrite("Deleting the workflow", () => api.deleteWorkflow(plantId(), uuidOf(id)), reload);
  },
  /** Create-if-missing on the server too (idempotent). */
  own(localId: string, use: FlowUse, shopId: string): void {
    sendWrite("Adding the shop's workflow", () => api.ensureShopWorkflow(plantId(), shopKeys.toApi(shopId), fromUse(use)), { ...reload, onDone: adopt(localId) });
  },
  setSetup(shopId: string, s: Setup): void {
    sendWrite("Saving the workflow set-up", () => api.setWorkflowSetup(plantId(), shopKeys.toApi(shopId), {
      shop_id: shopKeys.toApi(shopId),
      done: s.done,
      on: Object.fromEntries(USES.map((u) => [fromUse(u), s.on[u]])),
    }), { ...reload, coalesce: `setup:${shopId}` });
  },
};
