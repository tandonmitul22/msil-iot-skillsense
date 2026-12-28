/*
 * E2E-MP: the main path. setup -> training -> pathway -> paper -> batch -> pre-test -> attendance -> score,
 * then re-training, stage order and pathway completion. Port of tools/e2e-flow.mjs steps 1-11.
 * One test, one browser page: each step builds on the last, as a trainer would. Test ids match docs/test-plan.md.
 */
import { test, expect } from "../support/fixtures";
import { inApp } from "../support/store";
import { EvaluatorPage } from "../support/pages/screens";
import * as MP from "../flows/mainPath";

test.describe("@store main path", () => {
  test("E2E-MP setup to score for one new-joiner pathway", async ({ appPage: page }) => {
    await test.step("MP-01 Pathway and Topics workflows are attached in PA-AS1", async () => {
      const wf = await inApp(page, MP.workflowsAttached);
      expect(wf.pathway.length).toBeGreaterThan(0);
      expect(wf.configuration.length).toBeGreaterThan(0);
    });

    await test.step("MP-02 A new employee category gets a new pathway", async () => {
      expect((await inApp(page, MP.createPathway)).created).toBe(true);
    });

    await test.step("MP-03 Three trainings are sent with no reason, signed, and go live", async () => {
      const r = await inApp(page, MP.createTrainings);
      expect(r.practicalMethod, "a hands-on training defaults to OK/NG").toBe("OkNg");
      expect(r.sent.status).toBe("pending");
      expect(r.sent.steps.length).toBeGreaterThan(0);
      expect(r.approved).toEqual({ status: "approved", live: true });
    });

    await test.step("MP-03b Changed and changed back: no draft is left to send", async () => {
      const r = await inApp(page, MP.revertDraft);
      expect(r.hadDraft).toBe(true);
      expect(r.draftAfter).toBeNull();
    });

    await test.step("MP-03c/d 0 h training counts as 1 day; a refresher is made and sent with its training", async () => {
      const r = await inApp(page, MP.zeroHoursAndRefresher);
      expect(r.zero).toEqual({ hours: 0, days: 1, passScore: 0 });
      expect(r.refresher).toEqual({ parts: 2, status: "approved", hasLiveRefresher: true, mainLive: true, linked: true });
    });

    await test.step("MP-04 Stages and calendar: Day 1 / Day 3, no stage-order clash, pathway live", async () => {
      const r = await inApp(page, MP.stagesAndCalendar);
      expect(r.calendar).toHaveLength(3);
      expect(r.calendar).toEqual(expect.arrayContaining(["E2E Torque Basics@Day 1", "E2E Plant Tour@Day 1", "E2E Safety Check@Day 3"]));
      expect(r.clashes).toBe(0);
      expect(r).toMatchObject({ status: "approved", live: true });
    });

    await test.step("MP-05 Papers: test paper has no blocking issue; a question with no sub-topic blocks; OK/NG needs no marks", async () => {
      const r = await inApp(page, MP.writePapers);
      expect(r.testBlocking).toEqual([]);
      expect(r.noSubBlocks).toBe(true);
      expect(r.testPaper).toEqual({ status: "approved", live: true });
      expect(r.okngBlocking).toEqual([]);
      expect(r.okngStatus).toBe("approved");
    });

    await test.step("MP-06 Four people may join stage 1; nobody may join stage 2 yet", async () => {
      const r = await inApp(page, MP.addPeople);
      expect(r.stage1).toBe(4);
      expect(r.stage2).toBe(0);
      expect(r.stage2Reason).toBeTruthy();
    });

    await test.step("MP-07 Batch: the pre-test comes first and all 4 sit it", async () => {
      const r = await inApp(page, MP.batchAndPreTest);
      expect(r.preFirst).toBe(true);
      expect(r.preCount).toBe(4);
    });

    await test.step("MP-08 Post-test: three pass, person 4 fails Clamp only; attendance has pre-test and post-test", async () => {
      const r = await inApp(page, MP.postTestAndScore);
      expect(r.scores.slice(0, 3).every((s: { pass: boolean }) => s.pass)).toBe(true);
      expect(r.scores[3].pass).toBe(false);
      expect(r.scores[3].subFails).toEqual(["Clamp"]);
      expect(r.attendance).toHaveLength(2);
      expect(r.attendance[0].name).toBe("Pre-test");
      for (const col of r.attendance) expect(col.present, `everyone attended ${col.name}`).toEqual([true, true, true, true]);
    });

    await test.step("MP-09 Results wait for the supervisor, then are final", async () => {
      const r = await inApp(page, MP.approveResults);
      expect(r.waiting.status).toBe("Approval");
      expect(r.waiting.roles[0]).toBe("sup");
      expect(r.final).toBe("Done");
    });

    let batchA = "";
    await test.step("MP-10 Re-training teaches only Clamp, no pre-test; retest asks only Clamp; Torque mark kept", async () => {
      const r = await inApp(page, MP.retrainFailedSubtopic);
      expect(r.due).toEqual([{ empId: r.person4, focus: ["Clamp"] }]);
      expect(r.retrainBatch).toEqual({ focus: ["Clamp"], preTest: false });
      expect(r.asked.length).toBeGreaterThan(0);
      expect(new Set(r.asked)).toEqual(new Set(["Clamp"]));
      expect(r.last?.pass).toBe(true);
      expect(r.last?.subs.Clamp).toBe(100);
      expect(r.last?.subs.Torque).toBeDefined();
      batchA = await inApp(page, (sk) => sk.ctx.bA as string);
    });

    await test.step("MP-11 Stage 2 waits for all of stage 1; no-evaluation training: attended = passed, auto-approved", async () => {
      const r = await inApp(page, MP.stageOrderAndAttendance);
      expect(r.before).toBe(0);
      expect(r.reason).toBeTruthy();
      expect(r.noEval.status).toBe("Done");
      expect(r.noEval.approvals).toBe(0);
      expect(r.after).toBe(4);
    });

    await test.step("MP-12 OK/NG: one NG = 50% = not passed; fail-only step runs; re-check asks only Exits; all pass skips the step", async () => {
      const r = await inApp(page, MP.okngCheck);
      expect(r.points).toBe(2);
      expect(r.person2).toEqual({ pass: false, pct: 50 });
      expect(r.failOnlyStep[0]).toBe("mgr");
      expect(r.due).toEqual([{ empId: r.person2Id, focus: ["Exits"] }]);
      expect(r.recheckPoints).toEqual(["Exits"]);
      expect(r.recheck).toEqual({ status: "Done", approvals: 0 });
    });

    await test.step("MP-13 Pathway complete for all four", async () => {
      expect(await inApp(page, MP.pathwayComplete)).toEqual([true, true, true, true]);
    });

    await test.step("MP-14 The finished batch page renders its results", async () => {
      const ev = new EvaluatorPage(page);
      await ev.openBatch(batchA);
      await expect(ev.heading.first()).toBeVisible();
      await expect(page.getByText("This batch does not exist")).toHaveCount(0);
    });
  });
});
