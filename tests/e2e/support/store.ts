import type { Page } from "@playwright/test";

/*
 * Store driver. Drives the app's REAL zustand stores inside the page, the way tools/e2e-flow.mjs and the other
 * sims did: the Vite dev server serves /src/store/*.ts unbundled, so a dynamic import of the same URL returns the
 * same module instance the screens use. Works only with E2E_TARGET=dev (prototype or frontend dev server).
 *
 * Page-side functions are passed as source text, so they must not use anything from the Node side: they get
 * the in-page kit `sk` and one JSON argument, and return plain JSON. Assertions stay on the Node side.
 */

// The in-page kit is untyped on purpose: the prototype stores are not exported as types to this project.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Sk = any;

declare global {
  interface Window {
    __sk: Sk;
  }
}

/** Runs `fn(window.__sk, arg)` in the page and returns its JSON result. */
export const inApp = <R, A = null>(page: Page, fn: (sk: Sk, arg: A) => R | Promise<R>, arg?: A): Promise<R> =>
  page.evaluate(`(${fn.toString()})(window.__sk, ${JSON.stringify(arg ?? null)})`) as Promise<R>;

/** Opens the app, waits until the store modules are loaded and installs `window.__sk`. */
export async function bootStore(page: Page): Promise<void> {
  await page.goto("/");
  // A fresh browser context lands on #/training (first visit). Wait for the app's own store modules.
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.includes("/src/store/evaluation.ts")));
  await page.evaluate(installKit);
}

/* Runs in the page. Mirrors the helpers of tools/e2e-flow.mjs and tools/sim-retrain.mjs. */
async function installKit(): Promise<void> {
  const urls = performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("/src/"));
  // Vite adds ?t=... to edited files: import the exact URL the app loaded, so the module is the app's own.
  const at = (path: string) => urls.filter((u) => new URL(u).pathname === path).pop() ?? path;
  // Built with new Function so no transpiler rewrites this dynamic import before it reaches the page.
  const dyn = new Function("u", "return import(u)") as (u: string) => Promise<Sk>;
  const imp = (path: string) => dyn(at(path));
  const opt = (path: string) => imp(path).catch(() => undefined);
  const names = ["trainings", "pathways", "papers", "evaluation", "approvals", "workflows", "core", "masters", "people", "content", "gates", "pathwayDelete", "stations", "stationData", "refreshers"];
  const [T, P, Pa, E, A, W, C, M, Pe, Ct, G, PD, ST, SD, R] = await Promise.all(names.map((m) => imp(`/src/store/${m}.ts`)));
  const [Org, StepTrainings, AM, U, DayPlan, ScoreFiles, PrintPaper, StationFiles] = await Promise.all([
    imp("/src/data/org.ts"),
    opt("/src/screens/pathways/StepTrainings.tsx"),
    opt("/src/lib/assessmentMath.ts"),
    opt("/src/lib/util.ts"),
    opt("/src/screens/training/DayPlan.tsx"),
    opt("/src/screens/training/ScoreFiles.tsx"),
    opt("/src/screens/training/PrintPaper.ts"),
    opt("/src/data/stationFiles.ts"),
  ]);
  const SHOP = "PA-AS1";
  const as = (roleId: string, shop = SHOP) => {
    const p = Org.personForRole(roleId, shop);
    if (p) C.useSession.getState().setPerson(p.id);
    C.useSession.getState().setShop(shop);
    return p?.name ?? "?";
  };
  const reqOf = (rid: string) => A.useApprovals.getState().list.find((x: { id: string }) => x.id === rid);
  // Sign every pending step of a request, each as a person holding that step's role.
  const approveAll = (rid: string, shop = SHOP) => {
    for (let k = 0; k < 8; k++) {
      const r = reqOf(rid);
      if (!r || r.status !== "pending") return r;
      const s = r.steps.find((x: { status: string }) => x.status === "pending");
      as(s.roleId, shop);
      A.useApprovals.getState().approve(rid);
    }
    return reqOf(rid);
  };
  const lastReq = () => A.useApprovals.getState().list[0];
  const S = () => E.useEvaluation.getState();
  const batch = (bid: string) => S().batches.find((x: { id: string }) => x.id === bid);
  const sub = (title: string, score = 70) => ({ id: `s-${title}`, title, criterion: { type: "Score", score } });
  const q = (text: string, subtopic: string | undefined, right = 1) => ({ ...Ct.blankQuestion("single", "English", subtopic), text, options: ["A", "B", "C", "D"], correct: [right], marks: 2 });
  // Answer every open question of a trainee; questions on the `wrong` sub-topics get a wrong answer.
  const answer = (bid: string, empId: string, wrong: string[] = []) => {
    const b = batch(bid);
    const qs = E.openQuestions(b, E.batchPaper(b).paper, empId);
    qs.forEach((x: { id: string; subtopic: string; correct: number[] }) => S().answer(bid, empId, x.id, { choice: wrong.includes(x.subtopic) ? [0] : [...x.correct] }));
    S().submit(bid, empId);
    return qs.map((x: { subtopic: string }) => x.subtopic);
  };
  // Close the test, send results, let the supervisor sign. Returns the roles the results waited for.
  const finish = (bid: string) => {
    S().closeTest(bid);
    S().sendForApproval(bid);
    const waits = batch(bid).approvals.map((s: { roleId: string }) => s.roleId);
    as("sup");
    S().approve(bid);
    return waits;
  };
  // Named checks for rule-by-rule specs: { checks: { "ST-01 ...": true }, detail: { "ST-01 ...": <what was seen> } }.
  const checker = () => {
    const checks: Record<string, boolean> = {};
    const detail: Record<string, unknown> = {};
    return {
      ok: (name: string, v: unknown, d?: unknown) => { checks[name] = !!v; if (d !== undefined) detail[name] = d; return !!v; },
      out: () => ({ checks, detail }),
    };
  };
  // A workflow document as the Workflows screen saves it: steps are [action, roleId, extra?].
  const mk = (use: string, shop: string, steps: [string, string, Record<string, unknown>?][]) => ({ type: "mra", name: use, use, shopId: shop, steps: steps.map(([action, roleId, p = {}], i) => ({ id: `s${i}-${use}`, action, roleId, ...p })) });
  const count = (list: string[]) => Object.entries(list.reduce((m: Record<string, number>, s) => ({ ...m, [s]: (m[s] ?? 0) + 1 }), {})).map(([k, v]) => `${k}×${v}`).join(" ");
  window.__sk = { T, P, Pa, E, A, W, C, M, Pe, Ct, G, PD, ST, SD, R, Org, StepTrainings, AM, U, DayPlan, ScoreFiles, PrintPaper, StationFiles, SHOP, as, reqOf, approveAll, lastReq, S, batch, sub, q, answer, finish, mk, count, checker, ctx: {} };
}
