/*
 * Page-side steps of the main path, ported from tools/e2e-flow.mjs (steps 1-11).
 * Each function runs in the page through inApp(page, fn); it may read and write sk.ctx (state of THIS test only)
 * and returns plain JSON that the spec asserts on. No assertions here: they live in the specs.
 */
import type { Sk } from "../support/store";

/** MP-01 Workflows attached in the demo shop. */
export const workflowsAttached = (sk: Sk) => {
  const { W, SHOP, as } = sk;
  as("sadmin");
  return {
    pathway: (W.flowSteps("pathway", SHOP) ?? []).map((s: { roleId: string }) => s.roleId),
    configuration: (W.flowSteps("configuration", SHOP) ?? []).map((s: { roleId: string }) => s.roleId),
  };
};

/** MP-02 A new pathway is a new employee category. */
export const createPathway = (sk: Sk) => {
  const { M, P, Org, SHOP, ctx } = sk;
  const cat = "E2EJ";
  M.useMasters.getState().set("categories", (l: unknown[]) => [...l, { id: cat, name: "E2E Joiner", note: "E2E Joiner", headcount: 0, color: "#7c3aed" }]);
  const pk = P.usePathways.getState().create({ scope: P.scopeFor(Org.shopById(SHOP), cat), items: [], journey: { ...P.blankJourney(), stages: [] } });
  Object.assign(ctx, { cat, pk });
  return { created: !!P.usePathways.getState().docs[pk] };
};

/** MP-03 Three trainings (pre+post test with 2 sub-topics, OK/NG, no evaluation), result workflows, approval. */
export const createTrainings = (sk: Sk) => {
  const { T, SHOP, ctx, sub, lastReq, approveAll, as } = sk;
  const cat = ctx.cat;
  const tA = T.useTrainings.getState().create(SHOP, { name: "E2E Torque Basics", headId: "common", format: "Classroom", hours: 4, subtopics: [sub("Torque"), sub("Clamp")], rules: T.defaultRules("Classroom", { testPlan: "prepost", criterion: { type: "Score", score: 70 } }), categories: [cat] });
  const tB = T.useTrainings.getState().create(SHOP, { name: "E2E Safety Check", headId: "common", format: "Practical", hours: 2, subtopics: [sub("PPE", 100), sub("Exits", 100)], rules: T.defaultRules("Practical"), categories: [cat] });
  const tC = T.useTrainings.getState().create(SHOP, { name: "E2E Plant Tour", headId: "common", format: "Classroom", hours: 1, subtopics: [], rules: T.defaultRules("Classroom", { criterion: { type: "None", score: 0 } }), categories: [cat] });
  const tr = (x: string) => T.trainingById(x) ?? T.useTrainings.getState().docs[x]?.draft;
  const practicalMethod = tr(tB)?.rules.method;
  // Result workflows: A signed by the supervisor; B only when someone fails; C none (auto).
  T.useTrainings.getState().setWorkflow(tA, (x: unknown) => T.withFlow(x, { conductRole: "ct", normal: [{ id: "fa1", roleId: "sup" }], secondTest: false, retest: [], onFail: { retrain: "failed", retest: "failed", tries: 2, after: "decide", decideRole: "mgr" } }));
  T.useTrainings.getState().setWorkflow(tB, (x: unknown) => T.withFlow(x, { conductRole: "sup", normal: [{ id: "fb1", roleId: "mgr", when: "anyFail" }], secondTest: false, retest: [] }));
  T.useTrainings.getState().submit([tA, tB, tC], ""); // reason left empty (optional)
  const r1 = lastReq();
  const sent = { status: r1.status, steps: r1.steps.map((s: { action: string; roleId: string }) => `${s.action}:${s.roleId}`) };
  const r1b = approveAll(r1.id);
  as("sadmin");
  Object.assign(ctx, { tA, tB, tC });
  return { practicalMethod, sent, approved: { status: r1b.status, live: !!T.useTrainings.getState().docs[tA].live } };
};

/** MP-03b Changed and changed back: no draft is left, so nothing to send. */
export const revertDraft = (sk: Sk) => {
  const { T, ctx } = sk;
  T.useTrainings.getState().edit(ctx.tA, (x: { hours: number }) => ({ ...x, hours: 5 }));
  const hadDraft = !!T.useTrainings.getState().docs[ctx.tA].draft;
  T.useTrainings.getState().edit(ctx.tA, (x: { hours: number }) => ({ ...x, hours: 4 }));
  return { hadDraft, draftAfter: T.useTrainings.getState().docs[ctx.tA].draft };
};

/** MP-03c A 0 hour training with a 0% pass rule (counts as 1 day); MP-03d a refresher made and sent with its training. */
export const zeroHoursAndRefresher = (sk: Sk) => {
  const { T, E, SHOP, sub, lastReq, approveAll, as } = sk;
  const tZ = T.useTrainings.getState().create(SHOP, { name: "E2E Zero Hours", headId: "common", format: "Classroom", hours: 0, subtopics: [], rules: T.defaultRules("Classroom", { criterion: { type: "Score", score: 0 } }), categories: [], forAll: true });
  const z = T.trainingById(tZ);
  const zero = { hours: z.hours, days: E.daysFor(z), passScore: z.rules.criterion.score };
  const tR = T.useTrainings.getState().create(SHOP, { name: "E2E With Refresher", headId: "common", format: "Classroom", hours: 2, subtopics: [sub("Basics")], rules: T.defaultRules("Classroom", { refresher: { n: 6, unit: "months" } }), categories: [], forAll: true });
  const tRr = T.makeRefresherTraining(tR);
  T.useTrainings.getState().submit([tR, tRr], "");
  const req = lastReq();
  const parts = req.parts.length;
  const status = approveAll(req.id).status;
  const refresher = { parts, status, hasLiveRefresher: !!T.liveRefresherOf(tR), mainLive: !!T.useTrainings.getState().docs[tR].live, linked: T.trainingById(tRr).refresherFor === tR };
  T.useTrainings.getState().discard(tZ);
  as("sadmin");
  return { zero, refresher };
};

/** MP-04 Stages + calendar (Day 1, Day 3), stage order holds, pathway approved. */
export const stagesAndCalendar = (sk: Sk) => {
  const { P, T, StepTrainings: ST, ctx, lastReq, approveAll, as } = sk;
  const { pk, tA, tB, tC } = ctx;
  P.usePathways.getState().edit(pk, (d: Sk) => {
    const s1 = P.blankStage({ name: "Basics", needsPrevious: false });
    const s2 = P.blankStage({ name: "Floor", needsPrevious: true });
    let x = { ...d, journey: { ...d.journey, stages: [s1, s2] } };
    x = ST.addToPathway(x, T.trainingById(tA), "Mandatory");
    x = ST.addToPathway(x, T.trainingById(tC), "Mandatory");
    x = ST.addToPathway(x, T.trainingById(tB), "Mandatory");
    x = ST.moveToStage(x, tA, s1.id);
    x = ST.moveToStage(x, tC, s1.id);
    x = ST.moveToStage(x, tB, s2.id);
    return { ...x, items: x.items.map((i: Sk) => (i.trainingId === tA ? { ...i, startDay: 1, order: 0 } : i.trainingId === tC ? { ...i, startDay: 1, order: 1 } : i.trainingId === tB ? { ...i, startDay: 3, order: 0 } : i)) };
  });
  const pd = P.usePathways.getState().docs[pk].draft;
  const vi = P.viewItems(pd);
  const calendar = vi.map((i: Sk) => `${i.training.name}@Day ${i.startDay}`);
  const clashes = P.orderClashes(vi, pd.journey.stages).length;
  P.usePathways.getState().submit(pk, "", []);
  const r2 = approveAll(lastReq().id);
  as("ct");
  return { calendar, clashes, status: r2.status, live: !!P.usePathways.getState().docs[pk].live };
};

/** MP-05 Papers: a test paper (marks, sub-topics, draw + shuffle) and an OK/NG paper. */
export const writePapers = (sk: Sk) => {
  const { T, Pa, Ct, SHOP, ctx, q, lastReq, approveAll, as } = sk;
  const codeOf = (x: string) => T.trainingById(x).code;
  const kA = Pa.trainingPaperKey(SHOP, codeOf(ctx.tA));
  const kB = Pa.trainingPaperKey(SHOP, codeOf(ctx.tB));
  Pa.usePapers.getState().start(kA);
  Pa.usePapers.getState().edit(kA, (p: Sk) => ({ ...p, questions: [q("Torque for hub nut?", "Torque"), q("Torque pattern?", "Torque"), q("When to clamp?", "Clamp"), q("Clamp order?", "Clamp")], settings: { ...p.settings, shuffle: true }, draw: { on: true, perTopic: { Torque: 2, Clamp: 2 } } }));
  const wA = Pa.usePapers.getState().docs[kA].draft;
  const testBlocking = Ct.paperIssues(wA, ["Torque", "Clamp"], "test").filter((i: Sk) => i.block).map((i: Sk) => i.msg);
  const noSubBlocks = Ct.paperIssues({ ...wA, questions: [...wA.questions, q("No sub-topic?", undefined)] }, ["Torque", "Clamp"], "test").some((i: Sk) => /sub-topic/.test(i.msg) && i.block);
  Pa.usePapers.getState().submit([kA], "");
  const r3 = approveAll(lastReq().id);
  const testPaper = { status: r3.status, live: !!Pa.usePapers.getState().docs[kA].live };
  as("sup");
  Pa.usePapers.getState().start(kB);
  Pa.usePapers.getState().edit(kB, (p: Sk) => ({ ...p, questions: [{ ...Ct.blankQuestion("okng", "English", "PPE"), text: "Knows all PPE rules?" }, { ...Ct.blankQuestion("okng", "English", "Exits"), text: "Knows the emergency exits?" }] }));
  const okngBlocking = Ct.paperIssues(Pa.usePapers.getState().docs[kB].draft, ["PPE", "Exits"], "okng").filter((i: Sk) => i.block).map((i: Sk) => i.msg);
  Pa.usePapers.getState().submit([kB], "");
  const r4 = approveAll(lastReq().id);
  return { testBlocking, noSubBlocks, testPaper, okngBlocking, okngStatus: r4.status };
};

/** MP-06 People, and who may join stage 1 / stage 2. */
export const addPeople = (sk: Sk) => {
  const { Pe, E, S, SHOP, ctx, as } = sk;
  as("sadmin");
  ["E2E-01", "E2E-02", "E2E-03", "E2E-04"].forEach((empId, i) => Pe.usePeople.getState().add({ empId, name: `E2E Person ${i + 1}`, shopId: SHOP, categoryId: ctx.cat, shift: "A", source: "Manual" }));
  const people = Pe.usePeople.getState().people.filter((p: Sk) => p.categoryId === ctx.cat);
  ctx.ids = people.map((p: Sk) => p.id);
  const elig = (tid: string) => E.eligibleFor(Pe.usePeople.getState().people, S().batches, S().results, SHOP, tid, [ctx.cat]).map((x: Sk) => (x.e ?? x.employee ?? x).id).filter((x: string) => ctx.ids.includes(x));
  return { stage1: elig(ctx.tA).length, stage2: elig(ctx.tB).length, stage2Reason: E.notEligibleReason(people[0], S().batches, S().results, SHOP, ctx.tB) };
};

/** MP-07 Batch A is formed; the pre-test comes first and is sat by all 4. */
export const batchAndPreTest = (sk: Sk) => {
  const { T, E, S, SHOP, ctx, batch, as } = sk;
  as("ct");
  const bA = S().create({ shopId: SHOP, trainingId: ctx.tA, categoryIds: [ctx.cat], employeeIds: ctx.ids, date: E.today(), shift: "A", venue: "Room 1", kind: "new" });
  ctx.bA = bA;
  const preFirst = !!E.prePending(batch(bA), T.trainingById(ctx.tA));
  S().openTest(bA, "desk");
  S().simulateAll(bA);
  S().closeTest(bA);
  return { preFirst, preCount: E.preCount(batch(bA)) };
};

/** MP-08 Teach, post-test on the desk; person 4 answers Clamp wrong. Scores and attendance. */
export const postTestAndScore = (sk: Sk) => {
  const { E, S, ctx, batch } = sk;
  const { bA, ids } = ctx;
  S().update(bA, (x: Sk) => ({ ...x, delivered: ["Torque", "Clamp"] }));
  S().openTest(bA, "desk");
  const paper = E.batchPaper(batch(bA)).paper;
  ids.forEach((e: string, i: number) => {
    E.openQuestions(batch(bA), paper, e).forEach((qq: Sk) => S().answer(bA, e, qq.id, { choice: i === 3 && qq.subtopic === "Clamp" ? [0] : [...qq.correct] }));
    S().submit(bA, e);
  });
  S().closeTest(bA);
  const scores = ids.map((e: string) => {
    const s = E.scoreOf(batch(bA), e);
    return { pct: s.pct, pass: s.pass, subFails: s.subFails ?? [] };
  });
  const att = E.attendanceOf(batch(bA));
  const attendance = att.map((c: Sk) => ({ name: c.name, present: ids.map((e: string) => c.present(e)) }));
  return { scores, attendance };
};

/** MP-09 Results wait for the supervisor, then are final. */
export const approveResults = (sk: Sk) => {
  const { S, ctx, batch, as } = sk;
  S().sendForApproval(ctx.bA);
  const waiting = { status: batch(ctx.bA).status, roles: batch(ctx.bA).approvals.map((s: Sk) => s.roleId) };
  as("sup");
  S().approve(ctx.bA);
  return { waiting, final: batch(ctx.bA).status };
};

/** MP-10 Re-training only the failed sub-topic; the retest asks only it; earlier marks are kept. */
export const retrainFailedSubtopic = (sk: Sk) => {
  const { T, E, S, SHOP, ctx, batch, as } = sk;
  const { tA, ids } = ctx;
  const due = E.retrainDueOf(SHOP, S().batches, S().results).filter((d: Sk) => d.trainingId === tA);
  const dueOut = due.map((d: Sk) => ({ empId: d.empId, focus: d.focus }));
  as("ct");
  const bR = E.formRetrain(SHOP, tA, due, E.today());
  ctx.bR = bR;
  const r = () => batch(bR);
  const retrainBatch = { focus: r().focus ?? [], preTest: !!E.prePending(r(), T.trainingById(tA)) };
  S().update(bR, (x: Sk) => ({ ...x, delivered: ["Clamp"] }));
  S().openTest(bR, "desk");
  const qs = E.openQuestions(r(), E.batchPaper(r()).paper, ids[3]);
  const asked = qs.map((x: Sk) => x.subtopic);
  qs.forEach((qq: Sk) => S().answer(bR, ids[3], qq.id, { choice: [...qq.correct] }));
  S().submit(bR, ids[3]);
  S().closeTest(bR);
  S().sendForApproval(bR);
  as("sup");
  S().approve(bR);
  const last = E.latestResult(S().results, ids[3], tA);
  return { person4: ids[3], due: dueOut, retrainBatch, asked, last: last ? { pass: last.pass, subs: last.subs } : null };
};

/** MP-11 Stage 2 waits for all of stage 1; a no-evaluation training: attended = passed, auto-approved. */
export const stageOrderAndAttendance = (sk: Sk) => {
  const { Pe, E, S, SHOP, ctx, as } = sk;
  const { tB, tC, ids, cat } = ctx;
  const people = () => Pe.usePeople.getState().people.filter((p: Sk) => p.categoryId === cat);
  const elig = (tid: string) => E.eligibleFor(Pe.usePeople.getState().people, S().batches, S().results, SHOP, tid, [cat]).map((x: Sk) => (x.e ?? x.employee ?? x).id).filter((x: string) => ids.includes(x));
  const before = elig(tB).length;
  const reason = E.notEligibleReason(people()[0], S().batches, S().results, SHOP, tB);
  as("ct");
  const bC = S().create({ shopId: SHOP, trainingId: tC, categoryIds: [cat], employeeIds: ids, date: E.today(), shift: "A", venue: "Plant", kind: "new" });
  ids.forEach((e: string) => S().setManual(bC, e, 100));
  S().update(bC, (x: Sk) => ({ ...x, status: "Scoring" }));
  S().sendForApproval(bC);
  const c = S().batches.find((x: Sk) => x.id === bC);
  return { before, reason, noEval: { status: c.status, approvals: c.approvals.length, note: c.history[0]?.what }, after: elig(tB).length };
};

/** MP-12 OK/NG check: pass only at 100%; one NG on Exits -> re-check Exits only; fail-only step. */
export const okngCheck = (sk: Sk) => {
  const { E, S, SHOP, ctx, as } = sk;
  const { tB, ids, cat } = ctx;
  as("sup");
  const bB = S().create({ shopId: SHOP, trainingId: tB, categoryIds: [cat], employeeIds: ids, date: E.today(), shift: "A", venue: "Line 1", kind: "new" });
  ctx.bB = bB;
  const bb = () => S().batches.find((x: Sk) => x.id === bB);
  const pts = E.okngPoints(bb());
  ids.forEach((e: string, i: number) => pts.forEach((p: Sk) => S().setCheck(bB, e, p.id, i === 1 && p.subtopic === "Exits" ? "NG" : "OK")));
  S().update(bB, (x: Sk) => ({ ...x, status: "Scoring" }));
  const s2 = E.scoreOf(bb(), ids[1]);
  S().sendForApproval(bB);
  const failOnlyStep = bb().approvals.map((s: Sk) => s.roleId);
  as("mgr");
  S().approve(bB);
  const dueB = E.retrainDueOf(SHOP, S().batches, S().results).filter((d: Sk) => d.trainingId === tB);
  as("sup");
  const bR2 = E.formRetrain(SHOP, tB, dueB, E.today());
  const pts2 = E.okngPoints(S().batches.find((x: Sk) => x.id === bR2), undefined, ids[1]);
  pts2.forEach((p: Sk) => S().setCheck(bR2, ids[1], p.id, "OK"));
  S().update(bR2, (x: Sk) => ({ ...x, status: "Scoring" }));
  S().sendForApproval(bR2);
  const rb2 = S().batches.find((x: Sk) => x.id === bR2);
  return {
    points: pts.length,
    person2: { pass: s2.pass, pct: s2.pct },
    failOnlyStep,
    due: dueB.map((d: Sk) => ({ empId: d.empId, focus: d.focus })),
    recheckPoints: pts2.map((p: Sk) => p.subtopic),
    recheck: { status: rb2.status, approvals: rb2.approvals.length },
    person2Id: ids[1],
  };
};

/** MP-13 The pathway is complete for all four. */
export const pathwayComplete = (sk: Sk) => {
  const { Pe, T, E, S, ctx } = sk;
  const all = [ctx.tA, ctx.tB, ctx.tC].map((x: string) => T.trainingById(x));
  return Pe.usePeople.getState().people.filter((p: Sk) => p.categoryId === ctx.cat).map((p: Sk) => all.every((t0: Sk) => E.isDone(E.stateOf(p, t0, S().batches, S().results).state)));
};

/** Runs every main-path step in order with no checks (set-up for specs that start where the main path ends). */
export const MAIN_PATH = [workflowsAttached, createPathway, createTrainings, revertDraft, zeroHoursAndRefresher, stagesAndCalendar, writePapers, addPeople, batchAndPreTest, postTestAndScore, approveResults, retrainFailedSubtopic, stageOrderAndAttendance, okngCheck, pathwayComplete];
