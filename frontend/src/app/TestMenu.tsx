import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { CalendarClock, CheckCheck, FlaskConical, Play, RefreshCw, Sparkles, X } from "lucide-react";
import { stepPeople, personForRole } from "@/data/org";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/util";
import { toast, useAi, useSession } from "@/store/core";
import { useApprovals } from "@/store/approvals";
import { addDays, checkBatchDeadlines, currentApproval, daysBetween, isoDay, setClockShift, useEvaluation } from "@/store/evaluation";
import { runRefreshers } from "@/store/refreshers";
import { Button, Input, Switch } from "@/ui";

/* ---------- Test menu (TEMPORARY, testing only: app/flags.ts › TEST_MENU) ----------
   A round button in the bottom corner. It opens a small menu with helpers for testing: AI on or off, move "today"
   (to see refreshers fall due, time limits pass, schedule days come), approve everything that waits, give answers
   for open tests, and run the time-based checks now. */

/** "Today" as the test menu set it: days added to the real date. The app re-draws when it changes. */
export const useTestClock = create<{ shift: number; set: (n: number) => void }>((set) => ({
  shift: 0,
  set: (n) => { setClockShift(n); set({ shift: n }); },
}));

const realToday = () => isoDay(Date.now());
const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

/** Approves every setup request and every batch result that waits, acting as the people each step names. */
const approveEverything = () => {
  const S = useSession.getState();
  const me = S.personId;
  let n = 0;
  const actAs = (id: string) => useSession.setState({ personId: id });
  // Setup requests (trainings, pathways, papers, workflows, batches waiting to start, new employees).
  for (let guard = 0; guard < 200; guard++) {
    const r = useApprovals.getState().list.find((x) => x.status === "pending");
    if (!r) break;
    const cur = r.steps.find((s) => s.status === "pending");
    if (!cur) break;
    const roles = [cur.roleId, ...(cur.with ?? []).map((w) => w.roleId)];
    const people = [...new Set(roles.flatMap((role) => stepPeople(role, r.shopId, role === cur.roleId ? cur.people : undefined).map((p) => p.id)).concat(roles.map((role) => personForRole(role, r.shopId)?.id).filter((x): x is string => !!x)))];
    const before = JSON.stringify(r);
    for (const id of people) { actAs(id); useApprovals.getState().approve(r.id); if (JSON.stringify(useApprovals.getState().list.find((x) => x.id === r.id)) !== before) break; }
    const after = useApprovals.getState().list.find((x) => x.id === r.id);
    if (JSON.stringify(after) === before) break; // nobody could sign it: stop rather than loop
    if (after?.status !== "pending") n++;
  }
  // Batch results waiting for approval.
  for (let guard = 0; guard < 200; guard++) {
    const b = useEvaluation.getState().batches.find((x) => x.status === "Approval");
    if (!b) break;
    const step = currentApproval(b);
    if (!step) break;
    const roles = [step.roleId, ...((step as { with?: { roleId: string }[] }).with ?? []).map((w) => w.roleId)];
    const people = [...new Set([...(step.forId ? [step.forId] : []), ...roles.flatMap((role) => stepPeople(role, b.shopId).map((p) => p.id)), ...roles.map((role) => personForRole(role, b.shopId)?.id).filter((x): x is string => !!x)])];
    const before = JSON.stringify(b);
    for (const id of people) { actAs(id); useEvaluation.getState().approve(b.id); if (JSON.stringify(useEvaluation.getState().batches.find((x) => x.id === b.id)) !== before) break; }
    const after = useEvaluation.getState().batches.find((x) => x.id === b.id);
    if (JSON.stringify(after) === before) break;
    if (after?.status === "Done") n++;
  }
  actAs(me);
  return n;
};

export function TestMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const ai = useAi();
  const shift = useTestClock((s) => s.shift);
  const setShift = useTestClock((s) => s.set);
  const shopId = useSession((s) => s.shopId);
  const requests = useApprovals((s) => s.list);
  const batches = useEvaluation((s) => s.batches);
  const waiting = requests.filter((x) => x.status === "pending").length + batches.filter((b) => b.status === "Approval").length;
  const openTests = batches.filter((b) => (b.status === "Test open" || b.status === "Pre-test open") && b.share !== "paper" && b.share !== "screen");
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out); window.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", key); };
  }, [open]);
  const day = addDays(realToday(), shift);
  // Moving "today" also runs what depends on dates (refresher notices and automatic steps, approval time limits).
  const move = (n: number) => { setShift(n); runRefreshers(shopId, addDays(realToday(), n)); checkBatchDeadlines(); toast(n ? `Today is now ${fmt(addDays(realToday(), n))} (test)` : "Back to the real date", { tone: "info" }); };
  return (
    <div ref={ref} className="fixed bottom-5 left-[92px] z-(--z-popover)">
      {open && (
        <div role="dialog" aria-label="Test menu" className="absolute bottom-14 left-0 flex w-[340px] flex-col gap-3 rounded-[20px] bg-surface p-4 shadow-pop">
          <div className="flex items-center gap-2"><FlaskConical className="size-5 text-ai" /><b className="flex-1 text-[1.05em]">Test menu</b><span className="rounded-full bg-warn-soft px-2 py-0.5 text-[0.75em] font-bold text-warn-ink">Temporary</span><button type="button" aria-label="Close" onClick={() => setOpen(false)}><X className="size-4" /></button></div>
          <label className="flex items-center gap-2.5 rounded-[14px] bg-subtle px-3 py-2.5">
            <Sparkles className={cn("size-[18px]", ai ? "text-ai" : "text-fg-3")} /><span className="flex-1 font-semibold">AI features</span>
            <Switch checked={ai} onChange={(v) => { useSession.getState().setAi(v); toast(v ? "AI features on" : "AI off: everything still works without it", { tone: "info" }); }} label="AI features" />
          </label>
          <section className="flex flex-col gap-2 rounded-[14px] bg-subtle px-3 py-2.5">
            <span className="flex items-center gap-2 font-semibold"><CalendarClock className="size-[18px] text-primary-text" />Today is</span>
            <Input type="date" value={day} onChange={(e) => e.target.value && move(daysBetween(realToday(), e.target.value))} aria-label="Today is" />
            <div className="flex flex-wrap gap-1.5">
              {([["+1 day", 1], ["+1 week", 7], ["+1 month", 30], ["−1 day", -1]] as const).map(([l, n]) => <Button key={l} size="sm" variant="ghost" onClick={() => move(shift + n)}>{l}</Button>)}
              {shift !== 0 && <Button size="sm" onClick={() => move(0)}>Real date</Button>}
            </div>
            <span className="t-meta">{shift ? `${shift > 0 ? "+" : ""}${plural(shift, "day")} from the real date (${fmt(realToday())})` : "The real date"}</span>
          </section>
          <Button disabled={!waiting} onClick={() => { const n = approveEverything(); toast(n ? `${plural(n, "approval")} done` : "Nothing could be approved", { tone: n ? "ok" : "info" }); }}><CheckCheck /> Approve everything waiting{waiting ? ` (${waiting})` : ""}</Button>
          <Button disabled={!openTests.length} onClick={() => { openTests.forEach((b) => useEvaluation.getState().simulateAll(b.id)); toast(`Answers given in ${plural(openTests.length, "open test")}`, { tone: "ok" }); }}><Play /> Answer every open test{openTests.length ? ` (${openTests.length})` : ""}</Button>
          <Button variant="ghost" onClick={() => { const did = runRefreshers(shopId, day); checkBatchDeadlines(); toast(did.length ? did.join(" · ") : "Checks run: nothing due", { tone: "info" }); }}><RefreshCw /> Run date checks now</Button>
        </div>
      )}
      <button type="button" aria-label="Test menu (temporary)" title="Test menu (temporary, for testing)" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={cn("grid size-12 place-items-center rounded-full bg-ai text-white shadow-pop transition-opacity hover:opacity-100", open ? "opacity-100" : "opacity-60")}>
        <FlaskConical className="size-5" />
        {shift !== 0 && <span className="num absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-warn px-1 text-[11px] font-bold text-white">{shift > 0 ? "+" : ""}{shift}</span>}
      </button>
    </div>
  );
}
