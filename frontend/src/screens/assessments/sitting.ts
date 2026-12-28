import { subsFromMarks } from "@/lib/assessmentMath";
import { drawQuestions, sectionsOf, type TestSection } from "@/store/content";
import { answerMarks } from "@/store/evaluation";
import { openPaperWindow } from "../training/PrintPaper";
import { cellState, currentTest, useAssessments, type Run } from "@/store/assessments";

/* The bridge between a test held in the app and the assessment grid: each person's own questions (random, from the
   snapshot of the paper taken when the test opened) and their sub-topic % when they submit. */

const seedOf = (r: Run, test: number, empId: string) => `${r.id}|${test}|${empId}`;
const questionsOf = (r: Run, test: number, empId: string) => {
  const sit = r.sittings?.[test];
  return sit ? drawQuestions(sit.paper, r.def.subtopics.map((s) => s.title), seedOf(r, test, empId)) : [];
};
/** One person's questions in sections, one per sub-topic. */
export const sittingSections = (r: Run, test: number, empId: string): TestSection[] => {
  const sit = r.sittings?.[test];
  if (!sit) return [];
  return sectionsOf(questionsOf(r, test, empId), r.def.subtopics.map((s) => s.title), !!sit.paper.settings.shuffle, seedOf(r, test, empId));
};
/** Sub-topic % from what the person answered. A written answer nobody has marked counts 0 (shortcut: no marking of written answers in a test, add it when assessments get written questions). */
export const sittingSubs = (r: Run, test: number, empId: string) => {
  const at = r.sittings?.[test]?.attempts[empId];
  return subsFromMarks(r.def.subtopics, questionsOf(r, test, empId).map((q) => ({ subtopic: q.subtopic, total: q.marks, got: answerMarks(q, at?.answers[q.id]) ?? 0 })));
};
/** The test as a paper (print, screen or answer key). Everyone gets the same set; the evaluator then types the sub-topic marks. */
export const openSittingPaper = (r: Run, test: number, mode: "print" | "screen" | "key") => {
  const sit = r.sittings?.[test];
  if (!sit) return false;
  const order = r.def.subtopics.map((s) => s.title);
  return openPaperWindow({ title: r.def.name, name: `Test ${test + 1}`, topics: "", who: r.name, qs: drawQuestions(sit.paper, order, `${r.id}|${test}|paper`), order, mode, limitMin: sit.limitMin });
};
/** Submits one person (answers so far) and stores their score. `test` = an earlier test they sit later. */
export const submitSitting = (runId: string, empId: string, test?: number) => {
  const A = useAssessments.getState(), r = A.runs[runId], i = r && (test ?? currentTest(r));
  if (r && i !== null && i !== undefined) A.sittingSubmit(runId, empId, sittingSubs(r, i, empId), i);
};
/** Finish test: people still answering are submitted as they are; everyone else without a result stays "test left" (no pop-up). */
export const finishSitting = (runId: string) => {
  const A = useAssessments.getState(), r = A.runs[runId], i = r && currentTest(r);
  if (!r || i === null) return;
  r.employeeIds.filter((e) => cellState(r, e, i) === "answering").forEach((e) => submitSitting(runId, e, i));
  A.finishTest(runId);
};