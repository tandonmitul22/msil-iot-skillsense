import { clone, hoursAgo, now } from "@/lib/util";

/* Every configurable document (a training with its content, a category's training list, a pathway,
   a workflow) is versioned the same way:
     live    the approved version trainers use, or null before the first approval
     draft   the working copy, created on first edit; null when there are no unsaved changes
   A draft is submitted for approval (requestId set, editing locked). Approval makes it live as
   version + 1. Sequence-only changes skip approval: they apply to live as a minor version (v2.1).
   Each history entry keeps a snapshot so earlier versions can be viewed and restored. */

export type DocState = "new" | "live" | "draft" | "review" | "changes";
export type EntryKind = "approved" | "sequence" | "direct";
export type VersionEntry<T = unknown> = { v: number; minor?: number; at: string; by: string; note: string; kind: EntryKind; snapshot?: T; requestId?: string };
export type Versioned<T> = {
  live: T | null;
  version: number; // major version of `live`; 0 before the first approval
  minor?: number; // sequence changes since that version
  draft: T | null;
  requestId?: string;
  sentBack?: { by: string; at: string; note: string };
  history: VersionEntry<T>[]; // newest first
};

export const versionLabel = (e: Pick<VersionEntry, "v" | "minor">) => (e.minor ? `v${e.v}.${e.minor}` : `v${e.v}`);
export const docVersionLabel = (d: Versioned<unknown>) => versionLabel({ v: d.version, minor: d.minor });

/** Seed helper. `history` lists earlier releases newest first; `older` derives an earlier snapshot
    from a later one so seeded versions can be compared too. */
export const newDoc = <T,>(live: T | null, version = live ? 1 : 0, history: { at: string; by: string; note: string }[] = [], older?: (t: T, step: number) => T): Versioned<T> => {
  let snap = live;
  const entries: VersionEntry<T>[] = history.map((h, i) => {
    const e: VersionEntry<T> = { v: version - i, at: h.at, by: h.by, note: h.note, kind: "approved", snapshot: snap ?? undefined };
    if (snap && older) snap = older(clone(snap), i + 1);
    else if (i > 0) e.snapshot = undefined;
    return e;
  });
  // Demo history line (local mode only): the api build shows only the versions the server returned.
  if (__LOCAL_DATA__ && live && !entries.length && version > 0) entries.push({ v: version, at: hoursAgo(24 * 30), by: "Corporate L&D", note: "First release", kind: "approved", snapshot: live });
  return { live, version, draft: null, history: entries };
};

export const docState = (d: Versioned<unknown>): DocState =>
  d.requestId ? "review" : d.draft ? (d.sentBack ? "changes" : "draft") : d.live ? "live" : "new";

/** The copy the editor shows: the draft when there is one, otherwise the live version. */
export const working = <T,>(d: Versioned<T>): T | null => d.draft ?? d.live;
export const isLocked = (d: Versioned<unknown>) => !!d.requestId;

/** Applies an edit to the draft, creating it from the live version first. No-op while in review. */
export const editDoc = <T,>(d: Versioned<T>, fn: (t: T) => T, blank?: () => T): Versioned<T> => {
  if (d.requestId) return d;
  const base = d.draft ?? (d.live ? clone(d.live) : blank ? blank() : null);
  if (base === null) return d;
  const next = fn(base);
  // Changed back to what is live: no draft any more (so "Send for edit" goes away). Only when a live version exists.
  if (d.live && same(next, d.live)) return { ...d, draft: null, sentBack: undefined };
  return { ...d, draft: next };
};
/** Deep compare ignoring key order (and keys that are undefined). */
const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, stable(x)])) : v;
export const same = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
/** Sequence-only change: applied to live (and the draft) straight away, logged as a minor version. */
export const applySequence = <T,>(d: Versioned<T>, fn: (t: T) => T, by: string, note: string): Versioned<T> => {
  if (!d.live) return editDoc(d, fn);
  const live = fn(d.live);
  const minor = (d.minor ?? 0) + 1;
  return { ...d, live, minor, draft: d.draft ? fn(d.draft) : null, history: [{ v: d.version, minor, at: now(), by, note, kind: "sequence", snapshot: live }, ...d.history] };
};
export const discardDraft = <T,>(d: Versioned<T>): Versioned<T> => ({ ...d, draft: null, sentBack: undefined });
export const restoreDraft = <T,>(d: Versioned<T>, snap: T): Versioned<T> => (d.requestId ? d : { ...d, draft: clone(snap) });
export const markSubmitted = <T,>(d: Versioned<T>, requestId: string): Versioned<T> => ({ ...d, requestId, sentBack: undefined });
export const markApproved = <T,>(d: Versioned<T>, by: string, note: string, requestId?: string): Versioned<T> =>
  d.draft
    ? { live: d.draft, version: d.version + 1, minor: 0, draft: null, requestId: undefined, sentBack: undefined, history: [{ v: d.version + 1, at: now(), by, note, kind: "approved", snapshot: d.draft, requestId }, ...d.history] }
    : { ...d, requestId: undefined };
export const markSentBack = <T,>(d: Versioned<T>, by: string, note: string): Versioned<T> => ({ ...d, requestId: undefined, sentBack: { by, at: now(), note } });
export const markWithdrawn = <T,>(d: Versioned<T>): Versioned<T> => ({ ...d, requestId: undefined });
/** Change that needs no approval (e.g. masters): applied to live and logged. */
export const applyDirect = <T,>(d: Versioned<T>, next: T, by: string, note: string): Versioned<T> => ({
  ...d, live: next, version: d.version + 1, minor: 0, history: [{ v: d.version + 1, at: now(), by, note, kind: "direct", snapshot: next }, ...d.history],
});

/** Badge text and tone for a document state. */
export const stateBadge = (d: Versioned<unknown>): { label: string; tone: "neutral" | "info" | "warn" | "ok" | "bad" } => {
  switch (docState(d)) {
    case "new": return { label: "Not created", tone: "bad" };
    case "live": return { label: docVersionLabel(d), tone: "neutral" }; // no "Live" word: live is the normal state
    case "draft": return { label: d.live ? `Draft v${d.version + 1}` : "Draft", tone: "neutral" };
    case "review": return { label: "In review", tone: "info" };
    case "changes": return { label: "Changes requested", tone: "warn" };
  }
};
