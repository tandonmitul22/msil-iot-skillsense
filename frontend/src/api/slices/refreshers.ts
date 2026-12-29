/* Refreshers slice: each shop's refresher workflow and the open refresher tasks. The tasks move on in the
   server's refresher-run job; the browser's runRefreshers() does not run in api mode. */

import type { Lead, RefresherFlow, RefresherTask } from "@/store/refreshers";
import { plantId } from "../auth";
import { isApiError, readAll } from "../client";
import * as api from "../endpoints";
import { apiId, shopKeys, trainingKeys } from "../idmap";
import { sendWrite } from "../remote";
import type * as S from "../schema";

const lead = (l: S.Lead | null | undefined): Lead | undefined => (l ? { n: l.n, unit: l.unit } : undefined);
export const toFlow = (f: S.RefresherFlow): RefresherFlow => ({
  check: { roleId: f.check.role_code, people: f.check.people, before: { n: f.check.before.n, unit: f.check.before.unit }, wait: lead(f.check.wait) },
  batch: { roleId: f.batch.role_code, people: f.batch.people, wait: lead(f.batch.wait) },
});
export const flowBody = (shopId: string, f: RefresherFlow): S.RefresherFlow => ({
  shop_id: shopKeys.toApi(shopId),
  check: { role_code: f.check.roleId, people: f.check.people, before: f.check.before, wait: f.check.wait ?? null },
  batch: { role_code: f.batch.roleId, people: f.batch.people, wait: f.batch.wait ?? null },
});
export const toTask = (t: S.RefresherTask): RefresherTask => ({
  id: t.id,
  shopId: shopKeys.fromApi(t.shop_id),
  step: t.step,
  trainingId: trainingKeys.fromApi(t.training_id),
  groupKey: t.group_key ?? undefined,
  name: t.name ?? "",
  due: t.due_on ?? "",
  at: t.at ?? "",
  autoOn: t.auto_on ?? undefined,
  people: t.people ?? [],
  status: t.status,
  closedOn: t.closed_on ?? undefined,
  made: t.made ?? undefined,
  ask: t.ask_role_code ?? undefined,
});

export async function loadRefreshers(): Promise<{ flows: Record<string, RefresherFlow>; tasks: RefresherTask[] }> {
  const p = plantId();
  // One flow per shop; a shop without one answers 404.
  const flows = await Promise.all(shopKeys.entries().map(async ([code, uuid]) => {
    try {
      return [code, toFlow(await api.getRefresherFlow(p, uuid))] as const;
    } catch (e) {
      if (isApiError(e) && e.status === 404) return null;
      throw e;
    }
  }));
  const tasks = await readAll((q) => api.listRefresherTasks(p, q));
  return { flows: Object.fromEntries(flows.filter((x) => x !== null)), tasks: tasks.map(toTask) };
}

export const remoteRefreshers = {
  setFlow(shopId: string, f: RefresherFlow | null): void {
    if (f) sendWrite("Saving the refresher workflow", () => api.setRefresherFlow(plantId(), shopKeys.toApi(shopId), flowBody(shopId, f)), { reload: ["refreshers"], coalesce: `refresher-flow:${shopId}` });
    else sendWrite("Turning the refresher workflow off", () => api.deleteRefresherFlow(plantId(), shopKeys.toApi(shopId)), { reload: ["refreshers"], reloadOnDone: true });
  },
  reviewed(taskId: string, note?: string): void {
    sendWrite("Saving the check", () => api.reviewRefresherTask(plantId(), apiId("refresher task", taskId), { note }), { reload: ["refreshers"] });
  },
};
