import { defineConfig, devices } from "@playwright/test";

/*
 * Skillsense e2e config. Everything that changes per environment comes from env vars (see tests/README.md):
 *   E2E_BASE_URL    where the UI is served. Default: the Vite dev server of the prototype / frontend.
 *   E2E_TARGET      "dev" (default): a Vite dev server, so @store specs can import the app's own store modules.
 *                   "app": a built app (EC2, LAN). @store specs are skipped there; @ui (and later @api) specs run.
 *   E2E_START_DEV   "1" starts `npm run dev` in E2E_APP_DIR before the run (default ../../frontend).
 *   E2E_WORKERS     parallel workers. Default 1 on a dev PC (low memory), 2 in CI.
 *   E2E_STORAGE_STATE  path to a Playwright storage-state file with a signed-in session (built app with login).
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5180";
const target = process.env.E2E_TARGET ?? "dev";
const isCI = !!process.env.CI;
const workers = Number(process.env.E2E_WORKERS ?? (isCI ? 2 : 1));
// The store driver needs Vite's unbundled /src modules, so it only works against a dev server.
const skipStore = target === "app" ? /@store/ : undefined;

export default defineConfig({
  testDir: "./specs",
  outputDir: "./results/artifacts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "results/html", open: "never" }],
    ["junit", { outputFile: "results/junit.xml" }],
  ],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // A signed-in session for a built app with login (made once by a set-up script, never committed).
    storageState: process.env.E2E_STORAGE_STATE || undefined,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
      grepInvert: skipStore,
    },
    {
      // Screen-size check only. The real Zebra ET40 check is the hand test sheet (docs/test-plan.md, level 8).
      name: "tablet",
      use: { ...devices["Desktop Chrome"], viewport: { width: 800, height: 1280 }, hasTouch: true },
      grep: /@tablet/,
    },
  ],
  webServer:
    process.env.E2E_START_DEV === "1"
      ? {
          command: "npm run dev",
          cwd: process.env.E2E_APP_DIR ?? "../../frontend",
          url: baseURL,
          reuseExistingServer: true,
          timeout: 120_000,
        }
      : undefined,
});
