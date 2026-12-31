/* People slice: employees (trainees), intake batches and the HR sync status. */

import type { Batch, Employee, Override } from "@/store/people";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId, apiIdOpt, categoryKeys, realId, shopKeys, trainingKeys } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";

type Loaded = { people: Employee[]; batches: Batch[]; lastSync: string; pendingHr: number };
type NewEmployee = Omit<Employee, "id" | "overrides" | "joined">;

export const toEmployee = (e: S.Employee): Employee => ({
  id: e.id,
  empId: e.emp_no,
  name: e.name,
  shopId: shopKeys.fromApi(e.shop_id),
  categoryId: categoryKeys.fromApi(e.category_id),
  shift: e.shift ?? "",
  batchId: e.intake_batch_id ?? undefined,
  source: e.source,
  joined: e.joined_at ?? "",
  overrides: Object.fromEntries((e.overrides ?? []).map((o): [string, Override] => [trainingKeys.fromApi(o.training_id), { status: o.status, reason: o.reason, by: o.by ?? "", at: o.at ?? "" }])),
  retrain: e.retrains?.length ? Object.fromEntries(e.retrains.map((r) => [trainingKeys.fromApi(r.training_id), { reason: r.reason, at: r.at, by: r.by ?? "" }])) : undefined,
  pathwayHold: e.pathway_hold ? { from: e.pathway_hold.from_name ?? "", at: e.pathway_hold.at ?? "" } : undefined,
  pending: e.pending_request_id ?? undefined,
});
export const toIntakeBatch = (b: S.IntakeBatch): Batch => ({
  id: b.id,
  name: `${b.code} · ${b.name}`,
  shopId: shopKeys.fromApi(b.shop_id),
  categoryId: categoryKeys.fromApi(b.category_id ?? ""),
  start: b.start_on ?? "",
  shift: b.shift ?? "A",
});

export async function loadPeople(): Promise<Loaded> {
  const p = plantId();
  const [people, batches, hr] = await Promise.all([
    readAll((q) => api.listEmployees(p, q)),
    readAll((q) => api.listIntakeBatches(p, q)),
    api.getJobStatus(p, "hr-sync").catch(() => null), // HR status is a nicety; the list still loads without it
  ]);
  return {
    people: people.filter((e) => !e.deleted_at).map(toEmployee),
    batches: batches.map(toIntakeBatch),
    lastSync: hr?.last_run_at ?? "",
    pendingHr: hr?.pending ?? 0,
  };
}

const employeeBody = (e: NewEmployee): S.EmployeeInput => ({
  emp_no: e.empId,
  name: e.name,
  shop_id: shopKeys.toApi(e.shopId),
  category_id: categoryKeys.toApi(e.categoryId),
  shift: e.shift as S.EmployeeInput["shift"], // a new person always has a shift picked
  intake_batch_id: apiIdOpt("intake batch", e.batchId),
  source: e.source === "HR" ? undefined : e.source,
});

// A new person may start the Adding an employee workflow: approvals change too.
const AFTER_ADD: SliceName[] = ["people", "approvals"];
const reload = { reload: ["people" as const] };

/* The server reads an uploaded file; the browser already parsed the person's file into rows, so it sends them back
   as a CSV with the API's field names. shortcut: column names follow EmployeeInput; align with the backend's import
   parser (W2-1) if it expects the HR template's headers instead. */
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const rowsCsv = (rows: NewEmployee[]): Blob => {
  const head = ["emp_no", "name", "category", "shift", "intake_batch_id", "source"];
  const lines = rows.map((r) => [r.empId, r.name, r.categoryId, r.shift, r.batchId ? realId(r.batchId) : "", r.source].map(csvCell).join(","));
  return new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
};

export const remotePeople = {
  add(localId: string, e: NewEmployee): void {
    sendWrite(`Adding ${e.name}`, () => api.createEmployee(plantId(), employeeBody(e)), {
      reload: AFTER_ADD,
      reloadOnDone: true,
      done: `${e.name} added`,
      onDone: (res) => followId(localId, res.id),
    });
  },
  /** Profile and people list edits (category, shift, name, batch). pathwayHold is set by the server (pathway delete). */
  update(id: string, p: Partial<Employee>): void {
    if (p.name === undefined && p.categoryId === undefined && p.shift === undefined && !("batchId" in p)) return;
    // The body is built when the write runs, so an unknown id shows as the write's message (not a crash here).
    sendWrite("Saving the employee", () => {
      const body: S.EmployeePatch = {};
      if (p.name !== undefined) body.name = p.name;
      if (p.categoryId !== undefined) body.category_id = categoryKeys.toApi(p.categoryId);
      if (p.shift) body.shift = p.shift;
      if ("batchId" in p) body.intake_batch_id = apiIdOpt("intake batch", p.batchId);
      return api.updateEmployee(plantId(), apiId("person", id), body);
    }, { ...reload, coalesce: `emp:${id}` });
  },
  remove(ids: string[]): void {
    sendWrite("Removing people", () => api.removeEmployees(plantId(), { employee_ids: ids.map((e) => apiId("person", e)) }), reload);
  },
  move(ids: string[], batchId?: string): void {
    sendWrite("Moving people", () => api.moveEmployees(plantId(), { employee_ids: ids.map((e) => apiId("person", e)), intake_batch_id: apiIdOpt("intake batch", batchId) }), reload);
  },
  override(ids: string[], trainingIds: string[], o: Override | null): void {
    sendWrite("Saving the training status", () => api.setEmployeeOverrides(plantId(), {
      employee_ids: ids.map((e) => apiId("person", e)),
      training_ids: trainingIds.map((t) => trainingKeys.toApi(t)),
      override: o ? { status: o.status, reason: o.reason } : null,
    }), reload);
  },
  markRetrain(id: string, trainingIds: string[], reason: string): void {
    sendWrite("Marking the re-training", () => api.markRetrain(plantId(), apiId("person", id), { training_ids: trainingIds.map((t) => trainingKeys.toApi(t)), reason }), reload);
  },
  addBatch(localId: string, b: Omit<Batch, "id">): void {
    sendWrite("Adding the batch", () => api.createIntakeBatch(plantId(), {
      shop_id: shopKeys.toApi(b.shopId),
      name: b.name,
      category_id: categoryKeys.toApi(b.categoryId),
      start_on: b.start,
      shift: b.shift,
    }), { ...reload, reloadOnDone: true, onDone: (res) => followId(localId, res.id) });
  },
  importRows(rows: NewEmployee[]): void {
    if (!rows.length) return;
    sendWrite("Uploading people", () => api.importEmployees(plantId(), { shop_id: shopKeys.toApi(rows[0].shopId), file: rowsCsv(rows) }), { reload: AFTER_ADD, reloadOnDone: true });
  },
  /** "Sync from HR" button: the hr-sync job's manual trigger. */
  sync(shopId: string): void {
    sendWrite("Syncing from HR", () => api.runJob(plantId(), "hr-sync", { shop_id: shopKeys.toApi(shopId) }), { reload: ["people"], reloadOnDone: true });
  },
};
