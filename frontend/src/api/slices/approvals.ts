/* Approvals slice: the one queue of change requests. Requests are created only by the submit endpoints of each
   document (trainings, pathways, papers, ...), so the local submit() sends nothing; approve / send back /
   withdraw run the part handlers on the server, which changes other slices, so those reload after each lands. */

import type { ApprovalKind, Comment, DiffRow, Part, Request, Step } from "@/store/approvals";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId, assessmentKeys, paperKeys, pathwayKeys, shopKeys, trainingKeys, type KeyMap } from "../idmap";
import { sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";

type WireKind = S.ApprovalRequest["kind"];
export const toKind = (k: WireKind): ApprovalKind => (k === "pathway_delete" ? "pathwayDelete" : k);
// Parts name a document by its store id; the wire by uuid.
const KEYS: Partial<Record<ApprovalKind, KeyMap>> = { training: trainingKeys, pathway: pathwayKeys, pathwayDelete: pathwayKeys, paper: paperKeys, assessment: assessmentKeys };
const partId = (kind: ApprovalKind, uuid: string) => KEYS[kind]?.fromApi(uuid) ?? uuid;

const toPart = (p: S.ApprovalPart): Part => ({ kind: toKind(p.kind), id: partId(toKind(p.kind), p.document_id), label: p.label, version: p.version, change: p.change });
const toDiff = (d: S.DiffRow): DiffRow => ({ kind: d.kind, label: d.label, section: d.section, before: d.before ?? undefined, after: d.after ?? undefined });
const toStep = (s: S.RequestStep): Step => ({
  roleId: s.role_code,
  action: s.action,
  name: s.name ?? undefined,
  people: s.people,
  status: s.status,
  byId: s.by_id ?? undefined,
  at: s.at ?? undefined,
  note: s.note ?? undefined,
  signed: s.signed,
  signedRoles: s.signed_roles,
  with: s.with_roles?.map((roleId) => ({ roleId })),
  dueAt: s.due_at ?? undefined,
  escalated: s.escalated,
});
const toComment = (c: S.Comment): Comment => ({ id: c.id, by: c.by, at: c.at, text: c.text });

export const toRequest = (r: S.ApprovalRequest): Request => ({
  id: r.id,
  kind: toKind(r.kind),
  shopId: shopKeys.fromApi(r.shop_id),
  parts: r.parts.map(toPart),
  title: r.title,
  version: r.version ?? "",
  link: r.link ?? "",
  submittedBy: r.submitted_by,
  submittedAt: r.submitted_at,
  note: r.note ?? "",
  diff: (r.diff ?? []).map(toDiff),
  steps: [...r.steps].sort((a, b) => a.seq - b.seq).map(toStep),
  status: r.status,
  comments: (r.comments ?? []).map(toComment),
  inform: r.inform_role_codes,
  canAct: r.can_act,
});

export async function loadApprovals(): Promise<{ list: Request[] }> {
  const rows = await readAll((q) => api.listApprovalRequests(plantId(), q));
  return { list: rows.map(toRequest).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)) };
}

// The part handlers change the documents, people, batches, stations and notices of the request.
const AFTER: SliceName[] = ["approvals", "trainings", "pathways", "papers", "assessments", "evaluation", "people", "stations", "notices", "pathwayGroups", "pathwayDelete", "workflows", "activity"];

export const remoteApprovals = {
  approve(id: string, note?: string): void {
    sendWrite("Approving", () => api.approveRequest(plantId(), apiId("approval request", id), { note }), { reload: AFTER, reloadOnDone: true });
  },
  sendBack(id: string, note: string): void {
    sendWrite("Sending back", () => api.sendBackRequest(plantId(), apiId("approval request", id), { note }), { reload: AFTER, reloadOnDone: true });
  },
  withdraw(id: string): void {
    sendWrite("Withdrawing", () => api.withdrawRequest(plantId(), apiId("approval request", id)), { reload: AFTER, reloadOnDone: true });
  },
  comment(id: string, text: string): void {
    sendWrite("Adding the comment", () => api.commentRequest(plantId(), apiId("approval request", id), { text }), { reload: ["approvals"], reloadOnDone: true });
  },
};
