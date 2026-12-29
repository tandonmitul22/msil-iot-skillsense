/* Profile slice: employee photos (uploaded as a file) and the HR details of one employee (read on the profile screen).
   shortcut: photos are not read back from GET /employees/{id}/photo yet. */

import { plantId } from "../auth";
import * as api from "../endpoints";
import { apiId } from "../idmap";
import { sendWrite } from "../remote";
import type * as S from "../schema";

export const remotePhotos = {
  /** `url` is what the screen keeps (a data: or blob: URL); the file behind it is uploaded. */
  set(id: string, url: string): void {
    sendWrite("Uploading the photo", async () => {
      const file = await (await fetch(url)).blob();
      await api.setEmployeePhoto(plantId(), apiId("person", id), { file });
    });
  },
};

/** HR details of one employee (GET .../employees/{id}/profile). Null fields are not recorded. */
export const readHrDetails = async (id: string): Promise<S.EmployeeDetails> =>
  (await api.getEmployeeProfile(plantId(), apiId("person", id))).details ?? {};
