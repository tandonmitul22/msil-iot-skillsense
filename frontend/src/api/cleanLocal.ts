/* api mode, first load in this browser: drop what the local-mode (prototype) build left in storage, so old demo
   addresses and tile settings do not leak into the real app. Runs once (marker key), before any screen module reads
   storage, so main.tsx imports it ahead of App. The display size (skillsense.uiScale) is a device preference and stays. */

import { isApi } from "./mode";

const MARKER = "skillsense.storage";
const VERSION = "api-1";
/** Keys the local-mode build wrote: start mode, last page per mode, Overview tiles. */
const LOCAL_KEYS = ["sk-start", "sk-last-training", "sk-last-setup", "skillsense.overview.tiles"];
const LOCAL_PREFIXES = ["sk-last-"];

export function cleanLocalStorage(): void {
  if (!isApi()) return;
  try {
    if (localStorage.getItem(MARKER) === VERSION) return;
    const drop = new Set(LOCAL_KEYS);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && LOCAL_PREFIXES.some((p) => k.startsWith(p))) drop.add(k);
    }
    drop.forEach((k) => localStorage.removeItem(k));
    sessionStorage.removeItem("skillsense.newPathwayName");
    localStorage.setItem(MARKER, VERSION);
  } catch {
    /* storage blocked: nothing was kept either */
  }
}

cleanLocalStorage();
