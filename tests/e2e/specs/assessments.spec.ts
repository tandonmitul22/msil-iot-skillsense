/*
 * E2E-AS: assessment scoring maths. Port of tools/sim-assessments.mjs, run against the app's own module.
 */
import { test } from "../support/fixtures";
import { inApp } from "../support/store";
import { expectChecks } from "../support/checks";
import { assessmentMath } from "../flows/assessments";

test.describe("@store assessment scoring", () => {
  test("E2E-AS weighted groups, pass basis, absent, 0% pass, OK/NG sheets, dates, time limit", async ({ appPage: page }) => {
    expectChecks(await inApp(page, assessmentMath));
  });
});
