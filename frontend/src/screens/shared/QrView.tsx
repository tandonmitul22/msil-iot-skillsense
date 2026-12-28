import { useMemo } from "react";
import { qrModules } from "@/lib/qr";

/** A real QR code of `value`, drawn as one SVG path on a white card with the quiet border a scanner needs. */
export function QrView({ value, size = 288, label = "QR code" }: { value: string; size?: number; label?: string }) {
  const m = useMemo(() => qrModules(value), [value]);
  const n = m.length, pad = 4;
  const d = m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + pad} ${y + pad}h1v1h-1z` : ""))).join("");
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n + pad * 2} ${n + pad * 2}`} shapeRendering="crispEdges" className="rounded-xl bg-white shadow-card">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The link a phone opens for a test: this app's address plus the test code. */
export const testLink = (code: string) => `${window.location.origin}/#/test/${code}`;
