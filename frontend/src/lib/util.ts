let n = 0;
/** Short unique id with an optional prefix. */
export const uid = (prefix = "x") => `${prefix}-${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const now = () => new Date().toISOString();

/** "14 Mar 2025" */
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
/** "14 Mar, 10:42" */
export const fmtStamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
/** "5m", "3h", "2d", or a date after a week. */
export const fmtAgo = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
};
/** ISO timestamp some hours in the past, for seed data. */
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

export const fmtHours = (h: number) => (h <= 0 ? "0 h" : h < 1 ? `${Math.round(h * 60)} min` : `${+h.toFixed(2)} h`);
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const clone = <T,>(v: T): T => structuredClone(v);

/** Seconds left of a time limit for one person. Null = no limit, or the clock has not started. Counts from the stored
    start time, so a page reload keeps the clock. shortcut: client clock, replace with server time when there is a backend. */
export const secondsLeft = (startedAt: string | undefined, limitMin: number | undefined, nowMs = Date.now()): number | null =>
  !limitMin || !startedAt ? null : Math.max(0, Math.round(limitMin * 60 - (nowMs - new Date(startedAt).getTime()) / 1000));
/** "12:05" */
export const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Moves an array item; returns a new array. */
export const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  const [it] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, it);
  return next;
};
