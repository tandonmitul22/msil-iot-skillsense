/* Data mode switch, read once at start from VITE_DATA_MODE.
   local: the prototype keeps its in-browser seed data and nothing talks to a server (the e2e @store specs run here).
   api:   sign in first; each store slice loads from the backend and every write also goes to its endpoint. */

export type DataMode = "local" | "api";

export const DATA_MODE: DataMode = "api"; // always the backend: the hardcoded prototype data is off
export const isApi = (): boolean => DATA_MODE === "api";

const base = import.meta.env.VITE_API_BASE ?? "/api/v1";
/** API base without a trailing slash, e.g. "/api/v1". */
export const API_BASE = base.endsWith("/") ? base.slice(0, -1) : base;
/** Origin part of API_BASE for the root health paths ("" when the API is on the same host). */
export const API_ROOT = API_BASE.replace(/\/api\/v\d+$/, "");
