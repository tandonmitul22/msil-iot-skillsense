import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, FileText, Images, Upload } from "lucide-react";
import { errorText } from "@/api/client";
import { remoteTrainings, slidesFile } from "@/api/slices/trainings";
import { cn } from "@/lib/cn";
import { fmtAgo, now } from "@/lib/util";
import { getMe, toast } from "@/store/core";
import { makeSlides, type Slide } from "@/store/ai";
import { useTrainings, type Material, type MaterialVersion, type Training } from "@/store/trainings";
import { Badge, Button, buttonClass } from "@/ui";
import { Ring } from "@/ui/b";
import { Dialog } from "@/ui/overlay";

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

type FileKind = "pdf" | "pptx" | "ppt" | "other";
const kindOf = (name: string): FileKind => (/\.pdf$/i.test(name) ? "pdf" : /\.pptx$/i.test(name) ? "pptx" : /\.ppt$/i.test(name) ? "ppt" : "other");
/** The bytes of a slide version: the server file, or the picked file that waits for its upload (Add pop-up). */
const fileOf = (m: MaterialVersion): Promise<Blob> | null => (m.url ? slidesFile(m.url) : m.blob ? Promise.resolve(m.blob) : null);

/** Saves a slide version as a file (the "Download" action next to "View"). */
export async function downloadSlides(m: MaterialVersion): Promise<void> {
  const got = fileOf(m);
  if (!got) return;
  try {
    const url = URL.createObjectURL(await got);
    Object.assign(document.createElement("a"), { href: url, download: m.file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (e) {
    toast(`${m.file} could not be downloaded: ${errorText(e)}`, { tone: "bad" });
  }
}

/** PPTX slides drawn in the page by pptx-preview (bundled, loaded on first use: no online viewer, the plant has no
    internet). One slide under the other, scaled to the box width. */
function PptxSlides({ data, name, onFail }: { data: ArrayBuffer; name: string; onFail: (why: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let gone = false;
    let viewer: { destroy: () => void } | null = null;
    void import("pptx-preview").then(async ({ init }) => {
      if (gone) return;
      const width = Math.max(320, Math.floor(el.clientWidth));
      const p = init(el, { width, height: Math.round((width * 9) / 16), mode: "list" });
      viewer = p;
      await p.preview(data.slice(0));
    }).catch((e: unknown) => { if (!gone) onFail(e instanceof Error ? e.message : String(e)); });
    return () => { gone = true; viewer?.destroy(); el.replaceChildren(); };
  }, [data, onFail]);
  return <div ref={box} aria-label={`Slides of ${name}`} className="min-h-[40vh] w-full overflow-y-auto rounded-[12px] bg-white" />;
}

/** The uploaded file itself (api build), shown in the app: a PDF in the page's PDF viewer, a PPTX as slides drawn in
    the page, a legacy .ppt as a download with a message. Download stays as a second action. */
export function ServerFile({ m, dark }: { m: MaterialVersion; dark?: boolean }) {
  const [state, setState] = useState<{ url?: string; data?: ArrayBuffer; error?: string }>({});
  const [failed, setFailed] = useState("");
  const kind = kindOf(m.file);
  useEffect(() => {
    const got = fileOf(m);
    if (!got) return;
    let url = "";
    let live = true;
    setState({}); setFailed("");
    got
      .then(async (b) => {
        if (kind === "pptx") { const data = await b.arrayBuffer(); if (live) setState({ data }); return; }
        url = URL.createObjectURL(kind === "pdf" ? new Blob([b], { type: "application/pdf" }) : b);
        if (live) setState({ url });
      })
      .catch((e: unknown) => live && setState({ error: errorText(e) }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [m.url, m.blob, m.file]); // eslint-disable-line react-hooks/exhaustive-deps
  const onFail = useCallback((why: string) => setFailed(why), []);
  const text = dark ? "text-white/70" : "text-fg-3";
  const download = <Button size="sm" onClick={() => void downloadSlides(m)}><Download /> Download</Button>;
  if (!m.url && !m.blob) return <p className={text}>The file is uploaded once the training is saved.</p>;
  if (state.error) return <p className="text-bad">The file could not be opened: {state.error}</p>;
  const note = (msg: string) => <div className={cn("flex flex-col items-center gap-3 py-10 text-center", text)}><span>{msg}</span>{download}</div>;
  if (kind === "ppt") return note(`${m.file} is an old PowerPoint file (.ppt), which the app cannot show. Download it, or save it as .pptx or PDF in PowerPoint and upload that.`);
  if (kind === "other") return note(`${m.file} cannot be shown in the app.`);
  if (failed) return note(`The slides of ${m.file} could not be drawn (${failed}). Download the file to open it in PowerPoint.`);
  if (!state.url && !state.data) return <p className={text}>Opening {m.file}...</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex justify-end">{download}</div>
      {kind === "pdf" ? <iframe title={m.file} src={state.url} className="h-full min-h-[70vh] w-full flex-1 rounded-[12px] bg-white" />
        : <PptxSlides data={state.data!} name={m.file} onFail={onFail} />}
    </div>
  );
}

/** The training's slides: upload, replace (= a new slide version), see the slides, see and bring back older versions.
    Questions are generated from the current slides in Papers. A new slide version goes live with the training's next approval. */
export function MaterialCard({ training, material, locked, onChange, liveV }: { training: Training; material: Material | null; locked: boolean; onChange: (m: Material | null) => void; liveV?: number }) {
  const [open, setOpen] = useState<MaterialVersion | null>(null);
  const [pct, setPct] = useState<number | null>(null); // upload progress; null = no upload running
  const push = (next: Omit<MaterialVersion, "v">) => onChange({ ...next, v: (material ? Math.max(material.v, ...material.older.map((o) => o.v)) : 0) + 1, older: material ? [strip(material), ...material.older] : [] });
  const upload = (f?: File) => {
    if (!f) return;
    // Issue 10: only slides, checked before anything is sent (the server checks the file's bytes again).
    if (kindOf(f.name) === "other") { toast("Only PPT, PPTX or PDF files", { tone: "bad" }); return; }
    if (!__LOCAL_DATA__) {
      const note = material ? "New slides uploaded" : "First upload";
      // A training the server has: the file goes up now and the card shows the stored version. A new training (Add
      // pop-up): the file waits and goes up right after the create.
      if (useTrainings.getState().docs[training.id]) {
        // The server puts the new version in the draft; the reload after the upload shows it here.
        // The ring shows at once (0%) and stays until the server answers: on this PC the bytes go up in a blink,
        // so a ring driven only by upload events was never seen. 100% = sent, waiting for the server to store it.
        setPct(0);
        remoteTrainings.uploadSlides(training.id, f, note, (m) => { setPct(null); toast(`${m.file} uploaded`, { tone: "ok" }); }, (p) => setPct(p < 0 ? null : Math.max(1, p)));
      } else onChange({ v: 1, file: f.name, slides: [], at: now(), by: getMe().name, note, blob: f, older: [] });
      return;
    }
    const slides = __LOCAL_DATA__ ? makeSlides(training) : [];
    push({ file: f.name, slides, at: now(), by: getMe().name, note: material ? "New slides uploaded" : "First upload" });
    toast(`${f.name} uploaded · ${slides.length} slides`);
  };
  const busy = pct !== null;
  const picker = (label: string, primary?: boolean) => (
    <label className={cn(buttonClass(primary ? "primary" : "secondary", "sm"), "cursor-pointer", (locked || busy) && "pointer-events-none opacity-45")}>
      <Upload /> {label}
      <input type="file" accept=".ppt,.pptx,.pdf" className="hidden" disabled={locked || busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
    </label>
  );
  const ring = busy && <Ring pct={pct} size={48} stroke={5}><span className="num text-[11px] font-bold">{pct}%</span></Ring>;
  if (!material) {
    return (
      <label className={cn("flex cursor-pointer items-center gap-4 rounded-[18px] bg-subtle p-4 shadow-[inset_0_0_0_1.5px_var(--line-strong)] [border-style:dashed] hover:bg-hover", (locked || busy) && "pointer-events-none opacity-55")}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
        {ring || <span className="grid size-12 place-items-center rounded-[14px] bg-surface text-primary-text shadow-card"><Upload className="size-6" /></span>}
        <span className="flex-1"><span className="block font-bold">{busy ? "Uploading slides" : "Upload slides (PPT or PDF)"}</span><span className="text-[0.8em] text-fg-3">.ppt, .pptx or .pdf · drop here</span></span>
        <input type="file" accept=".ppt,.pptx,.pdf" className="hidden" disabled={locked || busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    );
  }
  const notSent = liveV !== undefined ? liveV !== material.v : false;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {ring || <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-[#c43e1c] text-[12px] font-extrabold text-white shadow-[0_3px_0_#8f2a12]">{kindOf(material.file) === "pdf" ? "PDF" : "PPT"}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="truncate font-bold">{material.file}</span>{notSent && <Badge tone="accent">New, not sent</Badge>}</div>
          <div className="text-[0.8em] text-fg-3">{material.slides.length ? `${material.slides.length} slides · ` : ""}{material.by}{material.at ? ` · ${fmtAgo(material.at)}` : ""}</div>
        </div>
        <Button size="sm" onClick={() => setOpen(strip(material))}>{material.slides.length ? <Images /> : <Eye />} {material.slides.length ? "Slides" : "View"}</Button>
        {(material.url || material.blob) && <Button size="sm" variant="ghost" onClick={() => void downloadSlides(material)}><Download /> Download</Button>}
        {!locked && picker("Replace slides")}
      </div>
      {material.slides.length > 0 && <div className="grid grid-cols-4 gap-2">{material.slides.slice(0, 4).map((s) => <SlideThumb key={s.n} s={s} />)}</div>}

      {/* A Dialog, not a Sheet: it opens in front of the training dialog (Add training) as well as on the page. */}
      <Dialog open={!!open} onClose={() => setOpen(null)} title={open ? open.file : ""} width={1100} icon={<FileText />}
        description={open && open.slides.length > 0 && <span className="flex gap-1.5"><Badge>{open.slides.length} slides</Badge><Badge tone="bad">{open.slides.filter((s) => s.kind === "safety").length} safety</Badge><Badge tone="ok">{open.slides.filter((s) => s.kind === "quality").length} quality</Badge></span>}>
        {open && (open.slides.length ? <div className="grid grid-cols-3 gap-3">{open.slides.map((s) => <SlideThumb key={s.n} s={s} />)}</div> : <ServerFile m={open} />)}
      </Dialog>
    </div>
  );
}
