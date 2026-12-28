/* Generic setters (`set(key, fn)`, `update(id, fn)`, `edit(id, fn)`) take a function, which cannot cross HTTP.
   The api path compares the state before and after the call and sends one request per change. */

export type ListDiff<T> = { added: T[]; removed: T[]; changed: { before: T; after: T }[] };

/** What changed between two lists of rows with ids. Rows are compared by value (JSON). */
export function listDiff<T>(before: readonly T[], after: readonly T[], id: (x: T) => string): ListDiff<T> {
  const old = new Map(before.map((x) => [id(x), x]));
  const now = new Map(after.map((x) => [id(x), x]));
  const added = after.filter((x) => !old.has(id(x)));
  const removed = before.filter((x) => !now.has(id(x)));
  const changed = after
    .filter((x) => old.has(id(x)) && JSON.stringify(old.get(id(x))) !== JSON.stringify(x))
    .map((x) => ({ before: old.get(id(x))!, after: x }));
  return { added, removed, changed };
}

/** Keys of an object whose values differ (shallow, by JSON). */
export const changedKeys = <T extends object>(before: T, after: T): (keyof T)[] =>
  (Object.keys({ ...before, ...after }) as (keyof T)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
