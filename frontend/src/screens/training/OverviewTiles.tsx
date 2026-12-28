import { useEffect, useState } from "react";
import { BarChart3, ChartLine, Grid3x3, Hash, PieChart, Table2 } from "lucide-react";
import { create } from "zustand";
import { cn } from "@/lib/cn";
import { Button, Select } from "@/ui";
import { Tile } from "@/ui/b";
import { Dialog } from "@/ui/overlay";
import { Field } from "../shared/bits";

/* Overview tiles, like a Power BI page: each tile = one KPI, broken down by one thing, shown one way.
   People add, change, resize and remove tiles; the layout is kept in this browser. */

export type KpiId = "passRate" | "avgScore" | "batches" | "trainees" | "mustDone" | "results" | "waiting" | "refreshers" | "batchDetail";
export type DimId = "total" | "batch" | "month" | "category" | "training" | "result";
export type ViewId = "number" | "bars" | "hbars" | "line" | "donut" | "table";
export type TileCfg = { id: string; kpi: KpiId; dim: DimId; view: ViewId; size: 1 | 2 | 3 | 4 };

export const KPIS: { id: KpiId; label: string; unit: "%" | ""; dims: DimId[] }[] = [
  { id: "passRate", label: "Pass rate", unit: "%", dims: ["total", "batch", "month", "category", "training"] },
  { id: "avgScore", label: "Average score", unit: "%", dims: ["total", "batch", "month", "training"] },
  { id: "batches", label: "Batches evaluated", unit: "", dims: ["total", "month", "training"] },
  { id: "trainees", label: "Trainees evaluated", unit: "", dims: ["total", "batch", "month"] },
  { id: "mustDone", label: "Compulsory trainings done", unit: "%", dims: ["total", "category"] },
  { id: "results", label: "Result mix", unit: "", dims: ["total", "result"] },
  { id: "waiting", label: "Waiting for a batch", unit: "", dims: ["total", "training"] },
  { id: "refreshers", label: "Refreshers due", unit: "", dims: ["total", "training"] },
  { id: "batchDetail", label: "Batch detail", unit: "", dims: ["total"] },
];
export const DIM_LABEL: Record<DimId, string> = { total: "Total only", batch: "Batch", month: "Month", category: "Category", training: "Training", result: "Result" };
export const VIEWS: { id: ViewId; label: string; icon: typeof Hash }[] = [
  { id: "number", label: "Number", icon: Hash }, { id: "bars", label: "Columns", icon: BarChart3 }, { id: "hbars", label: "Bars", icon: BarChart3 },
  { id: "line", label: "Line", icon: ChartLine }, { id: "donut", label: "Donut", icon: PieChart }, { id: "table", label: "Table", icon: Table2 },
];
/** Which ways a KPI can be shown for a breakdown: a total is a number; a line needs months; a donut needs counts. */
export const viewsFor = (kpi: KpiId, dim: DimId): ViewId[] => {
  if (kpi === "batchDetail") return ["table"];
  if (dim === "total") return ["number"];
  const unit = KPIS.find((k) => k.id === kpi)!.unit;
  return (["bars", "hbars", "table", ...(dim === "month" ? ["line"] : []), ...(unit === "" ? ["donut"] : [])] as ViewId[]);
};
export const tileTitle = (c: TileCfg) => { const k = KPIS.find((x) => x.id === c.kpi)!; return c.dim === "total" || c.kpi === "batchDetail" ? k.label : `${k.label} by ${DIM_LABEL[c.dim].toLowerCase()}`; };

let n = 0;
const tid = () => `tile-${Date.now().toString(36)}-${n++}`;
const DEFAULT: TileCfg[] = [
  { id: "d1", kpi: "batches", dim: "total", view: "number", size: 1 },
  { id: "d2", kpi: "passRate", dim: "total", view: "number", size: 1 },
  { id: "d3", kpi: "avgScore", dim: "total", view: "number", size: 1 },
  { id: "d4", kpi: "mustDone", dim: "total", view: "number", size: 1 },
  { id: "d5", kpi: "batchDetail", dim: "total", view: "table", size: 4 },
  { id: "d6", kpi: "passRate", dim: "batch", view: "bars", size: 2 },
  { id: "d7", kpi: "results", dim: "result", view: "donut", size: 2 },
  { id: "d8", kpi: "passRate", dim: "month", view: "line", size: 2 },
  { id: "d9", kpi: "passRate", dim: "category", view: "hbars", size: 2 },
  { id: "d10", kpi: "passRate", dim: "training", view: "hbars", size: 2 },
  { id: "d11", kpi: "waiting", dim: "training", view: "hbars", size: 2 },
];
const KEY = "skillsense.overview.tiles";
const load = (): TileCfg[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? "null"); return Array.isArray(v) && v.length ? v : DEFAULT; } catch { return DEFAULT; } };
type TilesState = { tiles: TileCfg[]; set: (fn: (t: TileCfg[]) => TileCfg[]) => void; reset: () => void };
export const useTiles = create<TilesState>((set) => ({
  tiles: load(),
  set: (fn) => set((s) => ({ tiles: fn(s.tiles) })),
  reset: () => set({ tiles: DEFAULT }),
}));
useTiles.subscribe((s) => { try { localStorage.setItem(KEY, JSON.stringify(s.tiles)); } catch { /* storage full or blocked */ } });
export const newTile = (p: Omit<TileCfg, "id">): TileCfg => ({ id: tid(), ...p });

export const SPAN: Record<TileCfg["size"], string> = { 1: "col-span-1", 2: "col-span-2", 3: "col-span-3", 4: "col-span-4" };
const SIZES: { v: TileCfg["size"]; label: string }[] = [{ v: 1, label: "Small" }, { v: 2, label: "Half" }, { v: 3, label: "Wide" }, { v: 4, label: "Full" }];

/** Add or change a tile: pick the KPI, what to break it down by, how to show it, and its size. */
export function TileDialog({ start, onClose, onSave }: { start?: TileCfg; onClose: () => void; onSave: (c: Omit<TileCfg, "id">) => void }) {
  const [kpi, setKpi] = useState<KpiId>(start?.kpi ?? "passRate");
  const k = KPIS.find((x) => x.id === kpi)!;
  const [dim, setDim] = useState<DimId>(start?.dim ?? "batch");
  const dimOk = k.dims.includes(dim) ? dim : k.dims[Math.min(1, k.dims.length - 1)];
  const views = viewsFor(kpi, dimOk);
  const [view, setView] = useState<ViewId>(start?.view ?? "bars");
  const viewOk = views.includes(view) ? view : views[0];
  const [size, setSize] = useState<TileCfg["size"]>(start?.size ?? 2);
  useEffect(() => { if (kpi === "batchDetail") setSize(4); }, [kpi]);
  const cfg = { kpi, dim: dimOk, view: viewOk, size };
  return (
    <Dialog open onClose={onClose} width={760} icon={<Grid3x3 />} title={start ? "Change visual" : "Add visual"}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => onSave(cfg)}>{start ? "Save" : "Add"}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="KPI"><Select value={kpi} onChange={(e) => setKpi(e.target.value as KpiId)}>{KPIS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
        {k.dims.length > 1 && <Field label="Break down by"><Select value={dimOk} onChange={(e) => setDim(e.target.value as DimId)}>{k.dims.map((d) => <option key={d} value={d}>{DIM_LABEL[d]}</option>)}</Select></Field>}
        {kpi !== "batchDetail" && (
          <Field label="Show as">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
              {VIEWS.map((v) => { const I = v.icon; const ok = views.includes(v.id); return <Tile key={v.id} compact disabled={!ok} on={viewOk === v.id} onClick={() => setView(v.id)} icon={<I className={cn(v.id === "hbars" && "rotate-90")} />} label={v.label} />; })}
            </div>
          </Field>
        )}
        <Field label="Size">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">{SIZES.map((s) => <Tile key={s.v} compact disabled={kpi === "batchDetail" && s.v !== 4} on={size === s.v} onClick={() => setSize(s.v)} label={s.label} />)}</div>
        </Field>
        <div className="rounded-[14px] bg-subtle px-3 py-2 font-semibold text-fg-2">{tileTitle({ id: "", ...cfg })} · {VIEWS.find((v) => v.id === viewOk)?.label}</div>
      </div>
    </Dialog>
  );
}
