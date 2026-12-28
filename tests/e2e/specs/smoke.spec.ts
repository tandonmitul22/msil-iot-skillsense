/*
 * E2E-UI: every screen opens and the frame works. Ported from the UI checks of tools/verify-copy.mjs that still
 * hold for the app (the review-copy-only checks, like localStorage persistence, are replaced by server tests).
 * Runs against a dev server or a built app. On a built app with login, pass E2E_STORAGE_STATE (see tests/README.md).
 */
import { test, expect } from "../support/fixtures";
import { Shell } from "../support/pages/Shell";
import { EvaluatorPage, NotificationsPage, StationsPage, TrainingsPage } from "../support/pages/screens";

const SETUP_SCREENS: [path: string, title: string][] = [
  ["/trainings", "Trainings"],
  ["/pathways", "Pathways"],
  ["/papers", "Papers"],
  ["/workflows", "Workflows"],
  ["/stations", "Stations"],
  ["/masters", "Masters"],
  ["/notifications", "Notifications"],
];
const TRAINING_SCREENS = ["/training", "/training/new", "/training/people", "/training/overview"];

test.describe("@ui screens open", () => {
  test("UI-01 first visit asks what you want to do, and remembers it", async ({ page }) => {
    const shell = new Shell(page);
    await page.goto("/");
    await expect(shell.startChoice).toBeVisible();
    await shell.startChoice.getByRole("button", { name: /Configure training/ }).click();
    await expect(shell.startChoice).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("sk-start"))).toBe("setup");
  });

  for (const [path, title] of SETUP_SCREENS) {
    test(`UI-02 setup screen ${path} opens with its title @tablet`, async ({ page, pageErrors }) => {
      const shell = new Shell(page);
      await shell.rememberStart("setup");
      await shell.goto(path);
      await expect(shell.heading.first()).toHaveText(title);
      expect(pageErrors).toEqual([]);
    });
  }

  for (const path of TRAINING_SCREENS) {
    test(`UI-03 run-training screen ${path} opens @tablet`, async ({ page, pageErrors }) => {
      const shell = new Shell(page);
      await shell.rememberStart("training");
      await shell.goto(path);
      await expect(shell.heading.first()).not.toBeEmpty();
      expect(pageErrors).toEqual([]);
    });
  }

  test("UI-04 the Mode switch moves between Run training and Setup", async ({ page }) => {
    const ev = new EvaluatorPage(page);
    await ev.rememberStart("training");
    await ev.open();
    await expect(ev.mode("Run training")).toHaveAttribute("aria-checked", "true");
    await ev.mode("Setup").click();
    await expect(ev.mode("Setup")).toHaveAttribute("aria-checked", "true");
    await expect(page).not.toHaveURL(/#\/training(\/|$)/);
  });

  test("UI-05 Notifications page has To do, Sent and History", async ({ page }) => {
    const n = new NotificationsPage(page);
    await n.rememberStart("setup");
    await n.open();
    for (const tab of ["To do", "Sent", "History"] as const) await expect(n.tab(tab)).toBeVisible();
  });

  test("UI-06 Add on Trainings asks Training or Assessment", async ({ page }) => {
    const t = new TrainingsPage(page);
    await t.rememberStart("setup");
    await t.open();
    await t.addButton.click();
    await expect(t.addChoice).toBeVisible();
  });

  test("UI-07 Stations lists the real stations in four steps", async ({ page }) => {
    const s = new StationsPage(page);
    await s.rememberStart("setup");
    await s.open();
    await expect(page.getByText("24RA").first()).toBeVisible();
    await expect(page.getByText("ST-12")).toHaveCount(0);
    for (const tab of ["stations", "allocate", "gaps", "ojt"] as const) await expect(s.step(tab)).toBeVisible();
    await s.step("gaps").click();
    await expect(page).toHaveURL(/#\/stations\/gaps/);
  });

  test("UI-08 run-training screens fit a tablet width with no sideways scroll @tablet", async ({ page }) => {
    const ev = new EvaluatorPage(page);
    await ev.rememberStart("training");
    await ev.open();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
