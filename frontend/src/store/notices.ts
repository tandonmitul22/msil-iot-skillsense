import { create } from "zustand";
import { stepPeople } from "@/data/org";
import { now, uid } from "@/lib/util";
import { isApi } from "@/api/mode";
import { registerSlice } from "@/api/remote";
import { loadNotices, remoteNotices } from "@/api/slices/notices";

/* ---------- Notices (25 Dec): what a person is told, kept so it shows in Notifications ----------
   "info": a workflow's "Notify someone" step (a change is live, results are final). Read it, then it goes to History.
   "paper": someone asked the paper owner to write a missing paper. It closes by itself when the paper is live.
   Kept free of other stores on purpose (approvals.ts and evaluation.ts write here; the feed in app/inbox.tsx reads all). */

export type Notice = {
  id: string; shopId: string; kind: "info" | "paper";
  /** Who receives it. */ people: string[];
  title: string; sub?: string; to: string; at: string;
  /** Who asked (paper requests) or what sent it. */ by?: string;
  /** The paper key (paper requests). */ key?: string;
  /** People who read it (info). */ read: string[];
};
type State = {
  list: Notice[];
  push: (n: Omit<Notice, "id" | "at" | "read"> & { at?: string }) => string;
  read: (ids: string[], personId: string) => void;
};
export const useNotices = create<State>((set) => ({
  list: [],
  push: (n) => { const id = uid("ntc"); set((s) => ({ list: [{ ...n, id, at: n.at ?? now(), read: [] }, ...s.list] })); return id; },
  read: (ids, personId) => { set((s) => ({ list: s.list.map((x) => (ids.includes(x.id) && !x.read.includes(personId) ? { ...x, read: [...x.read, personId] } : x)) })); if (isApi()) remoteNotices.read(ids, personId); },
}));
if (isApi()) registerSlice("notices", async () => useNotices.setState(await loadNotices()));

/** "Notify someone": everyone holding these roles in the shop gets the notice. */
export const notifyRoles = (shopId: string, roleIds: string[], title: string, to: string, sub?: string) => {
  const people = [...new Set(roleIds.flatMap((r) => stepPeople(r, shopId).map((p) => p.id)))];
  if (people.length) useNotices.getState().push({ shopId, kind: "info", people, title, sub, to });
};

/** Ask the paper owners to write a missing paper. One open request per paper; a second ask adds the name. */
export const requestPaper = (p: { shopId: string; key: string; training: string; owners: string[]; by: string; batch?: string }) => {
  if (isApi()) remoteNotices.requestPaper(p);
  const S = useNotices.getState();
  const open = S.list.find((x) => x.kind === "paper" && x.key === p.key);
  if (open) {
    const names = new Set((open.by ?? "").split(", ").filter(Boolean)); names.add(p.by);
    useNotices.setState((s) => ({ list: s.list.map((x) => (x.id === open.id ? { ...x, by: [...names].join(", "), at: now() } : x)) }));
    return open.id;
  }
  return S.push({ shopId: p.shopId, kind: "paper", people: p.owners, title: `Write the paper for ${p.training}`, sub: p.batch ? `Needed for the batch ${p.batch}` : "Needed before its test", to: `/papers/${encodeURIComponent(p.key)}`, by: p.by, key: p.key });
};
