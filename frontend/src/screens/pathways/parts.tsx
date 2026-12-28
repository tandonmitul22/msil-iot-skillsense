import { ClipboardCheck, FileCheck2, GitFork, HardHat, MapPin, Presentation, Wrench } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Stage, StageType } from "@/store/pathways";

export const STAGE_ICON: Record<StageType, typeof Presentation> = { Classroom: Presentation, Test: FileCheck2, OJT: HardHat, Practical: Wrench, Allocation: MapPin, Decision: GitFork };
export const STAGE_TONE: Record<StageType, string> = { Classroom: "var(--primary)", Test: "var(--primary)", OJT: "var(--lane-d)", Practical: "var(--lane-c)", Allocation: "var(--lane-a)", Decision: "var(--accent)" };

/** Stages as a row of round nodes on a line (Duolingo-like path). */
export function StagePath({ stages, compact, selected, onSelect }: { stages: Stage[]; compact?: boolean; selected?: string; onSelect?: (id: string) => void }) {
  return (
    <div className="relative flex items-start gap-0">
      <span className={cn("absolute right-4 left-4 h-1 rounded-full bg-line", compact ? "top-[15px]" : "top-[25px]")} />
      {stages.map((s) => {
        const I = STAGE_ICON[s.type];
        const on = selected === s.id;
        const inner = (
          <>
            <span className={cn("grid place-items-center rounded-full text-white transition-transform", compact ? "size-8 [&_svg]:size-4" : "size-[52px] [&_svg]:size-6", onSelect && "hover:scale-105", on && "pulse-b")}
              style={{ background: STAGE_TONE[s.type], boxShadow: `0 3px 0 color-mix(in srgb, ${STAGE_TONE[s.type]} 60%, black)${on ? ", 0 0 0 4px #fff, 0 0 0 7px var(--primary)" : ""}` }}>
              <I />
            </span>
            {!compact && <span className={cn("line-clamp-2 max-w-[110px] text-center text-[0.875em] leading-tight font-bold", on ? "text-primary-text" : "text-fg-2")}>{s.name}</span>}
          </>
        );
        const cls = "relative z-(--z-raised) flex min-w-0 flex-1 flex-col items-center gap-1";
        return onSelect
          ? <button key={s.id} type="button" onClick={() => onSelect(s.id)} title={`${s.name} · ${s.type}`} className={cls}>{inner}</button>
          : <span key={s.id} title={`${s.name} · ${s.type}`} className={cls}>{inner}</span>;
      })}
    </div>
  );
}

export const LaneDot = ({ lane, className }: { lane: string; className?: string }) => (
  <span className={cn("grid size-7 shrink-0 place-items-center rounded-[9px] text-[12px] font-extrabold text-white", className)} style={{ background: `var(--lane-${lane.toLowerCase()})` }}>{lane}</span>
);
export const STAGE_ICON_CHECK = ClipboardCheck;
