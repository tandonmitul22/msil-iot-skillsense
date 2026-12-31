/* Exam sessions and attempts (docs/api/exam-flow.md), shared by the evaluation (batch tests) and assessments
   (assessment runs) slices. The server keeps the clock, the paper snapshot and the answer key; the browser keeps
   which session belongs to which test and which attempt belongs to which person, and sends each answer with an
   Idempotency-Key so a retry after a dropped connection is safe. */

import type { Answer } from "@/store/evaluation";
import { plantId } from "../auth";
import { isApiError } from "../client";
import * as api from "../endpoints";
import { withIdempotency } from "../idempotency";
import { apiId } from "../idmap";
import type * as S from "../schema";

/** Session of a test: key "batch:<batch id>" or "run:<run id>:<test index>". */
const sessions = new Map<string, string>();
const attempts = new Map<string, string>(); // "<session>|<employee>" -> attempt id
const starting = new Map<string, Promise<string>>();
const seq = new Map<string, number>(); // "<attempt>|<question>" -> last client_seq

export const batchSessionKey = (batchId: string) => `batch:${batchId}`;
export const runSessionKey = (runId: string, test: number) => `run:${runId}:${test}`;
export const keepSession = (key: string, sessionId: string | null | undefined): void => {
  if (sessionId) sessions.set(key, sessionId);
  else sessions.delete(key);
};
export const sessionOf = (key: string): string | undefined => sessions.get(key);
/** 4-digit test code of a server exam session (the backend's auth.service.test_code uses the same rule). */
export const testCode = (sessionId: string): string => String(parseInt(sessionId.replace(/-/g, "").slice(-8), 16) % 10000).padStart(4, "0");
/** Test code of a batch's open test: from its server session, else the old local rule (browser-only data). */
const codeAt = (key: string, id: string, members: number): string => {
  const sid = sessions.get(key);
  return sid ? testCode(sid) : `${id.slice(-2)}${String(members).padStart(2, "0")}`;
};
export const batchTestCode = (batchId: string, members: number): string => codeAt(batchSessionKey(batchId), batchId, members);
export const runTestCode = (runId: string, test: number, members: number): string => codeAt(runSessionKey(runId, test), runId, members);
/** An attempt the server already reported (batch member attempt_id), so answers go to it without a start call. */
export const keepAttempt = (key: string, employeeId: string, attemptId: string | null | undefined): void => {
  const session = sessions.get(key);
  if (session && attemptId) attempts.set(`${session}|${employeeId}`, attemptId);
};

const noSession = () => new Error("The test is not open on the server yet. Reload the page and try again.");

/** Exam writes retry a dropped connection or a 5xx/429 a few times with the SAME key and body (a safe replay). */
async function retrying<T>(send: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await send();
    } catch (e) {
      const again = isApiError(e) && (e.status === 0 || e.status >= 500 || e.status === 429);
      if (!again || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

/** The person's attempt in the session; starts it (the server clock starts) when there is none. Desk mode: the
    trainer's token plus employee_id. A second start resumes the same attempt (200). */
export function ensureAttempt(key: string, employeeId: string): Promise<string> {
  const session = sessions.get(key);
  if (!session) return Promise.reject(noSession());
  const k = `${session}|${employeeId}`;
  const have = attempts.get(k);
  if (have) return Promise.resolve(have);
  let p = starting.get(k);
  if (!p) {
    p = api.startAttempt(plantId(), session, { employee_id: apiId("person", employeeId) }).then((a: S.Attempt) => {
      attempts.set(k, a.id);
      return a.id;
    }).finally(() => starting.delete(k));
    starting.set(k, p);
  }
  return p;
}

/** Saves one answer (Idempotency-Key per question and body; client_seq grows per question so the server keeps the last). */
export async function saveAnswer(key: string, employeeId: string, questionKey: string, a: Answer): Promise<S.SavedAnswer> {
  const attempt = await ensureAttempt(key, employeeId);
  const session = sessions.get(key)!;
  const sk = `${attempt}|${questionKey}`;
  const n = (seq.get(sk) ?? 0) + 1;
  seq.set(sk, n);
  const body: S.AnswerInput = { choice: a.choice, okng: a.okng, text: a.text, client_seq: n, client_time: new Date().toISOString() };
  return retrying(() => withIdempotency(`answer:${attempt}:${questionKey}:${n}`, body, (idempotencyKey) => api.saveAnswer(plantId(), session, attempt, questionKey, body, { idempotencyKey })));
}

/** Submits the attempt; the server scores it (the browser's subs are not sent). */
export async function submitAttempt(key: string, employeeId: string, reason: "user" | "time_up" = "user"): Promise<S.AttemptReceipt> {
  const attempt = await ensureAttempt(key, employeeId);
  const session = sessions.get(key)!;
  const body: S.AttemptSubmitInput = { reason };
  return retrying(() => withIdempotency(`submit:${attempt}`, body, (idempotencyKey) => api.submitAttempt(plantId(), session, attempt, body, { idempotencyKey })));
}

/** Written-answer marks, or an override of the app's marks (`null` goes back to the app's marks). */
export async function setMarks(key: string, employeeId: string, questionKey: string, marks: number | null): Promise<S.AttemptResult> {
  const attempt = await ensureAttempt(key, employeeId);
  return api.setAnswerMarks(plantId(), sessions.get(key)!, attempt, questionKey, { marks });
}

export async function closeSession(key: string): Promise<S.ExamSession> {
  const session = sessions.get(key);
  if (!session) throw noSession();
  return api.closeExamSession(plantId(), session);
}

/* ---------- Issue 42: check-in, roll call, start (the server decides who may answer) ---------- */

/** The phone: the trainee (signed in by the test code) checks in; returns waiting / ready / answering / submitted / closed. */
export const checkInByCode = (code: string): Promise<S.CheckIn> => api.checkIn(plantId(), { code });
/** The evaluator's desktop: a trainee typed their employee ID. */
export const checkInAtDesk = (sessionId: string, empNo: string): Promise<S.CheckIn> => api.checkIn(plantId(), { session_id: sessionId, emp_no: empNo });
export const checkInStatus = (sessionId: string, employeeId: string): Promise<S.CheckIn> => api.getCheckIn(plantId(), sessionId, employeeId);
export const roster = (sessionId: string): Promise<S.Roster> => api.getRoster(plantId(), sessionId);
export const setAttendance = (sessionId: string, present: string[]): Promise<S.Roster> => api.setAttendance(plantId(), sessionId, { present });
export const startSession = (sessionId: string): Promise<S.ExamSession> => api.startExamSession(plantId(), sessionId);

/** One attempt driven straight by the server (phone and desk): start or resume, save each answer, submit. */
export async function startServerAttempt(sessionId: string, employeeId?: string): Promise<S.Attempt> {
  const a = await api.startAttempt(plantId(), sessionId, employeeId ? { employee_id: employeeId } : {});
  // A resumed attempt: carry on from the server's last client_seq per question, so new saves are not "older".
  a.answers.forEach((x) => seq.set(`${a.id}|${x.question_key}`, Math.max(seq.get(`${a.id}|${x.question_key}`) ?? 0, x.client_seq ?? 0)));
  return a;
}
export async function saveServerAnswer(sessionId: string, attemptId: string, questionKey: string, a: Answer): Promise<S.SavedAnswer> {
  const sk = `${attemptId}|${questionKey}`;
  const n = (seq.get(sk) ?? 0) + 1;
  seq.set(sk, n);
  const body: S.AnswerInput = { choice: a.choice, okng: a.okng, text: a.text, client_seq: n, client_time: new Date().toISOString() };
  return retrying(() => withIdempotency(`answer:${attemptId}:${questionKey}:${n}`, body, (idempotencyKey) => api.saveAnswer(plantId(), sessionId, attemptId, questionKey, body, { idempotencyKey })));
}
export async function submitServerAttempt(sessionId: string, attemptId: string, reason: "user" | "time_up" = "user"): Promise<S.AttemptReceipt> {
  const body: S.AttemptSubmitInput = { reason };
  return retrying(() => withIdempotency(`submit:${attemptId}`, body, (idempotencyKey) => api.submitAttempt(plantId(), sessionId, attemptId, body, { idempotencyKey })));
}
