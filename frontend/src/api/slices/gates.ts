/* Gates slice: approvals that move people past an Allocation or Decision stage. Who waits is worked out in the
   browser from results (gateQueue in evaluation.ts); GET /gate-queue is the server's view of the same. */

import type { GatePass } from "@/store/gates";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId } from "../idmap";
import { sendWrite } from "../remote";
import { stagePathway } from "./pathways";

export async function loadGates(): Promise<{ passes: GatePass[] }> {
  const rows = await readAll((q) => api.listGatePasses(plantId(), q));
  return { passes: rows.map((g) => ({ empId: g.employee_id, stageId: g.stage_key, by: g.by ?? "", at: g.at, note: g.note ?? undefined })) };
}

export const remoteGates = {
  approve(empIds: string[], stageId: string, note?: string): void {
    sendWrite("Moving people past the stage", async () => {
      const pathway = stagePathway.get(stageId);
      if (!pathway) throw new Error("This stage is not saved on the server yet. Reload and try again.");
      return api.approveGate(plantId(), { pathway_id: pathway, stage_key: stageId, employee_ids: empIds.map((e) => apiId("person", e)), note });
    }, { reload: ["gates", "evaluation"], reloadOnDone: true });
  },
};
