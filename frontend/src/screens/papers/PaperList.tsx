import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Copy, FileText, ListChecks, RefreshCw } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate, useQuery } from "@/lib/router";
import { plural } from "@/lib/util";
import { useShop } from "@/store/core";
import { useMyAssessmentPaperRows, useMyPaperRows, type AssessmentPaperRow, type PaperRow, type PaperStatus } from "@/store/papers";
import { useHeads } from "@/store/trainings";
import { Badge, EmptyState, Select, buttonClass, type Tone } from "@/ui";
import { Help, Tabs } from "@/ui/overlay";
import { FormatTile } from "../shared/bits";

const CARD_MIN = 560, GAP = 12;
const ORDER: PaperStatus[] = ["missing", "copy", "changes", "wis", "draft", "review", "live"];
const FILTERS: { id: string; label: string; match: PaperStatus[]; tone?: "bad" | "warn" }[] = [
  { id: "todo", label: "To write", match: ["missing", "copy"], tone: "bad" },
  { id: "changes", label: "Returned", match: ["changes"], tone: "warn" },
  { id: "wis", label: "WIS changed", match: ["wis"], tone: "warn" },
  { id: "draft", label: "Drafts", match: ["draft"] },
  { id: "review", label: "In review", match: ["review"] },
  { id: "live", label: "Approved", match: ["live"] },
];
/** Counts shown on a closed station card, e.g. "4 to start · 1 WIS changed · 3 approved". */
const SUMMARY: { match: PaperStatus[]; label: string; tone: Tone }[] = [
  { match: ["missing", "copy"], label: "to start", tone: "bad" },
  { match: ["changes"], label: "returned", tone: "warn" },
  { match: ["wis"], label: "WIS changed", tone: "d" },
  { match: ["draft"], label: "draft", tone: "neutral" },
  { match: ["review"], label: "in review", tone: "info" },
  { match: ["live"], label: "approved", tone: "ok" },
];

/** What a paper needs next: a button when work must start, else its status. */
function Next({ r }: { r: PaperRow }) {
  if (r.status === "missing") return <span className={buttonClass("primary", "sm")}>Write paper</span>;
  if (r.status === "copy") return <span className={buttonClass("accent", "sm")}><Copy /> Write from copy</span>;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <Badge tone={r.badge.tone}>{r.badge.label}</Badge>
      {r.status === "wis" ? <span className={buttonClass("primary", "sm")}><RefreshCw /> Update</span> : <ChevronRight className="size-5 text-fg-3" />}
    </span>
  );
}

/** Work list of the papers the signed-in person owns (by paper type). Nobody sees other people's papers here. */
export default function PaperList() {
  const shop = useShop();
  const mine = useMyPaperRows(shop.id);
  const myA = useMyAssessmentPaperRows(shop.id);
  const heads = useHeads(shop.id);
  const query = useQuery();
  const [filter, setFilter] = useState<string>(query.get("todo") === "1" ? "todo" : "all");
  const [section, setSection] = useState("");
  // Station-specific trainings (one checklist per station) start closed; these are the ones opened.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const base = mine.filter((r) => !section || r.training.headId === section);
  const aBase = section ? [] : myA; // assessments have no list section
  const count = (f: (typeof FILTERS)[number]) => base.filter((r) => f.match.includes(r.status)).length + aBase.filter((r) => f.match.includes(r.status)).length;
  const active = FILTERS.find((f) => f.id === filter);
  // What the numbers on the tabs count (28 Dec): papers, not trainings.
  const nTrainings = new Set(base.map((r) => r.training.id)).size, nStation = base.filter((r) => r.station).length;
  const countLine = `${plural(base.length + aBase.length, "paper")} across ${plural(nTrainings, "training")}${nStation ? `, ${nStation} of them station papers` : ""}${aBase.length ? `, plus ${plural(aBase.length, "assessment")}` : ""}`;
  const shown = active ? base.filter((r) => active.match.includes(r.status)) : base;
  const aShown = active ? aBase.filter((r) => active.match.includes(r.status)) : aBase;
  const byTraining = useMemo(() => {
    const m = new Map<string, PaperRow[]>();
    [...shown].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).forEach((r) => m.set(r.training.id, [...(m.get(r.training.id) ?? []), r]));
    return [...m.entries()].sort((a, b) => ORDER.indexOf(a[1][0].status) - ORDER.indexOf(b[1][0].status));
  }, [shown]);
  const isStations = (list: PaperRow[]) => list.length > 1 && list.some((r) => r.station);
  // Short grey line under a paper: which one it is (in a list), its size, and where a copy comes from.
  const meta = (r: PaperRow, inList: boolean) => [
    r.station ?? (r.variant === "refresher" ? "Refresher paper" : inList ? "Paper" : ""),
    r.questions > 0 && plural(r.questions, r.station ? "step" : "question"),
    r.status === "copy" && r.copyFrom && `Copy of ${r.copyFrom.label}`,
  ].filter(Boolean).join(" · ");
  const open = (r: PaperRow) => navigate(`/papers/${encodeURIComponent(r.key)}`);
  // As many columns as fit at 560 px each (like the old grid), at least one.
  const wrap = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(2);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setCols(Math.max(1, Math.floor((e.contentRect.width + GAP) / (CARD_MIN + GAP)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Each card goes to the column that is shortest so far (by rough card height), keeping the sorted order.
  // Station cards count as closed, so opening one never moves the other cards to another column.
  const columns = useMemo(() => {
    const out: (typeof byTraining)[] = Array.from({ length: cols }, () => []);
    const h = Array<number>(cols).fill(0);
    byTraining.forEach((g) => {
      const list = g[1];
      const i = h.indexOf(Math.min(...h));
      out[i].push(g);
      h[i] += (list.length === 1 || isStations(list) ? 72 : 72 + list.length * 44) + GAP;
    });
    return out;
  }, [byTraining, cols]);

  const card = ([tid, list]: (typeof byTraining)[number]) => {
    const t = list[0].training;
    const head = (sub?: string) => (
      <>
        <FormatTile format={t.format} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[1.125em]">{t.name}</span>
          {sub && <span className="block truncate text-[0.875em] font-semibold text-fg-3">{sub}</span>}
        </span>
      </>
    );
    const rows = (
      <ul className="flex flex-col gap-0.5">
        {list.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={() => open(r)} className="flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2 text-left hover:bg-subtle">
              <span className="min-w-0 flex-1 truncate font-semibold">{meta(r, true)}</span>
              <Next r={r} />
            </button>
          </li>
        ))}
      </ul>
    );
    if (list.length === 1) return (
      <button key={tid} type="button" onClick={() => open(list[0])} className="card-b flex items-center gap-3 px-4 py-3.5 text-left transition-shadow hover:shadow-pop">
        {head(meta(list[0], false) || "Not started")}
        <Next r={list[0]} />
      </button>
    );
    if (isStations(list)) {
      const on = expanded.has(tid);
      return (
        <section key={tid} className="card-b overflow-hidden">
          <button type="button" aria-expanded={on} onClick={() => toggle(tid)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-subtle/60">
            {head(plural(list.length, "station"))}
            {!on && (
              <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {SUMMARY.map((s) => { const n = list.filter((r) => s.match.includes(r.status)).length; return n ? <Badge key={s.label} tone={s.tone}>{n} {s.label}</Badge> : null; })}
              </span>
            )}
            <ChevronDown className={cn("size-5 shrink-0 text-fg-3 transition-transform", on && "rotate-180")} />
          </button>
          {on && <div className="mx-4 mb-2 border-t border-line pt-2">{rows}</div>}
        </section>
      );
    }
    return (
      <section key={tid} className="card-b px-4 pt-3.5 pb-2">
        <div className="mb-2 flex items-center gap-3">{head(plural(list.length, "paper"))}</div>
        {rows}
      </section>
    );
  };

  const assessmentCard = (r: AssessmentPaperRow) => (
    <button key={r.key} type="button" onClick={() => navigate(`/papers/${encodeURIComponent(r.key)}`)} className="card-b flex items-center gap-3 px-4 py-3.5 text-left transition-shadow hover:shadow-pop">
      <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary-text [&_svg]:size-6"><ListChecks /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-[1.125em]">{r.a.name || r.a.code}</span>
        <span className="block truncate text-[0.875em] font-semibold text-fg-3">{r.status === "missing" ? "Not started" : `${r.okng ? "OK/NG sheet" : "Question bank"} · ${plural(r.questions, r.okng ? "point" : "question")}`}</span>
      </span>
      {r.status === "missing" ? <span className={buttonClass("primary", "sm")}>Write paper</span> : <span className="flex shrink-0 items-center gap-2"><Badge tone={r.badge.tone}>{r.badge.label}</Badge><ChevronRight className="size-5 text-fg-3" /></span>}
    </button>
  );

  return (
    <Page title="Papers" icon={<FileText />} help="The question papers and OJT checklists you write for this shop's pathways.">
      {mine.length + myA.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Tabs value={filter} onChange={setFilter} tabs={[
            { value: "all", label: "All", count: base.length + aBase.length },
            ...FILTERS.filter((f) => f.id === filter || count(f) > 0).map((f) => ({ value: f.id, label: f.label, count: count(f), tone: f.tone })),
          ]} />
          <span className="flex items-center gap-1.5 text-fg-2">{countLine}<Help>All counts papers you own. To write: not started. WIS changed: the work instruction (WIS) has a newer revision, so the checklist must be updated. Approved: in use.</Help></span>
          {heads.length > 1 && (
            <Select className="ml-auto w-56" aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          )}
        </div>
      )}
      {!byTraining.length && !aShown.length && <EmptyState icon={<FileText />} title={mine.length + myA.length ? "Nothing here" : "No papers for you in this shop"} />}
      {/* Cards stack in columns (each card goes to the shortest column), so a short card leaves no gap. */}
      <div ref={wrap} className="flex items-start gap-3">
        {columns.map((col, ci) => <div key={ci} className="stagger flex min-w-0 flex-1 flex-col gap-3">{col.map(card)}</div>)}
      </div>
      {aShown.length > 0 && (
        <section className="mt-6">
          <h2 className="t-section mb-3">Assessments</h2>
          <div className="stagger grid items-start gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{aShown.map(assessmentCard)}</div>
        </section>
      )}
    </Page>
  );
}
