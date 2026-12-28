import { useEffect } from "react";
import { create } from "zustand";

/* ---------- UI scale ----------
   The layouts are drawn for a ~1700 × 880 CSS-pixel window. Smaller windows (e.g. a 1920 × 1200
   screen at 150 % Windows scaling = 1280 × 800 CSS px, or a 1366 × 768 laptop) get the whole UI
   zoomed down so it looks like the browser at 75–90 %, without the user touching browser zoom.
   Rule: zoom = min(width / 1700, height / 880), rounded down to 5 % steps, between 75 % and 100 %.
   Browser zoom (Ctrl + / −) changes the CSS window size, so "Auto" follows it and never doubles up.
   The person can override Auto in the user menu; the choice is kept in this browser.
   Applied with CSS `zoom` on <html>; `--zoom` lets `vh` sizes and drag offsets compensate. */

export const DESIGN_W = 1700;
export const DESIGN_H = 880;
export const MIN_ZOOM = 0.75;
export const SCALE_CHOICES = [0.75, 0.8, 0.9, 1, 1.1] as const;
export type ScalePref = "auto" | (typeof SCALE_CHOICES)[number];
const KEY = "skillsense.uiScale";

export const autoZoom = (w = window.innerWidth, h = window.innerHeight) => {
  const z = Math.min(w / DESIGN_W, h / DESIGN_H, 1);
  return Math.max(MIN_ZOOM, Math.floor(z * 20 + 1e-6) / 20);
};
const readPref = (): ScalePref => {
  const v = localStorage.getItem(KEY);
  const n = Number(v);
  return v && v !== "auto" && (SCALE_CHOICES as readonly number[]).includes(n) ? (n as ScalePref) : "auto";
};

type State = { pref: ScalePref; auto: number; zoom: number; setPref: (p: ScalePref) => void; refresh: () => void };
export const useScale = create<State>((set, get) => ({
  pref: readPref(),
  auto: autoZoom(),
  zoom: 1,
  setPref: (pref) => { localStorage.setItem(KEY, String(pref)); set({ pref }); get().refresh(); },
  refresh: () => { const auto = autoZoom(); const { pref } = get(); set({ auto, zoom: pref === "auto" ? auto : pref }); },
}));
/** Current zoom, for code that converts screen pixels (pointer deltas) to layout pixels. */
export const getZoom = () => useScale.getState().zoom || 1;

/** Applies the zoom to <html> while mounted (the app), and resets it on unmount (style boards). */
export function useApplyScale(on: boolean) {
  const zoom = useScale((s) => s.zoom);
  useEffect(() => {
    const r = () => useScale.getState().refresh();
    r();
    window.addEventListener("resize", r);
    return () => window.removeEventListener("resize", r);
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    const z = on ? zoom : 1;
    el.style.zoom = z === 1 ? "" : String(z);
    el.style.setProperty("--zoom", String(z));
  }, [on, zoom]);
}
