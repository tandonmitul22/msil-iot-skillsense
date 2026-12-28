import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

/* Hash router. Paths look like "#/pathways/FTE" with an optional "?a=1&b" query. */

const readFull = () => {
  const h = window.location.hash.replace(/^#/, "");
  return h.startsWith("/") ? h : "/";
};
const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

/** Current path without the query, e.g. "/content/PA-AS1%3ATR-022". */
export const usePath = () => useSyncExternalStore(subscribe, readFull).split("?")[0];
/** Path split into decoded segments: "/content/PA-AS1%3ATR-022" → ["content", "PA-AS1:TR-022"]. */
export const useSegments = () => {
  const p = usePath();
  return useMemo(() => p.split("/").filter(Boolean).map(decodeURIComponent), [p]);
};
/** Query parameters of the current hash. */
export const useQuery = () => {
  const q = useSyncExternalStore(subscribe, readFull).split("?")[1] ?? "";
  return useMemo(() => new URLSearchParams(q), [q]);
};

export const navigate = (path: string, opts: { replace?: boolean } = {}) => {
  if (readFull() === path) return;
  if (opts.replace) window.history.replaceState(null, "", `#${path}`), window.dispatchEvent(new HashChangeEvent("hashchange"));
  else window.location.hash = path;
};

/* Scroll position: a new page opens at the top; going back (Back arrow, crumb or browser Back) returns to where
   you were. This listener is added before React subscribes, so it still sees the old page and can save its scroll. */
const scrollRoot = () => document.querySelector<HTMLElement>("[data-scroll-root]");
const scrollMemo = new Map<string, number>();
const trail: string[] = [];
let lastPath = readFull().split("?")[0];
window.addEventListener("hashchange", () => {
  const to = readFull().split("?")[0];
  if (to === lastPath) return; // only the query changed: stay where you are
  scrollMemo.set(lastPath, scrollRoot()?.scrollTop ?? 0);
  const back = trail[trail.length - 1] === to;
  if (back) trail.pop(); else trail.push(lastPath);
  if (trail.length > 50) trail.shift();
  lastPath = to;
  const y = back ? scrollMemo.get(to) ?? 0 : 0;
  requestAnimationFrame(() => requestAnimationFrame(() => scrollRoot()?.scrollTo({ top: y })));
});

export function Link({ to, onClick, ...p }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return (
    <a
      href={`#${to}`}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      {...p}
    />
  );
}
