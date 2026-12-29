import { useEffect, useState } from "react";
import { Download, FileText, Images, Upload } from "lucide-react";
import { errorText } from "@/api/client";
import { remoteTrainings, slidesFile } from "@/api/slices/trainings";
import { cn } from "@/lib/cn";
import { fmtAgo, now } from "@/lib/util";
import { getMe, toast } from "@/store/core";
import { makeSlides, type Slide } from "@/store/ai";
import { useTrainings, type Material, type MaterialVersion, type Training } from "@/store/trainings";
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

/** The uploaded file itself (api build): a PDF opens in the page, a PPT / PPTX is offered as a download. */
export function ServerFile({ m, dark }: { m: MaterialVersion; dark?: boolean }) {
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  const pdf = /\.pdf$/i.test(m.file);
  useEffect(() => {
    if (!m.url) return;
    let url = "";
    let live = true;
    slidesFile(m.url)
      .then((b) => { url = URL.createObjectURL(pdf ? new Blob([b], { type: "application/pdf" }) : b); if (live) setState({ url }); })
      .catch((e: unknown) => live && setState({ error: errorText(e) }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [m.url, pdf]);
  const text = dark ? "text-white/70" : "text-fg-3";
  if (!m.url) return <p className={text}>The file is uploaded once the training is saved.</p>;
  if (state.error) return <p className="text-bad">The file could not be opened: {state.error}</p>;
  if (!state.url) return <p className={text}>Opening {m.file}...</p>;
  if (pdf) return <iframe title={m.file} src={state.url} className="h-full min-h-[70vh] w-full flex-1 rounded-[12px] bg-white" />;
  return (
    <div className={cn("flex flex-col items-center gap-3 py-10", text)}>
      <span>{m.file} is a PowerPoint file. Open it in PowerPoint to see the slides.</span>
      <a href={state.url} download={m.file} className={buttonClass("primary", "sm")}><Download /> Download</a>
    </div>
  );
}

/** The training's slides: upload, replace (= a new slide version), see the slides, see and bring back older versions.
    Questions are generated from the current slides in Papers. A new slide version goes live with the training's next approval. */
export function MaterialCard({ training, material, locked, onChange, liveV }: { training: Training; material: Material | null; locked: boolean; onChange: (m: Material | null) => void; liveV?: number }) {
  const [open, setOpen] = useState<MaterialVersion | null>(null);
  const push = (next: Omit<MaterialVersion, "v">) => onChange({ ...next, v: (material ? Math.max(material.v, ...material.older.map((o) => o.v)) : 0) + 1, older: material ? [strip(material), ...material.older] : [] });
  const upload = (f?: File) => {
    if (!f) return;
    if (!__LOCAL_DATA__) {
      const note = material ? "New slides uploaded" : "First upload";
      // A training the server has: the file goes up now and the card shows the stored version. A new training (Add
      // pop-up): the file waits and goes up right after the create.
      if (useTrainings.getState().docs[training.id]) {
        toast(`Uploading ${f.name}`, { tone: "info" });
        // The server puts the new version in the draft; the reload after the upload shows it here.
        remoteTrainings.uploadSlides(training.id, f, note, (m) => toast(`${m.file} uploaded`, { tone: "ok" }));
      } else onChange({ v: 1, file: f.name, slides: [], at: now(), by: getMe().name, note, blob: f, older: [] });
      return;
    }
    const slides = __LOCAL_DATA__ ? makeSlides(training) : [];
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
          <div className="text-[0.8em] text-fg-3">{material.slides.length ? `${material.slides.length} slides · ` : ""}{material.by}{material.at ? ` · ${fmtAgo(material.at)}` : ""}</div>
        </div>
        <Button size="sm" onClick={() => setOpen(strip(material))}><Images /> {material.slides.length ? "Slides" : "Open"}</Button>
        {!locked && picker("Replace slides")}
      </div>
      {material.slides.length > 0 && <div className="grid grid-cols-4 gap-2">{material.slides.slice(0, 4).map((s) => <SlideThumb key={s.n} s={s} />)}</div>}

      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? open.file : ""} subtitle={open && open.slides.length > 0 && <span className="flex gap-1.5"><Badge>{open.slides.length} slides</Badge><Badge tone="bad">{open.slides.filter((s) => s.kind === "safety").length} safety</Badge><Badge tone="ok">{open.slides.filter((s) => s.kind === "quality").length} quality</Badge></span>} width={760} icon={<FileText className="mt-1 size-6 text-fg-3" />}>
        {open && (open.slides.length ? <div className="grid grid-cols-3 gap-3">{open.slides.map((s) => <SlideThumb key={s.n} s={s} />)}</div> : <ServerFile m={open} />)}
      </Sheet>
    </div>
  );
}
