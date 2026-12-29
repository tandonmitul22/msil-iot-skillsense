import { useEffect, useState, type ReactNode } from "react";
import { FileUp } from "lucide-react";
import { applyStationFiles, listShops, uploadHrCsv, uploadStationFiles, type AdminShop, type HrImportResult, type StationApplyResult, type StationPreview, type StationWarning } from "@/api/admin";
import { errorText } from "@/api/client";
import { cn } from "@/lib/cn";
import { Badge, Button, Label, Select } from "@/ui";

/** File box: shows the chosen file name, click or drop to pick. */
function FilePick({ label, accept, file, onFile, required }: { label: string; accept: string; file: File | null; onFile: (f: File | null) => void; required?: boolean }) {
  return (
    <label className="flex flex-col">
      <Label>{label}{!required && <span className="font-normal text-fg-3"> (optional)</span>}</Label>
      <span className="flex h-14 cursor-pointer items-center gap-3 rounded-[14px] bg-subtle px-4 text-fg-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)] hover:bg-hover"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0] ?? null); }}>
        <FileUp className="size-5 shrink-0 text-fg-3" />
        <span className={cn("truncate", file && "font-semibold text-fg")}>{file ? file.name : `Choose ${accept} file`}</span>
        <input type="file" accept={accept} className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      </span>
    </label>
  );
}

const Fail = ({ text }: { text: string }) => text ? <p role="alert" className="rounded-[14px] bg-bad-soft px-4 py-2.5 font-semibold text-bad-ink">{text}</p> : null;
const Count = ({ n, label }: { n: ReactNode; label: string }) => <div className="flex flex-col rounded-[14px] bg-subtle px-4 py-3"><span className="num text-[1.6em] font-extrabold leading-tight">{n}</span><span className="t-meta">{label}</span></div>;

/** Employees: one full HR load from a CSV (columns in docs/hr-feed.md); the nightly job keeps it up to date after. */
export function EmployeesTab({ plantId }: { plantId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<HrImportResult | null>(null);
  useEffect(() => { setFile(null); setResult(null); setError(""); }, [plantId]);
  const go = async () => {
    if (!file) return;
    setBusy(true); setError(""); setResult(null);
    try { setResult(await uploadHrCsv(plantId, file)); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card-b flex flex-col gap-4 p-5">
      <h2 className="t-section">Employees from HR</h2>
      <div className="flex items-end gap-3">
        <div className="max-w-[520px] flex-1"><FilePick label="HR file" accept=".csv" file={file} onFile={(f) => { setFile(f); setResult(null); }} required /></div>
        <Button variant="primary" size="lg" disabled={!file || busy} onClick={() => void go()}>{busy ? "Loading" : "Load employees"}</Button>
      </div>
      <Fail text={error} />
      {result && (
        <>
          <div className="grid max-w-[800px] grid-cols-5 gap-2">
            <Count n={result.created} label="Added" /><Count n={result.updated} label="Updated" /><Count n={result.left ?? 0} label="Left" /><Count n={result.skipped} label="Skipped" /><Count n={result.errors.length} label="Errors" />
          </div>
          {result.errors.length > 0 && (
            <div className="max-h-[420px] overflow-y-auto rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)]">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-surface text-[0.875em] text-fg-3"><tr className="border-b border-line"><th className="w-24 px-4 py-2 font-semibold">Row</th><th className="px-4 py-2 font-semibold">Problem</th></tr></thead>
                <tbody>{result.errors.map((x, i) => <tr key={i} className="border-b border-line last:border-0"><td className="num px-4 py-2">{x.row}</td><td className="px-4 py-2">{x.message}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const countOf = (x: number | unknown[]) => (Array.isArray(x) ? x.length : x);
const warnText = (w: StationWarning) => (typeof w === "string" ? w : w.text ?? w.message ?? w.check_key ?? "");
const warnKey = (w: StationWarning) => (typeof w === "string" ? undefined : w.check_key);
const LABELS: Record<string, string> = { stations: "Stations", seats: "Seats", skills: "Skill rows", leads: "Leads", retired: "Retired" };

/** Stations and seats of one shop from the area master files: check first (preview), then apply. */
export function StationsTab({ plantId }: { plantId: string }) {
  const [shops, setShops] = useState<AdminShop[] | null>(null);
  const [shopId, setShopId] = useState("");
  const [area, setArea] = useState<File | null>(null);
  const [deployment, setDeployment] = useState<File | null>(null);
  const [skill, setSkill] = useState<File | null>(null);
  const [role, setRole] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<StationPreview | null>(null);
  const [applied, setApplied] = useState<StationApplyResult | null>(null);

  useEffect(() => {
    setShops(null); setShopId(""); setPreview(null); setApplied(null); setError("");
    listShops(plantId).then((l) => { setShops(l); setShopId(l[0]?.id ?? ""); }).catch((e: unknown) => setError(errorText(e)));
  }, [plantId]);
  const reset = () => { setPreview(null); setApplied(null); setError(""); };
  const pick = (set: (f: File | null) => void) => (f: File | null) => { set(f); reset(); };

  const check = async () => {
    if (!area || !shopId) return;
    setBusy(true); reset();
    try {
      setPreview(await uploadStationFiles(plantId, { shop_id: shopId, file: area, ...(deployment ? { deployment } : {}), ...(skill ? { skill } : {}), ...(role ? { supervisor: role } : {}) }));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const apply = async () => {
    if (!preview) return;
    setBusy(true); setError("");
    try {
      const keys = preview.warnings.map(warnKey).filter((k): k is string => !!k);
      setApplied(await applyStationFiles(plantId, preview.import_id, keys));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (shops && !shops.length) return <section className="card-b p-5"><h2 className="t-section">Stations</h2><p className="mt-3 text-fg-3">This plant has no shops yet. Add a shop first.</p></section>;
  return (
    <section className="card-b flex flex-col gap-4 p-5">
      <h2 className="t-section">Stations and seats</h2>
      <div className="grid max-w-[900px] grid-cols-2 gap-4">
        <label className="flex flex-col"><Label>Shop</Label>
          <Select value={shopId} onChange={(e) => { setShopId(e.target.value); reset(); }} aria-label="Shop" disabled={!shops}>{(shops ?? []).map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</Select>
        </label>
        <span />
        <FilePick label="Area master" accept=".xlsx" file={area} onFile={pick(setArea)} required />
        <FilePick label="Deployment master" accept=".xlsx" file={deployment} onFile={pick(setDeployment)} />
        <FilePick label="Skill matrix" accept=".xlsx" file={skill} onFile={pick(setSkill)} />
        <FilePick label="Role master" accept=".xlsx" file={role} onFile={pick(setRole)} />
      </div>
      <div><Button variant="primary" size="lg" disabled={!area || !shopId || busy} onClick={() => void check()}>{busy && !preview ? "Checking" : "Check files"}</Button></div>
      <Fail text={error} />
      {preview && !applied && (
        <div className="flex flex-col gap-3 rounded-[18px] p-4 shadow-[inset_0_0_0_1.5px_var(--line)]">
          <div className="grid max-w-[420px] grid-cols-2 gap-2"><Count n={countOf(preview.stations)} label="Stations" /><Count n={countOf(preview.seats)} label="Seats" /></div>
          {preview.warnings.length > 0 && (
            <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
              {preview.warnings.map((w, i) => <li key={i} className="flex items-start gap-2"><Badge tone={typeof w !== "string" && w.level === "bad" ? "bad" : "warn"}>{typeof w !== "string" && w.level === "bad" ? "Error" : "Warning"}</Badge><span>{warnText(w)}</span></li>)}
            </ul>
          )}
          <div><Button variant="primary" size="lg" disabled={busy} onClick={() => void apply()}>{busy ? "Applying" : "Apply"}</Button></div>
        </div>
      )}
      {applied && (
        <div className="flex flex-col gap-2">
          <p className="font-semibold text-ok-ink">Loaded.</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(applied.counts ?? {}).filter(([, n]) => typeof n === "number").map(([k, n]) => <Count key={k} n={n} label={LABELS[k] ?? k.replace(/_/g, " ")} />)}
          </div>
        </div>
      )}
    </section>
  );
}
