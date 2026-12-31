import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Mic, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { GENERAL_SECTION, qText, sectionsOf, type PaperDoc } from "@/store/content";
import { LANGS, type Lang } from "@/data/org";
import { Button } from "@/ui";
import { MediaAudio, MediaImage } from "./Media";

/** The paper as an operator sees it on a shop-floor tablet. */
export function PreviewDialog({ paper, title, order, onClose }: { paper: PaperDoc; title: string; order: string[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [lang, setLang] = useState<Lang>("Hinglish");
  const [pick, setPick] = useState<Record<string, number[]>>({});
  // Shown as the trainee sees it: one section per sub-topic, in the training's order.
  const sections = sectionsOf(paper.questions, order);
  const qs = sections.flatMap((s) => s.questions);
  const q = qs[i];
  if (!q) return null;
  const si = sections.findIndex((s) => s.questions.some((x) => x.id === q.id));
  const showSections = !(sections.length === 1 && sections[0].title === GENERAL_SECTION);
  const chosen = pick[q.id] ?? [];
  const choose = (k: number) => setPick((p) => ({ ...p, [q.id]: q.type === "multi" ? (chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]) : [k] }));
  return createPortal(
    <div className="fixed inset-0 z-(--z-modal) grid place-items-center bg-(--scrim)/60 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="relative w-[880px] max-w-full rounded-[32px] bg-(--device-frame) p-4 shadow-pop">
        <button type="button" onClick={onClose} aria-label="Close preview" className="absolute -top-3 -right-3 grid size-9 place-items-center rounded-full bg-surface text-fg shadow-pop"><X className="size-4" /></button>
        <div className="flex h-[560px] flex-col overflow-hidden rounded-[20px] bg-(--device-screen)">
          <div className="flex items-center gap-3 bg-primary-dark px-5 py-3 text-white"><span className="font-display">{title}</span>
            <span className="ml-auto flex gap-1">{LANGS.map((l) => <button key={l} type="button" onClick={() => setLang(l)} className={cn("rounded-full px-2.5 py-0.5 text-[0.875em] font-bold", lang === l ? "bg-white text-primary-dark" : "text-white/70 hover:text-white")}>{l}</button>)}</span>
            <span className="num text-white/80">{i + 1} / {qs.length}</span></div>
          <div className="h-2 bg-white"><div className="h-full rounded-r-full bg-accent transition-all" style={{ width: `${((i + 1) / qs.length) * 100}%` }} /></div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-8 py-6">
            {showSections && (
              <div className="border-b border-line pb-3">
                <span className="t-label block">Section {si + 1} of {sections.length}</span>
                <span className="font-display text-[1.75em] leading-tight">{sections[si].title}</span>
              </div>
            )}
            {q.input === "Image" && q.image && <MediaImage url={q.image} className="h-40 min-w-40 self-start bg-white" />}
            {q.input === "Audio" && (q.audio ? <MediaAudio url={q.audio} className="w-80 self-start" /> : <div className="flex items-center gap-2 self-start rounded-full bg-white px-4 py-2 font-bold shadow-card"><Mic className="size-5" /> No sound clip yet</div>)}
            <p className="text-[1.5em] leading-snug font-bold">{qText(q, lang)}</p>
            {(q.type === "single" || q.type === "multi") && (
              <div className="grid grid-cols-2 gap-3">
                {q.options.map((o, k) => ({ o, k, img: q.optionImages?.[k], snd: q.optionAudio?.[k] })).filter((x) => x.o || x.img).map(({ o, k, img, snd }) => (
                  <div key={k} role="button" tabIndex={0} onClick={() => choose(k)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && choose(k)} className={cn("press flex min-h-16 cursor-pointer items-center gap-3 rounded-[18px] bg-white px-4 py-2 text-left text-[1.125em] font-semibold shadow-[0_3px_0_var(--line)]", chosen.includes(k) && "bg-primary-soft shadow-[inset_0_0_0_2.5px_var(--primary),0_3px_0_var(--primary-dark)]")}>
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-subtle font-extrabold">{String.fromCharCode(65 + k)}</span>
                    {img && <MediaImage url={img} className="h-16 w-24 bg-white" />}
                    <span className="min-w-0 flex-1">{o}</span>
                    {snd && <span onClick={(e) => e.stopPropagation()}><MediaAudio url={snd} className="w-40" /></span>}
                  </div>
                ))}
              </div>
            )}
            {q.type === "okng" && <div className="grid grid-cols-2 gap-3">{(["OK", "NG"] as const).map((v, k) => <button key={v} type="button" onClick={() => choose(k)} className={cn("press h-24 rounded-[20px] text-[2em] font-extrabold shadow-[0_4px_0_var(--line)]", chosen.includes(k) ? (v === "OK" ? "bg-ok text-white shadow-[0_4px_0_var(--ok-press)]" : "bg-bad text-white shadow-[0_4px_0_var(--bad-press)]") : "bg-white")}>{v}</button>)}</div>}
            {q.type === "subjective" && (
              <div className="flex flex-col gap-2">
                {q.written && <textarea className="min-h-28 rounded-[18px] bg-white p-4 text-[1.125em] shadow-card outline-none" placeholder="Apna jawab likhein" />}
                {q.voice && <button type="button" className="flex items-center gap-2 self-start rounded-full bg-bad px-5 py-3 font-bold text-white shadow-[0_3px_0_var(--bad-press)]"><Mic className="size-5" /> Hold to speak</button>}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between bg-white px-5 py-3">
            <Button size="lg" onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0}><ChevronLeft /> Back</Button>
            <span className="font-semibold text-fg-3">{q.marks} marks</span>
            {i < qs.length - 1 ? <Button size="lg" variant="primary" onClick={() => setI(i + 1)}>Next <ChevronRight /></Button> : <Button size="lg" variant="primary" onClick={onClose}>Submit</Button>}
          </div>
        </div>
      </div>
    </div>,
    document.getElementById("app-root") ?? document.body,
  );
}
