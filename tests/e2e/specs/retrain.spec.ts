/*
 * E2E-RT: scoring, re-training and test scheduling rules. Port of tools/sim-retrain.mjs sections 0-7 and 9-12.
 * Each test gets a fresh page (fresh in-memory data), runs the shared set-up, then its own section.
 */
import { test, expect } from "../support/fixtures";
import { inApp } from "../support/store";
import { expectChecks } from "../support/checks";
import * as RT from "../flows/retrain";

const rule = RT.DEFAULT_RULE;

test.describe("@store re-training and scoring", () => {
  test.beforeEach(async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.setup, rule));
  });

  test("E2E-RT-01..03 fail one sub-topic, re-train only it, two rounds, then the Manager decides", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.rounds));
  });

  const choices: { label: string; rule: RT.FailRule; focus: string; asked: string }[] = [
    { label: "Retest all", rule: { ...rule, retest: "all" }, focus: "Clamp", asked: "Torque×2 Clamp×2 Safety×2" },
    { label: "Whole again", rule: { ...rule, retrain: "all", retest: "all" }, focus: "whole training", asked: "Torque×2 Clamp×2 Safety×2" },
    { label: "Whole retrain, failed retest", rule: { ...rule, retrain: "all" }, focus: "whole training", asked: "Clamp×2" },
  ];
  for (const choice of choices) {
    test(`E2E-RT-04 fail rule "${choice.label}"`, async ({ appPage: page }) => {
      expectChecks(await inApp(page, RT.otherRule, choice));
    });
  }

  test("E2E-RT-05 a sub-topic with No criteria never fails by itself", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.noCriteria, rule));
  });

  test("E2E-RT-06 several tests in one batch: absent = 0, typed and Excel marks, average decides", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.multiTest, rule));
  });

  test("E2E-RT-07 schedule on a calendar with gaps between days", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.calendar, rule));
  });

  test("E2E-RT-09 answer sheet: change marks, undo, absent by hand", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.answerSheet, rule));
  });

  test("E2E-RT-10 pre-test on printed paper; only the post-test decides", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.prePaper, rule));
  });

  test("E2E-RT-11 no test of a sub-topic before it is taught", async ({ appPage: page }) => {
    expectChecks(await inApp(page, RT.teachFirst, rule));
  });

  test("E2E-RT-12 a test cannot move before its sub-topics are taught", async ({ appPage: page }) => {
    const r = await inApp(page, RT.scheduleMoves);
    expectChecks(r);
    expect(Object.keys(r.checks)).toHaveLength(4);
  });
});
