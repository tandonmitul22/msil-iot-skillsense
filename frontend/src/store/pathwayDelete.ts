import { create } from "zustand";
import { toast } from "./core";
import { registerApprovalHandler, useApprovals } from "./approvals";
import { flowSteps } from "./workflows";
import { categoryById, useMasters } from "./masters";
import { usePathways, type PathwayDoc } from "./pathways";
import { usePathwayGroups } from "./pathwayGroups";
import { usePeople } from "./people";
import { useEvaluation } from "./evaluation";
import { isApi } from "@/api/mode";
import { registerSlice, run } from "@/api/remote";
import { loadPathwayDelete, remotePathwayDelete } from "@/api/slices/pathwayDelete";

/* ---------- Deleting a pathway ----------
   One place deletes a pathway: its people move to a placeholder ("Temporary pathway") and the central team is told
   to give them one; an unused employee category is dropped. With a "Deleting a pathway" workflow the delete waits
   for approval first (the pathway shows "Delete in review"); sent back or withdrawn, nothing changes. */

type State = { asked: Record<string, string> }; // pathway key -> request id
export const usePathwayDelete = create<State>(() => ({ asked: {} }));

const nameOf = (doc: PathwayDoc) => categoryById(doc.scope.categoryId)?.name ?? doc.scope.categoryId;
/** People who have this pathway (not already on a placeholder), and how many are in training for it now. */
export const pathwayPeople = (doc: PathwayDoc) => {
  const ids = new Set(doc.items.map((i) => i.trainingId));
  const mine = usePeople.getState().people.filter((e) => e.shopId === doc.scope.shopId && e.categoryId === doc.scope.categoryId && !e.pathwayHold);
  const inTraining = mine.filter((e) => useEvaluation.getState().batches.some((b) => b.status !== "Done" && ids.has(b.trainingId) && b.employeeIds.includes(e.id))).length;
  return { mine, inTraining };
};
/** Drops an employee category nobody uses any more (no pathway, no person). */
export const dropCategoryIfUnused = (cid: string) => {
  const used = Object.values(usePathways.getState().docs).some((x) => (x.live ?? x.draft)?.scope.categoryId === cid);
  const held = usePeople.getState().people.some((e) => e.categoryId === cid);
  if (!used && !held) useMasters.getState().set("categories", (l) => l.filter((c) => c.id !== cid));
};
const doDelete = (key: string) => {
  const d = usePathways.getState().docs[key];
  const doc = d?.live ?? d?.draft;
  if (!doc) return;
  const name = nameOf(doc);
  const { mine, inTraining } = pathwayPeople(doc);
  usePathways.getState().remove(key);
  if (!mine.length) dropCategoryIfUnused(doc.scope.categoryId);
  else usePathwayGroups.getState().deleted({ key, shopId: doc.scope.shopId, categoryId: doc.scope.categoryId, name, empIds: mine.map((e) => e.id), inTraining });
  toast(mine.length ? `${name} deleted · the central team will give ${mine.length} people a pathway` : `${name} deleted`, { tone: "info" });
};
/** Delete now, or send for approval when the shop has a workflow. Returns true when it was deleted at once.
    api mode: one DELETE; moving the people and dropping the category inside are the server's side effects. */
export const deletePathway = (key: string): boolean => {
  const d = usePathways.getState().docs[key];
  if (!(d?.live ?? d?.draft)) return false;
  return run(() => deleteLocal(key), () => { if (isApi()) remotePathwayDelete.delete(key); });
};
const deleteLocal = (key: string): boolean => {
  const d = usePathways.getState().docs[key];
  const doc = d?.live ?? d?.draft;
  if (!doc) return false;
  const steps = flowSteps("pathwayDelete", doc.scope.shopId);
  if (!steps) { doDelete(key); return true; }
  const { mine, inTraining } = pathwayPeople(doc);
  const name = nameOf(doc);
  const rid = useApprovals.getState().submit({
    kind: "pathwayDelete", shopId: doc.scope.shopId, parts: [{ kind: "pathwayDelete", id: key, label: `Delete ${name} pathway`, version: "Delete" }],
    title: `Delete ${name} pathway`, version: "delete", link: `/pathways/${encodeURIComponent(key)}`, note: "",
    diff: [{ kind: "removed", section: "Pathway", label: name, before: `${doc.items.length} trainings` }, { kind: "changed", section: "People", label: "Have this pathway", before: String(mine.length), after: "Temporary pathway" }, { kind: "changed", section: "People", label: "In training now", before: String(inTraining) }],
    steps,
  });
  if (useApprovals.getState().list.find((r) => r.id === rid)?.status === "pending") { usePathwayDelete.setState((s) => ({ asked: { ...s.asked, [key]: rid } })); return false; }
  return !usePathways.getState().docs[key];
};
const clear = (ids: string[]) => usePathwayDelete.setState((s) => ({ asked: Object.fromEntries(Object.entries(s.asked).filter(([k]) => !ids.includes(k))) }));
if (isApi()) registerSlice("pathwayDelete", async () => usePathwayDelete.setState(await loadPathwayDelete()));
registerApprovalHandler("pathwayDelete", {
  onApproved: (ids) => { clear(ids); ids.forEach(doDelete); },
  onSentBack: (ids) => clear(ids),
  onWithdrawn: (ids) => clear(ids),
});
