/* API-backed path of the stores (data mode "api").

   Reads: each store registers a loader for its slice (registerSlice). After sign in, loadAll() runs every loader;
   a screen that reads a list waits for its slices through <RemoteGate> (loading and error states).

   Writes: store actions keep their synchronous signatures. They change the local state at once, as in the prototype,
   then hand the HTTP call to sendWrite(), which runs it in the background. On failure the person sees the problem
   text and the affected slices reload from the server, which undoes the local change. Writes with the same `coalesce`
   key inside `delayMs` collapse into the last one (draft editors call edit() on every keystroke). */

import { create } from "zustand";
import { navigate } from "@/lib/router";
import { errorText, isApiError } from "./client";
import { aliasId } from "./idmap";
import { isApi } from "./mode";

export type SliceName =
  | "org" | "activity" | "masters" | "roster" | "people" | "profile" | "notices"
  | "trainings" | "refreshers" | "pathways" | "pathwayGroups" | "pathwayDelete" | "gates"
  | "papers" | "assessments" | "evaluation" | "approvals" | "workflows" | "stations";

export type SliceStatus = { state: "idle" | "loading" | "ready" | "error"; error?: string; at?: number };

type RemoteState = { slices: Partial<Record<SliceName, SliceStatus>>; writes: number };
export const useRemote = create<RemoteState>(() => ({ slices: {}, writes: 0 }));

const setSlice = (name: SliceName, s: SliceStatus) => useRemote.setState((r) => ({ slices: { ...r.slices, [name]: s } }));

/* ---------- Reads ---------- */

const loaders = new Map<SliceName, () => Promise<void>>();
const inFlight = new Map<SliceName, Promise<void>>();

/** A store's loader: fetch its lists, map them to the store's shapes and set them. Only runs in api mode. */
export function registerSlice(name: SliceName, load: () => Promise<void>): void {
  loaders.set(name, load);
}

/** Loads one slice (shares a load already running). Resolves after the store is set, rejects on failure. */
export function loadSlice(name: SliceName): Promise<void> {
  if (!isApi()) return Promise.resolve();
  const running = inFlight.get(name);
  if (running) return running;
  const load = loaders.get(name);
  if (!load) {
    setSlice(name, { state: "ready", at: Date.now() });
    return Promise.resolve();
  }
  const prev = useRemote.getState().slices[name];
  // A reload keeps "ready" so the screen does not flash a skeleton; only the first load shows loading.
  if (prev?.state !== "ready") setSlice(name, { state: "loading" });
  const p = load()
    .then(() => setSlice(name, { state: "ready", at: Date.now() }))
    .catch((e: unknown) => {
      setSlice(name, { state: "error", error: errorText(e), at: Date.now() });
      throw e;
    })
    .finally(() => inFlight.delete(name));
  inFlight.set(name, p);
  return p;
}

/* Load order: org fills the shop and role keys; masters, trainings and assessments fill the keys of categories,
   stations, trainings and assessments; pathways and papers point at trainings; the rest point at all of those. */
const PHASES: SliceName[][] = [["org"], ["masters", "trainings", "assessments", "workflows"], ["pathways", "papers"]];

/** Loads every registered slice, phase by phase; slices inside a phase load side by side. */
export async function loadAll(): Promise<void> {
  if (!isApi()) return;
  const early = PHASES.flat();
  for (const phase of [...PHASES, [...loaders.keys()].filter((n) => !early.includes(n))]) {
    await Promise.allSettled(phase.filter((n) => loaders.has(n)).map(loadSlice));
  }
}

const reloadTimers = new Map<SliceName, ReturnType<typeof setTimeout>>();
/** Reload slices soon (coalesced), e.g. after a write the server may have changed more than the screen did. */
export function reloadSoon(names: SliceName[], ms = 250): void {
  for (const n of names) {
    clearTimeout(reloadTimers.get(n));
    reloadTimers.set(n, setTimeout(() => { reloadTimers.delete(n); loadSlice(n).catch(() => undefined); }, ms));
  }
}

/* ---------- Writes ---------- */

let notify: (text: string, tone: "ok" | "bad" | "info") => void = () => undefined;
/** Where write failures are shown (App wires it to the toast). Kept out of the stores to avoid an import cycle. */
export const setNotifier = (fn: typeof notify): void => {
  notify = fn;
};

type WriteOpts<T> = {
  /** Slices to reload after the write fails (always) or, with `reloadOnDone`, after it lands. */
  reload?: SliceName[];
  reloadOnDone?: boolean;
  /** Same key inside `delayMs`: only the last write is sent. */
  coalesce?: string;
  delayMs?: number;
  /** Runs with the server's answer. */
  onDone?: (result: T) => void;
  /** Runs on failure, after the message is shown. */
  onError?: (e: unknown) => void;
  /** Do not show a message for these problem codes (the caller handles them). */
  quiet?: string[];
};

/* One send per user action. A store action wrapped in run() changes the local state with its own code, which may
   call other actions (a batch create inside startOjt, a gate pass inside allocate). Those inner actions send
   nothing; only the outer action sends its endpoint, and the server does the rest as a side effect. */
let depth = 0;
export function run<T>(local: () => T, send: (out: T) => void): T {
  depth++;
  let out: T;
  try {
    out = local();
  } finally {
    depth--;
  }
  if (depth === 0) send(out);
  return out;
}
/** True while a wrapped action runs: sendWrite drops the writes of inner actions. */
export const busy = (): boolean => depth > 0;

const pending = new Map<string, ReturnType<typeof setTimeout>>();
let chain: Promise<unknown> = Promise.resolve();

/**
 * Sends one write in the background. Writes go out in the order the actions ran (one queue), so a create lands
 * before the edit that follows it. Does nothing in local mode.
 */
export function sendWrite<T>(label: string, send: () => Promise<T>, opts: WriteOpts<T> = {}): void {
  if (!isApi() || busy()) return;
  const run = () => {
    useRemote.setState((r) => ({ writes: r.writes + 1 }));
    chain = chain.then(async () => {
      try {
        const out = await send();
        opts.onDone?.(out);
        if (opts.reloadOnDone && opts.reload) reloadSoon(opts.reload);
      } catch (e) {
        if (!(isApiError(e) && opts.quiet?.includes(e.code))) notify(`${label} failed: ${errorText(e)}`, "bad");
        opts.onError?.(e);
        if (opts.reload) reloadSoon(opts.reload, 0);
      } finally {
        useRemote.setState((r) => ({ writes: r.writes - 1 }));
      }
    });
  };
  if (!opts.coalesce) return run();
  clearTimeout(pending.get(opts.coalesce));
  pending.set(opts.coalesce, setTimeout(() => { pending.delete(opts.coalesce!); run(); }, opts.delayMs ?? 700));
}

/** Waits until every queued write has been sent (sign out, tests). */
export const flushWrites = async (): Promise<void> => {
  await chain;
};

/**
 * After a create: later writes that name the browser's temporary id go to the server's id, and an open page whose
 * address holds the temporary id moves to the real one.
 */
export function followId(localId: string, serverId: string): void {
  if (localId === serverId) return;
  aliasId(localId, serverId);
  const h = window.location.hash.replace(/^#/, "");
  const enc = encodeURIComponent(localId);
  if (h.includes(enc) || h.includes(localId)) navigate(h.split(enc).join(encodeURIComponent(serverId)).split(localId).join(serverId), { replace: true });
}
