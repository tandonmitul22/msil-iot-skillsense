/*
 * Page-side steps for approval workflows, ported from tools/e2e-flow.mjs steps 12-19.
 * They start where the main path ends (flows/mainPath.ts MAIN_PATH has run in the same page).
 */
import type { Sk } from "../support/store";

/** WF-12 A shop with no workflows: a training goes live at once (not left "in review"). */
export const noWorkflowShop = (sk: Sk) => {
  const { W, T, as, lastReq } = sk;
  as("sadmin", "PA-AS2");
  const hasFlow = W.flowSteps("configuration", "PA-AS2");
  const tX = T.useTrainings.getState().create("PA-AS2", { name: "E2E Auto Training", headId: "common", format: "Classroom", hours: 1, subtopics: [], rules: T.defaultRules("Classroom"), categories: [], forAll: true });
  T.useTrainings.getState().submit([tX], "");
  const d = T.useTrainings.getState().docs[tX];
  return { hasFlow, reqStatus: lastReq().status, live: !!d.live, requestId: d.requestId ?? null, draft: d.draft ?? null };
};

/** WF-13 Set-up workflow where two roles sign at the same time. */
export const parallelSign = (sk: Sk) => {
  const { W, T, A, SHOP, as, lastReq, reqOf, mk } = sk;
  W.useWorkflows.getState().save(`configuration@${SHOP}`, mk("configuration", SHOP, [["Make", "sadmin"], ["Approve", "mgr", { with: [{ roleId: "qic" }] }]]));
  as("sadmin");
  const tP = T.useTrainings.getState().create(SHOP, { name: "E2E Parallel", headId: "common", format: "Classroom", hours: 1, subtopics: [], rules: T.defaultRules("Classroom"), categories: [], forAll: true });
  T.useTrainings.getState().submit([tP], "");
  const rp = lastReq().id;
  as("mgr");
  A.useApprovals.getState().approve(rp);
  const afterMgr = { status: reqOf(rp).status, signed: reqOf(rp).steps[0].signedRoles ?? [] };
  as("qic");
  A.useApprovals.getState().approve(rp);
  return { afterMgr, afterBoth: reqOf(rp).status };
};

/** WF-14 Result steps with an "if": batch A (someone failed, 75% avg) and the re-training batch (all passed). */
export const stepConditions = (sk: Sk) => {
  const { E, ctx, batch } = sk;
  const b = batch(ctx.bA), r = batch(ctx.bR);
  return {
    batchA: { anyFail: E.stepApplies(b, { when: "anyFail" }), allPass: E.stepApplies(b, { when: "allPass" }), low60: E.stepApplies(b, { when: "low", low: 60 }) },
    retrain: { anyFail: E.stepApplies(r, { when: "anyFail" }), allPass: E.stepApplies(r, { when: "allPass" }) },
  };
};

/** WF-15 Result workflow: two sign together, HR is told, and a time limit approves by itself. */
export const resultWorkflow = (sk: Sk) => {
  const { T, E, S, C, SHOP, ctx, as } = sk;
  const { tC, ids, cat } = ctx;
  as("sadmin");
  T.useTrainings.getState().setWorkflow(tC, (x: Sk) => T.withFlow(x, { conductRole: "ct", normal: [{ id: "c1", roleId: "sup", with: [{ roleId: "mgr" }] }, { id: "c2", roleId: "hr", inform: true }], secondTest: false, retest: [] }));
  as("ct");
  const bE = S().create({ shopId: SHOP, trainingId: tC, categoryIds: [cat], employeeIds: [ids[0]], date: E.today(), shift: "A", venue: "Plant", kind: "new" });
  S().setManual(bE, ids[0], 100);
  S().update(bE, (x: Sk) => ({ ...x, status: "Scoring" }));
  S().sendForApproval(bE);
  const be = () => S().batches.find((x: Sk) => x.id === bE);
  as("sup");
  S().approve(bE);
  const afterSup = be().status;
  as("mgr");
  S().approve(bE);
  const afterBoth = be().status;
  const told = C.useActivity.getState().list.some((a: Sk) => a.verb === "told" && /HR|Human/i.test(a.what));
  T.useTrainings.getState().setWorkflow(tC, (x: Sk) => T.withFlow(x, { conductRole: "ct", normal: [{ id: "c3", roleId: "sup" }], secondTest: false, retest: [], due: { days: 2, then: "auto" } }));
  const bF = S().create({ shopId: SHOP, trainingId: tC, categoryIds: [cat], employeeIds: [ids[1]], date: E.today(), shift: "A", venue: "Plant", kind: "new" });
  S().setManual(bF, ids[1], 100);
  S().update(bF, (x: Sk) => ({ ...x, status: "Scoring" }));
  S().sendForApproval(bF);
  S().update(bF, (x: Sk) => ({ ...x, approvals: x.approvals.map((s: Sk) => ({ ...s, dueAt: "2000-01-01T00:00:00.000Z" })) }));
  E.checkBatchDeadlines();
  const bf = S().batches.find((x: Sk) => x.id === bF);
  return { afterSup, afterBoth, told, timedOut: { status: bf.status, by: bf.approvals[0]?.byId } };
};

/** WF-16 Forming a batch needs approval: teaching is locked until it is signed. */
export const batchApproval = (sk: Sk) => {
  const { W, A, E, S, C, Org, SHOP, ctx, as, mk } = sk;
  W.useWorkflows.getState().save(`batch@${SHOP}`, mk("batch", SHOP, [["Make", "ct"], ["Approve", "sup"]]));
  as("ct");
  const bH = S().create({ shopId: SHOP, trainingId: ctx.tC, categoryIds: [ctx.cat], employeeIds: [ctx.ids[2]], date: E.today(), shift: "A", venue: "Plant", kind: "new" });
  const bh = () => S().batches.find((x: Sk) => x.id === bH);
  const held = { status: bh().hold?.status ?? null, canRun: !!E.canRun(bh(), Org.personById(C.useSession.getState().personId)) };
  as("sup");
  A.useApprovals.getState().approve(bh().hold.requestId);
  const released = !bh().hold;
  W.useWorkflows.getState().remove(`batch@${SHOP}`);
  return { held, released };
};

/** WF-17 Adding an employee needs approval; sent back = not added. */
export const employeeApproval = (sk: Sk) => {
  const { W, A, Pe, E, S, SHOP, ctx, as, mk } = sk;
  W.useWorkflows.getState().save(`employee@${SHOP}`, mk("employee", SHOP, [["Make", "sadmin"], ["Approve", "mgr"]]));
  as("sadmin");
  Pe.usePeople.getState().add({ empId: "E2E-05", name: "E2E Person 5", shopId: SHOP, categoryId: ctx.cat, shift: "A", source: "Manual" });
  const p5 = () => Pe.usePeople.getState().people.find((p: Sk) => p.empId === "E2E-05");
  const elig = E.eligibleFor(Pe.usePeople.getState().people, S().batches, S().results, SHOP, ctx.tA, [ctx.cat]).map((x: Sk) => (x.e ?? x.employee ?? x).id);
  const waiting = { pending: !!p5()?.pending, eligible: elig.includes(p5()?.id) };
  as("mgr");
  A.useApprovals.getState().approve(p5().pending);
  const approvedIn = !!p5() && !p5().pending;
  as("sadmin");
  Pe.usePeople.getState().add({ empId: "E2E-06", name: "E2E Person 6", shopId: SHOP, categoryId: ctx.cat, shift: "A", source: "Manual" });
  const rid6 = Pe.usePeople.getState().people.find((p: Sk) => p.empId === "E2E-06").pending;
  as("mgr");
  A.useApprovals.getState().sendBack(rid6, "Wrong person");
  const sentBackPresent = Pe.usePeople.getState().people.some((p: Sk) => p.empId === "E2E-06");
  W.useWorkflows.getState().remove(`employee@${SHOP}`);
  return { waiting, approvedIn, sentBackPresent };
};

/** WF-18 Deleting a pathway needs approval. */
export const pathwayDelete = (sk: Sk) => {
  const { W, A, M, P, PD, Org, SHOP, as, mk } = sk;
  W.useWorkflows.getState().save(`pathwayDelete@${SHOP}`, mk("pathwayDelete", SHOP, [["Make", "sadmin"], ["Approve", "tm"]]));
  M.useMasters.getState().set("categories", (l: Sk[]) => [...l, { id: "E2EDEL", name: "E2E Delete Me", note: "", headcount: 0, color: "#999" }]);
  const dk = P.usePathways.getState().create({ scope: P.scopeFor(Org.shopById(SHOP), "E2EDEL"), items: [], journey: { ...P.blankJourney(), stages: [] } });
  as("sadmin");
  const gone = PD.deletePathway(dk);
  const drid = PD.usePathwayDelete.getState().asked[dk];
  const waiting = { gone: !!gone, asked: !!drid, stillThere: !!P.usePathways.getState().docs[dk] };
  as("tm");
  A.useApprovals.getState().approve(drid);
  return { waiting, deleted: !P.usePathways.getState().docs[dk] };
};

/** WF-19 Moving to the next stage needs approval (stage gate). */
export const stageGate = (sk: Sk) => {
  const { W, G, Pe, E, S, C, SHOP, ctx, as, mk } = sk;
  W.useWorkflows.getState().save(`stage@${SHOP}`, mk("stage", SHOP, [["Approve", "mgr"]]));
  const gq = () => E.gateQueue(Pe.usePeople.getState().people, S().batches, S().results, G.useGates.getState().passes, [SHOP]).filter((g: Sk) => g.pathwayKey === ctx.pk);
  const g1 = gq()[0];
  const gate = g1 ? { move: !!g1.move, people: g1.people.map((e: Sk) => e.id), decider: g1.decider } : null;
  if (g1) {
    as("mgr");
    G.useGates.getState().approve(g1.people.map((e: Sk) => e.id), g1.passId, g1.title);
  }
  const left = gq().length;
  W.useWorkflows.getState().remove(`stage@${SHOP}`);
  C.useSession.getState().setShop(SHOP);
  return { gate, left, person3: ctx.ids[2] };
};
