/* Trainings slice: training documents (live + draft), per-shop list sections (main heads), dismissed suggestions.
   Store id of a training is "<shop code>:<training code>" (screens build it); trainingKeys holds the uuid.
   The result workflow carries its retest steps, fail rule and step conditions (when / low) since W2-8. */

import type { Format } from "@/data/org";
import type { Criterion, EvalMethod, ExpiryPlan, FailRule, FlowStep, MainHead, Material, MaterialVersion, PaperType, ResultFlow, Rules, Source, StepWhen, SubTopic, Training, TrainingTemplates } from "@/store/trainings";
import type { Versioned } from "@/store/versioned";
import { plantId } from "../auth";
import { ApiError, call, readAll, refreshSession, rememberEtag } from "../client";
import { accessStale, accessToken, hasSession } from "../tokens";
import { API_BASE } from "../mode";
import * as api from "../endpoints";
import { categoryKeys, isUuid, outcomeKeys, realId, shopKeys, trainingKeys, UnknownIdError } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { ifMatch, toVersioned, versionOfSnapshot } from "./docs";

/* ---------- ids ---------- */

/** uuid of a training store id (temp ids of a create in flight resolve through realId). */
export const trainingUuid = (id: string): string => trainingKeys.toApi(realId(id));
const path = (id: string) => `/plants/${plantId()}/trainings/${trainingUuid(id)}`;
// Main heads are per shop: the store keeps the head code ("common", "station"), the wire the head uuid.
const heads = new Map<string, string>(); // "<shop>|<code>" -> uuid
const headCode = new Map<string, string>(); // uuid -> code
/** Store head code -> server uuid (any shop), for bodies such as a workflow's default_for.heads. */
export const headUuidOf = (code: string): string | undefined => {
  for (const [k, v] of heads) if (k.endsWith(`|${code}`)) return v;
  return headCode.has(code) ? code : undefined;
};
/** Server uuid -> store head code. */
export const headCodeOf = (uuid: string): string => headCode.get(uuid) ?? uuid;
const headUuid = (shopId: string, code: string): string => {
  const hit = heads.get(`${shopId}|${code}`);
  if (hit || isUuid(code)) return hit ?? code;
  throw new UnknownIdError("list section", code);
};

/* ---------- wire to store ---------- */

const toCriterion = (c: S.Criterion): Criterion => ({ type: c.type === "None" ? "None" : "Score", score: c.score ?? (c.type === "OkNg" ? 100 : 70) });
const METHODS: EvalMethod[] = ["Assessment", "OkNg", "API"];
const PAPERS: PaperType[] = ["classroom", "ojt", "l4", "wis", "msta"];
const SOURCES: Source[] = ["Enterprise", "Shop", "Similar shop", "WIS engine", "Standard catalogue", "New in pathway"];
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
// The open objects of TrainingRules (refresher, expiry, expiry_plan, retrigger, api) carry the store's own shapes.
const open = <T,>(v: Record<string, unknown> | null | undefined): T | undefined => (v ? (v as unknown as T) : undefined);
/** Deskill rewards per pathway: the store keys them by category code with reward codes inside; the wire by uuids
    (codes can change). Unknown ids pass as they are. */
type Plan = ExpiryPlan | undefined;
const mapRewards = (p: Plan, cat: (x: string) => string, rew: (x: string) => string): Plan => {
  const r = p?.deskill?.rewards;
  if (!p || !r) return p;
  const safe = (f: (x: string) => string) => (x: string) => { try { return f(x); } catch { return x; } };
  return { ...p, deskill: { ...p.deskill!, rewards: Object.fromEntries(Object.entries(r).map(([c, list]) => [safe(cat)(c), list.map(safe(rew))])) } };
};
const planOut = (p: Plan) => mapRewards(p, (c) => categoryKeys.toApi(c), (x) => outcomeKeys.toApi(x));
const planIn = (p: Plan) => mapRewards(p, (c) => (isUuid(c) ? categoryKeys.fromApi(c) : c), (x) => (isUuid(x) ? outcomeKeys.fromApi(x) : x));

const toRules = (r: S.TrainingRules): Rules => ({
  method: pick(METHODS, r.method, "Assessment"),
  api: open<Rules["api"]>(r.api) ?? { system: "", endpoint: "", scoreField: "", frequency: "", status: "idle" },
  testPlan: r.test_plan ?? "post",
  criterion: toCriterion(r.criterion),
  rewardIds: r.reward_ids?.map((x) => outcomeKeys.fromApi(x)),
  freq: r.freq ?? "One time",
  count: r.count ?? 1,
  resultBasis: r.result_basis === "average" ? "average" : "each",
  refresher: open(r.refresher),
  refresherPaper: false,
  expiry: open(r.expiry),
  expiryPlan: planIn(open(r.expiry_plan)),
  retrigger: open(r.retrigger),
});

const WHEN_IN: Record<NonNullable<S.StepDef["when"]>, StepWhen> = { always: "always", any_fail: "anyFail", all_pass: "allPass", low: "low" };
const WHEN_OUT: Record<StepWhen, NonNullable<S.StepDef["when"]>> = { always: "always", anyFail: "any_fail", allPass: "all_pass", low: "low" };
const toFail = (f: S.FailRule): FailRule => ({
  retrain: f.retrain ?? "failed",
  retest: f.retest ?? "failed",
  tries: f.tries ?? 2,
  after: f.after ?? "decide",
  decideRole: f.decide_role_code ?? undefined,
});
const toStep = (s: S.StepDef, i: number): FlowStep => ({
  id: `st-${i}`,
  when: s.when ? WHEN_IN[s.when] : undefined,
  low: s.low ?? undefined,
  roleId: s.role_code,
  people: s.people,
  sign: s.sign,
  n: s.n,
  due: s.due ? { days: s.due.days, then: s.due.then, to: s.due.to_role_code } : undefined,
  with: s.with_roles?.map((w) => ({ roleId: w.role_code ?? "", people: w.people })),
  inform: s.action === "Inform" || undefined,
});
export const toFlow = (f: S.ResultFlow): ResultFlow => ({
  conductRole: f.conduct_role_code ?? "",
  conductPeople: f.conduct_people,
  normal: (f.steps ?? []).map(toStep),
  secondTest: !!f.second_test,
  retest: (f.retest ?? []).map(toStep),
  onFail: f.on_fail ? toFail(f.on_fail) : undefined,
  due: f.due ? { days: f.due.days, then: f.due.then, to: f.due.to_role_code } : undefined,
});

const toTraining = (shopId: string, flow: S.ResultFlow | null | undefined) => (c: S.TrainingContent): Training => ({
  id: `${shopId}:${c.code ?? ""}`,
  code: c.code ?? "",
  name: c.name,
  headId: headCode.get(c.main_head_id) ?? c.main_head_id,
  format: c.format as Format,
  hours: c.hours ?? 1,
  subtopics: c.subtopics.map((s): SubTopic => ({ id: s.subtopic_key, title: s.title, criterion: toCriterion(s.criterion) })),
  stations: c.station_codes ?? [],
  // The version number only; loadTrainings fills the file name and address from the slide list.
  material: c.material_version ? { v: c.material_version, file: `Slides v${c.material_version}`, slides: [], at: "", by: "", older: [] } : null,
  paperType: pick(PAPERS, c.paper_type, "classroom"),
  rules: toRules(c.rules),
  evaluatorRole: c.evaluator_role_code ?? "",
  approverRoles: c.approver_role_codes ?? [],
  flow: flow ? toFlow(flow) : undefined,
  templates: (c.templates ?? undefined) as TrainingTemplates | undefined,
  source: pick(SOURCES, c.source, "Shop"),
  sourceDetail: c.source_detail ?? undefined,
  closed: c.closed || undefined,
  categories: (c.category_ids ?? []).map((x) => categoryKeys.fromApi(x)),
  minDays: c.min_days,
  stationSpecific: c.station_specific,
  forAll: c.for_all,
  enterprise: c.enterprise || undefined,
  refresherFor: c.refresher_of_id ? trainingKeys.fromApi(c.refresher_of_id) : undefined,
});

export const toTrainingDoc = (d: S.TrainingDocument): [string, Versioned<Training>] => {
  const shop = shopKeys.fromApi(d.shop_id);
  const id = `${shop}:${d.code}`;
  trainingKeys.set(id, d.id);
  rememberEtag(`/plants/${d.plant_id}/trainings/${d.id}`, d.meta.etag);
  const copy = d.source_training_id ? { enterpriseCopy: true } : {};
  return [id, toVersioned(d, (c) => ({ ...toTraining(shop, d.flow)({ ...c, code: c.code ?? d.code }), ...copy }))];
};

const toHead = (shopId: string) => (h: S.MainHead): MainHead => {
  const code = h.code ?? h.id;
  heads.set(`${shopId}|${code}`, h.id);
  headCode.set(h.id, code);
  return { id: code, name: h.name, stationBased: h.station_based, system: h.system, note: h.note ?? undefined };
};

type Loaded = { docs: Record<string, Versioned<Training>>; heads: Record<string, MainHead[]> };

export async function loadTrainings(): Promise<Loaded> {
  const p = plantId();
  const shops = shopKeys.entries();
  // Heads first: the training mapper turns head uuids into the store's head codes.
  const headLists = await Promise.all(shops.map(([code, uuid]) => readAll((q) => api.listMainHeads(p, uuid, q)).then((l) => [code, l.map(toHead(code))] as const)));
  const docs = await readAll((q) => api.listTrainings(p, q));
  const mapped = Object.fromEntries(docs.map(toTrainingDoc));
  await fillMaterials(p, mapped);
  return { docs: mapped, heads: Object.fromEntries(headLists.filter(([, l]) => l.length)) };
}

const toMaterialVersion = (m: S.MaterialVersion): MaterialVersion => ({ v: m.material_version, file: m.file_name, slides: [], at: m.at, by: m.by, note: m.note ?? undefined, url: m.file_url });
/** The slide files of every training that has some (one list call per such training). */
async function fillMaterials(p: string, docs: Record<string, Versioned<Training>>): Promise<void> {
  const withSlides = Object.entries(docs).filter(([, d]) => d.live?.material || d.draft?.material);
  await Promise.all(withSlides.map(async ([id, d]) => {
    const list = (await readAll((q) => api.listMaterials(p, trainingUuid(id), q))).map(toMaterialVersion);
    const at = (t: Training | null): Training | null => {
      const cur = t?.material && list.find((m) => m.v === t.material!.v);
      return t && cur ? { ...t, material: { ...cur, older: list.filter((m) => m.v < cur.v) } } : t;
    };
    docs[id] = { ...d, live: at(d.live), draft: at(d.draft) };
  }));
}

/** The file of a slide version, from its server address (file_url). */
export const slidesFile = (url: string): Promise<Blob> => call<Blob>("GET", url.startsWith(API_BASE) ? url.slice(API_BASE.length) : url, { blob: true });

/** Upload progress of one file: 0 to 100. */
export type OnProgress = (pct: number) => void;
/** POSTs a multipart form with upload progress (fetch has none, so XMLHttpRequest). `path` is under /api/v1.
    The token is renewed first when stale, and once more on a 401. Errors come back as ApiError, like call(). */
export async function sendFile<T>(path: string, fields: Record<string, Blob | string | undefined>, onProgress?: OnProgress): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof File) form.append(k, v, v.name);
    else if (v !== undefined) form.append(k, v);
  }
  const once = () => new Promise<{ status: number; text: string; type: string }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", API_BASE + path);
    x.setRequestHeader("Accept", "application/json, application/problem+json");
    const token = accessToken();
    if (token) x.setRequestHeader("Authorization", `Bearer ${token}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    x.onload = () => resolve({ status: x.status, text: x.responseText, type: x.getResponseHeader("Content-Type") ?? "" });
    x.onerror = () => reject(new ApiError({ type: "https://skillsense.local/problems/network", title: "No connection", status: 0 } as S.Problem));
    x.send(form);
  });
  if (accessStale() && hasSession()) await refreshSession();
  onProgress?.(0);
  let res = await once();
  if (res.status === 401 && (await refreshSession())) res = await once();
  if (res.status < 200 || res.status >= 300) {
    let body: Partial<S.Problem> = {};
    try { body = res.type.includes("json") ? JSON.parse(res.text) : {}; } catch { /* plain error */ }
    const detail = typeof body.detail === "string" ? body.detail : undefined;
    throw new ApiError({ type: body.type ?? "about:blank", title: body.title ?? `HTTP ${res.status}`, status: res.status, ...body, detail } as S.Problem);
  }
  onProgress?.(100);
  return (res.text ? JSON.parse(res.text) : undefined) as T;
}

/* ---------- store to wire ---------- */

const criterionBody = (c: Criterion, method?: EvalMethod): S.Criterion =>
  c.type === "None" ? { type: "None" } : method === "OkNg" ? { type: "OkNg", score: c.score } : { type: "Score", score: c.score };
const asOpen = (v: unknown): Record<string, unknown> | null => (v ? (v as Record<string, unknown>) : null);

export const contentBody = (t: Training): S.TrainingContent => ({
  code: t.code,
  name: t.name,
  main_head_id: headUuid(t.id.split(":")[0], t.headId),
  format: t.format,
  hours: t.hours,
  min_days: t.minDays,
  subtopics: t.subtopics.map((s) => ({ subtopic_key: s.id, title: s.title, criterion: criterionBody(s.criterion, t.rules.method) })),
  category_ids: t.categories.map((c) => categoryKeys.toApi(c)),
  for_all: t.forAll,
  enterprise: !!t.enterprise,
  station_codes: t.stations,
  station_specific: t.stationSpecific,
  paper_type: t.paperType,
  rules: {
    method: t.rules.method,
    test_plan: t.rules.testPlan,
    criterion: criterionBody(t.rules.criterion, t.rules.method),
    reward_ids: t.rules.rewardIds?.map((x) => outcomeKeys.toApi(x)),
    freq: t.rules.freq,
    count: t.rules.count,
    result_basis: t.rules.resultBasis,
    refresher: asOpen(t.rules.refresher),
    expiry: asOpen(t.rules.expiry),
    expiry_plan: asOpen(planOut(t.rules.expiryPlan)),
    retrigger: asOpen(t.rules.retrigger),
    api: t.rules.method === "API" ? asOpen(t.rules.api) : null,
  },
  evaluator_role_code: t.evaluatorRole || undefined,
  approver_role_codes: t.approverRoles,
  templates: asOpen(t.templates),
  // A file still waiting for its upload has no server version yet.
  material_version: t.material && !t.material.blob ? t.material.v : null,
  source: t.source,
  source_detail: t.sourceDetail ?? null,
  closed: t.closed,
  refresher_of_id: t.refresherFor ? trainingUuid(t.refresherFor) : null,
});

const stepBody = (s: FlowStep): S.StepDef => ({
  role_code: s.roleId,
  action: s.inform ? "Inform" : "Approve",
  people: s.people,
  sign: s.sign,
  n: s.n,
  due: s.due ? { days: s.due.days, then: s.due.then, to_role_code: s.due.to } : null,
  with_roles: s.with?.map((w) => ({ role_code: w.roleId, people: w.people })),
  when: s.when ? WHEN_OUT[s.when] : null,
  low: s.low ?? null,
});
export const flowBody = (f: ResultFlow): S.ResultFlow => ({
  conduct_role_code: f.conductRole || undefined,
  conduct_people: f.conductPeople,
  steps: f.normal.map(stepBody),
  retest: f.retest.map(stepBody),
  on_fail: f.onFail
    ? { retrain: f.onFail.retrain, retest: f.onFail.retest, tries: f.onFail.tries, after: f.onFail.after, decide_role_code: f.onFail.decideRole ?? null }
    : null,
  second_test: f.secondTest,
  due: f.due ? { days: f.due.days, then: f.due.then, to_role_code: f.due.to } : null,
});

/* ---------- writes ---------- */

const reload = { reload: ["trainings" as SliceName] };
// Submit, close and refresher writes can start a workflow: approvals and pathways (items follow trainings) change too.
const RELOAD_MORE: SliceName[] = ["trainings", "approvals", "pathways"];
const keep = (res: S.TrainingDocument) => void rememberEtag(`/plants/${res.plant_id}/trainings/${res.id}`, res.meta.etag);

export const remoteTrainings = {
  /** Save the draft (whole content, coalesced while typing). A draft equal to live again is discarded. */
  edit(id: string, draft: Training | null): void {
    if (!draft) return remoteTrainings.discard(id);
    sendWrite(`Saving ${draft.name || "the training"}`, () => api.saveTrainingDraft(plantId(), trainingUuid(id), contentBody(draft), { ifMatch: ifMatch(path(id)) }), {
      ...reload,
      coalesce: `training:${id}`,
      onDone: keep,
    });
  },
  /** Result workflow and templates: not versioned, applied to live and draft at once. */
  setWorkflow(id: string, t: Training | null): void {
    if (!t) return;
    sendWrite("Saving the workflow", () => api.setTrainingWorkflow(plantId(), trainingUuid(id), { flow: t.flow ? flowBody(t.flow) : null, templates: asOpen(t.templates) }), {
      ...reload,
      coalesce: `training-flow:${id}`,
      onDone: keep,
    });
  },
  /** The server makes the code; a different one moves the open page to the new id. */
  create(localId: string, shopId: string, t: Training, note?: string): void {
    sendWrite(`Adding ${t.name || "the training"}`, () => api.createTraining(plantId(), { shop_id: shopKeys.toApi(shopId), content: contentBody(t), note }), {
      ...reload,
      reloadOnDone: true,
      onDone: (res) => {
        const id = `${shopId}:${res.code}`;
        trainingKeys.set(id, res.id);
        keep(res);
        followId(localId, id);
        // Slides picked in the Add pop-up go up once the training exists.
        if (t.material?.blob) remoteTrainings.uploadSlides(id, t.material.blob, t.material.note);
      },
    });
  },
  /** Sends a slide file; the server makes it the draft's new slide version. `onDone` gets the stored version. */
  uploadSlides(id: string, file: File, note?: string, onDone?: (m: Material) => void, onProgress?: OnProgress): void {
    sendWrite(`Uploading ${file.name}`, () => sendFile<S.MaterialVersion>(`/plants/${plantId()}/trainings/${trainingUuid(id)}/materials`, { file, note }, onProgress), {
      ...reload,
      reloadOnDone: true,
      onDone: (res) => onDone?.({ ...toMaterialVersion(res), older: [] }),
      onError: () => onProgress?.(-1), // -1: the upload stopped
    });
  },
  close(id: string): void {
    sendWrite("Closing the training", () => api.closeTraining(plantId(), trainingUuid(id)), { reload: RELOAD_MORE, reloadOnDone: true, onDone: keep });
  },
  discard(id: string): void {
    sendWrite("Discarding the draft", () => api.discardTrainingDraft(plantId(), trainingUuid(id), { ifMatch: ifMatch(path(id)) }), { ...reload, reloadOnDone: true });
  },
  restore(id: string, d: Versioned<Training> | undefined, snap: Training): void {
    const v = versionOfSnapshot(d, snap);
    if (!v) return; // a snapshot the server does not know (browser-only history): the local draft stays until reload
    sendWrite("Restoring the version", () => api.restoreTrainingVersion(plantId(), trainingUuid(id), v), { ...reload, onDone: keep });
  },
  submit(ids: string[], reason: string): void {
    sendWrite("Sending for approval", () => api.submitTrainings(plantId(), { training_ids: ids.map(trainingUuid), reason }), { reload: RELOAD_MORE, reloadOnDone: true });
  },
  /** Remove one list section: `move` = training store id -> section code, or `removeTrainings`. Live trainings
      that are removed get a Close change, sent for approval here. */
  removeHead(shopId: string, headCode: string, move: Record<string, string>, removeTrainings: boolean, done?: () => void): void {
    const hid = heads.get(`${shopId}|${headCode}`);
    if (!hid) return;
    const body = { move: Object.fromEntries(Object.entries(move).map(([t, h]) => [trainingUuid(t), heads.get(`${shopId}|${h}`) ?? h])), remove_trainings: removeTrainings };
    sendWrite("Removing the list section", () => call<{ moved: number; deleted: number; closing: string[] }>("POST", `/plants/${plantId()}/shops/${shopKeys.toApi(shopId)}/main-heads/${hid}/remove`, { body }), {
      reload: RELOAD_MORE,
      reloadOnDone: true,
      onDone: (res) => {
        if (res.closing.length) sendWrite("Sending the closes for approval", () => api.submitTrainings(plantId(), { training_ids: res.closing, reason: "List section removed" }), { reload: RELOAD_MORE, reloadOnDone: true });
        done?.();
      },
    });
  },
  /** `now`: send at once (a training made right after uses the new section), else coalesced while editing. */
  setHeads(shopId: string, list: MainHead[], now?: boolean): void {
    sendWrite("Saving the list sections", () => api.setMainHeads(plantId(), shopKeys.toApi(shopId), {
      heads: list.map((h) => ({ id: heads.get(`${shopId}|${h.id}`) ?? null, code: h.id, name: h.name, station_based: h.stationBased, note: h.note ?? null })),
    }), {
      ...reload,
      ...(now ? {} : { coalesce: `heads:${shopId}` }),
      reloadOnDone: true,
      // Learn the new uuids before the next queued write (e.g. the training that uses the new section) is built.
      onDone: (res) => res.forEach((h) => { const code = h.code ?? h.id; heads.set(`${shopId}|${code}`, h.id); headCode.set(h.id, code); }),
    });
  },
  dismiss(shopId: string, sugId: string): void {
    sendWrite("Hiding the suggestion", () => api.dismissSuggestion(plantId(), shopKeys.toApi(shopId), { suggestion_id: sugId }));
  },
  setCategory(id: string, categoryId: string, on: boolean): void {
    sendWrite("Saving the category", () => api.setTrainingCategory(plantId(), trainingUuid(id), categoryKeys.toApi(categoryId), { applies: on }), { ...reload, onDone: keep });
  },
  /** The server returns the existing refresher when there is one. */
  makeRefresher(localId: string, mainId: string): void {
    sendWrite("Making the refresher training", () => api.createRefresherTraining(plantId(), trainingUuid(mainId)), {
      reload: RELOAD_MORE,
      reloadOnDone: true,
      onDone: (res) => {
        const id = `${shopKeys.fromApi(res.shop_id)}:${res.code}`;
        trainingKeys.set(id, res.id);
        keep(res);
        followId(localId, id);
      },
    });
  },
};
