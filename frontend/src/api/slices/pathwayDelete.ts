/* Pathway delete slice: DELETE /pathways/{id} deletes at once (status done) or starts the Deleting a pathway
   workflow (status pending). The server moves the people to the placeholder and drops an unused category. */

import { plantId } from "../auth";
import * as api from "../endpoints";
import { sendWrite, type SliceName } from "../remote";
import { deleteRequests, pathwayUuid } from "./pathways";

const AFTER: SliceName[] = ["pathways", "pathwayGroups", "pathwayDelete", "people", "masters", "approvals"];

/** Open delete requests per pathway key, read with the pathway list. */
export const loadPathwayDelete = async (): Promise<{ asked: Record<string, string> }> => ({ asked: Object.fromEntries(deleteRequests) });

export const remotePathwayDelete = {
  delete(key: string): void {
    sendWrite("Deleting the pathway", () => api.deletePathway(plantId(), pathwayUuid(key)), { reload: AFTER, reloadOnDone: true });
  },
};
