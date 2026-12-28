/*
 * E2E-WF: approval workflows. Port of tools/e2e-flow.mjs steps 12-19.
 * Starts from the end state of the main path (run without checks), then checks each workflow rule in order.
 */
import { test, expect } from "../support/fixtures";
import { inApp } from "../support/store";
import { MAIN_PATH } from "../flows/mainPath";
import * as WF from "../flows/workflows";

test.describe("@store approval workflows", () => {
  test("E2E-WF workflow rules after the main path", async ({ appPage: page }) => {
    for (const step of MAIN_PATH) await inApp(page, step);

    await test.step("WF-12 A shop with no workflows: the training goes live at once", async () => {
      const r = await inApp(page, WF.noWorkflowShop);
      expect(r.hasFlow).toBeNull();
      expect(r).toMatchObject({ reqStatus: "approved", live: true });
      expect(r.requestId).toBeFalsy();
      expect(r.draft).toBeFalsy();
    });

    await test.step("WF-13 Two roles sign at the same time: Manager alone is not enough", async () => {
      const r = await inApp(page, WF.parallelSign);
      expect(r.afterMgr.status).toBe("pending");
      expect(r.afterMgr.signed).toContain("mgr");
      expect(r.afterBoth).toBe("approved");
    });

    await test.step("WF-14 Result steps with an 'if'", async () => {
      const r = await inApp(page, WF.stepConditions);
      expect(r.batchA).toEqual({ anyFail: true, allPass: false, low60: true });
      expect(r.retrain).toEqual({ anyFail: false, allPass: true });
    });

    await test.step("WF-15 Sign together, HR is told, time limit approves by itself", async () => {
      const r = await inApp(page, WF.resultWorkflow);
      expect(r.afterSup).toBe("Approval");
      expect(r.afterBoth).toBe("Done");
      expect(r.told).toBe(true);
      expect(r.timedOut).toEqual({ status: "Done", by: "System" });
    });

    await test.step("WF-16 A new batch waits for approval: teaching is locked", async () => {
      const r = await inApp(page, WF.batchApproval);
      expect(r.held).toEqual({ status: "pending", canRun: false });
      expect(r.released).toBe(true);
    });

    await test.step("WF-17 A new employee waits and cannot join a batch; sent back = not added", async () => {
      const r = await inApp(page, WF.employeeApproval);
      expect(r.waiting).toEqual({ pending: true, eligible: false });
      expect(r.approvedIn).toBe(true);
      expect(r.sentBackPresent).toBe(false);
    });

    await test.step("WF-18 Deleting a pathway waits for approval", async () => {
      const r = await inApp(page, WF.pathwayDelete);
      expect(r.waiting).toEqual({ gone: false, asked: true, stillThere: true });
      expect(r.deleted).toBe(true);
    });

    await test.step("WF-19 Moving on from a stage needs the Manager; person 3 (still in a batch) is not listed", async () => {
      const r = await inApp(page, WF.stageGate);
      expect(r.gate?.move).toBe(true);
      expect(r.gate?.people).toHaveLength(3);
      expect(r.gate?.people).not.toContain(r.person3);
      expect(r.gate?.decider).toBe("mgr");
      expect(r.left, "approved: they moved on; the last stage needs no move").toBe(0);
    });
  });
});
