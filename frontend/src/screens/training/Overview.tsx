import { ApplyButton, useApplied } from "@/lib/applied";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, BarChart3, GripHorizontal, Sparkles, Download, FileSpreadsheet, Grid3x3, MoreHorizontal, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { downloadCsv } from "@/lib/sheets";
import { plural } from "@/lib/util";
import { useAi, useShop } from "@/store/core";
import { batchPaper, batchPath, finalScoreOf, hasSubMark, isDone, missLabel, missText, missesOf, passMark, subMarkOf, requiredFor, scoreOf, stateOf, today, useEvaluation, useRefreshersDue, useWaiting, type Batch, type Score } from "@/store/evaluation";
import { useMasters } from "@/store/masters";
import { usePathways } from "@/store/pathways";
import { usePeople, type Employee } from "@/store/people";
import { trainingById, useTrainings } from "@/store/trainings";
import { Button, Segmented, Select } from "@/ui";
import { CatBadge, HeadBar } from "@/ui/b";
import { Donut, HBars, HeatLegend, LineChart, VBars, heat } from "@/ui/charts";
import { Menu, Sheet } from "@/ui/overlay";
import { KPIS, SPAN, TileDialog, VIEWS, newTile, tileTitle, useTiles, type DimId, type KpiId, type TileCfg, type ViewId } from "./OverviewTiles";
import { CatDots, fmtDay } from "./shared";
import { AssessmentOverview } from "../assessments/Strips";

/* Training Overview: how batches did. Shop-wide charts on top, then one batch in detail with its
   employee × sub-topic matrix. A name opens that employee's profile (their own analysis). */

const rateColor = (p: number) => (p >= 80 ? "var(--ok)" : p >= 60 ? "var(--accent)" : "var(--bad)");
const EVALUATED = ["Scoring", "Approval", "Done"];
type Row = { e: Employee; s: Score | null; pre: Score | null };

const Card = ({ title, icon, tone, aside, className, children }: { title: ReactNode; icon: ReactNode; tone: string; aside?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={cn("card-b flex min-w-0 flex-col", className)}>
    <HeadBar tone={tone}><span className="[&_svg]:size-5" style={{ color: `var(--${tone === "primary" ? "primary-text" : tone})` }}>{icon}</span><h2 className="t-section flex-1 truncate">{title}</h2>{aside}</HeadBar>
    <div className="flex flex-1 flex-col gap-3 p-4">{children}</div>
  </section>
);
const Kpi = ({ label, value, note, tone, className, menu }: { label: string; value: ReactNode; note?: string; tone: string; className?: string; menu?: ReactNode }) => (
  <div className={cn("card-b flex items-center gap-3 px-4 py-3", className)}>
    <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: `var(--${tone})` }} />
    <span className="min-w-0 flex-1"><span className="t-label block truncate">{label}</span><span className="flex items-baseline gap-1.5"><span className="num text-[1.8em] leading-none">{value}</span>{note && <span className="t-meta truncate">{note}</span>}</span></span>
    {menu}
  </div>
);


type DataRow = { key: string; label: string; sub?: string; value: number | null; note?: string; color?: string; onClick?: () => void };
const PALETTE = ["var(--primary)", "var(--ok)", "var(--accent)", "var(--lane-c)", "var(--lane-d)", "var(--ai)", "var(--warn)", "var(--bad)"];
const pctOf = (p: number, n: number) => (n ? Math.round((p / n) * 100) : null);

export default function Overview() {
  const shop = useShop();
  const ai = useAi(); // "Add visual" is an AI feature: hidden when AI is off
  const cats = useMasters((s) => s.categories);
  const people = usePeople((s) => s.people);
  const batchesAll = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const pw = usePathways((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  const waitingAll = useWaiting(shop.id);
  const refAll = useRefreshersDue(shop.id);
  const tiles = useTiles((s) => s.tiles);
  const T = useTiles.getState();
  const C = useApplied("all"); // the category filter applies on Apply
  const cat = C.value;
  const [pick, setPick] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<"batch" | "all">("batch");
  const [reports, setReports] = useState(false);
  const [editing, setEditing] = useState<TileCfg | "new" | null>(null);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const inCat = (e?: Employee) => !!e && (cat === "all" || e.categoryId === cat);
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? id;

  // Every evaluated batch with each trainee's score (only trainees of the picked category).
  const evaluated = useMemo(() => batchesAll
    .filter((b) => b.shopId === shop.id && EVALUATED.includes(b.status) && (cat === "all" || b.categoryIds.includes(cat)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((b) => {
      // The batch result (all its tests combined); the pre-test is its own.
      const rows: Row[] = b.employeeIds.map((id) => byId.get(id)).filter(inCat).map((e) => ({ e: e!, s: finalScoreOf(b, e!.id), pre: scoreOf(b, e!.id, true) }));
      const scored = rows.filter((r) => r.s);
      const passed = scored.filter((r) => r.s!.pass).length;
      const decided = scored.filter((r) => r.s!.pass !== null).length; // written answers still to score are not counted yet
      const avg = scored.length ? Math.round(scored.reduce((a, r) => a + r.s!.pct, 0) / scored.length) : 0;
      const t = trainingById(b.trainingId)!;
      return { b, t, rows, scored: scored.length, passed, absent: rows.length - scored.length, avg, decided, rate: decided ? Math.round((passed / decided) * 100) : 0, mark: passMark(t, batchPaper(b).paper) };
    }), [batchesAll, shop.id, cat, byId]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = evaluated.find((x) => x.b.id === pick) ?? [...evaluated].reverse().find((x) => x.decided > 0) ?? evaluated[evaluated.length - 1];
  const tot = evaluated.reduce((a, x) => ({ n: a.n + x.decided, p: a.p + x.passed, abs: a.abs + x.absent, sum: a.sum + x.avg * x.scored, all: a.all + x.scored }), { n: 0, p: 0, abs: 0, sum: 0, all: 0 });
  const staff = people.filter((p) => p.shopId === shop.id && inCat(p));
  const shopResults = results.filter((r) => r.shopId === shop.id && inCat(byId.get(r.empId)));
  const mustOf = (list: Employee[]) => { let p = 0, n = 0; list.forEach((e) => requiredFor(e).forEach((t) => { n++; if (isDone(stateOf(e, t, batchesAll, results).state)) p++; })); return { p, n }; };
  const mustTotal = useMemo(() => { void pw; void tr; return mustOf(staff); }, [staff, batchesAll, results, pw, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => { const d = new Date(today()); d.setDate(1); d.setMonth(d.getMonth() - 11 + i); return d.toISOString().slice(0, 7); }), []);
  const mLabel = (m: string) => new Date(`${m}-01`).toLocaleDateString("en-GB", { month: "short" });
  const byTraining = (fn: (rs: typeof shopResults) => number | null) => {
    const ids = [...new Set(shopResults.map((r) => r.trainingId))];
    return ids.map((id) => { const rs = shopResults.filter((r) => r.trainingId === id); return { key: id, label: trainingById(id)?.name ?? id, value: fn(rs), note: plural(rs.length, "result") }; });
  };
  const rate = (rs: typeof shopResults) => pctOf(rs.filter((x) => x.pass).length, rs.length);
  const avg = (rs: typeof shopResults) => (rs.length ? Math.round(rs.reduce((a, x) => a + x.pct, 0) / rs.length) : null);
  const lastBatches = evaluated.slice(-10);
  const batchRow = (x: Evaluated, value: number | null, note: string): DataRow => ({ key: x.b.id, label: x.t.name.split(" ").slice(0, 2).join(" "), sub: fmtDay(x.b.date), value, note: `${x.b.name} · ${note}`, onClick: () => setPick(x.b.id) });

  /** One KPI: its headline number and its rows for a breakdown. */
  const data = (kpi: KpiId, dim: DimId): { total: string; note?: string; rows: DataRow[] } => {
    switch (kpi) {
      case "passRate": return { total: `${pctOf(tot.p, tot.n) ?? 0}%`, note: `${tot.p} of ${tot.n}`, rows:
        dim === "batch" ? lastBatches.map((x) => batchRow(x, x.decided ? x.rate : null, x.decided ? `${x.passed} of ${x.decided} passed` : "still being scored"))
        : dim === "month" ? months.map((m) => ({ key: m, label: mLabel(m), value: rate(shopResults.filter((r) => r.date.startsWith(m))) }))
        : dim === "category" ? cats.map((c) => { const rs = shopResults.filter((x) => byId.get(x.empId)?.categoryId === c.id); return { key: c.id, label: c.name, value: rate(rs), color: c.color, note: plural(rs.length, "result") }; }).filter((r) => r.value !== null)
        : byTraining(rate).sort((a, b) => (a.value ?? 0) - (b.value ?? 0)) };
      case "avgScore": return { total: `${tot.all ? Math.round(tot.sum / tot.all) : 0}%`, rows:
        dim === "batch" ? lastBatches.map((x) => batchRow(x, x.scored ? x.avg : null, plural(x.scored, "trainee")))
        : dim === "month" ? months.map((m) => ({ key: m, label: mLabel(m), value: avg(shopResults.filter((r) => r.date.startsWith(m))) }))
        : byTraining(avg).sort((a, b) => (a.value ?? 0) - (b.value ?? 0)) };
      case "batches": return { total: String(evaluated.length), note: plural(tot.all, "trainee"), rows:
        dim === "month" ? months.map((m) => ({ key: m, label: mLabel(m), value: evaluated.filter((x) => x.b.date.startsWith(m)).length }))
        : [...new Set(evaluated.map((x) => x.t.id))].map((id) => ({ key: id, label: trainingById(id)?.name ?? id, value: evaluated.filter((x) => x.t.id === id).length })) };
      case "trainees": return { total: String(tot.all), note: `${tot.abs} absent`, rows:
        dim === "batch" ? lastBatches.map((x) => batchRow(x, x.scored, `${x.absent} absent`))
        : months.map((m) => ({ key: m, label: mLabel(m), value: evaluated.filter((x) => x.b.date.startsWith(m)).reduce((a, x) => a + x.scored, 0) })) };
      case "mustDone": return { total: `${pctOf(mustTotal.p, mustTotal.n) ?? 0}%`, note: `${mustTotal.p} of ${mustTotal.n}`, rows:
        cats.map((c) => { const m = mustOf(staff.filter((e) => e.categoryId === c.id)); return { key: c.id, label: c.name, value: pctOf(m.p, m.n), color: c.color, note: `${m.p} of ${m.n}` }; }).filter((r) => r.value !== null) };
      case "results": return { total: String(tot.all + tot.abs), note: "trainees", rows: [
        { key: "p", label: "Passed", value: tot.p, color: "var(--ok)" }, { key: "n", label: "Not yet passed", value: tot.n - tot.p, color: "var(--bad)" },
        { key: "s", label: "Still to score", value: tot.all - tot.n, color: "var(--warn)" }, { key: "a", label: "Absent", value: tot.abs, color: "var(--line-strong)" }] };
      case "waiting": { const w = waitingAll.map((x) => ({ key: x.trainingId, label: x.training.name, value: x.people.filter(inCat).length, color: "var(--lane-d)", onClick: () => navigate(`/training/new?t=${encodeURIComponent(x.trainingId)}`) })).filter((x) => x.value).sort((a, b) => b.value - a.value);
        return { total: String(w.reduce((a, x) => a + x.value, 0)), note: "people", rows: w }; }
      case "refreshers": { const m = new Map<string, number>(); refAll.forEach((g) => m.set(g.trainingId, (m.get(g.trainingId) ?? 0) + g.empIds.length));
        const rows = [...m].map(([id, v]) => ({ key: id, label: trainingById(id)?.name ?? id, value: v, color: "var(--lane-d)" }));
        return { total: String(rows.reduce((a, x) => a + (x.value ?? 0), 0)), note: "people", rows }; }
      default: return { total: "", rows: [] };
    }
  };

  const save = (c: Omit<TileCfg, "id">) => { if (editing === "new") T.set((l) => [...l, newTile(c)]); else if (editing) T.set((l) => l.map((x) => (x.id === editing.id ? { ...x, ...c } : x))); setEditing(null); };
  const gridRef = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // Drag a tile onto another: it moves to that tile's place.
  const dropBefore = (from: string, to: string) => T.set((l) => { if (from === to) return l; const it = l.find((x) => x.id === from); if (!it) return l; const rest = l.filter((x) => x.id !== from); const j = rest.findIndex((x) => x.id === to); return [...rest.slice(0, j), it, ...rest.slice(j)]; });
  const move = (id: string, d: number) => T.set((l) => { const i = l.findIndex((x) => x.id === id); const j = i + d; if (j < 0 || j >= l.length) return l; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n; });

  return (
    <Page>
      <div className="flex w-full flex-col gap-5">
        {/* Glass header that stays on top while the tiles scroll under it. */}
        <header className="glass glass-bar sticky top-0 z-(--z-sticky) flex items-center gap-3 rounded-xl px-5 py-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-[16px] bg-primary-soft text-primary-text [&_svg]:size-6"><BarChart3 /></span>
          <h1 className="t-page">Training Overview</h1>
          <span className="flex-1" />
          <Select className="w-52" value={C.draft} onChange={(e) => C.setDraft(e.target.value)} aria-label="Category"><option value="all">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <ApplyButton dirty={C.dirty} onApply={() => { C.apply(); setPick(null); }} />
          <Button variant="ghost" onClick={() => T.reset()}><RotateCcw /> Reset layout</Button>
          {ai && <Button variant="ai" onClick={() => setEditing("new")}><Sparkles /> Add visual</Button>}
          <Button size="lg" onClick={() => setReports(true)}><Download /> Reports</Button>
        </header>

        <div ref={gridRef} className="grid grid-flow-row-dense grid-cols-4 gap-3">
          {tiles.map((c, i) => {
            const k = KPIS.find((x) => x.id === c.kpi);
            if (!k) return null;
            const menu = <TileMenu onEdit={() => setEditing(c)} onRemove={() => T.set((l) => l.filter((x) => x.id !== c.id))} onLeft={i > 0 ? () => move(c.id, -1) : undefined} onRight={i < tiles.length - 1 ? () => move(c.id, 1) : undefined} />;
            const d = c.kpi === "batchDetail" ? null : data(c.kpi, c.dim);
            const body = c.kpi === "batchDetail"
              ? (sel ? <BatchDetail x={sel} options={evaluated} onPick={setPick} matrix={matrix} setMatrix={setMatrix} staff={staff} menu={menu} /> : <Card className="h-full" tone="primary" icon={<Grid3x3 />} title="Batch detail" aside={menu}><p className="text-fg-3">No batch evaluated yet</p></Card>)
              : c.view === "number" ? <Kpi className="h-full" tone={TONES[c.kpi]} label={tileTitle(c)} value={d!.total} note={d!.note} menu={menu} />
              : <Card className="h-full" tone={TONES[c.kpi]} icon={<ViewIcon v={c.view} />} title={tileTitle(c)} aside={menu}><Visual view={c.view} unit={k.unit} rows={d!.rows} total={d!.total} activeKey={sel?.b.id} /></Card>;
            return <TileFrame key={c.id} c={c} grid={gridRef} dragging={dragId} setDragging={setDragId} onDrop={(from) => dropBefore(from, c.id)} onSize={(size) => T.set((l) => l.map((x) => (x.id === c.id ? { ...x, size } : x)))}>{body}</TileFrame>;
          })}
          {ai && <button type="button" onClick={() => setEditing("new")} className="col-span-1 grid min-h-[110px] place-items-center rounded-xl border-2 border-dashed border-line text-fg-3 hover:bg-subtle hover:text-primary-text"><span className="flex items-center gap-2 font-bold"><Sparkles /> Add visual</span></button>}
        </div>
        <AssessmentOverview />
      </div>
      {editing && <TileDialog start={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onSave={save} />}
      <Reports open={reports} onClose={() => setReports(false)} staff={staff} shopResults={shopResults} waiting={waitingAll} refreshers={refAll} catName={catName} />
    </Page>
  );
}

const TONES: Record<KpiId, string> = { passRate: "ok", avgScore: "ai", batches: "primary", trainees: "lane-c", mustDone: "accent", results: "ok", waiting: "lane-d", refreshers: "bad", batchDetail: "primary" };
const ViewIcon = ({ v }: { v: ViewId }) => { const I = VIEWS.find((x) => x.id === v)?.icon ?? BarChart3; return <I className={cn(v === "hbars" && "rotate-90")} />; };

/** A tile on the board, like a widget: drag it by its grip to move it; drag the right edge to make it wider
    or narrower (1 to 4 columns). The content inside reflows to the new size. */
function TileFrame({ c, grid, dragging, setDragging, onDrop, onSize, children }: { c: TileCfg; grid: React.RefObject<HTMLDivElement | null>; dragging: string | null; setDragging: (id: string | null) => void; onDrop: (from: string) => void; onSize: (s: TileCfg["size"]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const [live, setLive] = useState<TileCfg["size"] | null>(null); // size while the edge is being dragged
  const size = live ?? c.size;
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const g = grid.current; if (!g) return;
    const col = (g.getBoundingClientRect().width + 12) / 4; // 4 columns, 12 px gap
    const x0 = e.clientX, s0 = c.size;
    let cur = s0;
    const mv = (ev: PointerEvent) => { cur = Math.max(1, Math.min(4, Math.round(s0 + (ev.clientX - x0) / col))) as TileCfg["size"]; setLive(cur as TileCfg["size"]); };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); setLive(null); if (cur !== s0) onSize(cur as TileCfg["size"]); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  return (
    <div className={cn(SPAN[size], "group relative min-w-0 rounded-xl transition-[opacity,box-shadow]", dragging === c.id && "opacity-40", over && dragging !== c.id && "shadow-[0_0_0_3px_var(--primary)]", live && "shadow-[0_0_0_2px_var(--primary)]")}
      onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData("text/tile"); if (id) onDrop(id); setDragging(null); }}>
      <button type="button" draggable aria-label="Drag to move" title="Drag to move" onDragStart={(e) => { e.dataTransfer.setData("text/tile", c.id); e.dataTransfer.effectAllowed = "move"; setDragging(c.id); }} onDragEnd={() => setDragging(null)}
        className="absolute top-1.5 left-1/2 z-(--z-raised) grid h-4 w-10 -translate-x-1/2 cursor-grab place-items-center rounded-full text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover active:cursor-grabbing"><GripHorizontal className="size-4" /></button>
      {children}
      <span role="separator" aria-label="Drag to resize" title="Drag to resize" onPointerDown={startResize}
        className="absolute top-3 right-0 bottom-3 z-(--z-raised) w-2 cursor-ew-resize rounded-full opacity-0 transition-opacity group-hover:opacity-100 hover:bg-primary/40" />
      {live && <span className="num absolute right-3 bottom-3 z-(--z-raised) rounded-full bg-primary px-2 py-0.5 text-[12px] text-white">{["Small", "Half", "Wide", "Full"][live - 1]}</span>}
    </div>
  );
}

/** Change, move or remove a tile. */
function TileMenu({ onEdit, onRemove, onLeft, onRight }: { onEdit: () => void; onRemove: () => void; onLeft?: () => void; onRight?: () => void }) {
  return (
    <Menu trigger={({ toggle }) => <Button size="icon-sm" variant="ghost" aria-label="Tile options" onClick={toggle}><MoreHorizontal /></Button>}
      items={[{ label: "Change", icon: <Pencil />, onSelect: onEdit }, { label: "Move earlier", icon: <ArrowLeft />, onSelect: () => onLeft?.(), disabled: !onLeft }, { label: "Move later", icon: <ArrowRight />, onSelect: () => onRight?.(), disabled: !onRight }, "separator", { label: "Remove", icon: <Trash2 />, onSelect: onRemove, danger: true }]} />
  );
}

/** Draws one tile's rows the chosen way. */
function Visual({ view, unit, rows, total, activeKey }: { view: ViewId; unit: "%" | ""; rows: DataRow[]; total: string; activeKey?: string }) {
  const max = unit === "%" ? 100 : Math.max(1, ...rows.map((r) => r.value ?? 0));
  const color = (r: DataRow, i: number) => r.color ?? (unit === "%" ? rateColor(r.value ?? 0) : PALETTE[i % PALETTE.length]);
  if (!rows.length) return <p className="py-6 text-center text-fg-3">No data yet</p>;
  if (view === "bars") return <VBars unit={unit} max={max} target={unit === "%" ? 80 : undefined} targetLabel={unit === "%" ? "Goal 80%" : undefined} data={rows.map((r, i) => ({ ...r, color: color(r, i), active: r.key === activeKey }))} />;
  if (view === "hbars") return <HBars unit={unit} max={max} labelWidth={170} data={rows.map((r, i) => ({ ...r, color: color(r, i) }))} />;
  if (view === "line") return <LineChart unit={unit} max={max} labels={rows.map((r) => r.label)} series={[{ name: "Value", color: "var(--primary)", points: rows.map((r) => r.value) }]} />;
  if (view === "donut") return <div className="flex flex-1 items-center justify-center"><Donut parts={rows.filter((r) => (r.value ?? 0) > 0).map((r, i) => ({ label: r.label, value: r.value ?? 0, color: color(r, i) }))} center={total} /></div>;
  return (
    <div className="max-h-[320px] overflow-y-auto">
      <table className="w-full text-left">
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <td className="py-1.5 pr-2"><span className="flex items-center gap-2"><span className="size-2.5 shrink-0 rounded-full" style={{ background: color(r, i) }} /><span className="truncate font-semibold">{r.label}</span>{r.sub && <span className="t-meta">{r.sub}</span>}</span></td>
              <td className="num py-1.5 text-right">{r.value === null ? "–" : `${r.value}${unit}`}</td>
              {rows.some((x) => x.note) && <td className="t-meta py-1.5 pl-3 text-right">{r.note}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Evaluated = { b: Batch; t: NonNullable<ReturnType<typeof trainingById>>; rows: Row[]; scored: number; decided: number; passed: number; absent: number; avg: number; rate: number; mark: number };

/** One batch: numbers, score spread, sub-topic averages and the employee × sub-topic matrix. */
function BatchDetail({ x, options, onPick, matrix, setMatrix, staff, menu }: { x: Evaluated; options: Evaluated[]; onPick: (id: string) => void; matrix: "batch" | "all"; setMatrix: (v: "batch" | "all") => void; staff: Employee[]; menu?: ReactNode }) {
  const subs = x.t.subtopics.map((s) => s.title);
  const scored = x.rows.filter((r) => r.s);
  const subAvg = subs.map((s) => { const v = scored.map((r) => r.s!.subs[s]).filter((n): n is number => n !== undefined); return { s, v: v.length ? Math.round(v.reduce((a, n) => a + n, 0) / v.length) : null }; });
  const bins = [[0, 49, "0–49"], [50, 69, "50–69"], [70, 79, "70–79"], [80, 89, "80–89"], [90, 100, "90–100"]] as const;
  const withPre = scored.filter((r) => r.pre);
  const gain = withPre.length ? Math.round(withPre.reduce((a, r) => a + r.s!.pct - r.pre!.pct, 0) / withPre.length) : null;
  return (
    <section className="card-b flex flex-col">
      <HeadBar tone="primary" className="flex-wrap">
        <Grid3x3 className="size-5 text-primary-text" />
        <h2 className="t-section">Batch detail</h2>
        <Select className="w-80" value={x.b.id} onChange={(e) => onPick(e.target.value)} aria-label="Batch">{[...options].reverse().map((o) => <option key={o.b.id} value={o.b.id}>{o.b.name} · {fmtDay(o.b.date)}</option>)}</Select>
        <CatDots ids={x.b.categoryIds} />
        <span className="flex-1" />
        <Button size="sm" onClick={() => navigate(batchPath(x.b))}>Open batch</Button>{menu}
      </HeadBar>
      <div className="flex flex-col gap-4 p-4">
        <div className="grid grid-cols-5 gap-2">
          {[["Trainees", x.rows.length, "primary"], ["Took the test", x.scored, "lane-c"], ["Passed", x.passed, "ok"], ["Average", `${x.avg}%`, "ai"], ["Pre → post", gain === null ? "–" : `${gain >= 0 ? "+" : ""}${gain}`, "accent"]].map(([l, v, t]) => (
            <div key={String(l)} className="rounded-[16px] px-3 py-2" style={{ background: `var(--${t}-soft)` }}><span className="t-label block">{l}</span><span className="num text-[1.5em]">{v}</span></div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div><h3 className="t-sub mb-1">Score spread</h3><VBars unit="" height={130} max={Math.max(1, ...bins.map(([a, b]) => scored.filter((r) => r.s!.pct >= a && r.s!.pct <= b).length))}
            data={bins.map(([a, b, l]) => ({ key: l, label: l, value: scored.filter((r) => r.s!.pct >= a && r.s!.pct <= b).length, color: rateColor(b >= x.mark ? 90 : a >= x.mark - 20 ? 65 : 10) }))} /></div>
          <div><h3 className="t-sub mb-2">Sub-topic average</h3><HBars labelWidth={170} data={subAvg.map((r) => ({ key: r.s, label: r.s, value: r.v, color: rateColor(r.v ?? 0) }))} empty="No sub-topics" /></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="t-sub">Employee × {matrix === "batch" ? "sub-topic" : "training"}</h3>
          <Segmented size="sm" value={matrix} onChange={setMatrix} options={[{ value: "batch", label: "This batch" }, { value: "all", label: "All trainings" }]} />
          <span className="flex-1" /><HeatLegend pass={x.mark} />
        </div>
        {matrix === "batch" ? <BatchMatrix x={x} subs={subs} /> : <TrainingMatrix staff={staff} />}
      </div>
    </section>
  );
}

/** One matrix box. `miss` = below its own pass mark (red outline and "!", so it isn't shown by colour alone).
    `why` = the result is Not yet because of sub-topics (the box turns red and names the first one). */
const Cell = ({ v, pass, title, miss, why }: { v: number | null | undefined; pass: number; title?: string; miss?: boolean; why?: string }) => {
  const h = why ? { bg: "var(--bad)", fg: "#fff" } : heat(v, pass);
  return (
    <td className="p-0.5"><span title={title} className={cn("num relative grid min-h-9 w-full min-w-[64px] place-items-center rounded-[8px] px-1 py-0.5 text-center text-[0.875em]", miss && "shadow-[inset_0_0_0_2px_var(--bad)]")} style={{ background: h.bg, color: h.fg }}>
      <span className="leading-tight">{v === null || v === undefined ? "–" : v}</span>
      {why && <span className="block w-full truncate font-sans text-[12px] leading-tight font-semibold">{why}</span>}
      {miss && <span aria-label="below its pass mark" className="absolute top-0.5 right-1 text-[12px] leading-none font-extrabold text-bad">!</span>}
    </span></td>
  );
};const Person = ({ e }: { e: Employee }) => {
  const c = useMasters((s) => s.categories).find((x) => x.id === e.categoryId);
  return <td className="sticky left-0 z-(--z-raised) bg-surface py-0.5 pr-3"><button type="button" onClick={() => navigate(`/training/people/${encodeURIComponent(e.id)}`)} className="flex w-[190px] items-center gap-2 text-left hover:text-primary-text">{c && <CatBadge name={c.name} color={c.color} size={24} />}<span className="min-w-0"><span className="block truncate font-semibold">{e.name}</span><span className="t-meta">{e.empId}</span></span></button></td>;
};

function BatchMatrix({ x, subs }: { x: Evaluated; subs: string[] }) {
  return (
    <div className="edge-fade-x overflow-x-auto">
      <table className="w-full table-fixed border-separate border-spacing-0" style={{ minWidth: 210 + (subs.length + 2) * 80 }}>
        <thead><tr><th className="t-label sticky left-0 w-[210px] bg-surface pb-2 text-left">Trainee</th>{subs.map((s) => <th key={s} className="t-label px-1 pb-2 text-center font-bold" title={hasSubMark(x.t, s) ? `${s} · passes at ${subMarkOf(x.t, s)}%` : `${s} · no criteria`}><span className="mx-auto line-clamp-2 max-w-[180px]">{s}</span><span className="t-meta block font-normal">{hasSubMark(x.t, s) ? `${subMarkOf(x.t, s)}% to pass` : "No criteria"}</span></th>)}<th className="t-label px-1 pb-2 text-center font-bold">Overall<span className="t-meta block font-normal">{x.mark}% to pass</span></th><th className="t-label px-1 pb-2 text-center font-bold">Pre-test</th></tr></thead>
        <tbody>
          {x.rows.map((r) => {
            const misses = r.s ? missesOf(x.t, r.s.subs) : [];
            return (
              <tr key={r.e.id}>
                <Person e={r.e} />
                {/* Each sub-topic is coloured against its own pass mark, not the training's. */}
                {subs.map((s) => { const m = misses.find((y) => y.title === s); return <Cell key={s} v={r.s ? r.s.subs[s] ?? null : null} pass={hasSubMark(x.t, s) ? subMarkOf(x.t, s) : x.mark} miss={!!m} title={`${r.e.name} · ${s}${m ? ` · below its pass mark (${m.mark}%)` : ""}`} />; })}
                <td className="p-0.5"><span title={misses.length ? `Not yet: ${missText(misses)}` : undefined} className="grid min-h-9 w-full min-w-[72px] place-items-center rounded-[8px] px-1 py-0.5 text-center text-white" style={{ background: !r.s ? "var(--line-strong)" : r.s.pass ? "var(--ok)" : r.s.pass === null ? "var(--warn)" : "var(--bad)" }}>
                  <span className="num text-[1em] leading-tight">{r.s ? `${r.s.pct}%` : "Absent"}</span>
                  {r.s?.pass === false && misses.length > 0 && <span className="block w-full truncate text-[12px] leading-tight font-semibold opacity-95">{missLabel(misses)}</span>}
                </span></td>
                <Cell v={r.pre?.pct ?? null} pass={x.mark} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
/** Everyone (of the picked category) × every training in their pathways: their latest score. */
function TrainingMatrix({ staff }: { staff: Employee[] }) {
  const results = useEvaluation((s) => s.results);
  const trainings = useMemo(() => { const m = new Map<string, NonNullable<ReturnType<typeof trainingById>>>(); staff.forEach((e) => requiredFor(e).forEach((t) => m.set(t.id, t))); return [...m.values()]; }, [staff]);
  const last = (e: string, t: string) => results.filter((r) => r.empId === e && r.trainingId === t).sort((a, b) => b.date.localeCompare(a.date))[0];
  return (
    <div className="edge-fade-x overflow-x-auto">
      <table className="w-full border-separate border-spacing-0">
        <thead><tr><th className="t-label sticky left-0 w-[210px] bg-surface pb-2 text-left">Employee</th>{trainings.map((t) => <th key={t.id} className="t-label px-1 pb-2 text-center font-bold" title={t.name}><span className="mx-auto line-clamp-2 max-w-[140px]">{t.name}</span></th>)}</tr></thead>
        <tbody>
          {staff.map((e) => (
            <tr key={e.id}>
              <Person e={e} />
              {trainings.map((t) => { const r = last(e.id, t.id); const ov = e.overrides[t.id]; const ms = r && !r.pass ? missesOf(t, r.subs) : []; return ov ? <td key={t.id} className="p-0.5"><span className="t-meta grid h-9 w-full min-w-[64px] place-items-center rounded-[8px] bg-subtle">{ov.status === "done" ? "Done" : "Skip"}</span></td> : <Cell key={t.id} v={r?.pct ?? null} pass={passMark(t)} why={ms.length ? missLabel(ms) : undefined} title={`${e.name} · ${t.name}${ms.length ? ` · Not yet: ${missText(ms)}` : ""}`} />; })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Reports({ open, onClose, staff, shopResults, waiting, refreshers, catName }: { open: boolean; onClose: () => void; staff: Employee[]; shopResults: ReturnType<typeof useEvaluation.getState>["results"]; waiting: ReturnType<typeof useWaiting>; refreshers: ReturnType<typeof useRefreshersDue>; catName: (id: string) => string }) {
  const people = usePeople((s) => s.people);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const nm = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const list = [
    { name: "Training status by employee", run: () => downloadCsv(`training-status-${today()}.csv`, [["Employee ID", "Name", "Category", "Training", "State", "Last score (%)", "Date", "Refresher due"], ...staff.flatMap((e) => requiredFor(e).map((t) => { const s = stateOf(e, t, batches, results); return [e.empId, e.name, catName(e.categoryId), t.name, s.state, s.result ? String(s.result.pct) : "", s.result?.date ?? "", s.due ?? ""]; }))]) },
    { name: "Batch results", run: () => downloadCsv(`batch-results-${today()}.csv`, [["Employee ID", "Name", "Training", "Kind", "Date", "Pre-test (%)", "Score (%)", "Result", "Why not yet", "Attempts"], ...shopResults.map((r) => { const e = people.find((p) => p.id === r.empId); return [e?.empId ?? "", e?.name ?? "", trainingById(r.trainingId)?.name ?? "", r.kind, r.date, r.pre !== undefined ? String(r.pre) : "", String(r.pct), r.pass ? "Pass" : "Not yet", r.pass ? "" : missText(missesOf(trainingById(r.trainingId), r.subs)), String(r.attempts)]; })]) },
    { name: "People waiting for a batch", run: () => downloadCsv(`waiting-${today()}.csv`, [["Training", "Employee ID", "Name", "Category", "Joined"], ...waiting.flatMap((g) => g.people.map((p) => [g.training.name, p.empId, p.name, catName(p.categoryId), p.joined.slice(0, 10)]))]) },
    { name: "Refreshers due", run: () => downloadCsv(`refreshers-${today()}.csv`, [["Training", "Earlier batch", "Due", "People", "Names"], ...refreshers.map((g) => [trainingById(g.trainingId)?.name ?? "", g.name, g.due, String(g.empIds.length), g.empIds.map(nm).join("; ")])]) },
  ];
  return (
    <Sheet open={open} onClose={onClose} width={480} icon={<FileSpreadsheet className="size-5" />} title="Reports" subtitle="Download as Excel (CSV)">
      <div className="flex flex-col gap-2">
        {list.map((r) => (
          <button key={r.name} type="button" onClick={r.run} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-3 text-left hover:bg-hover">
            <span className="grid size-10 place-items-center rounded-[12px] bg-ok-soft text-ok"><FileSpreadsheet className="size-5" /></span>
            <span className="flex-1 font-semibold">{r.name}</span>
            <Download className="size-4 text-primary-text" />
          </button>
        ))}
      </div>
    </Sheet>
  );
}

