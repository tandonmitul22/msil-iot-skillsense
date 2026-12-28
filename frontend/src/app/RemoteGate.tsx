import type { ReactNode } from "react";
import { CloudOff } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { isApi } from "@/api/mode";
import { loadSlice, useRemote, type SliceName, type SliceStatus } from "@/api/remote";
import { Button, EmptyState } from "@/ui";
import { PageSkeleton, type SkeletonKind } from "@/ui/Skeleton";

/** Loading and error states for a screen that reads lists (api mode). The first load shows the page's skeleton;
    a failed load shows what went wrong and a retry. Later reloads keep the page on screen. Local mode: the page. */
export function RemoteGate({ slices, kind, children }: { slices: SliceName[]; kind: SkeletonKind; children: ReactNode }) {
  if (!isApi()) return <>{children}</>;
  return <Gate slices={slices} kind={kind}>{children}</Gate>;
}

// One shared object, so the selector returns equal arrays while nothing changes.
const IDLE: SliceStatus = { state: "idle" };

function Gate({ slices, kind, children }: { slices: SliceName[]; kind: SkeletonKind; children: ReactNode }) {
  const states = useRemote(useShallow((r) => slices.map((n) => r.slices[n] ?? IDLE)));
  const failed = slices.filter((_, i) => states[i].state === "error");
  if (failed.length) {
    const why = [...new Set(failed.map((n) => states[slices.indexOf(n)].error).filter(Boolean))].join(" ");
    const retry = () => failed.forEach((n) => void loadSlice(n).catch(() => undefined));
    return (
      <div role="alert" className="grid h-full place-items-center">
        <EmptyState icon={<CloudOff />} title="This page could not load" body={why || "The server did not answer."} action={<Button variant="primary" onClick={retry}>Try again</Button>} />
      </div>
    );
  }
  if (states.some((s) => s.state !== "ready")) return <PageSkeleton kind={kind} />;
  return <>{children}</>;
}
