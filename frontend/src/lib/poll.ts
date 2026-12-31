/* Short polling for live screens (issue 5): no WebSockets, no SSE. Runs only while the tab is visible, runs once
   more when the tab comes back, and stops when the screen closes. */

import { useEffect, useRef } from "react";

/** Calls `fn` every `ms` while the tab is visible and `enabled` is true. The latest `fn` is used each time. */
export function usePoll(fn: () => void | Promise<unknown>, ms: number, enabled = true): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    let busy = false;
    const tick = () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      Promise.resolve()
        .then(() => ref.current())
        .catch(() => undefined)
        .finally(() => { busy = false; });
    };
    const t = setInterval(tick, ms);
    const back = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); };
  }, [ms, enabled]);
}
