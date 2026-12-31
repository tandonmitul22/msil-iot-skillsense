import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { qrModules } from "@/lib/qr";

/** A real QR code of `value`, drawn as one SVG path on a white card with the quiet border a scanner needs.
    Click it to show it full screen (issue 42); the ✕ button or Esc closes it. */
export function QrView({ value, size = 288, label = "QR code" }: { value: string; size?: number; label?: string }) {
  const m = useMemo(() => qrModules(value), [value]);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [full]);
  const n = m.length, pad = 4;
  const d = m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + pad} ${y + pad}h1v1h-1z` : ""))).join("");
  const svg = (px: number | string) => (
    <svg role="img" aria-label={label} width={px} height={px} viewBox={`0 0 ${n + pad * 2} ${n + pad * 2}`} shapeRendering="crispEdges" className="rounded-xl bg-white shadow-card">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
  return (
    <>
      <button type="button" title="Show full screen" aria-label="Show QR code full screen" onClick={() => setFull(true)} className="cursor-zoom-in rounded-xl">{svg(size)}</button>
      {full && (
        <div role="dialog" aria-label="QR code full screen" className="fixed inset-0 z-(--z-popover) grid place-items-center bg-white" onClick={() => setFull(false)}>
          <button type="button" aria-label="Close full screen" onClick={() => setFull(false)} className="absolute top-5 right-5 grid size-14 place-items-center rounded-full bg-subtle text-fg shadow-card hover:bg-hover"><X className="size-7" /></button>
          <div onClick={(e) => e.stopPropagation()}>{svg("min(88vh, 88vw)")}</div>
        </div>
      )}
    </>
  );
}

/** The link a phone opens for a test: this app's address plus the test code. */
export const testLink = (code: string) => `${window.location.origin}/#/test/${code}`;
