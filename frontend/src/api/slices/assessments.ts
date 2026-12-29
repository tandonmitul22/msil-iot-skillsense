/* Assessments slice: assessment documents (versioned) and assessment runs (people sitting one, test by test).
   Store id of an assessment is "<shop code>:<code>" (assessmentKeys holds the uuid); a run uses its server uuid.
   Tests held in the app go through the shared exam calls (exam.ts). */

import type { Frequency } from "@/store/trainings";
import type { Assessment, Entry, PassBasis, Run, RunStep } from "@/store/assessments";
import type { Answer, ShareMode } from "@/store/evaluation";
import type { Versioned } from "@/store/versioned";
import { plantId } from "../auth";
import { readAll, rememberEtag } from "../client";
import * as api from "../endpoints";
import { apiId, apiIdOpt, assessmentKeys, categoryKeys, outcomeKeys, realId, shopKeys } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";
import { ifMatch, toVersioned } from "./docs";
import { closeSession, ensureAttempt, keepSession, runSessionKey, saveAnswer, submitAttempt } from "./exam";

export const assessmentUuid = (id: string): string => assessmentKeys.toApi(realId(id));
const path = (id: string) => `/plants/${plantId()}/assessments/${assessmentUuid(id)}`;
const BASES: PassBasis[] = ["each", "overall", "both"];

/* ---------- wire to store ---------- */

const toAssessment = (shopId: string, code: string) => (c: S.AssessmentContent): Assessment => ({
  id: `${shopId}:${c.code ?? code}`,
  code: c.code ?? code,
  shopId,
  name: c.name,
  categoryIds: (c.category_ids ?? []).map((x) => categoryKeys.fromApi(x)),
  mode: c.mode,
  freq: c.freq as Frequency,
  count: c.count,
  subtopics: c.subtopics.map((s) => ({ id: s.subtopic_key, title: s.title, marks: s.marks })),
  groups: (c.groups ?? []).map((g) => ({ id: g.group_key, name: g.name, weight: g.weight ?? 0, pass: g.pass ?? 0, subIds: g.subtopic_keys ?? [] })),
  overallPass: c.overall_pass ?? 0,
  basis: BASES.find((b) => b === c.basis) ?? "overall",
  points: (c.points ?? []).map((p) => ({ id: p.point_key, subId: p.subtopic_key, title: p.title, marks: p.marks ?? 1 })),
  evaluatorRole: c.evaluator_role_code ?? "",
  approverRoles: c.approver_role_codes ?? [],
  rewardIds: c.reward_ids?.map((x) => outcomeKeys.fromApi(x)),
  stationSpecific: c.station_specific,
  stations: c.station_codes,
});

const toAssessmentDoc = (d: S.AssessmentDocument): [string, Versioned<Assessment>] => {
  const shop = shopKeys.fromApi(d.shop_id);
  const id = `${shop}:${d.code}`;
  assessmentKeys.set(id, d.id);
  rememberEtag(`/plants/${d.plant_id}/assessments/${d.id}`, d.meta.etag);
  return [id, toVersioned(d, toAssessment(shop, d.code))];
};

const toStep = (s: S.RunStep): RunStep => ({ roleId: s.role_code, status: s.status, byId: s.by_id ?? undefined, at: s.at ?? undefined });
const toEntry = (e: S.Entry): Entry => ({ subs: e.subs ?? null, answers: e.answers, absent: e.absent });

/** A run keeps the assessment's live version when it started; the server sends its id and version number. */
const toRun = (docs: Record<string, Versioned<Assessment>>) => (r: S.AssessmentRun): Run | null => {
  const def = docs[assessmentKeys.fromApi(r.assessment_id)]?.live;
  if (!def) return null;
  const scores: Run["scores"] = {};
  (r.scores ?? []).forEach((s) => { (scores[s.employee_id] ??= {})[s.test_index] = toEntry(s.entry); });
  keepSession(runSessionKey(r.id, r.closed), r.open_session_id);
  return {
    id: r.id,
    name: r.name ?? def.name,
    shopId: shopKeys.fromApi(r.shop_id),
    employeeIds: r.employee_ids,
    evaluatorId: r.evaluator_id ?? undefined,
    def,
    version: r.assessment_version ?? 0,
    dates: r.dates,
    closed: r.closed,
    scores,
    done: r.done,
    approvals: r.approvals?.map(toStep),
    final: r.final,
  };
};

export async function loadAssessments(): Promise<{ docs: Record<string, Versioned<Assessment>>; runs: Record<string, Run> }> {
  const p = plantId();
  const [docs, runs] = await Promise.all([readAll((q) => api.listAssessments(p, q)), readAll((q) => api.listAssessmentRuns(p, q))]);
  const byId = Object.fromEntries(docs.map(toAssessmentDoc));
  const mapped = runs.map(toRun(byId)).filter((r): r is Run => r !== null);
  return { docs: byId, runs: Object.fromEntries(mapped.map((r) => [r.id, r])) };
}

/* ---------- store to wire ---------- */

export const assessmentBody = (a: Assessment): S.AssessmentContent => ({
  code: a.code,
  name: a.name,
  category_ids: a.categoryIds.map((x) => categoryKeys.toApi(x)),
  mode: a.mode,
  freq: a.freq,
  count: a.count,
  subtopics: a.subtopics.map((s) => ({ subtopic_key: s.id, title: s.title, marks: s.marks })),
  groups: a.groups.map((g) => ({ group_key: g.id, name: g.name, weight: g.weight, pass: g.pass, subtopic_keys: g.subIds })),
  overall_pass: a.overallPass,
  basis: a.basis,
  points: a.points.map((p) => ({ point_key: p.id, subtopic_key: p.subId, title: p.title, marks: p.marks })),
  evaluator_role_code: a.evaluatorRole || undefined,
  approver_role_codes: a.approverRoles,
  reward_ids: a.rewardIds?.map((x) => outcomeKeys.toApi(x)),
  station_specific: a.stationSpecific,
  station_codes: a.stations,
});

/* ---------- writes ---------- */

const reload = { reload: ["assessments" as SliceName] };
const keep = (res: S.AssessmentDocument) => void rememberEtag(`/plants/${res.plant_id}/assessments/${res.id}`, res.meta.etag);
const run = (id: string) => apiId("assessment run", id);
const emp = (id: string) => apiId("person", id);

export const remoteAssessments = {
  create(localId: string, a: Assessment): void {
    sendWrite("Adding the assessment", () => api.createAssessment(plantId(), { shop_id: shopKeys.toApi(a.shopId), content: assessmentBody(a) }), {
      ...reload,
      reloadOnDone: true,
      onDone: (res) => {
        const id = `${a.shopId}:${res.code}`;
        assessmentKeys.set(id, res.id);
        keep(res);
        followId(localId, id);
      },
    });
  },
  edit(id: string, draft: Assessment | null): void {
    if (!draft) return remoteAssessments.discard(id);
    sendWrite("Saving the assessment", () => api.saveAssessmentDraft(plantId(), assessmentUuid(id), assessmentBody(draft), { ifMatch: ifMatch(path(id)) }), {
      ...reload,
      coalesce: `assessment:${id}`,
      onDone: keep,
    });
  },
  discard(id: string): void {
    sendWrite("Discarding the draft", () => api.discardAssessmentDraft(plantId(), assessmentUuid(id), { ifMatch: ifMatch(path(id)) }), { ...reload, reloadOnDone: true });
  },
  publish(id: string, note: string): void {
    sendWrite("Sending the assessment", () => api.publishAssessment(plantId(), assessmentUuid(id), { note }), { reload: ["assessments", "approvals"], reloadOnDone: true });
  },
  /** The server copies the OK/NG points from the live paper. */
  startRun(localId: string, assessmentId: string, p: { name?: string; employeeIds: string[]; start: string; evaluatorId?: string }): void {
    sendWrite("Starting the run", () => api.startAssessmentRun(plantId(), {
      assessment_id: assessmentUuid(assessmentId),
      name: p.name,
      employee_ids: p.employeeIds.map(emp),
      start_on: p.start,
      evaluator_id: apiIdOpt("person", p.evaluatorId) ?? undefined,
    }), { ...reload, reloadOnDone: true, onDone: (res) => followId(localId, res.id) });
  },
  score(runId: string, empId: string, test: number, e: Entry): void {
    sendWrite("Saving the score", () => api.setAssessmentScore(plantId(), run(runId), emp(empId), String(test), { subs: e.subs, answers: e.answers, absent: e.absent }), reload);
  },
  reopen(runId: string, empId: string, test: number): void {
    sendWrite("Reopening the score", () => api.reopenAssessmentScore(plantId(), run(runId), emp(empId), String(test)), reload);
  },
  /** The server takes the paper snapshot; the browser no longer sends the paper. */
  openSitting(runId: string, test: number, share: ShareMode, limitMin?: number): void {
    sendWrite("Opening the test", () => api.openAssessmentSession(plantId(), run(runId), { share_mode: share, limit_min: limitMin }), {
      ...reload,
      onDone: (s) => keepSession(runSessionKey(runId, test), s.id),
    });
  },
  sittingStart(runId: string, empId: string, test: number): void {
    sendWrite("Starting the test", () => ensureAttempt(runSessionKey(runId, test), empId));
  },
  sittingAnswer(runId: string, empId: string, test: number, qid: string, a: Answer): void {
    sendWrite("Saving the answer", () => saveAnswer(runSessionKey(runId, test), empId, qid, a));
  },
  sittingSubmit(runId: string, empId: string, test: number): void {
    sendWrite("Submitting the test", () => submitAttempt(runSessionKey(runId, test), empId), { ...reload, reloadOnDone: true });
  },
  sendResults(runId: string): void {
    sendWrite("Sending the results", () => api.sendAssessmentResults(plantId(), run(runId)), { reload: ["assessments", "approvals"], reloadOnDone: true });
  },
  approveRun(runId: string): void {
    sendWrite("Approving the results", () => api.approveAssessmentResults(plantId(), run(runId), {}), { reload: ["assessments", "notices"], reloadOnDone: true });
  },
  /** Ends the current test; the open session (if any) closes with it on the server. */
  finishTest(runId: string, test: number, absentIds: string[]): void {
    sendWrite("Finishing the test", async () => {
      const out = await api.finishAssessmentTest(plantId(), run(runId), { absent_employee_ids: absentIds.map(emp) });
      await closeSession(runSessionKey(runId, test)).catch(() => undefined); // already closed by the finish
      return out;
    }, { ...reload, reloadOnDone: true });
  },
};
