import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/* Skeleton loading: grey shapes in the page's own layout, with a soft shimmer, while the page loads.
   The page then fades in over the same places (skeleton handoff), so the eye never loses its spot.
   Shown the first time a page opens in a session only; pages seen before open at once. */

const Bar = ({ className }: { className?: string }) => <span aria-hidden="true" className={cn("shimmer block rounded-full", className)} />;
const Block = ({ className }: { className?: string }) => <span aria-hidden="true" className={cn("shimmer block rounded-[14px]", className)} />;

const HeaderCard = () => (
  <div className="card-b flex items-center gap-3 px-5 py-4"><Block className="size-11" /><Bar className="h-7 w-64" /><span className="flex-1" /><Bar className="h-10 w-28" /><Bar className="h-10 w-32" /></div>
);
const TableCard = ({ rows = 4 }: { rows?: number }) => (
  <div className="card-b overflow-hidden">
    <div className="flex items-center gap-3 bg-subtle/70 px-5 py-3.5"><Block className="size-6 rounded-[8px]" /><Bar className="h-5 w-48" /></div>
    <div className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-6 border-t border-line px-5 py-3.5"><Bar className="h-4 w-56" /><Bar className="h-4 w-24" /><Bar className="h-4 w-10" /><span className="flex-1" /><Bar className="h-8 w-28" /></div>
      ))}
    </div>
  </div>
);
const ListCard = () => (
  <div className="card-b overflow-hidden">
    <div className="bg-subtle/70 px-5 py-3.5"><Bar className="h-5 w-52" /></div>
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 p-5">
      {Array.from({ length: 6 }, (_, i) => <div key={i} className="flex items-center gap-3"><Block className="size-9" /><span className="flex flex-1 flex-col gap-2"><Bar className="h-4 w-2/3" /><Bar className="h-3 w-1/2" /></span></div>)}
    </div>
  </div>
);

export type SkeletonKind = "table" | "list" | "detail" | "home";
export function PageSkeleton({ kind }: { kind: SkeletonKind }) {
  return (
    <div role="status" aria-label="Loading" className="h-full overflow-hidden px-4 pt-1">
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        {kind === "home" ? (
          <div className="grid grid-cols-[minmax(0,1fr)_380px] gap-3">
            <div className="flex flex-col gap-3"><HeaderCard /><div className="card-b grid grid-cols-4 gap-2 p-5">{[0, 1, 2, 3].map((i) => <Block key={i} className="h-24" />)}</div><div className="grid grid-cols-2 gap-3">{[0, 1, 2, 3, 4, 5].map((i) => <Block key={i} className="h-20 rounded-[20px]" />)}</div></div>
            <div className="flex flex-col gap-3"><TableCard rows={4} /><TableCard rows={3} /></div>
          </div>
        ) : kind === "detail" ? (
          <><HeaderCard /><div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3"><TableCard rows={6} /><div className="flex flex-col gap-3"><TableCard rows={3} /><TableCard rows={2} /></div></div></>
        ) : kind === "list" ? (
          <><HeaderCard /><ListCard /><ListCard /></>
        ) : (
          <><HeaderCard /><TableCard rows={4} /><TableCard rows={2} /><TableCard rows={3} /></>
        )}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}

const seen = new Set<string>();
/** Shows the page's skeleton for a moment the first time `path` opens, then hands over to the page. */
export function SkeletonGate({ path, kind, children, ms = 420 }: { path: string; kind: SkeletonKind; children: ReactNode; ms?: number }) {
  const [loading, setLoading] = useState(!seen.has(path));
  const first = useRef(true);
  useEffect(() => {
    if (seen.has(path)) { setLoading(false); return; }
    setLoading(true);
    const t = setTimeout(() => { seen.add(path); setLoading(false); }, first.current ? ms + 180 : ms);
    first.current = false;
    return () => clearTimeout(t);
  }, [path, ms]);
  // Straight after a skeleton the fade is the only motion: the page settle and the row stagger are skipped
  // (finished at once, so nothing restarts later). Pages opened without a skeleton keep their entrance.
  const box = useRef<HTMLDivElement>(null);
  const wasLoading = useRef(loading);
  const revealed = wasLoading.current && !loading;
  wasLoading.current = loading;
  const faded = useRef(false); // keeps the fade class once set, so a re-render doesn't cut the fade short
  if (revealed) faded.current = true;
  useLayoutEffect(() => {
    if (!revealed || !box.current) return;
    box.current.querySelectorAll<HTMLElement>(".page-enter, .stagger > *").forEach((el) => el.getAnimations().forEach((a) => a.finish()));
  });
  if (loading) return <PageSkeleton kind={kind} />;
  return <div ref={box} className={cn("h-full", faded.current && "sk-reveal")}>{children}</div>;
}
