import { create } from "zustand";
import { getMe, logActivity, toast } from "./core";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadGates, remoteGates } from "@/api/slices/gates";

/* ---------- Stage gates (Allocation and Decision stages) ----------
   A person reaches a gate when every stage before it is done. The gate's "Decision by" role then sees
   them in Approvals (grouped by pathway and stage) and approves them, one by one or in bulk.
   Only the approval is stored here; who is waiting is worked out from results (see gateQueue in evaluation.ts). */

export type GatePass = { empId: string; stageId: string; by: string; at: string; note?: string };

type State = {
  passes: GatePass[];
  approve: (empIds: string[], stageId: string, stageName: string, note?: string) => void;
};

export const useGates = create<State>((set) => ({
  passes: [],
  approve: (empIds, stageId, stageName, note) => {
    const me = getMe();
    const at = new Date().toISOString();
    set((s) => ({ passes: [...s.passes.filter((p) => !(p.stageId === stageId && empIds.includes(p.empId))), ...empIds.map((empId) => ({ empId, stageId, by: me.id, at, note }))] }));
    logActivity({ verb: "approved", what: `${empIds.length} ${empIds.length === 1 ? "person" : "people"} past ${stageName}`, to: "/approvals/stages" });
    toast(`${empIds.length} moved past ${stageName}`, { tone: "ok" });
    if (isApi()) remoteGates.approve(empIds, stageId, note);
  },
}));
if (isApi()) registerSlice("gates", async () => useGates.setState(await loadGates()));

export const gatePassed = (passes: GatePass[], empId: string, stageId: string) => passes.some((p) => p.empId === empId && p.stageId === stageId);
