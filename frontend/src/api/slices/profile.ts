/* Profile slice: employee photos. The photo is uploaded as a file.
   shortcut: photos are not read back from GET /employees/{id}/photo, and profileOf() (HR details) stays the
   browser's made-up profile; both need an async read on the profile screen (a screen change for a later chunk). */

import { plantId } from "../auth";
import * as api from "../endpoints";
import { apiId } from "../idmap";
import { sendWrite } from "../remote";

export const remotePhotos = {
  /** `url` is what the screen keeps (a data: or blob: URL); the file behind it is uploaded. */
  set(id: string, url: string): void {
    sendWrite("Uploading the photo", async () => {
      const file = await (await fetch(url)).blob();
      await api.setEmployeePhoto(plantId(), apiId("person", id), { file });
    });
  },
};
