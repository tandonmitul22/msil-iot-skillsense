import { expect } from "@playwright/test";

export type Checks = { checks: Record<string, boolean>; detail: Record<string, unknown> };

/**
 * Asserts every named check returned by a page-side flow. Soft, so one run lists every broken rule by its test id
 * (the names match the traceability table in docs/test-plan.md). Fails the test if any check is false or if
 * the flow returned no checks at all.
 */
export function expectChecks(r: Checks, expected?: string[]) {
  const names = Object.keys(r.checks);
  expect(names.length, "the flow ran at least one check").toBeGreaterThan(0);
  if (expected) expect(names, "every planned check ran").toEqual(expect.arrayContaining(expected));
  for (const name of names) {
    const seen = name in r.detail ? `  seen: ${JSON.stringify(r.detail[name]).slice(0, 400)}` : "";
    expect.soft(r.checks[name], `${name}${seen}`).toBe(true);
  }
}
