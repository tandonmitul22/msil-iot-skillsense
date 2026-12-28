import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { daysBetween, today } from "@/store/evaluation";

/* One day of a schedule timeline: a date block on the left (day number, month and weekday, "Day n" or a label, Done / Next / Today)
   and the day's items on the right, with a line between days and a "n days later" note. Used by the Teach step of a training
   batch and by the Schedule step of an assessment run, so both look the same. */
export const gapLabel = (n: number) => {
  if (n <= 1) return "Next day";
  if (n >= 28) { const m = Math.max(1, Math.round(n / 30)); return `${m} month${m > 1 ? "s" : ""} later`; }
  if (n % 7 === 0) return `${n / 7} week${n > 7 ? "s" : ""} later`;
  return `${n} days later`;
};

export function DayShell({ index, last, date, prevDate, state, label, children }: {
  index: number; last: boolean; date: string; prevDate?: string; state: "done" | "now" | "todo"; label: string; children: ReactNode;
}) {
  const dt = new Date(date);
  const done = state === "done", now = state === "now";
  return (
    <li>
      {index > 0 && prevDate && <div className="t-meta py-2 pl-[146px] font-bold">{gapLabel(daysBetween(prevDate, date))}</div>}
      <div className="relative grid grid-cols-[130px_minmax(0,1fr)] gap-4">
        {!last && <span aria-hidden className="absolute top-[96px] -bottom-9 left-[64px] w-0.5 bg-line-strong" />}
        <div className={cn("h-fit rounded-[16px] px-2 py-2.5 text-center", done ? "bg-ok-soft text-ok-ink" : now ? "bg-primary text-white" : "bg-subtle text-fg")}>
          <div className="num text-[1.9em] leading-none font-extrabold">{dt.toLocaleDateString("en-GB", { day: "2-digit" })}</div>
          <div className="mt-0.5 font-bold">{dt.toLocaleDateString("en-GB", { month: "short" })} · {dt.toLocaleDateString("en-GB", { weekday: "short" })}</div>
          <div className={cn("mt-0.5 text-[0.72em] font-extrabold tracking-wide uppercase", !done && !now && "text-fg-3")}>{label}{date === today() ? " · Today" : done ? " · Done" : now ? " · Next" : ""}</div>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 pb-1">{children}</div>
      </div>
    </li>
  );
}
