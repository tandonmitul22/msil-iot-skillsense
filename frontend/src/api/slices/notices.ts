/* Notices slice: what a person is told (Inform steps, results final) and open paper requests. The server writes
   notices inside the writes that cause them; the browser only reads them and sends read receipts. */

import type { Notice } from "@/store/notices";
import { plantId, useAuth } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { isUuid, shopKeys, trainingKeys } from "../idmap";
import { sendWrite } from "../remote";
import type * as S from "../schema";

const me = () => useAuth.getState().me?.user.id ?? "";

/** The server's notice list is the caller's own: `people` is the caller, `read` holds them once read. */
export const toNotice = (n: S.Notice): Notice => ({
  id: n.id,
  shopId: shopKeys.fromApi(n.shop_id),
  kind: n.kind,
  people: [me()],
  title: n.title,
  sub: n.sub ?? undefined,
  to: n.link,
  at: n.at,
  by: n.by ?? undefined,
  key: n.paper_key ?? undefined,
  read: n.read ? [me()] : [],
});
/** An open paper request the caller owns, shown like its notice when the server sent no notice for it. */
const requestNotice = (r: S.PaperRequest): Notice => ({
  id: r.id,
  shopId: shopKeys.fromApiOpt(r.shop_id) ?? "",
  kind: "paper",
  people: r.owner_user_ids ?? [],
  title: "Write the missing paper",
  sub: "Needed before its test",
  to: `/papers/${encodeURIComponent(r.paper_key)}`,
  at: r.at ?? "",
  by: (r.asked_by ?? []).join(", ") || undefined,
  key: r.paper_key,
  read: [],
});

export async function loadNotices(): Promise<{ list: Notice[] }> {
  const p = plantId();
  const [notices, requests] = await Promise.all([
    readAll((q) => api.listNotices(p, q), 4),
    readAll((q) => api.listPaperRequests(p, { status: "open", ...q })),
  ]);
  const list = notices.map(toNotice);
  const keyed = new Set(list.filter((n) => n.kind === "paper").map((n) => n.key));
  list.push(...requests.filter((r) => !keyed.has(r.paper_key) && r.owner_user_ids?.includes(me())).map(requestNotice));
  return { list: list.sort((a, b) => b.at.localeCompare(a.at)) };
}

export const remoteNotices = {
  /** Read receipts are the caller's own; marking someone else's notice is not an API action. */
  read(ids: string[], personId: string): void {
    // Only server notices have a uuid; a notice made in this tab (notifyRoles) has a local id the server never saw.
    const real = ids.filter(isUuid);
    if (personId !== me() || !real.length) return;
    sendWrite("Marking as read", () => api.markNoticesRead(plantId(), { notice_ids: real }));
  },
  /** One open request per paper; the server adds the caller's name to an open one. */
  requestPaper(p: { shopId: string; key: string }): void {
    const [holder, code, station, variant] = p.key.split("#");
    // The first part of a paper key is the shop id, or an older pathway key that holds it (see papers.ts shopOfKey).
    const shop = holder.includes("|") ? holder.split("|")[5] : holder;
    sendWrite("Asking for the paper", () => api.requestPaper(plantId(), {
      shop_id: shopKeys.toApi(p.shopId),
      training_id: trainingKeys.toApi(`${shop}:${code}`),
      variant: variant === "refresher" ? "refresher" : "first",
      station_code: station || undefined,
    }), { reload: ["notices"], reloadOnDone: true });
  },
};
