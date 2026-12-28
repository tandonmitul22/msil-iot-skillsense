/*
 * Page-side port of tools/sim-assessments.mjs: assessment scoring maths (src/lib/assessmentMath.ts) with the
 * app's own meetsMark and PASS_MIN from src/store/trainings.ts. Pure logic; runs in the page so it uses the
 * exact module the app ships. Wave 2 (W2-4) re-implements this server-side; tests/api and backend unit tests
 * must reach the same numbers (see docs/test-plan.md, AS-*).
 */
import type { Sk } from "../support/store";

export const assessmentMath = (sk: Sk) => {
  const { AM: M, T, U, checker } = sk;
  const c = checker();
  const eq = (name: string, got: unknown, want: unknown) => c.ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const meets = T.meetsMark;
  const subs = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, title: `S${i}` }));
  const def = (over: Sk = {}) => ({
    subtopics: subs, mode: "marks", count: 12, overallPass: 65, basis: "each",
    groups: [{ id: "A", name: "A", weight: 55, pass: 50, subIds: subs.slice(0, 7).map((s) => s.id) }, { id: "B", name: "B", weight: 45, pass: 70, subIds: subs.slice(7).map((s) => s.id) }], ...over,
  });
  const sit = (a: number, b: number) => Object.fromEntries(subs.map((s, i) => [s.id, i < 7 ? a : b]));

  // Set-up checks
  eq("AS-01 valid set-up has no issues", M.issuesOf("Monthly", def()), []);
  eq("AS-02 weights must add to 100", M.issuesOf("x", def({ groups: [{ ...def().groups[0], weight: 50 }, def().groups[1]] })).includes("Weights must add up to 100"), true);
  eq("AS-03 a sub-topic in no group is blocked", M.issuesOf("x", def({ groups: [{ ...def().groups[0], subIds: ["s0"] }, def().groups[1]] })).includes("A sub-topic is in no group"), true);
  eq("AS-04 a sub-topic in two groups is blocked", M.issuesOf("x", def({ groups: [def().groups[0], { ...def().groups[1], subIds: [...def().groups[1].subIds, "s0"] }] })).includes("A sub-topic is in two groups"), true);
  eq("AS-05 weight 0 is blocked", M.issuesOf("x", def({ groups: [{ ...def().groups[0], weight: 0 }, { ...def().groups[1], weight: 100 }] })).includes("Every group needs a weight above 0"), true);
  eq("AS-06 pass 0 is allowed", M.issuesOf("x", def({ overallPass: 0, groups: def().groups.map((g: Sk) => ({ ...g, pass: 0 })) })), []);

  // One test: weighted groups, each group has its own mark
  const strong = M.scoreSubs(def(), sit(82, 90), meets);
  eq("AS-07 strong: 85.6% and pass", [strong.pct, strong.ok], [85.6, true]);
  const aLow = M.scoreSubs(def(), sit(45, 100), meets);
  eq("AS-08 A 45 / B 100: 69.75% passes overall but group A fails, so the test fails", [aLow.pct, aLow.overallOk, aLow.ok, aLow.failed], [69.75, true, false, ["A"]]);
  const bLow = M.scoreSubs(def(), sit(90, 65), meets);
  eq("AS-09 A 90 / B 65: B below 70 fails the test", [bLow.pct, bLow.ok, bLow.failed], [78.75, false, ["B"]]);
  eq("AS-10 A 50 exactly meets its mark", M.scoreSubs(def(), sit(50, 90), meets).groups[0].ok, true);
  eq("AS-11 every group fine but overall low fails", M.scoreSubs(def({ overallPass: 90 }), sit(82, 90), meets).ok, false);
  eq("AS-12 max with A under 50 and B 100 is below 72.5", M.scoreSubs(def(), sit(49.99, 100), meets).pct < 72.5, true);

  // Many tests: pass basis each / overall / both
  const twelve = (f: (i: number) => Sk) => Array.from({ length: 12 }, (_, i) => f(i));
  const mostlyGood = twelve((i) => (i === 5 ? sit(45, 100) : sit(80, 85)));
  eq("AS-13 each: one failed test fails it", M.finalOf(def({ basis: "each" }), mostlyGood, meets).verdict, "fail");
  eq("AS-14 overall: the same person passes on the average", M.finalOf(def({ basis: "overall" }), mostlyGood, meets).verdict, "pass");
  eq("AS-15 both: fails because one test failed", M.finalOf(def({ basis: "both" }), mostlyGood, meets).verdict, "fail");
  eq("AS-16 each: every test below the overall mark fails", M.finalOf(def({ basis: "each" }), twelve(() => sit(52, 72)), meets).verdict, "fail");
  for (const basis of ["each", "overall", "both"]) eq(`AS-17 all good passes (${basis})`, M.finalOf(def({ basis }), twelve(() => sit(80, 85)), meets).verdict, "pass");
  eq("AS-18 running until the last test", M.finalOf(def({ basis: "overall" }), twelve(() => sit(80, 85)).slice(0, 5), meets).verdict, "running");
  eq("AS-19 each: an early failed test decides it", M.finalOf(def({ basis: "each" }), [sit(45, 100)], meets).verdict, "fail");
  eq("AS-20 overall: an early bad test does not decide it", M.finalOf(def({ basis: "overall" }), [sit(45, 100)], meets).verdict, "running");
  eq("AS-21 group rule also on the average (A averages 45)", M.finalOf(def({ basis: "overall" }), twelve(() => sit(45, 100)), meets).verdict, "fail");
  eq("AS-22 average of 12 is the mean", M.finalOf(def({ basis: "overall" }), [...twelve(() => sit(80, 80)).slice(0, 11), sit(40, 40)], meets).avg, 76.67);

  // Absent
  const missed = [...twelve(() => sit(80, 85)).slice(0, 11), null];
  eq("AS-23 each: a missed test is not a pass", M.finalOf(def({ basis: "each" }), missed, meets).verdict, "fail");
  eq("AS-24 overall: a missed test counts 0 but may still pass", M.finalOf(def({ basis: "overall", overallPass: 60 }), missed, meets).verdict, "pass");
  eq("AS-25 never sat: fails", M.finalOf(def({ basis: "overall" }), twelve(() => null), meets).verdict, "fail");
  eq("AS-26 never sat: fails even with 0% marks", M.finalOf(def({ basis: "both", overallPass: 0, groups: def().groups.map((g: Sk) => ({ ...g, pass: 0 })) }), twelve(() => null), meets).verdict, "fail");

  // 0% pass
  const zero = def({ overallPass: 0, groups: def().groups.map((g: Sk) => ({ ...g, pass: 0 })), basis: "both" });
  eq("AS-27 0% pass: sat with 0 marks passes", M.finalOf(zero, twelve(() => sit(0, 0)), meets).verdict, "pass");
  eq("AS-28 0% pass: one sat, rest missed: fails", M.finalOf(zero, [sit(0, 0), ...twelve(() => null).slice(1)], meets).verdict, "fail");
  eq("AS-29 0% pass: single test, sat", M.finalOf(def({ ...zero, count: 1 }), [sit(0, 0)], meets).verdict, "pass");
  eq("AS-30 0% pass: single test, absent", M.finalOf(def({ ...zero, count: 1 }), [null], meets).verdict, "fail");
  eq("AS-31 PASS_MIN is 0", T.PASS_MIN, 0);

  // OK/NG sheet with marks
  const okDef = def({ mode: "okng", count: 1, overallPass: 60, subtopics: subs.map((s, i) => ({ ...s, marks: i < 7 ? 2 : 1 })) });
  const qs = [{ id: "q1", subId: "s0", marks: 5 }, { id: "q2", subId: "s0", marks: 5 }, ...subs.slice(1).map((s, i) => ({ id: `r${i}`, subId: s.id, marks: 4 }))];
  const answers: Record<string, string> = Object.fromEntries(qs.map((q) => [q.id, "OK"]));
  answers.q2 = "NG";
  let okSubs = M.okngSubs(qs, answers);
  eq("AS-32 OK/NG marks: one NG of two equal questions = 50%", okSubs.s0, 50);
  eq("AS-33 OK/NG marks: all OK sub-topic is 100", okSubs.s1, 100);
  eq("AS-34 OK/NG with an NG still passes when the pass is below 100", M.finalOf(okDef, [okSubs], meets).verdict, "pass");
  eq("AS-35 OK/NG: group A weighted by sub-topic marks", M.scoreSubs(okDef, okSubs, meets).groups[0].pct, 92.86);
  answers.r0 = answers.r1 = answers.r2 = "NG";
  okSubs = M.okngSubs(qs, answers);
  eq("AS-36 OK/NG: A = 50 exactly still passes group A", M.scoreSubs(okDef, okSubs, meets).groups[0].pct, 50);
  answers.r3 = "NG";
  eq("AS-37 OK/NG: one more NG drops A below 50, the test fails though overall is above 60", (() => { const s = M.scoreSubs(okDef, M.okngSubs(qs, answers), meets); return [s.overallOk, s.ok]; })(), [true, false]);
  eq("AS-38 OK/NG: unanswered counts as NG", M.okngSubs([{ id: "a", subId: "s0", marks: 2 }], {}).s0, 0);
  eq("AS-39 OK/NG: weighting by marks (2:1 inside a group)", M.scoreSubs({ subtopics: [{ id: "x", title: "x", marks: 2 }, { id: "y", title: "y", marks: 1 }], mode: "okng", count: 1, overallPass: 0, basis: "each", groups: [{ id: "G", name: "G", weight: 100, pass: 0, subIds: ["x", "y"] }] }, { x: 100, y: 0 }, meets).pct, 66.67);

  // Test dates
  eq("AS-40 monthly dates", M.testDates("2026-01-05", "Monthly", 3), ["2026-01-05", "2026-02-05", "2026-03-05"]);
  eq("AS-41 31 Jan + 1 month = 28 Feb", M.testDates("2026-01-31", "Monthly", 2), ["2026-01-31", "2026-02-28"]);
  eq("AS-42 quarterly", M.testDates("2026-01-15", "Quarterly", 3), ["2026-01-15", "2026-04-15", "2026-07-15"]);
  eq("AS-43 one time = one date", M.testDates("2026-01-15", "One time", 1), ["2026-01-15"]);

  // OK/NG fixed sheet from paper questions
  const sd = [{ id: "x", title: "Torque" }, { id: "y", title: "Fitment" }, { id: "z", title: "Safety" }];
  const paperQs = [
    { id: "p1", text: "Bolt marked", subtopic: "Torque", marks: 3 }, { id: "p2", text: "Torque value", subtopic: "Torque", marks: 1 },
    { id: "p3", text: "Gap even", subtopic: "Fitment", marks: 2 }, { id: "p4", text: "", subtopic: "Fitment", marks: 2 },
    { id: "p5", text: "Old point", subtopic: "Removed", marks: 2 }, { id: "p6", text: "Zero marks", subtopic: "Safety", marks: 0 },
  ];
  const pts = M.sheetPoints(paperQs, sd);
  eq("AS-44 sheet: empty, zero-mark and unknown sub-topic points are left out", pts.map((p: Sk) => p.id), ["p1", "p2", "p3"]);
  eq("AS-45 sheet: a point goes under its sub-topic", pts.map((p: Sk) => p.subId), ["x", "x", "y"]);
  const sdef = { subtopics: [{ id: "x", title: "Torque", marks: 4 }, { id: "y", title: "Fitment", marks: 2 }], mode: "okng", count: 1, overallPass: 70, basis: "each", groups: [{ id: "G", name: "G", weight: 100, pass: 60, subIds: ["x", "y"] }] };
  const got = M.okngSubs(pts, { p1: "OK", p2: "NG", p3: "OK" });
  eq("AS-46 sheet: marks per point give sub-topic % (3 of 4 = 75, 2 of 2 = 100)", got, { x: 75, y: 100 });
  eq("AS-47 sheet: weighted 4:2 = 83.33 and passes 70", (() => { const s = M.scoreSubs(sdef, got, meets); return [s.pct, s.ok]; })(), [83.33, true]);
  eq("AS-48 sheet: fails when the heavy point is NG", (() => { const s = M.scoreSubs(sdef, M.okngSubs(pts, { p1: "NG", p2: "OK", p3: "OK" }), meets); return [s.pct, s.ok]; })(), [50, false]);

  // A test held in the app
  const rows = [{ subtopic: "Torque", got: 2, total: 2 }, { subtopic: "Torque", got: 0, total: 2 }, { subtopic: "Fitment", got: 5, total: 5 }, { subtopic: "Other", got: 9, total: 9 }];
  eq("AS-49 sitting: marks per sub-topic (50, 100, none asked = 0)", M.subsFromMarks(sd, rows), { x: 50, y: 100, z: 0 });
  eq("AS-50 absent counts 0: a missed test pulls the average down", M.finalOf(def({ basis: "overall", count: 2 }), [sit(80, 80), null], meets, 2).avg, 40);
  eq("AS-51 absent never passes a test of its own", M.finalOf(def({ basis: "each", count: 1 }), [null], meets, 1).verdict, "fail");
  const t0 = "2026-12-28T10:00:00.000Z";
  const at = (sec: number) => new Date(new Date(t0).getTime() + sec * 1000).getTime();
  eq("AS-52 time limit: 30 min, 10 s in, 1790 s left", U.secondsLeft(t0, 30, at(10)), 1790);
  eq("AS-53 time limit: time up gives 0, never negative", U.secondsLeft(t0, 30, at(4000)), 0);
  eq("AS-54 time limit: no limit or no start gives null", [U.secondsLeft(t0, undefined, at(5)), U.secondsLeft(undefined, 30, at(5))], [null, null]);
  return c.out();
};
