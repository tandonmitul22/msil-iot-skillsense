import { useState } from "react";
import { FileText, Images, Upload } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtAgo, now } from "@/lib/util";
import { getMe, toast } from "@/store/core";
import { makeSlides, type Slide } from "@/store/ai";
import type { Material, MaterialVersion, Training } from "@/store/trainings";
import { Badge, Button, buttonClass } from "@/ui";
import { Sheet } from "@/ui/overlay";

export function SlideThumb({ s, className, selected }: { s: Slide; className?: string; selected?: boolean }) {
  return (
    <div className={cn("relative flex aspect-[16/9] flex-col overflow-hidden rounded-[12px] bg-surface p-2.5 shadow-[inset_0_0_0_1.5px_var(--line)]", selected && "shadow-[inset_0_0_0_2.5px_var(--ai)]", className)}>
      {s.kind === "title" ? (
        <div className="flex h-full flex-col justify-center rounded-[8px] bg-primary-dark px-2.5 text-white">
          <div className="text-[11px] leading-tight font-bold">{s.title}</div>
          <div className="mt-1 text-[8px] text-white/60">{s.bullets.join(" · ")}</div>
        </div>
      ) : (
        <>
          <div className={cn("mb-1 h-[3px] w-6 rounded-full", s.kind === "safety" ? "bg-bad" : s.kind === "quality" ? "bg-ok" : "bg-primary")} />
          <div className="truncate text-[10.5px] leading-tight font-bold">{s.title}</div>
          <ul className="mt-1 flex flex-col gap-0.5">{s.bullets.slice(0, 4).map((b) => <li key={b} className="truncate text-[8.5px] leading-tight text-fg-2">• {b}</li>)}</ul>
        </>
      )}
      <span className="num absolute right-1.5 bottom-1 text-[8px] text-fg-3">{s.n}</span>
    </div>
  );
}

const strip = ({ older: _o, ...v }: Material): MaterialVersion => v;

/** The training's slides: upload, replace (= a new slide version), see the slides, see and bring back older versions.
    Questions are generated from the current slides in Papers. A new slide version goes live with the training's next approval. */
export function MaterialCard({ training, material, locked, onChange, liveV }: { training: Training; material: Material | null; locked: boolean; onChange: (m: Material | null) => void; liveV?: number }) {
  const [open, setOpen] = useState<MaterialVersion | null>(null);
  const push = (next: Omit<MaterialVersion, "v">) => onChange({ ...next, v: (material ? Math.max(material.v, ...material.older.map((o) => o.v)) : 0) + 1, older: material ? [strip(material), ...material.older] : [] });
  const upload = (f?: File) => {
    if (!f) return;
    const slides = makeSlides(training);
    push({ file: f.name, slides, at: now(), by: getMe().name, note: material ? "New slides uploaded" : "First upload" });
    toast(`${f.name} uploaded · ${slides.length} slides`);
  };
  const picker = (label: string, primary?: boolean) => (
    <label className={cn(buttonClass(primary ? "primary" : "secondary", "sm"), "cursor-pointer", locked && "pointer-events-none opacity-45")}>
      <Upload /> {label}
      <input type="file" accept=".ppt,.pptx,.pdf" className="hidden" disabled={locked} onChange={(e) => upload(e.target.files?.[0])} />
    </label>
  );
  if (!material) {
    return (
      <label className={cn("flex cursor-pointer items-center gap-4 rounded-[18px] bg-subtle p-4 shadow-[inset_0_0_0_1.5px_var(--line-strong)] [border-style:dashed] hover:bg-hover", locked && "pointer-events-none opacity-55")}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
        <span className="grid size-12 place-items-center rounded-[14px] bg-surface text-primary-text shadow-card"><Upload className="size-6" /></span>
        <span className="flex-1"><span className="block font-bold">Upload slides (PPT or PDF)</span><span className="text-[0.8em] text-fg-3">.pptx or .pdf · drop here</span></span>
        <input type="file" accept=".ppt,.pptx,.pdf" className="hidden" disabled={locked} onChange={(e) => upload(e.target.files?.[0])} />
      </label>
    );
  }
  const notSent = liveV !== undefined ? liveV !== material.v : false;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-[#c43e1c] text-[12px] font-extrabold text-white shadow-[0_3px_0_#8f2a12]">PPT</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="truncate font-bold">{material.file}</span>{notSent && <Badge tone="accent">New, not sent</Badge>}</div>
          <div className="text-[0.8em] text-fg-3">{material.slides.length} slides · {material.by} · {fmtAgo(material.at)}</div>
        </div>
        <Button size="sm" onClick={() => setOpen(strip(material))}><Images /> Slides</Button>
        {!locked && picker("Replace slides")}
      </div>
      <div className="grid grid-cols-4 gap-2">{material.slides.slice(0, 4).map((s) => <SlideThumb key={s.n} s={s} />)}</div>

      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? open.file : ""} subtitle={open && <span className="flex gap-1.5"><Badge>{open.slides.length} slides</Badge><Badge tone="bad">{open.slides.filter((s) => s.kind === "safety").length} safety</Badge><Badge tone="ok">{open.slides.filter((s) => s.kind === "quality").length} quality</Badge></span>} width={760} icon={<FileText className="mt-1 size-6 text-fg-3" />}>
        {open && <div className="grid grid-cols-3 gap-3">{open.slides.map((s) => <SlideThumb key={s.n} s={s} />)}</div>}
      </Sheet>
    </div>
  );
}
