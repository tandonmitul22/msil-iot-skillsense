/*
 * Page-side steps for re-training and scoring rules, ported from tools/sim-retrain.mjs sections 0-7 and 9-12.
 * setup() must run first in the page: it adds the people and sk.makeTraining (a live training with 3 sub-topics,
 * each must reach 70%, overall pass 60%, a 6-question paper with 2 questions per sub-topic).
 * Sections 8 and 13-19 (refreshers, bulk upload, notices, expiry) are mapped to backend tests in docs/test-plan.md.
 */
import type { Sk } from "../support/store";

export type FailRule = { retrain: "failed" | "all"; retest: "failed" | "all"; tries: number; after: string; decideRole: string };
export const DEFAULT_RULE: FailRule = { retrain: "failed", retest: "failed", tries: 2, after: "decide", decideRole: "mgr" };

/** RT-00 Set-up: category SIMJ, four people, makeTraining, and the first training with its fail rule. */
export const setup = (sk: Sk, rule: FailRule) => {
  const { T, Pa, M, Pe, Ct, SHOP, as, approveAll, lastReq, checker } = sk;
  const c = checker();
  const CAT = "SIMJ", SUBS = ["Torque", "Clamp", "Safety"];
  sk.makeTraining = (name: string, onFail: FailRule) => {
    as("sadmin");
    const tid = T.useTrainings.getState().create(SHOP, { name, headId: "common", format: "Classroom", hours: 4, subtopics: SUBS.map((s) => ({ id: `s-${s}`, title: s, criterion: { type: "Score", score: 70 } })), rules: T.defaultRules("Classroom", { criterion: { type: "Score", score: 60 } }), categories: [CAT] });
    T.useTrainings.getState().setWorkflow(tid, (x: Sk) => T.withFlow(x, { conductRole: "ct", normal: [{ id: `n-${tid}`, roleId: "sup" }], secondTest: false, retest: [], onFail }));
    T.useTrainings.getState().submit([tid], "");
    approveAll(lastReq().id);
    as("ct");
    const key = Pa.trainingPaperKey(SHOP, T.trainingById(tid).code);
    const q = (text: string, sub: string) => ({ ...Ct.blankQuestion("single", "English", sub), text, options: ["A", "B", "C", "D"], correct: [1], marks: 2 });
    Pa.usePapers.getState().start(key);
    Pa.usePapers.getState().edit(key, (p: Sk) => ({ ...p, questions: SUBS.flatMap((s) => [q(`${s} question 1?`, s), q(`${s} question 2?`, s)]), settings: { ...p.settings, shuffle: false } }));
    Pa.usePapers.getState().submit([key], "");
    approveAll(lastReq().id);
    return { tid, live: !!T.useTrainings.getState().docs[tid]?.live, paperLive: !!Pa.usePapers.getState().docs[key]?.live };
  };
  sk.due = (tid: string) => sk.E.retrainDueOf(SHOP, sk.S().batches, sk.S().results).filter((d: Sk) => d.trainingId === tid);
  sk.res = (empId: string, tid: string) => sk.E.latestResult(sk.S().results, empId, tid);
  Object.assign(sk.ctx, { CAT, SUBS });
  M.useMasters.getState().set("categories", (l: Sk[]) => [...l, { id: CAT, name: "Sim Joiner", note: "Sim Joiner", headcount: 0, color: "#0e7490" }]);
  as("sadmin");
  [["SIM-01", "Asha Rao"], ["SIM-02", "Bhanu Pratap"], ["SIM-03", "Chetan Mehra"], ["SIM-04", "Divya Nair"]].forEach(([empId, name]) => Pe.usePeople.getState().add({ empId, name, shopId: SHOP, categoryId: CAT, shift: "A", source: "Manual" }));
  sk.ppl = Object.fromEntries(Pe.usePeople.getState().people.filter((p: Sk) => p.categoryId === CAT).map((p: Sk) => [p.name.split(" ")[0], p.id]));
  const t = sk.makeTraining("SIM Wheel Fitting", rule);
  sk.ctx.tA = t.tid;
  c.ok("RT-00a Training and paper are live", t.live && t.paperLive, t);
  const fr = T.failRuleOf(T.trainingById(t.tid));
  c.ok("RT-00b Workflow: re-train failed only, retest failed only, 2 rounds, then Manager decides", fr.retrain === "failed" && fr.retest === "failed" && fr.tries === 2 && fr.after === "decide", fr);
  return c.out();
};

/** RT-01..RT-03 First batch, round 1 and round 2 (the last): each person retests only their own failed sub-topics. */
export const rounds = (sk: Sk) => {
  const { E, T, S, SHOP, as, batch, answer, finish, count, checker, ppl, ctx } = sk;
  const { tA, CAT, SUBS } = ctx;
  const c = checker();
  const name = (id: string) => Object.keys(ppl).find((k) => ppl[k] === id);
  as("ct");
  const ids = [ppl.Asha, ppl.Bhanu, ppl.Chetan, ppl.Divya];
  const b0 = S().create({ shopId: SHOP, trainingId: tA, categoryIds: [CAT], employeeIds: ids, date: E.daysFrom(-6), shift: "A", venue: "Room 1", kind: "new" });
  S().update(b0, (x: Sk) => ({ ...x, delivered: [...SUBS] }));
  S().openTest(b0, "desk");
  answer(b0, ppl.Asha); answer(b0, ppl.Bhanu, ["Clamp"]); answer(b0, ppl.Chetan, ["Clamp", "Safety"]); answer(b0, ppl.Divya, ["Clamp"]);
  const sc: Sk = Object.fromEntries(Object.entries(ppl).map(([k, e]) => [k, E.scoreOf(batch(b0), e)]));
  c.ok("RT-01a Asha passes (100%)", sc.Asha.pass && sc.Asha.pct === 100, sc.Asha.pct);
  c.ok("RT-01b Bhanu: 67% total is above 60%, but Clamp is 0% so Not yet", sc.Bhanu.pct === 67 && sc.Bhanu.pass === false && sc.Bhanu.subFails.join() === "Clamp", { pct: sc.Bhanu.pct, subs: sc.Bhanu.subs });
  c.ok("RT-01c Chetan fails Clamp and Safety", sc.Chetan.pass === false && sc.Chetan.subFails.join() === "Clamp,Safety", sc.Chetan.subs);
  c.ok("RT-01d Divya fails Clamp", sc.Divya.pass === false && sc.Divya.subFails.join() === "Clamp", sc.Divya.subs);
  const waits = finish(b0);
  c.ok("RT-01e Results approved by the Supervisor", batch(b0).status === "Done" && waits.join() === "sup", waits);
  let d = sk.due(tA);
  let f: Sk = Object.fromEntries(d.map((x: Sk) => [name(x.empId), x.focus.join("+")]));
  c.ok("RT-01f Re-training due, round 1: Bhanu Clamp, Chetan Clamp+Safety, Divya Clamp (Asha not)", d.length === 3 && f.Bhanu === "Clamp" && f.Chetan === "Clamp+Safety" && f.Divya === "Clamp" && d.every((x: Sk) => x.round === 1 && !x.last), f);
  c.ok("RT-01g Bhanu's result is Not yet", !sk.res(ppl.Bhanu, tA).pass, sk.res(ppl.Bhanu, tA).subs);

  // Round 1
  as("ct");
  const b1 = E.formRetrain(SHOP, tA, d, E.daysFrom(-4));
  const r1 = batch(b1);
  c.ok("RT-02a Re-training batch teaches Clamp and Safety only, 3 people, no Asha", r1.focus.join() === "Clamp,Safety" && r1.employeeIds.length === 3 && !r1.employeeIds.includes(ppl.Asha), { focus: r1.focus });
  c.ok("RT-02b No pre-test, 1 day, round 1", !E.prePending(r1, T.trainingById(tA)) && r1.days === 1 && r1.retrainRound === 1, { days: r1.days, round: r1.retrainRound });
  c.ok("RT-02c Retest plan per person: Bhanu Clamp, Chetan Clamp+Safety", r1.retestOnly[ppl.Bhanu].join() === "Clamp" && r1.retestOnly[ppl.Chetan].join() === "Clamp,Safety", r1.retestOnly);
  S().update(b1, (x: Sk) => ({ ...x, delivered: ["Clamp", "Safety"] }));
  S().openTest(b1, "desk");
  const asked1 = { Bhanu: answer(b1, ppl.Bhanu), Chetan: answer(b1, ppl.Chetan, ["Safety"]), Divya: answer(b1, ppl.Divya, ["Clamp"]) };
  c.ok("RT-02d Bhanu's retest asks only Clamp (2 questions)", count(asked1.Bhanu) === "Clamp×2", count(asked1.Bhanu));
  c.ok("RT-02e Chetan's retest asks Clamp and Safety (4 questions), no Torque", count(asked1.Chetan) === "Clamp×2 Safety×2", count(asked1.Chetan));
  c.ok("RT-02f Divya's retest asks only Clamp", count(asked1.Divya) === "Clamp×2", count(asked1.Divya));
  finish(b1);
  const rb = sk.res(ppl.Bhanu, tA), rc = sk.res(ppl.Chetan, tA), rd = sk.res(ppl.Divya, tA);
  c.ok("RT-02g Bhanu passes Clamp: passed; Torque and Safety marks kept from the first test", rb.pass && rb.subs.Torque === 100 && rb.subs.Safety === 100 && rb.subs.Clamp === 100, rb.subs);
  c.ok("RT-02h Chetan passes Clamp, fails Safety again: Not yet", !rc.pass && rc.subs.Clamp === 100 && rc.subs.Safety === 0 && rc.subs.Torque === 100, rc.subs);
  c.ok("RT-02i Divya fails Clamp again: Not yet", !rd.pass && rd.subs.Clamp === 0, rd.subs);
  d = sk.due(tA);
  f = Object.fromEntries(d.map((x: Sk) => [name(x.empId), `${x.focus.join("+")} r${x.round}${x.last ? " last" : ""}`]));
  c.ok("RT-02j Round 2 due: Chetan Safety only, Divya Clamp (Bhanu done)", d.length === 2 && f.Chetan === "Safety r2" && f.Divya === "Clamp r2", f);

  // Round 2, the last one
  as("ct");
  const b2 = E.formRetrain(SHOP, tA, d, E.daysFrom(-2));
  const r2 = batch(b2);
  c.ok("RT-03a Round 2 batch: Safety (Chetan) and Clamp (Divya)", r2.retrainRound === 2 && r2.focus.slice().sort().join() === "Clamp,Safety", { round: r2.retrainRound });
  S().update(b2, (x: Sk) => ({ ...x, delivered: [...x.focus] }));
  S().openTest(b2, "desk");
  const asked2 = { Chetan: answer(b2, ppl.Chetan), Divya: answer(b2, ppl.Divya, ["Clamp"]) };
  c.ok("RT-03b Chetan is asked only Safety, Divya only Clamp", count(asked2.Chetan) === "Safety×2" && count(asked2.Divya) === "Clamp×2", asked2);
  finish(b2);
  const rc2 = sk.res(ppl.Chetan, tA);
  c.ok("RT-03c Chetan passes: Torque from test 1, Clamp from round 1, Safety from round 2", rc2.pass && rc2.subs.Torque === 100 && rc2.subs.Clamp === 100 && rc2.subs.Safety === 100, rc2.subs);
  d = sk.due(tA);
  c.ok("RT-03d Divya used both rounds: last step, the Manager decides", d.length === 1 && d[0].empId === ppl.Divya && d[0].last && d[0].decideRole === "mgr" && d[0].focus.join() === "Clamp", d[0]);
  const passed = Object.entries(ppl).filter(([, e]) => sk.res(e, tA)?.pass).map(([k]) => k);
  c.ok("RT-03e Passed now: Asha, Bhanu, Chetan; Divya waits for the Manager", passed.join() === "Asha,Bhanu,Chetan", passed);
  return c.out();
};

/** RT-04 The other fail-rule choices: what the re-training teaches and what the retest asks. */
export const otherRule = (sk: Sk, a: { label: string; rule: FailRule; focus: string; asked: string }) => {
  const { E, S, SHOP, as, batch, answer, finish, count, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining(`SIM ${a.label}`, a.rule);
  as("ct");
  const b0 = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: [ppl.Bhanu], date: E.daysFrom(-6), shift: "A", venue: "Room 1", kind: "new" });
  S().update(b0, (x: Sk) => ({ ...x, delivered: ["Torque", "Clamp", "Safety"] })); S().openTest(b0, "desk"); answer(b0, ppl.Bhanu, ["Clamp"]); finish(b0);
  as("ct");
  const bid = E.formRetrain(SHOP, t.tid, sk.due(t.tid), E.daysFrom(-4));
  const b = batch(bid);
  S().update(bid, (x: Sk) => ({ ...x, delivered: x.focus?.length ? [...x.focus] : ["Torque", "Clamp", "Safety"] })); S().openTest(bid, "desk");
  const asked = count(answer(bid, ppl.Bhanu));
  finish(bid);
  const r = sk.res(ppl.Bhanu, t.tid);
  const taught = (b.focus ?? []).join("+") || "whole training";
  c.ok(`RT-04 ${a.label}: re-training teaches ${a.focus}`, taught === a.focus, taught);
  c.ok(`RT-04 ${a.label}: retest asks ${a.asked}`, asked === a.asked, asked);
  c.ok(`RT-04 ${a.label}: Bhanu passes after the retest`, r.pass, r.subs);
  return c.out();
};

/** RT-05 A sub-topic with "No criteria" never fails by itself and is never re-trained alone. */
export const noCriteria = (sk: Sk, rule: FailRule) => {
  const { E, T, S, SHOP, as, answer, finish, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining("SIM No Criteria", rule);
  T.useTrainings.setState((s: Sk) => { const d = s.docs[t.tid]; return { docs: { ...s.docs, [t.tid]: { ...d, live: { ...d.live, subtopics: d.live.subtopics.map((x: Sk) => (x.title === "Safety" ? { ...x, criterion: { type: "None", score: 70 } } : x)) } } } }; });
  c.ok("RT-05a Safety set to No criteria", E.subMarkOf(T.trainingById(t.tid), "Safety") === 0 && T.subCritLabel(T.trainingById(t.tid).subtopics[2].criterion) === "No criteria");
  as("ct");
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: [ppl.Asha, ppl.Bhanu], date: E.daysFrom(-6), shift: "A", venue: "Room 1", kind: "new" });
  S().update(bid, (x: Sk) => ({ ...x, delivered: ["Torque", "Clamp", "Safety"] })); S().openTest(bid, "desk");
  answer(bid, ppl.Asha, ["Safety"]); answer(bid, ppl.Bhanu, ["Clamp", "Safety"]); finish(bid);
  const ra = sk.res(ppl.Asha, t.tid), rb = sk.res(ppl.Bhanu, t.tid);
  c.ok("RT-05b Asha: Safety 0% but no criteria, total 67% >= 60%: passed", ra.pass && ra.subs.Safety === 0 && ra.pct === 67, ra.subs);
  c.ok("RT-05c Bhanu: total 33% is below 60%: Not yet", !rb.pass && rb.pct === 33, rb.subs);
  const d = sk.due(t.tid);
  c.ok("RT-05d Bhanu re-trains Clamp only; Safety (no criteria) is not re-trained", d.length === 1 && d[0].empId === ppl.Bhanu && d[0].focus.join() === "Clamp", d.map((x: Sk) => x.focus));
  return c.out();
};

/** RT-06 Several tests in one batch: a missed test = 0, typed marks, Excel marks checked first, average decides. */
export const multiTest = (sk: Sk, rule: FailRule) => {
  const { E, S, Pe, T: TT, ScoreFiles: F, SHOP, as, batch, answer, count, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining("SIM Multi Test", rule);
  as("ct");
  const tests = [{ id: "m1", name: "Test 1", topics: ["Torque"], day: 1 }, { id: "m2", name: "Test 2", topics: ["Clamp", "Safety"], day: 2 }, { id: "m3", name: "Final test", topics: [], day: 3 }];
  const ids = [ppl.Asha, ppl.Bhanu, ppl.Chetan];
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: ids, date: E.daysFrom(-3), shift: "A", venue: "Room 1", kind: "new", days: 3, tests, finalBy: "average" });
  c.ok("RT-06a Batch planned with 3 tests, passed by the average", E.testsOf(batch(bid)).length === 3 && batch(bid).finalBy === "average");
  S().update(bid, (x: Sk) => ({ ...x, delivered: ["Torque"] })); S().openTest(bid, "desk");
  const a1 = count(answer(bid, ppl.Asha)); answer(bid, ppl.Bhanu, ["Torque"]);
  c.ok("RT-06b Test 1 asks only Torque", a1 === "Torque×2", a1);
  S().closeTest(bid); S().saveTest(bid);
  const t1 = batch(bid).taken[0];
  c.ok("RT-06c Test 1 saved: Chetan absent = 0, back to teaching", batch(bid).status === "Training" && t1.scores[ppl.Chetan].absent && t1.scores[ppl.Chetan].pct === 0 && t1.scores[ppl.Asha].pct === 100 && t1.scores[ppl.Bhanu].pct === 0, { chetan: t1.scores[ppl.Chetan] });
  S().update(bid, (x: Sk) => ({ ...x, delivered: ["Torque", "Clamp", "Safety"] })); S().openTest(bid, "desk");
  const a2 = count(answer(bid, ppl.Asha)); answer(bid, ppl.Bhanu); answer(bid, ppl.Chetan);
  c.ok("RT-06d Test 2 asks only Clamp and Safety", a2 === "Clamp×2 Safety×2", a2);
  S().closeTest(bid);
  S().setManual(bid, ppl.Bhanu, 50);
  c.ok("RT-06e Evaluator changes Bhanu's automatic 100% to 50% (marked changed)", E.scoreOf(batch(bid), ppl.Bhanu).pct === 50 && batch(bid).edited.includes(ppl.Bhanu), E.scoreOf(batch(bid), ppl.Bhanu).pct);
  S().saveTest(bid);
  S().openTest(bid, "paper");
  c.ok("RT-06f Final test on paper opens straight for marking", batch(bid).status === "Scoring" && batch(bid).share === "paper", batch(bid).status);
  const people = Pe.usePeople.getState().people;
  const emp = (id: string) => people.find((p: Sk) => p.id === id).empId;
  const T0 = TT.trainingById(t.tid);
  const outsider = people.find((p: Sk) => !ids.includes(p.id) && p.shopId === SHOP).empId;
  const bad = F.checkFile([["Employee ID", "Employee name", "Score (%)"], ["# EMP-0000", "example", "80"], [emp(ppl.Asha), "Asha", "90"], [emp(ppl.Asha), "Asha", "91"], ["EMP-9999", "Nobody", "50"], [emp(ppl.Bhanu), "Bhanu", "abc"], [outsider, "Other", "70"], [emp(ppl.Chetan), "Chetan", "120"]], batch(bid), T0, people);
  c.ok("RT-06g Excel check finds: same ID twice, unknown ID, not in batch, 'abc', 120", bad.errors.length === 5 && bad.errors.some((x: string) => /twice/.test(x)) && bad.errors.some((x: string) => /not an employee/.test(x)) && bad.errors.some((x: string) => /not in this batch/.test(x)) && bad.errors.filter((x: string) => /Score \(%\) \(\S+\): ("abc" is not a number|"120" must be from 0 to 100)/.test(x)).length === 2, bad.errors);
  const cols = F.checkFile([["Employee ID", "Name", "Torque (%)", "Pressure (%)"], [emp(ppl.Asha), "Asha", "80", "70"]], batch(bid), T0, people);
  c.ok("RT-06h Excel check finds an unknown sub-topic column and missing ones", cols.errors.some((x: string) => /not a sub-topic/.test(x)) && cols.errors.some((x: string) => /missing/.test(x)), cols.errors);
  const good = F.checkFile([["Employee ID", "Employee name", "Score (%)"], ["# EMP-0000", "example", "80"], [emp(ppl.Asha), "Asha", "90"], [emp(ppl.Bhanu), "Bhanu", "70"], [emp(ppl.Chetan), "Chetan", "80"]], batch(bid), T0, people);
  c.ok("RT-06i A correct file passes (the # example row is skipped)", !good.errors.length && good.rows.length === 3, good.rows.map((r: Sk) => `${r.empId} ${r.vals[0]}`));
  good.rows.forEach((r: Sk) => S().setManual(bid, r.id, r.vals[0]));
  S().sendForApproval(bid);
  as("sup"); if (batch(bid).status === "Approval") S().approve(bid);
  const fs = (e: string) => E.finalScoreOf(batch(bid), e);
  const fa = fs(ppl.Asha), fb = fs(ppl.Bhanu), fc = fs(ppl.Chetan);
  c.ok("RT-06j All 3 tests saved, results final", batch(bid).taken.length === 3 && batch(bid).status === "Done", batch(bid).status);
  c.ok("RT-06k Asha: (100 + 100 + 90) / 3 = 97%: passed", fa.pct === 97 && fa.pass, fa);
  c.ok("RT-06l Bhanu: (0 + 50 + 70) / 3 = 40%: Not yet", fb.pct === 40 && fb.pass === false, fb.pct);
  c.ok("RT-06m Chetan: missed Test 1 = 0, so Torque is (0 + 80) / 2 = 40%: Not yet on Torque", fc.pct === 60 && fc.subs.Torque === 40 && fc.pass === false && fc.subFails.includes("Torque"), fc.subs);
  const att = E.attendanceOf(batch(bid));
  c.ok("RT-06n Attendance: Chetan absent in Test 1, present in the others", att.length === 3 && !att[0].present(ppl.Chetan) && att[1].present(ppl.Chetan) && att[0].present(ppl.Asha), att.map((x: Sk) => x.name));
  c.ok("RT-06o Results on the profiles: Asha passed, Chetan not yet", sk.res(ppl.Asha, t.tid)?.pass && sk.res(ppl.Chetan, t.tid)?.pass === false);
  return c.out();
};

/** RT-07 Schedule on a calendar: days weeks apart, one sub-topic over several days, adding a day before a held test. */
export const calendar = (sk: Sk, rule: FailRule) => {
  const { E, S, T, DayPlan: D, SHOP, as, batch, checker, ppl, ctx } = sk;
  const { CAT, SUBS } = ctx;
  const c = checker();
  const t = sk.makeTraining("SIM Calendar", rule);
  const T0 = T.trainingById(t.tid);
  const def = D.scheduleFor(T0);
  c.ok("RT-07a New batch: 1 day (the minimum), every sub-topic on the start date", D.schedDays(def).length === 1 && SUBS.every((s: string) => def.plan[s].join() === "0") && !D.scheduleProblem(SUBS, 1, def), def.plan);
  const sched = { plan: { Torque: [0, 14], Clamp: [14], Safety: [30] }, tests: [{ id: "c1", name: "Test 1", topics: ["Torque"], day: 1 }, { id: "c2", name: "Final test", topics: [], day: 1 }], at: { c1: 14, c2: 30 }, finalBy: "average" };
  const out = D.scheduleToBatch(sched);
  c.ok("RT-07b Saved as 3 days (start, +14, +30); Torque on days 1 and 2; tests on days 2 and 3", out.days === 3 && out.offsets.join() === "0,14,30" && out.plan.Torque.join() === "1,2" && out.plan.Clamp.join() === "2" && out.plan.Safety.join() === "3" && out.tests.map((x: Sk) => x.day).join() === "2,3", out);
  as("ct");
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [CAT], employeeIds: [ppl.Asha, ppl.Bhanu], date: "2027-01-04", shift: "A", venue: "Room 1", kind: "new", days: out.days, plan: out.plan, offsets: out.offsets, tests: out.tests, finalBy: out.finalBy });
  const b = batch(bid);
  c.ok("RT-07c Day dates: 4 Jan, 18 Jan, 3 Feb", E.batchDay(b, 1) === "2027-01-04" && E.batchDay(b, 2) === "2027-01-18" && E.batchDay(b, 3) === "2027-02-03", [1, 2, 3].map((x) => E.batchDay(b, x)));
  c.ok("RT-07d No class in the gap (10 Jan); 18 Jan is day 2; the batch ends 3 Feb", !E.runsOn(b, "2027-01-10") && E.dayOfBatch(b, "2027-01-18") === 2 && E.endDay(b) === "2027-02-03");
  c.ok("RT-07e Torque is taught on days 1 and 2", E.topicDays(b, "Torque").join() === "1,2" && E.topicDays(b, "Safety").join() === "3", E.topicDays(b, "Torque"));
  const back = D.scheduleOf(b, SUBS);
  c.ok("RT-07f Opening the schedule again shows the same dates", JSON.stringify(back.plan) === JSON.stringify(sched.plan) && back.at.c1 === 14 && back.at.c2 === 30, back);
  const p1 = D.scheduleProblem(SUBS, 1, { ...sched, plan: { ...sched.plan, Clamp: [] } });
  const p2 = D.scheduleProblem(SUBS, 4, sched);
  c.ok("RT-07g Cannot save: a sub-topic with no day, or fewer days than the minimum", /Clamp/.test(p1 ?? "") && /at least 4 days/.test(p2 ?? ""), [p1, p2]);
  S().update(bid, (x: Sk) => ({ ...x, taken: [{ testId: "c1", name: "Test 1", topics: ["Torque"], at: new Date().toISOString(), mode: "desk", scores: {} }] }));
  const edit = D.scheduleOf(batch(bid), SUBS);
  const moved = D.scheduleToBatch({ ...edit, plan: { ...edit.plan, Clamp: [7] } });
  S().setPlan(bid, moved.days, moved.plan, moved.offsets); S().setTests(bid, moved.tests, moved.finalBy);
  const b2 = batch(bid);
  const held = E.testsOf(b2).find((x: Sk) => x.id === "c1");
  c.ok("RT-07h A day added before a held test: the test keeps 18 Jan (now day 3)", b2.days === 4 && held.day === 3 && E.batchDay(b2, held.day) === "2027-01-18" && E.batchDay(b2, 2) === "2027-01-11", { days: b2.days, held: held.day });
  const old = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [CAT], employeeIds: [ppl.Chetan], date: "2027-01-04", shift: "A", venue: "Room 1", kind: "new", days: 2, plan: { Torque: 1, Clamp: 2, Safety: 2 } });
  c.ok("RT-07i Older batch: day 2 is the next day, Clamp on day 2", E.batchDay(batch(old), 2) === "2027-01-05" && E.topicDays(batch(old), "Clamp").join() === "2", E.batchDay(batch(old), 2));
  return c.out();
};

/** RT-09 Answer sheet: change an app-scored answer, undo, mark absent by hand, no 2nd test in the same batch. */
export const answerSheet = (sk: Sk, rule: FailRule) => {
  const { E, S, SHOP, as, batch, answer, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining("SIM Answer Sheet", rule);
  as("ct");
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: [ppl.Asha, ppl.Bhanu], date: E.today(), shift: "A", venue: "Room 1", kind: "new" });
  S().update(bid, (x: Sk) => ({ ...x, delivered: ctx.SUBS })); S().openTest(bid, "desk");
  answer(bid, ppl.Asha); answer(bid, ppl.Bhanu);
  S().closeTest(bid);
  const qs = E.sheetQuestions(batch(bid), ppl.Asha);
  c.ok("RT-09a Asha's answer sheet: 6 questions, 100% scored by the app", qs.length === 6 && E.scoreOf(batch(bid), ppl.Asha).pct === 100, qs.length);
  S().changeMarks(bid, ppl.Asha, qs[0].id, 0);
  const a = batch(bid).attempts[ppl.Asha].answers[qs[0].id];
  c.ok("RT-09b Evaluator changes one right answer to 0 marks: 83%, marked changed, the app's own marks kept", E.scoreOf(batch(bid), ppl.Asha).pct === 83 && a.override && E.autoMarks(qs[0], a) === qs[0].marks && batch(bid).edited.includes(ppl.Asha), E.scoreOf(batch(bid), ppl.Asha).pct);
  S().changeMarks(bid, ppl.Asha, qs[0].id, undefined);
  c.ok("RT-09c Undo: back to the app's marks (100%)", E.scoreOf(batch(bid), ppl.Asha).pct === 100 && !batch(bid).edited.includes(ppl.Asha));
  S().setManual(bid, ppl.Bhanu, -1);
  c.ok("RT-09d Took the test but marked absent by hand: no score (counts 0)", E.scoreOf(batch(bid), ppl.Bhanu) === null);
  S().setManual(bid, ppl.Bhanu, undefined);
  c.ok("RT-09e Not absent again: his answers count; no 2nd test in the same batch", E.scoreOf(batch(bid), ppl.Bhanu)?.pct === 100 && !E.secondTestAllowed(batch(bid)));
  return c.out();
};

/** RT-10 Pre-test on printed paper: answer key order, scores from Excel, counts in attendance, only the post-test decides. */
export const prePaper = (sk: Sk, rule: FailRule) => {
  const { E, S, T, Pe, PrintPaper: P, ScoreFiles: F, SHOP, as, batch, answer, finish, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining("SIM Pre Paper", rule);
  T.useTrainings.setState((s: Sk) => ({ docs: { ...s.docs, [t.tid]: { ...s.docs[t.tid], live: { ...s.docs[t.tid].live, rules: { ...s.docs[t.tid].live.rules, testPlan: "prepost" } } } } }));
  as("ct");
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: [ppl.Asha, ppl.Bhanu, ppl.Chetan], date: E.today(), shift: "A", venue: "Room 1", kind: "new" });
  S().openTest(bid, "paper");
  const pq = P.paperQuestions(batch(bid), true);
  c.ok("RT-10a Pre-test on printed paper: open for marking, 6 objective questions", batch(bid).status === "Pre-test open" && batch(bid).share === "paper" && pq.length === 6 && pq.every((q: Sk) => q.type !== "subjective"), { status: batch(bid).status, n: pq.length });
  c.ok("RT-10b The answer key has the same questions in the same order as the printed paper", P.paperQuestions(batch(bid), true).map((q: Sk) => q.id).join() === pq.map((q: Sk) => q.id).join());
  const people = Pe.usePeople.getState().people;
  const emp = (id: string) => people.find((p: Sk) => p.id === id).empId;
  const file = F.checkFile([["Employee ID", "Employee name", "Score (%)"], [emp(ppl.Asha), "Asha", "60"], [emp(ppl.Bhanu), "Bhanu", "30"], [emp(ppl.Chetan), "Chetan", ""]], batch(bid), T.trainingById(t.tid), people, true);
  c.ok("RT-10c Pre-test Excel: one score column, 3 rows, no errors", !file.errors.length && file.rows.length === 3 && !file.topics.length, file.errors);
  file.rows.forEach((r: Sk) => S().setManualPre(bid, r.id, r.absent ? -1 : r.vals[0]));
  c.ok("RT-10d Pre-test scores: Asha 60%, Bhanu 30%, Chetan absent", E.scoreOf(batch(bid), ppl.Asha, true)?.pct === 60 && E.scoreOf(batch(bid), ppl.Chetan, true) === null && E.preCount(batch(bid)) === 2, E.preCount(batch(bid)));
  S().endPre(bid);
  const ap = E.attendanceOf(batch(bid));
  c.ok("RT-10e Attendance counts the pre-test: first column, Chetan absent", ap.length === 1 && ap[0].name === "Pre-test" && ap[0].present(ppl.Asha) && ap[0].present(ppl.Bhanu) && !ap[0].present(ppl.Chetan), ap.map((x: Sk) => x.name));
  S().update(bid, (x: Sk) => ({ ...x, delivered: ctx.SUBS })); S().openTest(bid, "desk");
  answer(bid, ppl.Asha); answer(bid, ppl.Bhanu); answer(bid, ppl.Chetan, ctx.SUBS);
  finish(bid);
  const r = (e: string) => E.finalScoreOf(batch(bid), e);
  c.ok("RT-10f Only the post-test decides: Bhanu passes with a 30% pre-test; the pre-test is still shown", batch(bid).status === "Done" && r(ppl.Asha).pct === 100 && r(ppl.Asha).pass && r(ppl.Bhanu).pass && r(ppl.Chetan).pass === false && E.scoreOf(batch(bid), ppl.Bhanu, true).pct === 30);
  return c.out();
};

/** RT-11 No test of a sub-topic that is not taught yet (desk and paper). */
export const teachFirst = (sk: Sk, rule: FailRule) => {
  const { E, S, T, SHOP, as, batch, checker, ppl, ctx } = sk;
  const c = checker();
  const t = sk.makeTraining("SIM Teach First", rule);
  as("ct");
  const tests = [{ id: "u1", name: "Test 1", topics: ["Torque"], day: 1 }, { id: "u2", name: "Final test", topics: [], day: 2 }];
  const bid = S().create({ shopId: SHOP, trainingId: t.tid, categoryIds: [ctx.CAT], employeeIds: [ppl.Asha], date: E.today(), shift: "A", venue: "Room 1", kind: "new", days: 2, tests, finalBy: "average" });
  const T0 = T.trainingById(t.tid);
  S().openTest(bid, "desk");
  c.ok("RT-11a Test 1 (Torque) cannot open before Torque is taught", batch(bid).status === "Planned" && E.untaughtFor(batch(bid), T0).join() === "Torque", E.untaughtFor(batch(bid), T0));
  S().update(bid, (x: Sk) => ({ ...x, delivered: ["Torque"] })); S().openTest(bid, "desk");
  c.ok("RT-11b Torque taught: Test 1 opens", batch(bid).status === "Test open", batch(bid).status);
  S().closeTest(bid); S().saveTest(bid);
  S().openTest(bid, "paper");
  c.ok("RT-11c The final test waits for Clamp and Safety, also on paper", batch(bid).status === "Training" && E.untaughtFor(batch(bid), T0).join() === "Clamp,Safety", E.untaughtFor(batch(bid), T0));
  S().update(bid, (x: Sk) => ({ ...x, delivered: ctx.SUBS })); S().openTest(bid, "paper");
  c.ok("RT-11d Everything taught: the final test opens", batch(bid).status === "Scoring", batch(bid).status);
  return c.out();
};

/** RT-12 Moving tests in the schedule: never before the sub-topics they cover are taught. */
export const scheduleMoves = (sk: Sk) => {
  const { DayPlan: D, checker, ctx } = sk;
  const SUBS = ctx.SUBS;
  const c = checker();
  const plan = { Torque: [0, 14], Clamp: [14], Safety: [30] };
  const t1 = { id: "m1", name: "Test 1", topics: ["Torque"], day: 1 }, fin = { id: "m2", name: "Final test", topics: [], day: 1 };
  c.ok("RT-12a Earliest date: Test 1 (Torque, taught in 2 parts) day +14; the final test day +30", D.earliestFor({ plan }, t1, SUBS) === 14 && D.earliestFor({ plan }, fin, SUBS) === 30, [D.earliestFor({ plan }, t1, SUBS), D.earliestFor({ plan }, fin, SUBS)]);
  const s = (a1: number, a2: number) => ({ plan, tests: [t1, fin], at: { m1: a1, m2: a2 }, finalBy: "average" });
  const p1 = D.scheduleProblem(SUBS, 1, s(7, 30), [], "2027-01-04");
  c.ok("RT-12b Test 1 moved to +7 (before Torque part 2): cannot save, says move it to 18 Jan or later", /Test 1 is before Torque is taught\. Move it to 18 Jan or later/.test(p1 ?? ""), p1);
  c.ok("RT-12c Final test before Safety: cannot save; on the last day: fine", /Final test is before Safety/.test(D.scheduleProblem(SUBS, 1, s(14, 20), [], "2027-01-04") ?? "") && D.scheduleProblem(SUBS, 1, s(14, 30), [], "2027-01-04") === null);
  c.ok("RT-12d A test already held keeps its date (not checked again)", D.scheduleProblem(SUBS, 1, s(7, 30), ["m1"], "2027-01-04") === null);
  return c.out();
};
