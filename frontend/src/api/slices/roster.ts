/* Roster slice: who holds which role in which shop. The rows are loaded with the org slice (user-roles); here
   only the writes. The server checks who may change a role (403), the browser's canEditHolders is a hint. */

import { plantId } from "../auth";
import * as api from "../endpoints";
import { apiId, roleKeys, shopKeys } from "../idmap";
import { sendWrite } from "../remote";
import { keepUserRoleId, userRoleId } from "./org";

export const remoteRoster = {
  add(personId: string, roleId: string, shopId: string): void {
    sendWrite("Adding the person to the role", () => api.addUserRole(plantId(), { user_id: apiId("person", personId), role_id: roleKeys.toApi(roleId), shop_id: shopKeys.toApi(shopId) }), {
      reload: ["org"],
      onDone: keepUserRoleId,
    });
  },
  remove(personId: string, roleId: string, shopId: string): void {
    sendWrite("Removing the person from the role", async () => {
      const id = userRoleId(personId, roleId, shopId);
      // Unknown row (added in this tab and not answered yet): the reload below shows the server's roster.
      if (id) await api.removeUserRole(plantId(), id);
    }, { reload: ["org"], reloadOnDone: true });
  },
};
