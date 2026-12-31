/* Question and answer-option media (issues 25, 26, 27): show a stored picture or sound clip, upload one with a
   progress ring, record a sound clip. Server files need the token, so they are fetched as blobs; a stored file never
   changes (new upload = new name), so each one is fetched once per session. A: use MediaImage / MediaAudio on the
   phone test too. */

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Mic, Square, Upload, X } from "lucide-react";
import { errorText } from "@/api/client";
import { uploadPaperMedia } from "@/api/slices/papers";
import { slidesFile } from "@/api/slices/trainings";
import { cn } from "@/lib/cn";
import { toast } from "@/store/core";
import { Button, buttonClass } from "@/ui";
import { Ring } from "@/ui/b";
import { Menu, type MenuItem } from "@/ui/overlay";

const cache = new Map<string, Promise<string>>();
/** A URL the page can show: data: and blob: as they are, a server file as a blob URL (fetched with the token). */
export function useMediaSrc(url: string | null | undefined): string | undefined {
  const [src, setSrc] = useState<string | undefined>(() => (url && /^(data|blob):/.test(url) ? url : undefined));
  useEffect(() => {
    if (!url) { setSrc(undefined); return; }
    if (/^(data|blob):/.test(url)) { setSrc(url); return; }
    let live = true;
    if (!cache.has(url)) cache.set(url, slidesFile(url).then((b) => URL.createObjectURL(b)).catch((e) => { cache.delete(url); throw e; }));
    cache.get(url)!.then((s) => live && setSrc(s)).catch(() => live && setSrc(undefined));
    return () => { live = false; };
  }, [url]);
  return src;
}

export function MediaImage({ url, className }: { url: string | null | undefined; className?: string }) {
  const src = useMediaSrc(url);
  return src ? <img src={src} alt="" className={cn("rounded-[12px] bg-subtle object-contain", className)} /> : <span className={cn("block animate-pulse rounded-[12px] bg-subtle", className)} />;
}

export function MediaAudio({ url, className }: { url: string | null | undefined; className?: string }) {
  const src = useMediaSrc(url);
  return src ? <audio controls src={src} className={cn("h-9", className)} /> : <span className={cn("inline-block h-9 w-48 animate-pulse rounded-full bg-subtle", className)} />;
}

const IMAGE_MAX = 5 * 1024 * 1024, AUDIO_MAX = 10 * 1024 * 1024;
/** Upload a picture or sound for the paper `paperKey`: checks kind and size first, shows progress, answers the URL.
    Local (browser-only) mode keeps a data URL as before. */
export function useMediaUpload(paperKey: string | undefined) {
  const [pct, setPct] = useState<number | null>(null);
  const send = async (file: Blob, name: string, kind: "image" | "audio"): Promise<string | null> => {
    const okType = kind === "image" ? /^image\/(jpeg|png|webp|gif)$/.test(file.type) : file.type.startsWith("audio/") || file.type === "video/webm";
    if (!okType) { toast(kind === "image" ? "Pictures must be JPG, PNG, WebP or GIF" : "Sound must be WebM, Ogg, MP3, WAV or M4A", { tone: "bad" }); return null; }
    if (file.size > (kind === "image" ? IMAGE_MAX : AUDIO_MAX)) { toast(kind === "image" ? "The picture is larger than 5 MB" : "The sound clip is larger than 10 MB", { tone: "bad" }); return null; }
    if (__LOCAL_DATA__ || !paperKey) return new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(file); });
    try {
      setPct(0);
      const m = await uploadPaperMedia(paperKey, file, name, setPct);
      return m.url;
    } catch (e) {
      toast(`${name} could not be uploaded: ${errorText(e)}`, { tone: "bad" });
      return null;
    } finally {
      setPct(null);
    }
  };
  return { pct, busy: pct !== null, send };
}

export const ProgressRing = ({ pct }: { pct: number }) => <Ring pct={pct} size={40} stroke={4}><span className="num text-[10px] font-bold">{pct}%</span></Ring>;

/** Records a sound clip with the microphone. Calls `onDone` with the recording once Stop is pressed.
    Needs a secure page (https or localhost): elsewhere the browser has no microphone and only Upload shows. */
export const canRecord = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
function useRecorder(onDone: (b: Blob) => void) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const timer = useRef<number>(0);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => () => window.clearInterval(timer.current), []);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); done.current(new Blob(chunks, { type: (r.mimeType || "audio/webm").split(";")[0] })); };
      r.start();
      setSecs(0);
      timer.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
      setRec(r);
    } catch (e) {
      toast(`The microphone could not be used: ${errorText(e)}`, { tone: "bad" });
    }
  };
  const stop = () => { window.clearInterval(timer.current); rec?.stop(); setRec(null); };
  return { recording: !!rec, secs, start, stop };
}
const recName = (b: Blob) => `recording.${b.type.includes("ogg") ? "ogg" : b.type.includes("mp4") ? "m4a" : "webm"}`;

export function RecordButton({ onDone, disabled }: { onDone: (b: Blob) => void; disabled?: boolean }) {
  const r = useRecorder(onDone);
  if (!canRecord()) return null;
  return r.recording
    ? <Button size="sm" variant="danger" onClick={r.stop}><Square /> Stop <span className="num">{r.secs}s</span></Button>
    : <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void r.start()}><Mic /> Record</Button>;
}

/** Picture and sound of one answer option: one small button with a menu, the media shown next to it. */
export function OptionMedia({ image, audio, paperKey, onChange }: { image?: string | null; audio?: string | null; paperKey?: string; onChange: (p: { image?: string | null; audio?: string | null }) => void }) {
  const up = useMediaUpload(paperKey);
  const pic = useRef<HTMLInputElement>(null);
  const snd = useRef<HTMLInputElement>(null);
  const putSound = async (b: Blob, name: string) => { const u = await up.send(b, name, "audio"); if (u) onChange({ audio: u }); };
  const rec = useRecorder((b) => void putSound(b, recName(b)));
  const items: MenuItem[] = [
    { label: image ? "Replace picture" : "Add picture", icon: <ImagePlus />, onSelect: () => pic.current?.click() },
    ...(canRecord() ? [{ label: "Record sound", icon: <Mic />, onSelect: () => void rec.start() }] : []),
    { label: audio ? "Replace sound" : "Upload sound", icon: <Upload />, onSelect: () => snd.current?.click() },
  ];
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {image && <span className="relative"><MediaImage url={image} className="h-10 w-14" /><button type="button" aria-label="Remove picture" onClick={() => onChange({ image: null })} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-surface shadow-card"><X className="size-3" /></button></span>}
      {audio && <span className="flex items-center"><MediaAudio url={audio} className="w-44" /><Button size="icon-sm" variant="ghost" aria-label="Remove sound" onClick={() => onChange({ audio: null })}><X /></Button></span>}
      {up.busy ? <ProgressRing pct={up.pct!} />
        : rec.recording ? <Button size="sm" variant="danger" onClick={rec.stop}><Square /> <span className="num">{rec.secs}s</span></Button>
        : <Menu width={200} items={items} trigger={({ toggle }) => <Button size="icon-sm" variant="ghost" aria-label="Picture or sound for this option" onClick={toggle}><ImagePlus /></Button>} />}
      <input ref={pic} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { const u = await up.send(f, f.name, "image"); if (u) onChange({ image: u }); } }} />
      <input ref={snd} type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void putSound(f, f.name); }} />
    </span>
  );
}
/** Question picture: preview with Replace / Remove, or the drop box. */
export function PicturePicker({ url, paperKey, onChange }: { url?: string; paperKey?: string; onChange: (url: string | undefined) => void }) {
  const up = useMediaUpload(paperKey);
  const pick = async (f?: File) => { if (f) { const u = await up.send(f, f.name, "image"); if (u) onChange(u); } };
  const input = <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" disabled={up.busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />;
  if (url) return (
    <div className="flex items-start gap-3">
      <MediaImage url={url} className="h-36 min-w-36" />
      <div className="flex flex-col gap-2">
        {up.busy ? <ProgressRing pct={up.pct!} /> : <label className={cn(buttonClass("secondary", "sm"), "cursor-pointer")}><ImagePlus /> Replace{input}</label>}
        <Button size="sm" variant="ghost" disabled={up.busy} onClick={() => onChange(undefined)}><X /> Remove</Button>
      </div>
    </div>
  );
  return (
    <label className={cn("flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-[16px] bg-subtle font-semibold text-fg-3 shadow-[inset_0_0_0_1.5px_var(--line-strong)] [border-style:dashed] hover:bg-hover", up.busy && "pointer-events-none")}>
      {up.busy ? <ProgressRing pct={up.pct!} /> : <><ImagePlus className="size-6" /><span>Photo of the part or station</span></>}
      {input}
    </label>
  );
}

/** Question sound: player, then Record and Upload as two separate buttons, and Remove. */
export function SoundPicker({ url, paperKey, onChange }: { url?: string; paperKey?: string; onChange: (url: string | undefined) => void }) {
  const up = useMediaUpload(paperKey);
  const put = async (b: Blob, name: string) => { const u = await up.send(b, name, "audio"); if (u) onChange(u); };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-subtle p-3">
      {url ? <MediaAudio url={url} className="min-w-56 flex-1" /> : <span className="flex-1 font-semibold text-fg-3">No sound clip yet</span>}
      {up.busy ? <ProgressRing pct={up.pct!} /> : <>
        <RecordButton onDone={(b) => void put(b, recName(b))} />
        <label className={cn(buttonClass("secondary", "sm"), "cursor-pointer")}><Upload /> {url ? "Replace" : "Upload"}<input type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void put(f, f.name); e.target.value = ""; }} /></label>
        {url && <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}><X /> Remove</Button>}
      </>}
    </div>
  );
}
