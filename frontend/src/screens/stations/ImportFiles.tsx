import { useState } from "react";
import { FileUp } from "lucide-react";
import { Badge, Button } from "@/ui";
import { Dialog } from "@/ui/overlay";
import { toast } from "@/store/core";
import { readSheetFile } from "@/lib/sheets";
import type { Row } from "@/data/stationFiles";
import { parseFiles, type Files, type Parsed } from "@/store/stationData";
import { askArea, diffStations, newStation, useStations } from "@/store/stations";
import { useMasters } from "@/store/masters";
import type { Station } from "@/data/org";

type Key = "area" | "deployment" | "skill" | "role";
const FILES: { key: Key; label: string }[] = [{ key: "area", label: "Area master" }, { key: "deployment", label: "Deployment master" }, { key: "skill", label: "Skill matrix" }, { key: "role", label: "Role master" }];

/** Reads the four station files. The first import loads everything. Later imports only list what differs from the app; the shop ticks what
    to take and it goes for approval. Levels and history are never touched by a later import. Mismatches are listed on the Stations tab. */
export function ImportFiles({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Partial<Record<Key | "incharge", Row[]>>>({});
  const [names, setNames] = useState<Partial<Record<Key, string>>>({});
  const [err, setErr] = useState("");
  const later = useStations((s) => s.imported);
  const [tick, setTick] = useState<Set<string>>(new Set());
  const flip = (k: string) => setTick((t) => { const n = new Set(t); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const pick = async (key: Key, file?: File) => {
    if (!file) return;
    setErr("");
    try {
      if (key === "role") {
        // The role master has two sheets: supervisors and incharges.
        const { readSheet } = await import("read-excel-file/universal");
        const sup = (await readSheet(file, "Supervisor master")) as Row[];
        const inc = (await readSheet(file, "Incharge master")) as Row[];
        setRows((r) => ({ ...r, role: sup, incharge: inc }));
      } else {
        const data = ((await readSheetFile(file)) as Row[]).filter((x) => x.some((c) => c != null && String(c).trim() !== ""));
        setRows((r) => ({ ...r, [key]: data }));
      }
      setNames((n) => ({ ...n, [key]: file.name }));
    } catch { setErr(`Could not read ${file.name}. Use the template .xlsx file.`); }
  };
  const ready = !!(rows.area && rows.deployment && rows.skill && rows.role && rows.incharge);
  let parsed: Parsed | null = null;
  if (ready) {
    // The area master has a title row and a blank row above its header; drop rows until the header is found.
    const hi = rows.area!.findIndex((r) => r.some((c) => String(c ?? "").toLowerCase() === "station"));
    const files: Files = { area: rows.area!.slice(Math.max(0, hi)), deployment: rows.deployment!, skill: rows.skill!, supervisor: rows.role!, incharge: rows.incharge! };
    try { parsed = parseFiles(files); } catch { parsed = null; }
  }
  const diff = later && parsed ? diffStations(parsed) : null;
  const old = useMasters.getState().stations;
  const send = () => {
    if (!parsed || !diff) return;
    const up: Station[] = [
      ...diff.added.filter((n) => tick.has(`add:${n.code}`)).map((n) => newStation(n)),
      ...diff.changed.filter((n) => tick.has(`chg:${n.code}`)).map((n) => ({ ...old.find((x) => x.group === "Assembly" && x.code === n.code)!, name: n.name, line: n.line, area: n.area, maru: n.maru, fourM: n.fourM })),
    ];
    askArea(up, diff.removed.filter((x) => tick.has(`del:${x.code}`)).map((x) => x.code), "Station import");
    onClose();
  };
  const rowsOf = diff ? [
    ...diff.added.map((n) => ({ k: `add:${n.code}`, tag: "Added", text: `${n.code} ${n.name}` })),
    ...diff.changed.map((n) => ({ k: `chg:${n.code}`, tag: "Changed", text: `${n.code} ${n.name}` })),
    ...diff.removed.map((x) => ({ k: `del:${x.code}`, tag: "Not in file", text: `${x.code} ${x.name}` })),
  ] : [];
  return (
    <Dialog open onClose={onClose} width={560} icon={<FileUp />} title="Import station files"
      footer={<><Button onClick={onClose}>Cancel</Button>{diff
        ? <Button variant="primary" disabled={!tick.size} onClick={send}>Send {tick.size} for approval</Button>
        : <Button variant="primary" disabled={!parsed || !parsed.stations.length} onClick={() => { useStations.getState().load(parsed!); toast(`${parsed!.stations.length} stations loaded`); onClose(); }}>Load</Button>}</>}>
      <div className="flex flex-col gap-2">
        {FILES.map((f) => (
          <label key={f.key} className="flex cursor-pointer items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
            <span className="w-40 font-bold">{f.label}</span>
            <span className="min-w-0 flex-1 truncate text-fg-3">{names[f.key] ?? "Choose a file"}</span>
            <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => pick(f.key, e.target.files?.[0])} />
            {names[f.key] && <Badge tone="ok">Read</Badge>}
          </label>
        ))}
        {err && <div className="text-bad-ink">{err}</div>}
        {diff && (
          <div className="flex flex-col gap-1.5">
            <div className="font-semibold">{rowsOf.length ? "Tick what to take over. The app keeps everything else, and levels and history stay as they are." : "Nothing differs from the app."}</div>
            {rowsOf.map((r) => <label key={r.k} className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2"><input type="checkbox" checked={tick.has(r.k)} onChange={() => flip(r.k)} /><Badge tone={r.tag === "Added" ? "ok" : r.tag === "Changed" ? "warn" : "neutral"}>{r.tag}</Badge><span className="min-w-0 flex-1 truncate">{r.text}</span></label>)}
          </div>
        )}
        {parsed && <div className="font-semibold">{parsed.stations.length} stations, {parsed.seats.length} seats, {parsed.skills.length} skill rows, {parsed.checks.length} things to confirm</div>}
      </div>
    </Dialog>
  );
}

