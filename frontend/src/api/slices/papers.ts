/* Papers slice: question banks, OK/NG papers and station checklists, versioned like trainings.
   Store key is the paper key "<shop>#<training or assessment code>#<station>#<variant>"; paperKeys holds the uuid.
   Every editor field of a question (answer key, OK/NG answer, input kind, media, voice, evidence, must-answer) and of
   a checklist step (key point, check) is on the wire since W2-8; groups, settings and draw stay open objects. */

import type { Lang, WisKind } from "@/data/org";
import type { QType } from "@/store/ai";
import type { Checklist, Draw, PaperDoc, QGroup, Question, Settings } from "@/store/content";
import type { Versioned } from "@/store/versioned";
import { plantId } from "../auth";
import { readAll, rememberEtag } from "../client";
import * as api from "../endpoints";
import { assessmentKeys, paperKeys, realId, shopKeys, trainingKeys } from "../idmap";
import { sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { ifMatch, toVersioned, versionOfSnapshot } from "./docs";

const path = (uuid: string) => `/plants/${plantId()}/papers/${uuid}`;
const shopOf = (holder: string) => (holder.includes("|") ? holder.split("|")[5] : holder);
const splitKey = (key: string) => {
  const [holder, code, station, variant] = key.split("#");
  return { shop: shopOf(holder), code, station: station || undefined, variant: variant === "refresher" ? ("refresher" as const) : ("first" as const) };
};

/* ---------- wire to store ---------- */

const QTYPES: Record<S.Question["type"], QType> = { single: "single", multi: "multi", truefalse: "single", text: "subjective", okng: "okng", photo: "subjective", subjective: "subjective" };
const toQuestion = (q: S.Question): Question => ({
  id: q.question_key,
  type: QTYPES[q.type],
  input: q.input ?? (q.type === "photo" ? "Image" : "Text"),
  text: q.text,
  lang: (q.lang ?? "Hinglish") as Lang,
  opText: q.op_text ?? "",
  image: q.image ?? undefined,
  audio: q.audio ?? undefined,
  options: q.options ?? [],
  correct: q.correct ?? [],
  okng: q.okng ?? "OK",
  key: q.answer_key ?? "",
  written: q.written ?? true,
  voice: q.voice ?? false,
  voiceEval: q.voice_eval ?? "OK/NG",
  evidence: q.evidence ?? "None",
  marks: q.marks ?? 2,
  mandatory: q.mandatory ?? false,
  skill: (q.skill ?? undefined) as Question["skill"],
  subtopic: q.subtopic ?? undefined,
  group: q.group_key ?? undefined,
  tr: q.translations as Question["tr"],
});
export const toPaper = (c: S.PaperContent): PaperDoc => ({
  questions: c.questions.map(toQuestion),
  groups: (c.groups ?? []) as unknown as QGroup[],
  overallPass: c.overall_pass,
  settings: { attempt: "Written", shuffle: true, outLang: "Hinglish", ...(c.settings as Partial<Settings> | undefined) },
  checklist: c.checklist
    ? { station: c.checklist.station_code, wisRev: c.checklist.wis_rev ?? 1, steps: c.checklist.steps.map((s) => ({ id: s.step_key, title: s.text, keyPoint: s.key_point ?? "", check: s.check ?? "", kind: (s.kind ?? "normal") as WisKind })) }
    : null,
  copiedFrom: c.copied_from ?? undefined,
  draw: (c.draw ?? undefined) as Draw | undefined,
});

/** Store key of a paper: built from its training or assessment and variant, else the server's paper_key. */
const keyOf = (d: S.PaperDocument): string => {
  const owner = d.training_id ? trainingKeys.fromApi(d.training_id) : d.assessment_id ? assessmentKeys.fromApi(d.assessment_id) : "";
  const [shop, code] = owner.split(":");
  return code ? `${shop}#${code}#${d.station_code ?? ""}#${d.variant}` : d.paper_key;
};
export const toPaperDoc = (d: S.PaperDocument): [string, Versioned<PaperDoc>] => {
  const key = keyOf(d);
  paperKeys.set(key, d.id);
  rememberEtag(`/plants/${d.plant_id}/papers/${d.id}`, d.meta.etag);
  return [key, toVersioned(d, toPaper)];
};

export async function loadPapers(): Promise<{ docs: Record<string, Versioned<PaperDoc>> }> {
  const docs = await readAll((q) => api.listPapers(plantId(), q));
  return { docs: Object.fromEntries(docs.map(toPaperDoc)) };
}

/* ---------- store to wire ---------- */

const WIRE_TYPES: Record<QType, S.Question["type"]> = { single: "single", multi: "multi", okng: "okng", subjective: "text" };
const questionBody = (q: Question): S.Question => ({
  question_key: q.id,
  type: q.type === "subjective" && q.input === "Image" ? "photo" : WIRE_TYPES[q.type],
  text: q.text,
  lang: q.lang,
  op_text: q.opText,
  input: q.input,
  image: q.image ?? null,
  audio: q.audio ?? null,
  options: q.options,
  correct: q.correct,
  okng: q.okng,
  answer_key: q.key,
  written: q.written,
  voice: q.voice,
  voice_eval: q.voiceEval,
  evidence: q.evidence,
  mandatory: q.mandatory,
  marks: q.marks,
  subtopic: q.subtopic ?? null,
  skill: q.skill ?? null,
  group_key: q.group ?? null,
  translations: q.tr,
});
const checklistBody = (c: Checklist): NonNullable<S.PaperContent["checklist"]> => ({
  station_code: c.station,
  wis_rev: c.wisRev,
  steps: c.steps.map((s) => ({ step_key: s.id, text: s.title, kind: s.kind, key_point: s.keyPoint || null, check: s.check || null })),
});
export const paperBody = (p: PaperDoc): S.PaperContent => ({
  questions: p.questions.map(questionBody),
  groups: p.groups as unknown as Record<string, unknown>[],
  overall_pass: p.overallPass,
  settings: p.settings as unknown as Record<string, unknown>,
  checklist: p.checklist ? checklistBody(p.checklist) : null,
  copied_from: p.copiedFrom ?? null,
  draw: (p.draw ?? null) as Record<string, unknown> | null,
});

/** The paper's uuid, starting it on the server first when this key has none yet (an edit before start()). */
async function ensurePaper(key: string, from?: string): Promise<string> {
  if (paperKeys.has(key)) return paperKeys.toApi(key);
  const r = splitKey(key);
  const owner = `${r.shop}:${r.code}`;
  const res = await api.startPaper(plantId(), {
    shop_id: shopKeys.toApi(r.shop),
    ...(assessmentKeys.has(owner) ? { assessment_id: assessmentKeys.toApi(owner) } : { training_id: trainingKeys.toApi(realId(owner)) }),
    variant: r.variant,
    station_code: r.station,
    copy_from_paper_id: from && paperKeys.has(from) ? paperKeys.toApi(from) : undefined,
  });
  toPaperDoc(res);
  return res.id;
}

/* ---------- writes ---------- */

const reload = { reload: ["papers" as SliceName] };
const keep = (res: S.PaperDocument) => void rememberEtag(`/plants/${res.plant_id}/papers/${res.id}`, res.meta.etag);

export const remotePapers = {
  /** Whole draft, coalesced while typing; a draft equal to live again is discarded. */
  edit(key: string, draft: PaperDoc | null): void {
    if (!draft) return remotePapers.discard(key);
    sendWrite("Saving the paper", async () => {
      const id = await ensurePaper(key);
      return api.savePaperDraft(plantId(), id, paperBody(draft), { ifMatch: ifMatch(path(id)) });
    }, { ...reload, coalesce: `paper:${key}`, onDone: keep });
  },
  /** A new paper, or a copy of another paper's live version (the server copies; the draft follows). */
  start(key: string, from: string | undefined, draft: PaperDoc | null): void {
    sendWrite("Starting the paper", async () => {
      const id = await ensurePaper(key, from);
      return draft ? api.savePaperDraft(plantId(), id, paperBody(draft), { ifMatch: ifMatch(path(id)) }) : undefined;
    }, { ...reload, onDone: (res) => res && keep(res) });
  },
  discard(key: string): void {
    if (!paperKeys.has(key)) return;
    sendWrite("Discarding the draft", () => { const id = paperKeys.toApi(key); return api.discardPaperDraft(plantId(), id, { ifMatch: ifMatch(path(id)) }); }, { ...reload, reloadOnDone: true });
  },
  restore(key: string, d: Versioned<PaperDoc> | undefined, snap: PaperDoc): void {
    const v = versionOfSnapshot(d, snap);
    if (!v || !paperKeys.has(key)) return; // browser-only history entry: the local draft stays until reload
    sendWrite("Restoring the version", () => api.restorePaperVersion(plantId(), paperKeys.toApi(key), v), { ...reload, onDone: keep });
  },
  submit(keys: string[], note: string): void {
    sendWrite("Sending the papers", async () => {
      const ids = await Promise.all(keys.map((k) => ensurePaper(k)));
      return api.submitPapers(plantId(), { paper_ids: ids, note });
    }, { reload: ["papers", "approvals"], reloadOnDone: true });
  },
};
