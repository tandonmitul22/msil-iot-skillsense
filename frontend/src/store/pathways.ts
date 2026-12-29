import { useMemo } from "react";
import { create } from "zustand";
import { SHOPS, plantOf, shopById, shopLabel, type Shop, type Vertical } from "@/data/org";
import { clone, hoursAgo, uid } from "@/lib/util";
import type { Tone } from "@/ui";
import { getMe, logActivity } from "./core";
import { isOpenRequest, mergeChains, registerApprovalHandler, seedRequest, useApprovals, type DiffRow, type Part, type StepDef } from "./approvals";
import { categoryById, outcomeById, roleName, triggerById, useMasters } from "./masters";
import { getLiveTrainings, isOjt, rewardsOf, markTrainingsSubmitted, seedCategory, setTrainingCategory, trainingBundle, trainingById, useTrainings, type Rules, type SubTopic, type Training } from "./trainings";
import { flowSteps } from "./workflows";
import { isApi } from "@/api/mode";
import { registerSlice, run } from "@/api/remote";
import { loadPathways, remotePathways } from "@/api/slices/pathways";
import { applySequence, discardDraft, docState, editDoc, markApproved, markSentBack, markSubmitted, markWithdrawn, newDoc, restoreDraft, stateBadge, type DocState, type Versioned } from "./versioned";

/* ---------- Pathways: who does what, when, and how they pass ----------
   Keyed the v4 way: category + vertical + location + plant + shop group + department + area of
   training + unique group. Vertical → department come from the signed-in user's profile (the shop
   picked in the top bar); only an admin can change them. Trainings are added and removed here, in
   four lanes (A Enterprise · B Manpower type · C Function / department · D Station). Each item
   picks a variant of the training's rules; rules are set only in Trainings and a pathway cannot
   change them. The pathway keeps its own weightage and the person per evaluator / approver step.
   Order, day and duration changes go live straight away as a minor version (no approval);
   everything else needs approval. Question papers changed together with the pathway go in the
   same request. */

export type Lane = "A" | "B" | "C" | "D";
export const LANE_KEYS: Lane[] = ["A", "B", "C", "D"];
export const LANES: Record<Lane, { label: string; tone: Tone }> = {
  A: { label: "Enterprise", tone: "a" },
  B: { label: "Manpower type", tone: "b" },
  C: { label: "Function / department", tone: "c" },
  D: { label: "Station", tone: "d" },
};
export type Req = "Mandatory" | "Optional" | "Conditional";
export type Scope = { categoryId: string; vertical: Vertical; plantId: string; shopGroup: string; shopId: string; area: string; uniqueGroup: string; uniqueName: string };
export const pathwayKey = (s: Scope) => [s.categoryId, s.vertical, plantOf(shopById(s.shopId)).location, s.plantId, s.shopGroup, s.shopId, s.area, s.uniqueGroup].join("|");
export const scopeFor = (shop: Shop, categoryId: string, p: Partial<Scope> = {}): Scope => ({ categoryId, vertical: shop.vertical, plantId: shop.plantId, shopGroup: shop.group, shopId: shop.id, area: "Functional", uniqueGroup: "Group 1", uniqueName: "", ...p });
/** Each category has one pathway per shop, so the old group label is no longer shown. Kept for older call sites. */
export const uniqueLabel = (_s: Scope) => "";
/** A pathway is called by its employee category's name alone, e.g. "FTE" (not "FTE pathway"). */
export const pathwayName = (s: Scope) => categoryById(s.categoryId)?.name ?? s.categoryId;
export const scopeChips = (s: Scope) => {
  const shop = shopById(s.shopId);
  const plant = plantOf(shop);
  return [["Vertical", s.vertical], ["Location", plant.location], ["Plant", plant.name], ["Shop group", s.shopGroup], ["Department", shop.name], ["Area", s.area], ["Group", uniqueLabel(s)]] as [string, string][];
};

export type PathwayItem = {
  trainingId: string;
  lane: Lane;
  req: Req;
  condition?: string;
  weightage?: number; // share of this training in the pathway score (%)
  durationUnit: "Hours" | "Days";
  days: number;
  startDay: number; // pathway default; each batch can change which sub-topic runs on which day
  order: number; // position within the day
  assignees?: string[]; // chosen person per evaluator / approver step
};
export type EvalMode = "Pass / Fail" | "Score" | "Record only";
export const EVAL_MODES: EvalMode[] = ["Pass / Fail", "Score", "Record only"];
export type Evaluator = { id: string; roleId: string; mode: EvalMode };
export type Section = { id: string; name: string; roleId: string };
export type StageType = "Classroom" | "Test" | "OJT" | "Practical" | "Allocation" | "Decision";
export const STAGE_TYPES: { value: StageType; note: string }[] = [
  { value: "Classroom", note: "In a room, then tested" },
  { value: "Test", note: "Test paper only" },
  { value: "OJT", note: "At a station, over days" },
  { value: "Practical", note: "Watched and judged" },
  { value: "Allocation", note: "Person is placed" },
  { value: "Decision", note: "Someone decides" },
];
/** A gate stage holds no trainings. A person moves past it only when its "Decision by" role approves.
    Every other stage is passed by itself once all its compulsory trainings are passed. */
export const isGate = (s: Pick<Stage, "type">) => s.type === "Allocation" || s.type === "Decision";
export type Deskill = "Drop one level" | "Remove qualification" | "No change";
export const DESKILL: Deskill[] = ["Drop one level", "Remove qualification", "No change"];
export type Stage = {
  id: string;
  name: string;
  type: StageType;
  conductedBy: string;
  /** Allocation and Decision stages: the role that approves moving a person past this stage. */
  decidedBy?: string;
  paperBy?: string; // role that makes the test paper
  sections: Section[]; // parts of the paper owned by another role
  evaluators: Evaluator[]; // in order
  trainingIds: string[];
  minDays: number;
  attempts: number;
  onFail: "Retest" | "Escalate";
  escalateTo?: string;
  decisions: string[];
  /** Kept for old data. Since 24 Dec functional heads are always in order: a head starts when the one before is done. */
  needsPrevious: boolean;
  /** Trainings inside this head: "In order" (each one after the one above it is passed) or any order (unset). */
  inOrder?: boolean;
  retriggers: string[];
  onRefresherFail: Deskill;
  batchWorkflow?: string;
};
export type Journey = { startTrigger: string; stationType?: string; stages: Stage[]; resultsWorkflow?: string };
export type PathwayDoc = { scope: Scope; items: PathwayItem[]; journey: Journey };

export const HOURS_PER_DAY = 8;
export const DAYS_PER_WEEK = 7; // every day is a working day
export const DAYS_PER_MONTH = 30;
export const ev = (roleId: string, mode: EvalMode = "Score"): Evaluator => ({ id: uid("ev"), roleId, mode });
export const blankStage = (p: Partial<Stage> = {}): Stage => ({
  id: uid("st"), name: "New stage", type: "Classroom", conductedBy: "ct", sections: [], evaluators: [], trainingIds: [], minDays: 0, attempts: 3, onFail: "Retest", decisions: [], needsPrevious: true, retriggers: [], onRefresherFail: "No change", ...p,
});

/* ---------- Rules: set only in Trainings, the same for every category ---------- */
export const effRules = (_item: PathwayItem, t: Training): Rules => t.rules;
export const effSubtopics = (_item: PathwayItem, t: Training): SubTopic[] => t.subtopics;

/* ---------- Which trainings a pathway has: the ones that apply to its category ----------
   A training says which employee categories it applies to (in Trainings). The category's pathway
   holds only how each of them runs here: lane, must do / optional, day and order, weightage.
   `syncItems` adds a default item for every training that applies and drops the ones that no longer do. */
const workingTraining = (id: string) => { const d = useTrainings.getState().docs[id]; return d ? d.draft ?? d.live : null; };
export const applicableTrainings = (shopId: string, categoryId: string): Training[] =>
  Object.entries(useTrainings.getState().docs).filter(([id]) => shopOfTraining(id) === shopId).map(([, d]) => d.draft ?? d.live).filter((t): t is Training => !!t && !t.closed && t.categories.includes(categoryId));
const shopOfTraining = (id: string) => id.split(":")[0];
/** Training drafts that go in this pathway's request: new trainings for the category, and trainings
    added to or taken out of the category (not sent yet). */
export const trainingChangesFor = (scope: Scope): string[] =>
  Object.entries(useTrainings.getState().docs).filter(([id, t]) => {
    if (shopOfTraining(id) !== scope.shopId || !t.draft || t.requestId) return false;
    return !t.live ? t.draft.categories.includes(scope.categoryId) : t.live.categories.includes(scope.categoryId) !== t.draft.categories.includes(scope.categoryId);
  }).map(([id]) => id);
export const syncItems = (doc: PathwayDoc): PathwayDoc => {
  const want = applicableTrainings(doc.scope.shopId, doc.scope.categoryId);
  // "For all" trainings stay once a pathway has added them (they are not added by themselves).
  const keep = doc.items.filter((i) => { const t = workingTraining(i.trainingId); return !!t && !t.closed && (t.forAll || t.categories.includes(doc.scope.categoryId)); });
  const missing = want.filter((t) => !keep.some((i) => i.trainingId === t.id));
  const added = missing.map((t) => newItem(t, defaultLane(t)));
  const ids = new Set([...keep, ...added].map((i) => i.trainingId));
  // Stages ("functional heads") belong to the pathway. A training that newly applies lands in "No stage" until it is put in one.
  const stages = doc.journey.stages.map((s) => ({ ...s, trainingIds: s.trainingIds.filter((id) => ids.has(id)) }));
  return { ...doc, items: appendAfter(keep, added), journey: { ...doc.journey, stages } };
};
/** Seed only: the sample pathways start with these functional heads, filled from where each training fits. */
const seedHeads = (doc: PathwayDoc): Stage[] => {
  const ids = doc.items.map((i) => i.trainingId);
  const t = (id: string) => workingTraining(id);
  const groups: [string, StageType, (id: string) => boolean][] = [
    ["Enterprise default", "Classroom", (id) => t(id)?.source === "Enterprise"],
    ["Function / department", "Classroom", (id) => t(id)?.source !== "Enterprise" && t(id)?.headId === "common"],
    ["Manpower type", "Classroom", (id) => t(id)?.headId === "additional" && !t(id)?.stationSpecific],
    ["On-the-Job Training", "OJT", (id) => !!t(id)?.stationSpecific && t(id)?.format === "On the floor"],
    ["Station specific", "Test", (id) => !!t(id)?.stationSpecific && t(id)?.format !== "On the floor"],
  ];
  return groups.map(([name, type, fits], k) => {
    const tids = ids.filter(fits);
    const old = [...doc.journey.stages].sort((a, b) => b.trainingIds.filter((x) => tids.includes(x)).length - a.trainingIds.filter((x) => tids.includes(x)).length)[0];
    return { ...(old ?? blankStage()), id: uid("st"), name, type, needsPrevious: k > 0, trainingIds: tids };
  }).filter((s) => s.trainingIds.length);
};
/** Items keep the day they were dragged to; new ones go on the days after the last one. */
export const appendAfter = (keep: PathwayItem[], added: PathwayItem[]): PathwayItem[] => {
  let last = keep.length ? Math.max(...keep.map((i) => i.startDay + (i.durationUnit === "Days" ? Math.max(1, i.days) : 1) - 1)) : 0;
  return [...keep, ...added.map((a) => { last += 1; const it = { ...a, startDay: last, order: 0 }; last += (a.durationUnit === "Days" ? Math.max(1, a.days) : 1) - 1; return it; })];
};
/** Auto-plan (button): the journey order packed into days. stages in order, each stage's trainings in their order, packed into
    8-hour days (a multi-day training takes whole days). A stage lasts at least its "Minimum days".
    Trainings in no stage go last. So reordering the journey re-plans the days, and the days never disagree with it. */
export const planItems = (items: PathwayItem[], stages: Stage[]): PathwayItem[] => {
  const byId = new Map(items.map((i) => [i.trainingId, i]));
  const out = new Map<string, PathwayItem>();
  // `day`, `used` and `order` carry over between stages: the next stage starts in the same day when hours are left.
  let day = 1, used = 0, order = 0;
  const place = (ids: string[], minDays = 0) => {
    const start = day;
    ids.forEach((id) => {
      const it = byId.get(id);
      if (!it || out.has(id)) return;
      const t = trainingById(id);
      const multi = it.durationUnit === "Days" && it.days > 1;
      if (multi) { if (used > 0) { day++; used = 0; } out.set(id, { ...it, startDay: day, order: 0 }); const off = occurrenceOffsets(t, it.days); day += off[off.length - 1] + 1; used = 0; order = 0; return; }
      const h = Math.min(HOURS_PER_DAY, it.durationUnit === "Days" ? HOURS_PER_DAY : t?.hours ?? 1);
      if (used > 0 && used + h > HOURS_PER_DAY) { day++; used = 0; order = 0; }
      out.set(id, { ...it, startDay: day, order: order++ });
      used += h;
      if (used >= HOURS_PER_DAY) { day++; used = 0; order = 0; }
    });
    void start; void minDays; // "Minimum days" no longer pads the schedule with empty days
  };
  stages.forEach((s) => place(s.trainingIds, s.minDays));
  place(items.map((i) => i.trainingId).filter((id) => !out.has(id)));
  return items.map((i) => out.get(i.trainingId) ?? i);
};
/** A paper is written for an in-app test, an OK/NG check (its check points) and OJT (station checklists);
    not for trainer scores, a system, Excel, or no evaluation. */
export const needsPaper = (t: Training, r: Rules) => r.criterion.type !== "None" && (isOjt(t) || r.method === "Assessment" || r.method === "OkNg");

export const newItem = (t: Training, lane: Lane, req: Req = "Mandatory"): PathwayItem => ({
  trainingId: t.id, lane, req, durationUnit: t.hours > HOURS_PER_DAY ? "Days" : "Hours", days: Math.max(1, Math.ceil(t.hours / HOURS_PER_DAY)), startDay: 1, order: 0,
});
/** Lane a training goes to by default. */
export const defaultLane = (t: Training): Lane => (t.source === "Enterprise" ? "A" : t.stations.length ? "D" : t.headId === "common" ? "B" : "C");

/* ---------- Schedule ---------- */
/** `pending` = the training (or its use for this category) is not approved yet; it goes with this pathway. */
/** `occ` = the pathway days the course runs on. Day after day by default; a "Custom" spacing (e.g. one day a month
    for 8 months) spreads them out, so the course shows on each of those days and ends on the last one. */
export type ViewItem = PathwayItem & { training: Training; pending: boolean; span: number; end: number; hours: number; eff: Rules; occ: number[] };
const WORK_DAYS: Record<string, number> = { days: 1, weeks: 7, months: 30 }; // every day is a working day
export const occurrenceOffsets = (t: Pick<Training, "spacing"> | null | undefined, days: number): number[] => {
  const sp = t?.spacing;
  if (!sp || sp.mode === "together" || days <= 1) return Array.from({ length: days }, (_, k) => k);
  const out = [0];
  for (let k = 1; k < days; k++) {
    const g = sp.mode === "every" ? { n: Math.max(1, sp.n ?? 1), unit: sp.unit ?? "months" } : sp.gaps?.[k - 1] ?? { n: 1, unit: "days" as const };
    const step = Math.max(1, g.n * WORK_DAYS[g.unit]);
    out.push(out[k - 1] + step);
  }
  return out;
};
export const viewItems = (doc: PathwayDoc | null): ViewItem[] =>
  (doc ? syncItems(doc).items : []).flatMap((i) => {
    const t = workingTraining(i.trainingId);
    if (!t) return [];
    const span = i.durationUnit === "Days" ? Math.max(1, i.days) : 1;
    const live = useTrainings.getState().docs[i.trainingId]?.live;
    const pending = !live || !(live.forAll || live.categories.includes(doc!.scope.categoryId));
    const occ = occurrenceOffsets(t, span).map((o) => i.startDay + o);
    return [{ ...i, training: t, pending, span, end: occ[occ.length - 1], occ, hours: i.durationUnit === "Days" ? i.days * HOURS_PER_DAY : t.hours, eff: effRules(i, t) }];
  }).sort((a, b) => a.startDay - b.startDay || a.order - b.order);
/** The APPROVED view of a pathway, used by the Training tab (who must do what, who can join a batch).
    Only live trainings that apply to the category in their live version count: a draft (a new category,
    a Close or Edit still in review) changes nothing here until it is approved. */
export const liveViewItems = (doc: PathwayDoc | null): ViewItem[] => {
  if (!doc) return [];
  const docs = useTrainings.getState().docs;
  const cat = doc.scope.categoryId;
  const ok = (t: Training | null | undefined): t is Training => !!t && !t.closed && t.categories.includes(cat);
  // A "For all" training counts once the pathway has it.
  const forAllLive = (l: Training | null | undefined) => !!l && !l.closed && !!l.forAll;
  const keep = doc.items.filter((i) => { const l = docs[i.trainingId]?.live; return forAllLive(l) || ok(l); });
  const extra = Object.entries(docs)
    .filter(([id, d]) => shopOfTraining(id) === doc.scope.shopId && ok(d.live) && !keep.some((i) => i.trainingId === id))
    .map(([, d]) => newItem(d.live!, defaultLane(d.live!)));
  return appendAfter(keep, extra).map((i) => {
    const t = docs[i.trainingId]!.live!;
    const span = i.durationUnit === "Days" ? Math.max(1, i.days) : 1;
    const occ = occurrenceOffsets(t, span).map((o) => i.startDay + o);
    return { ...i, training: t, pending: false, span, end: occ[occ.length - 1], occ, hours: i.durationUnit === "Days" ? i.days * HOURS_PER_DAY : t.hours, eff: effRules(i, t) };
  }).sort((a, b) => a.startDay - b.startDay || a.order - b.order);
};
/** Lays trainings out day by day in lane order: short ones share a day up to 8 h, multi-day ones get whole days. */
export const autoSchedule = (items: PathwayItem[]): PathwayItem[] => {
  let day = 1, used = 0, order = 0;
  const sorted = LANE_KEYS.flatMap((l) => items.filter((i) => i.lane === l));
  return sorted.map((i) => {
    const t = trainingById(i.trainingId);
    if (i.durationUnit === "Days") {
      if (used > 0) { day++; used = 0; }
      const it = { ...i, startDay: day, order: 0 };
      day += Math.max(1, i.days); order = 0;
      return it;
    }
    const h = t?.hours ?? 1;
    if (used > 0 && used + h > HOURS_PER_DAY) { day++; used = 0; order = 0; }
    used += h;
    return { ...i, startDay: day, order: order++ };
  });
};
export const dayLoad = (items: ViewItem[]) => {
  const m = new Map<number, number>();
  items.forEach((i) => { if (i.span > 1) (i.occ ?? []).forEach((d) => m.set(d, (m.get(d) ?? 0) + HOURS_PER_DAY)); else m.set(i.startDay, (m.get(i.startDay) ?? 0) + i.hours); });
  return m;
};
/** Moves one item to a day (and a position among that day's single-day items). */
export const placeItem = (items: PathwayItem[], trainingId: string, day: number, index?: number): PathwayItem[] => {
  const it = items.find((i) => i.trainingId === trainingId);
  if (!it) return items;
  const multi = it.durationUnit === "Days" && it.days > 1;
  const others = items.filter((i) => i.trainingId !== trainingId);
  if (multi) return items.map((i) => (i.trainingId === trainingId ? { ...i, startDay: day, order: 0 } : i));
  const sameDay = others.filter((i) => i.startDay === day && !(i.durationUnit === "Days" && i.days > 1)).sort((a, b) => a.order - b.order);
  const at = index === undefined ? sameDay.length : Math.max(0, Math.min(sameDay.length, index));
  sameDay.splice(at, 0, { ...it, startDay: day });
  const orderMap = new Map(sameDay.map((x, k) => [x.trainingId, k]));
  return items.map((i) => (orderMap.has(i.trainingId) ? { ...i, startDay: day, order: orderMap.get(i.trainingId)! } : i));
};

/** Calendar date of pathway day `day`, counted from `start` (today by default). Every day is a working day. */
export const pathwayDate = (day: number, start = new Date()) => {
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  d.setDate(d.getDate() + day - 1);
  return d;
};

/* ---------- Journey order on the calendar ----------
   A stage starts only when every course of the stages before it is over. That is checked by the hour,
   not by the day: a day has 8 hours, its one-day courses run one after another in their order, and a
   multi-day course starts after that day's one-day courses and fills its days to the end. So stage 3
   can end at 12:00 and stage 4 start at 12:00 on the same day. */
type Placed = Pick<ViewItem, "trainingId" | "startDay" | "end" | "order" | "hours" | "span">;
/** Where each course sits in pathway hours (day 1 = hours 0..8). */
export const hourSlots = (items: Placed[]) => {
  const singles = (d: number) => items.filter((i) => i.span <= 1 && i.startDay === d).sort((a, b) => a.order - b.order);
  const used = (d: number) => Math.min(HOURS_PER_DAY, singles(d).reduce((n, i) => n + Math.min(HOURS_PER_DAY, i.hours), 0));
  const out = new Map<string, { from: number; to: number }>();
  items.forEach((i) => {
    const day0 = (i.startDay - 1) * HOURS_PER_DAY;
    if (i.span > 1) { out.set(i.trainingId, { from: day0 + used(i.startDay), to: i.end * HOURS_PER_DAY }); return; }
    let at = 0;
    for (const x of singles(i.startDay)) { if (x.trainingId === i.trainingId) break; at += Math.min(HOURS_PER_DAY, x.hours); }
    const from = day0 + Math.min(HOURS_PER_DAY, at);
    out.set(i.trainingId, { from, to: Math.min(day0 + HOURS_PER_DAY, from + Math.min(HOURS_PER_DAY, i.hours)) });
  });
  return out;
};
/** `first` / `last` = the course that starts the stage and the one that finishes it, so the calendar can put the flags next to them. */
export type StageSpan = { stage: Stage; index: number; start: number; end: number; finish: number; first: string; last: string };
/** First and last day of each stage on the calendar. Stages with no scheduled course are left out. */
export const stageSpans = (items: Placed[], stages: Stage[]): StageSpan[] => {
  const slot = hourSlots(items);
  return stages.flatMap((stage, index) => {
    const its = items.filter((i) => stage.trainingIds.includes(i.trainingId));
    if (!its.length) return [];
    const first = [...its].sort((a, b) => slot.get(a.trainingId)!.from - slot.get(b.trainingId)!.from)[0];
    const last = [...its].sort((a, b) => slot.get(b.trainingId)!.to - slot.get(a.trainingId)!.to)[0];
    return [{ stage, index, start: Math.min(...its.map((i) => i.startDay)), end: Math.max(...its.map((i) => i.end)), finish: slot.get(last.trainingId)!.to, first: first.trainingId, last: last.trainingId }];
  });
};
/** A course that starts before an earlier stage has finished. `before` is the earlier stage that finishes last.
    Same day is fine when the earlier stage's courses come first that day. */
export type OrderClash = { trainingId: string; stageIndex: number; day: number; before: StageSpan };
export const orderClashes = (items: Placed[], stages: Stage[]): OrderClash[] => {
  const spans = stageSpans(items, stages);
  const slot = hourSlots(items);
  return stages.flatMap((s, k) => s.trainingIds.flatMap((id) => {
    const it = items.find((i) => i.trainingId === id);
    const from = it ? slot.get(id)!.from : 0;
    const prev = it && spans.filter((p) => p.index < k && p.finish > from + 1e-6).sort((a, b) => b.finish - a.finish)[0];
    return it && prev ? [{ trainingId: id, stageIndex: k, day: it.startDay, before: prev }] : [];
  }));
};

/* ---------- Checks ---------- */
export type PathwayIssue = { trainingId?: string; stageId?: string; msg: string; block: boolean; step: 1 | 2 | 3 | 4 | 5 };
export const pathwayIssues = (doc: PathwayDoc): PathwayIssue[] => {
  const out: PathwayIssue[] = [];
  const items = viewItems(doc);
  // W5b: one training (in any stage, or in none yet) is enough to send. A stage is not required.
  if (!items.length) out.push({ msg: "Add at least one training", block: true, step: 2 });
  doc.items.filter((i) => !trainingById(i.trainingId)).forEach((i) => out.push({ trainingId: i.trainingId, msg: `${i.trainingId} no longer exists in Trainings`, block: true, step: 2 }));
  items.filter((i) => i.training.closed).forEach((i) => out.push({ trainingId: i.trainingId, msg: `${i.training.name} was closed in Trainings. Remove it.`, block: true, step: 2 }));
  items.filter((i) => i.req === "Conditional" && !i.condition?.trim()).forEach((i) => out.push({ trainingId: i.trainingId, msg: `${i.training.name}: say when it applies`, block: true, step: 2 }));
  items.filter((i) => i.pending).forEach((i) => out.push({ trainingId: i.trainingId, msg: `${i.training.name} is new: it goes for approval with this pathway`, block: false, step: 2 }));
  const weighted = items.filter((i) => i.weightage !== undefined);
  if (weighted.length) { const sum = weighted.reduce((s, i) => s + (i.weightage ?? 0), 0); if (sum !== 100) out.push({ msg: `Weightage adds up to ${sum}%, not 100%`, block: false, step: 2 }); }
  const j = doc.journey;
  let lastLevel = -1;
  j.stages.forEach((s, i) => {
    const tag = `Stage ${i + 1}`;
    // Who conducts, makes the paper and evaluates is set in Trainings and Workflows, not per stage.
    if (!s.name.trim()) out.push({ stageId: s.id, msg: `${tag}: name missing`, block: true, step: 2 });
    if (isGate(s) && !s.decidedBy) out.push({ stageId: s.id, msg: `${tag}: pick who decides`, block: true, step: 2 });
    if (s.onFail === "Escalate" && !s.escalateTo) out.push({ stageId: s.id, msg: `${tag}: who decides after the last attempt`, block: true, step: 2 });
    if (s.onFail === "Escalate" && !s.decisions.length) out.push({ stageId: s.id, msg: `${tag}: add the decision choices`, block: true, step: 2 });
    const levels = s.trainingIds.map((id) => items.find((x) => x.trainingId === id)).map((x) => x && rewardsOf(x.eff).map(outcomeById)).flat().filter((o) => o && o.kind === "Level").map((o) => o!.order);
    if (levels.length) { const top = Math.max(...levels); if (top <= lastLevel) out.push({ stageId: s.id, msg: `${tag}: its level is not higher than an earlier stage's`, block: false, step: 2 }); lastLevel = top; }
  });
  // 24 Dec: no pathway calendar any more (the trainer plans each batch), so there are no calendar clashes to check.
  const inStage = new Set(j.stages.flatMap((s) => s.trainingIds));
  items.filter((i) => !inStage.has(i.trainingId)).forEach((i) => out.push({ trainingId: i.trainingId, msg: `${i.training.name} is not in any stage`, block: false, step: 2 }));
  return out;
};

/* ---------- Diff ---------- */
/** Only what the pathway owns. Rule changes are the training's own (Trainings tab). */
const itemDesc = (i: PathwayItem): [string, string][] =>
  [["Lane", `${i.lane} · ${LANES[i.lane].label}`], ["Requirement", i.req === "Conditional" ? `Conditional: ${i.condition ?? ""}` : i.req === "Mandatory" ? "Compulsory" : i.req], ["Weightage", i.weightage === undefined ? "None" : `${i.weightage}%`]];
const stageDesc = (s: Stage): [string, string][] => [
  ["Type", s.type], ["Conducted by", roleName(s.conductedBy)], ["Paper by", s.paperBy ? roleName(s.paperBy) : "None"], ["Paper sections", s.sections.map((x) => `${x.name} · ${roleName(x.roleId)}`).join(", ") || "None"],
  ["Evaluators", s.evaluators.map((e) => `${roleName(e.roleId)} (${e.mode})`).join(" → ") || "None"], ["Trainings", s.trainingIds.map((id) => trainingById(id)?.name ?? id).join(", ") || "None"],
  ["Min days", String(s.minDays)], ["Attempts", String(s.attempts)], ["On fail", s.onFail === "Escalate" ? `${roleName(s.escalateTo)} decides: ${s.decisions.join(", ")}` : "Retest"],
  ["Needs previous", s.needsPrevious ? "Yes" : "No"], ["Re-train when", s.retriggers.map((r) => triggerById(r)?.name ?? r).join(", ") || "None"], ["Refresher fail", s.onRefresherFail],
];
export const pathwayDiff = (a: PathwayDoc | null, b: PathwayDoc | null): DiffRow[] => {
  if (!b) return [];
  const rows: DiffRow[] = [];
  if (!a) rows.push({ kind: "added", section: "Pathway", label: "New pathway", after: `${b.items.length} trainings · ${b.journey.stages.length} stages` });
  b.items.forEach((i) => {
    const t = trainingById(i.trainingId);
    if (!t) return;
    const o = a?.items.find((x) => x.trainingId === i.trainingId);
    if (!o) { if (a) rows.push({ kind: "added", section: "Trainings", label: t.name, after: `${i.lane} · ${i.req}` }); return; }
    const da = itemDesc(o);
    itemDesc(i).forEach(([l, v], k) => v !== da[k][1] && rows.push({ kind: "changed", section: t.name, label: l, before: da[k][1], after: v }));
  });
  a?.items.filter((o) => !b.items.some((i) => i.trainingId === o.trainingId)).forEach((o) => rows.push({ kind: "removed", section: "Trainings", label: trainingById(o.trainingId)?.name ?? o.trainingId }));
  if (a) {
    if (a.journey.startTrigger !== b.journey.startTrigger) rows.push({ kind: "changed", section: "Journey", label: "Starts when", before: triggerById(a.journey.startTrigger)?.name, after: triggerById(b.journey.startTrigger)?.name });
    if ((a.journey.stationType ?? "") !== (b.journey.stationType ?? "")) rows.push({ kind: "changed", section: "Journey", label: "Station type", before: a.journey.stationType ?? "Any", after: b.journey.stationType ?? "Any" });
    if ((a.journey.resultsWorkflow ?? "") !== (b.journey.resultsWorkflow ?? "")) rows.push({ kind: "changed", section: "Journey", label: "Results workflow", before: a.journey.resultsWorkflow ?? "None", after: b.journey.resultsWorkflow ?? "None" });
  }
  b.journey.stages.forEach((s, i) => {
    const o = a?.journey.stages.find((x) => x.id === s.id);
    if (!o) { if (a) rows.push({ kind: "added", section: "Journey", label: `${i + 1}. ${s.name}`, after: `${s.type} · ${roleName(s.conductedBy)}` }); return; }
    if (o.name !== s.name) rows.push({ kind: "changed", section: `Stage · ${s.name}`, label: "Name", before: o.name, after: s.name });
    const da = stageDesc(o);
    stageDesc(s).forEach(([l, v], k) => v !== da[k][1] && rows.push({ kind: "changed", section: `Stage · ${s.name}`, label: l, before: da[k][1], after: v }));
  });
  a?.journey.stages.filter((o) => !b.journey.stages.some((s) => s.id === o.id)).forEach((o) => rows.push({ kind: "removed", section: "Journey", label: o.name, before: o.type }));
  if (a && a.journey.stages.length === b.journey.stages.length && a.journey.stages.map((s) => s.id).join() !== b.journey.stages.map((s) => s.id).join()) rows.push({ kind: "changed", section: "Journey", label: "Stage order", before: a.journey.stages.map((s) => s.name).join(" → "), after: b.journey.stages.map((s) => s.name).join(" → ") });
  return rows;
};
export const sequenceDiff = (a: PathwayDoc | null, b: PathwayDoc | null): DiffRow[] => {
  if (!a || !b) return [];
  return b.items.flatMap((i): DiffRow[] => {
    const o = a.items.find((x) => x.trainingId === i.trainingId);
    const name = trainingById(i.trainingId)?.name ?? i.trainingId;
    if (!o) return [];
    const dl = (x: PathwayItem) => `Day ${x.startDay} · #${x.order + 1}${x.durationUnit === "Days" ? ` · ${x.days} days` : ""}`;
    return dl(o) !== dl(i) ? [{ kind: "changed", section: "Schedule", label: name, before: dl(o), after: dl(i) }] : [];
  });
};

/* ---------- Seed ---------- */
// Demo pathways: local mode only (the api build drops them; pathways come from the server).
const AS1 = __LOCAL_DATA__ ? shopById("PA-AS1") : (undefined as unknown as Shop);
const byCode = (shopId: string, ...codes: string[]) => codes.map((c) => `${shopId}:${c}`);
const fteJourney = (s: string): Journey => ({
  startTrigger: "join", stationType: "op", resultsWorkflow: "w-results",
  stages: [
    blankStage({ name: "MSTA training", type: "Classroom", conductedBy: "hr", paperBy: "hr", evaluators: [ev("hr")], trainingIds: byCode(s, "ENT-03"), needsPrevious: false }),
    blankStage({ name: "Shop allocation", type: "Allocation", conductedBy: "emr", decidedBy: "emr", attempts: 1 }),
    blankStage({ name: "Shop classroom", type: "Classroom", conductedBy: "cc", paperBy: "ct", sections: [{ id: uid("sec"), name: "Shop-specific defects", roleId: "qic" }], evaluators: [ev("cc")], trainingIds: byCode(s, "ENT-01", "ENT-02", "TR-014", "TR-022", "TR-063", "AS1-02", "TR-084", "AS1-TE-022"), minDays: 2, batchWorkflow: "w-prod-batch" }),
    blankStage({ name: "Area / line allocation", type: "Allocation", conductedBy: "sic", decidedBy: "sic", evaluators: [ev("sic", "Record only"), ev("sup", "Record only")], attempts: 1 }),
    blankStage({ name: "OJT L1 to L3", type: "OJT", conductedBy: s === "PA-AS1" ? "lic" : "sup", paperBy: "sadmin", evaluators: [ev(s === "PA-AS1" ? "lic" : "sup")], trainingIds: byCode(s, "TR-031", "AS1-11", "TR-045", "TR-071"), minDays: 19, onFail: "Escalate", escalateTo: "sic", decisions: ["Extend OJT", "Move to another station"], retriggers: ["4m", "defect", "absent"], onRefresherFail: "Drop one level" }),
    blankStage({ name: "OJT L4", type: "OJT", conductedBy: "sup", paperBy: "qic", evaluators: [ev("sup"), ev("qic", "Pass / Fail")], trainingIds: byCode(s, "AS3-TRN-021", "AS1-12"), onRefresherFail: "Drop one level" }),
    blankStage({ name: "WIS training", type: "Test", conductedBy: "sup", paperBy: "sup", evaluators: [ev("sup")], trainingIds: byCode(s, "PA-202"), retriggers: ["wis"] }),
  ],
});
const items = (shopId: string, codes: [string, Req?, string?][]): PathwayItem[] =>
  autoSchedule(codes.flatMap(([c, req, cond]) => { const t = trainingById(`${shopId}:${c}`); return t ? [{ ...newItem(t, defaultLane(t), req ?? "Mandatory"), condition: cond }] : []; }));
const fitJourney = (j: Journey, its: PathwayItem[]): Journey => ({ ...j, stages: j.stages.map((s) => ({ ...s, trainingIds: s.trainingIds.filter((id) => its.some((i) => i.trainingId === id)) })) });
const docs: Record<string, Versioned<PathwayDoc>> = {};
const put = (scope: Scope, codes: [string, Req?, string?][], v: number, history: { at: string; by: string; note: string }[], tweak?: (d: PathwayDoc) => PathwayDoc): string => {
  const its = items(scope.shopId, codes);
  its.forEach((i) => seedCategory(i.trainingId, scope.categoryId)); // the training applies to this category
  let d: PathwayDoc = { scope, items: its, journey: fitJourney(fteJourney(scope.shopId), its) };
  if (tweak) d = tweak(d);
  // Stages = list sections; seed days follow their order, so a seeded pathway starts with no order problems.
  d = { ...d, journey: { ...d.journey, stages: seedHeads(d) } };
  d = { ...d, items: planItems(d.items, d.journey.stages) };
  const key = pathwayKey(scope);
  docs[key] = v ? newDoc(d, v, history, (x, step) => ({ ...x, journey: { ...x.journey, stages: x.journey.stages.map((s) => ({ ...s, attempts: s.attempts + step })) } })) : { ...newDoc<PathwayDoc>(null), draft: d };
  return key;
};
const FTE_CODES: [string, Req?, string?][] = [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-063", "Optional"], ["AS1-02"], ["TR-084", "Optional"], ["AS1-TE-022", "Conditional", "Needed before a Maru A or A/AR station"], ["TR-031"], ["AS1-11"], ["AS3-TRN-021", "Conditional", "Needed before OJT L4"], ["AS1-12"], ["PA-202"], ["TR-045", "Conditional", "Only for people who drive plant vehicles"], ["TR-071", "Conditional", "Forklift drivers"]];
export const FTE_KEY = !__LOCAL_DATA__ ? "" : put(scopeFor(AS1, "FTE"), FTE_CODES, 2, [{ at: hoursAgo(24 * 12), by: "Sanjay Kumar", note: "OJT L4 stage added" }, { at: hoursAgo(24 * 68), by: "R. Sharma", note: "First release" }]);
export const RA_KEY = !__LOCAL_DATA__ ? "" : put(scopeFor(AS1, "RA"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-063"], ["AS1-02"], ["AS1-TE-022", "Conditional", "Needed before a Maru A or A/AR station"], ["TR-031"], ["PA-202"]], 1, [{ at: hoursAgo(24 * 49), by: "R. Sharma", note: "First release" }]);
export const SUP_KEY = !__LOCAL_DATA__ ? "" : put(scopeFor(AS1, "SUP"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-084"], ["TR-022"], ["TR-071", "Optional"]], 0, [],
  (d) => ({ ...d, journey: { ...d.journey, stationType: undefined, stages: [d.journey.stages[0], { ...d.journey.stages[2], name: "Supervisor classroom", batchWorkflow: "w-qa-batch", trainingIds: d.items.filter((i) => !i.trainingId.endsWith("ENT-03")).map((i) => i.trainingId) }] } }));
if (__LOCAL_DATA__) {
put(scopeFor(AS1, "GET"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-084"], ["AS1-02"], ["TR-031", "Optional"]], 1, [{ at: hoursAgo(24 * 33), by: "Anil Kumar", note: "First release" }]);
put(scopeFor(AS1, "DET"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-063"], ["AS1-02"], ["TR-031"], ["AS1-11"]], 1, [{ at: hoursAgo(24 * 27), by: "Anil Kumar", note: "First release" }]);
put(scopeFor(AS1, "APP"), [["ENT-01"], ["ENT-02"], ["TR-014"], ["TR-022"], ["TR-063"], ["AS1-02"], ["TR-031"]], 2, [{ at: hoursAgo(24 * 6), by: "Sanjay Kumar", note: "5S added" }, { at: hoursAgo(24 * 55), by: "R. Sharma", note: "First release" }]);
put(scopeFor(AS1, "CW"), [["ENT-01"], ["ENT-02"], ["TR-014"], ["AS1-02"], ["TR-063", "Optional"]], 0, []);
put(scopeFor(shopById("PA-AS2"), "RA"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-031"]], 1, [{ at: hoursAgo(24 * 18), by: "Sanjay Kumar", note: "First release" }]);
put(scopeFor(shopById("PA-AS2"), "FTE"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["TR-014"], ["TR-022"], ["TR-031"], ["AS2-21", "Optional"]], 1, [{ at: hoursAgo(24 * 29), by: "Sanjay Kumar", note: "First release" }]);
put(scopeFor(shopById("PA-WE1"), "FTE"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["WE1-01"], ["WE1-21"], ["WE1-31"]], 1, [{ at: hoursAgo(24 * 39), by: "Imran Khan", note: "First release" }]);
put(scopeFor(shopById("PB-AS1"), "FTE"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["PB1-01"], ["TR-022"], ["PB1-11"], ["PB1-21"], ["PB1-22", "Optional"]], 3, [{ at: hoursAgo(24 * 8), by: "Kavita Rao", note: "Quality Awareness added" }, { at: hoursAgo(24 * 40), by: "Kavita Rao", note: "Door fitment OJT" }, { at: hoursAgo(24 * 90), by: "Kavita Rao", note: "First release" }]);
put(scopeFor(shopById("PC-AS1"), "RA"), [["ENT-01"], ["ENT-02"], ["ENT-03"], ["PC1-21"], ["PC1-22"], ["PC1-11"]], 1, [{ at: hoursAgo(24 * 21), by: "S. Patel", note: "First release" }]);
// A schedule change made yesterday on the FTE pathway (no approval needed).
// It moves WIS training (the last stage) one day later, so no stage order breaks and the pathway needs no action.
docs[FTE_KEY] = applySequence(docs[FTE_KEY], (d) => { const it = d.items.find((i) => i.trainingId === "PA-AS1:PA-202"); return it ? { ...d, items: placeItem(d.items, it.trainingId, it.startDay + 1) } : d; }, "Anil Kumar", "WIS training moved one day later");
}

/* ---------- Store ---------- */
type State = {
  docs: Record<string, Versioned<PathwayDoc>>;
  create: (doc: PathwayDoc) => string;
  /** Day, order or duration change: live immediately, logged as a minor version. */
  sequence: (key: string, fn: (items: PathwayItem[]) => PathwayItem[], note: string) => void;
  edit: (key: string, fn: (d: PathwayDoc) => PathwayDoc) => void;
  put: (key: string, d: PathwayDoc) => void;
  rekey: (key: string, scope: Scope) => string;
  discard: (key: string) => void;
  /** Removes a category's pathway from a shop (history of results stays with the people). */
  remove: (key: string) => void;
  restore: (key: string, d: PathwayDoc) => void;
  submit: (key: string, note: string, paperIds: string[]) => void;
};
const EMPTY = newDoc<PathwayDoc>(null);
/* The prototype names its demo trigger "join" and its demo results workflow "w-results". In api mode a new pathway only
   names them when the server has them; otherwise it starts with none (the person picks one on the Journey step). */
const defaultTrigger = () => (!isApi() || useMasters.getState().triggers.some((t) => t.id === "join") ? "join" : "");
const defaultResults = () => (__LOCAL_DATA__ ? "w-results" : undefined);
export const blankJourney = (): Journey => ({ startTrigger: defaultTrigger(), resultsWorkflow: defaultResults(), stages: [blankStage({ name: "Classroom", needsPrevious: false, evaluators: [ev("ct")], paperBy: "ct" })] });

/* Papers register here so a pathway can send its changed papers in the same request (avoids a circular import). */
type PaperHook = { draftsFor: (pathwayKey: string) => string[]; bundle: (ids: string[]) => { parts: Part[]; diff: DiffRow[] }; chain: (ids: string[]) => StepDef[] | null; markSubmitted: (ids: string[], rid: string) => void };
let paperHook: PaperHook | null = null;
export const registerPaperHook = (h: PaperHook) => { paperHook = h; };
export const pathwayPaperDrafts = (key: string) => paperHook?.draftsFor(key) ?? [];

export const usePathways = create<State>((set, get) => ({
  docs,
  create: (doc) => {
    const key = pathwayKey(doc.scope);
    set((s) => ({ docs: { ...s.docs, [key]: { ...(s.docs[key] ?? EMPTY), draft: clone(doc) } } }));
    logActivity({ verb: "started", what: `the ${categoryById(doc.scope.categoryId)?.name ?? doc.scope.categoryId} pathway`, to: `/pathways/${encodeURIComponent(key)}`, shopId: doc.scope.shopId });
    if (isApi()) remotePathways.create(key, doc);
    return key;
  },
  sequence: (key, fn, note) => {
    const d = get().docs[key] ?? EMPTY;
    const next = d.live ? applySequence(d, (x) => ({ ...x, items: fn(syncItems(x).items) }), getMe().name, note) : editDoc(d, (x) => ({ ...x, items: fn(syncItems(x).items) }));
    set((s) => ({ docs: { ...s.docs, [key]: next } }));
    const sc = (d.draft ?? d.live)!.scope;
    if (d.live) logActivity({ verb: "moved", what: `${note} in the ${categoryById(sc.categoryId)?.name ?? ""} pathway`, to: `/pathways/${encodeURIComponent(key)}`, shopId: sc.shopId });
    const seq = d.live ? next.live : next.draft;
    if (isApi() && seq) remotePathways.sequence(key, seq.items, note);
  },
  edit: (key, fn) => set((s) => ({ docs: { ...s.docs, [key]: editDoc(s.docs[key] ?? EMPTY, (x) => fn(syncItems(x))) } })),
  put: (key, d) => set((s) => { const cur = s.docs[key] ?? EMPTY; return cur.requestId ? s : { docs: { ...s.docs, [key]: { ...cur, draft: clone(d) } } }; }),
  rekey: (key, scope) => {
    const d = get().docs[key];
    const nk = pathwayKey(scope);
    if (!d || d.live || nk === key) return key;
    set((s) => { const n = { ...s.docs }; delete n[key]; n[nk] = { ...d, draft: { ...d.draft!, scope } }; return { docs: n }; });
    if (isApi()) remotePathways.rekey(key, nk, scope);
    return nk;
  },
  discard: (key) => set((s) => { const d = s.docs[key]; if (!d.live) { const n = { ...s.docs }; delete n[key]; return { docs: n }; } return { docs: { ...s.docs, [key]: discardDraft(d) } }; }),
  restore: (key, d) => set((s) => ({ docs: { ...s.docs, [key]: restoreDraft(s.docs[key], d) } })),
  remove: (key) => {
    const d = get().docs[key];
    const sc = (d?.draft ?? d?.live)?.scope;
    if (!d || d.requestId) return;
    set((s) => { const n = { ...s.docs }; delete n[key]; return { docs: n }; });
    if (sc) logActivity({ verb: "removed", what: `the ${categoryById(sc.categoryId)?.name ?? sc.categoryId} pathway`, to: "/pathways", shopId: sc.shopId });
  },
  submit: (key, note, paperIds) => {
    const d = get().docs[key];
    const doc = syncItems(d.draft!);
    const cat = categoryById(doc.scope.categoryId)?.name ?? doc.scope.categoryId;
    const newTrainings = trainingChangesFor(doc.scope);
    const tb = newTrainings.length ? trainingBundle(newTrainings) : null;
    const pb = paperIds.length && paperHook ? paperHook.bundle(paperIds) : null;
    const parts: Part[] = [{ kind: "pathway", id: key, label: `${cat} pathway`, version: `v${d.version + 1}` }, ...(tb?.parts ?? []), ...(pb?.parts ?? [])];
    const diff = [...pathwayDiff(d.live, doc), ...sequenceDiff(d.live, doc), ...(tb?.diff ?? []), ...(pb?.diff ?? [])];
    // Each part follows its own screen's workflow; a screen with no workflow adds no step. None at all: live at once.
    const steps = mergeChains(flowSteps("pathway", doc.scope.shopId), tb ? tb.chain : null, pb && paperHook ? paperHook.chain(paperIds) : null);
    const extra = [tb && `${tb.parts.length} training change${tb.parts.length > 1 ? "s" : ""}`, pb && `${pb.parts.length} paper${pb.parts.length > 1 ? "s" : ""}`].filter(Boolean).join(" + ");
    // The tidied draft is stored first: when there is no workflow, sending publishes it at once.
    set((s) => ({ docs: { ...s.docs, [key]: { ...s.docs[key], draft: doc } } }));
    const rid = useApprovals.getState().submit({ kind: "pathway", shopId: doc.scope.shopId, parts, title: `${cat} pathway`, version: `v${d.version + 1}${extra ? ` + ${extra}` : ""}`, link: `/pathways/${encodeURIComponent(key)}`, diff, note, steps });
    // Approved at once (no workflow): the pathway is live already, so it is not marked "in review".
    if (isOpenRequest(rid)) set((s) => ({ docs: { ...s.docs, [key]: markSubmitted(s.docs[key], rid) } }));
    if (tb) markTrainingsSubmitted(newTrainings, rid, note || `Needed for the ${cat} pathway`);
    if (pb) paperHook!.markSubmitted(paperIds, rid);
    if (isApi()) remotePathways.submit(key, note, paperIds);
  },
}));

/* api mode: edit, put, discard and restore keep the local code above and also send their endpoint. remove() sends
   nothing: it is only reached through deletePathway, which sends the DELETE. */
if (isApi()) {
  const local = usePathways.getState();
  const docOf = (key: string) => usePathways.getState().docs[key];
  usePathways.setState({
    edit: (key, fn) => { const before = docOf(key); local.edit(key, fn); const d = docOf(key); if (d && d !== before) remotePathways.save(key, d.draft); },
    put: (key, doc) => { const before = docOf(key); local.put(key, doc); const d = docOf(key); if (d && d !== before) remotePathways.save(key, d.draft); },
    discard: (key) => { local.discard(key); remotePathways.discard(key); },
    restore: (key, doc) => { const d = docOf(key); local.restore(key, doc); remotePathways.restore(key, d, doc); },
  });
  registerSlice("pathways", async () => usePathways.setState(await loadPathways()));
}
export const usePathwayDoc = (key: string) => usePathways((s) => s.docs[key]) ?? EMPTY;

/* Keep every pathway's stored trainings equal to what applies to its category (what the screen shows),
   and drop closed or no-longer-applying trainings from its stages. */
let resyncing = false;
const resyncStages = () => {
  if (resyncing) return;
  const docs = usePathways.getState().docs;
  let changed = false;
  // Stored items follow what applies (the same as the screen shows), so every shown training sits in its stage.
  const fix = (x: PathwayDoc | null) => {
    if (!x) return x;
    const s = syncItems(x);
    if (JSON.stringify(s.journey.stages) === JSON.stringify(x.journey.stages) && JSON.stringify(s.items) === JSON.stringify(x.items)) return x;
    changed = true;
    return { ...x, items: s.items, journey: { ...x.journey, stages: s.journey.stages } };
  };
  const next = Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, { ...d, live: fix(d.live), draft: fix(d.draft) }]));
  if (changed) { resyncing = true; usePathways.setState({ docs: next }); resyncing = false; }
};
useTrainings.subscribe(resyncStages);
usePathways.subscribe(resyncStages);
resyncStages();

registerApprovalHandler("pathway", {
  onApproved: (ids, r) => usePathways.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markApproved(s.docs[k], getMe().name, r.note || "Pathway updated", r.id)])) } })),
  onSentBack: (ids, _r, note) => usePathways.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markSentBack(s.docs[k], getMe().name, note)])) } })),
  onWithdrawn: (ids) => usePathways.setState((s) => ({ docs: { ...s.docs, ...Object.fromEntries(ids.map((k) => [k, markWithdrawn(s.docs[k])])) } })),
});

/** Before copying: which of the source's trainings this shop has (by code, then name) and which it does not. */
export const copyPreview = (fromKey: string, shopId: string) => {
  const src = usePathways.getState().docs[fromKey];
  const d = src?.live ?? src?.draft;
  const target = getLiveTrainings(shopId);
  const found: string[] = [], missing: string[] = [];
  (d?.items ?? []).forEach((i) => {
    const t = trainingById(i.trainingId);
    if (!t) return;
    (target.some((x) => x.code === t.code || x.name.toLowerCase() === t.name.toLowerCase()) ? found : missing).push(t.name);
  });
  return { found, missing };
};
/** Copies trainings, rules and journey into another pathway, matching trainings by code, then by name. */
/** api mode: one POST /copies; the category the copied trainings now apply to is the server's side effect. */
export const copyPathway = (fromKey: string, to: Scope) => run(() => copyLocal(fromKey, to), (out) => { if (isApi() && out.key && !out.locked) remotePathways.copy(fromKey, to, out.key); });
const copyLocal = (fromKey: string, to: Scope): { key: string; matched: number; missing: string[]; locked?: boolean } => {
  const src = usePathways.getState().docs[fromKey];
  const d = src?.live ?? src?.draft;
  if (!d) return { key: "", matched: 0, missing: [] as string[] };
  const target = getLiveTrainings(to.shopId);
  const map = new Map<string, string>();
  const missing: string[] = [];
  d.items.forEach((i) => {
    const t = trainingById(i.trainingId);
    const m = t && (target.find((x) => x.code === t.code) ?? target.find((x) => x.name.toLowerCase() === t.name.toLowerCase()));
    if (m) map.set(i.trainingId, m.id); else if (t) missing.push(t.name);
  });
  const doc: PathwayDoc = {
    scope: to,
    items: d.items.filter((i) => map.has(i.trainingId)).map((i) => ({ ...clone(i), trainingId: map.get(i.trainingId)!, assignees: undefined })),
    journey: { ...clone(d.journey), stages: d.journey.stages.map((s) => ({ ...clone(s), id: uid("st"), trainingIds: s.trainingIds.filter((id) => map.has(id)).map((id) => map.get(id)!) })) },
  };
  const key = pathwayKey(to);
  const cur = usePathways.getState().docs[key];
  if (cur?.requestId) return { key, matched: 0, missing, locked: true };
  // The copied trainings now apply to the target category too (training changes that go with this pathway).
  [...map.values()].forEach((id) => setTrainingCategory(id, to.categoryId, true));
  usePathways.setState((s) => ({ docs: { ...s.docs, [key]: { ...(s.docs[key] ?? EMPTY), draft: doc } } }));
  return { key, matched: map.size, missing };
};

/** Every live pathway in every shop: the read-only library. */
export const useLibrary = () => {
  const all = usePathways((s) => s.docs);
  const cats = useMasters((s) => s.categories);
  const tr = useTrainings((s) => s.docs);
  return useMemo(() => {
    void tr;
    return Object.entries(all).filter(([, d]) => d.live).map(([key, d]) => {
      const sc = d.live!.scope;
      const shop = SHOPS.find((s) => s.id === sc.shopId)!;
      const its = viewItems(d.live);
      return { key, scope: sc, shop, shopLabel: shopLabel(shop), category: cats.find((c) => c.id === sc.categoryId), version: d.version, trainings: its.length, days: its.length ? Math.max(...its.map((i) => i.end)) : 0, stages: d.live!.journey.stages.map((s) => s.name), updated: d.history[0]?.at };
    });
  }, [all, cats, tr]);
};

/* ---------- Summaries ---------- */
export type PathwaySummary = { key: string; scope: Scope; state: DocState; version: number; badge: { label: string; tone: Tone }; trainings: number; mandatory: number; hours: number; days: number; stages: number; blocking: number; warnings: number; pending: number };
export const summarize = (key: string, d: Versioned<PathwayDoc>): PathwaySummary => {
  const w = (d.draft ?? d.live)!;
  const its = viewItems(w);
  const issues = pathwayIssues(w);
  return {
    key, scope: w.scope, state: docState(d), version: d.version, badge: stateBadge(d), trainings: its.length, mandatory: its.filter((i) => i.req === "Mandatory").length, hours: its.reduce((s, i) => s + i.hours, 0),
    days: its.length ? Math.max(...its.map((i) => i.end)) : 0, stages: w.journey.stages.length, blocking: issues.filter((i) => i.block).length, warnings: issues.filter((i) => !i.block).length, pending: its.filter((i) => i.pending).length,
  };
};
export const usePathwaySummaries = (shopId: string): PathwaySummary[] => {
  const all = usePathways((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  return useMemo(() => { void tr; return Object.entries(all).filter(([, d]) => (d.draft ?? d.live)?.scope.shopId === shopId).map(([k, d]) => summarize(k, d)); }, [all, tr, shopId]);
};
/** Trainings a category does in a shop (union of its live pathways), for People & batches. */
export const categoryTrainings = (docsMap: Record<string, Versioned<PathwayDoc>>, shopId: string, categoryId: string): ViewItem[] => {
  const seen = new Map<string, ViewItem>();
  Object.values(docsMap).filter((d) => d.live && d.live.scope.shopId === shopId && d.live.scope.categoryId === categoryId).forEach((d) => viewItems(d.live).forEach((i) => !seen.has(i.trainingId) && seen.set(i.trainingId, i)));
  return [...seen.values()];
};

/* ---------- Seeded request: RA pathway change sent together with the 5S paper (one approval) ---------- */
export const seedRaRequest = (paperParts: Part[], paperDiff: DiffRow[]) => {
  // RA pathway: 5S becomes optional and Classroom Training counts 40% of the pathway score, sent with the regrouped 5S paper: one request.
  const d = docs[RA_KEY];
  const draft: PathwayDoc = { ...clone(d.live!), items: d.live!.items.map((i) => (i.trainingId === "PA-AS1:TR-063" ? { ...i, req: "Optional" as Req } : i.trainingId === "PA-AS1:TR-022" ? { ...i, weightage: 40 } : i)) };
  const rid = seedRequest({
    kind: "pathway", shopId: "PA-AS1", parts: [{ kind: "pathway", id: RA_KEY, label: "Regular Associate pathway", version: `v${d.version + 1}` }, ...paperParts],
    title: "Regular Associate pathway", version: `v${d.version + 1} + 1 paper`, link: `/pathways/${encodeURIComponent(RA_KEY)}`, submittedBy: "anil", submittedAt: hoursAgo(6),
    note: "5S is optional for associates now; Classroom Training counts 40% of the pathway score. The 5S paper now has Core and Extra groups.", diff: [...pathwayDiff(d.live, draft), ...paperDiff],
    chain: [{ roleId: "mgr", action: "Review" }, { roleId: "qic", action: "Check" }, { roleId: "tm", action: "Approve" }],
  });
  docs[RA_KEY] = { ...d, draft, requestId: rid };
  usePathways.setState((s) => ({ docs: { ...s.docs, [RA_KEY]: docs[RA_KEY] } }));
  return rid;
};
