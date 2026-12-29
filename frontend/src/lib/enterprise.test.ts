/* Unit test of the enterprise coverage check. Run: npm run test:unit (node:test, no browser). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { missingEnterprise, type EnterpriseRow } from "./enterprise.ts";

const key = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "");
const row = (shopId: string, code: string, name: string, more: Partial<EnterpriseRow> = {}): EnterpriseRow => ({ shopId, code, name, ...more });

test("lists every live enterprise training of another shop that this shop lacks, once per name", () => {
  const live = [
    row("S2", "S2-01", "Basic Safety", { enterprise: true }),
    row("S3", "S3-07", "basic safety", { enterprise: true }),
    row("S2", "S2-02", "Code of Conduct", { enterprise: true }),
    row("S2", "S2-03", "Quality Awareness"),
  ];
  const got = missingEnterprise("S1", live, [row("S1", "S1-01", "Quality Awareness")], key);
  assert.deepEqual(got.map((t) => t.code), ["S2-01", "S2-02"]);
});

test("a shop that has the training (by name, any code) is covered; closed and own-shop rows do not count", () => {
  const live = [
    row("S2", "S2-01", "Basic Safety", { enterprise: true }),
    row("S2", "S2-02", "Fire Drill", { enterprise: true, closed: true }),
    row("S1", "S1-09", "Own Enterprise", { enterprise: true }),
  ];
  assert.deepEqual(missingEnterprise("S1", live, [row("S1", "X-1", "Basic  Safety")], key), []);
  assert.deepEqual(missingEnterprise("S1", live, [row("S1", "X-1", "Basic Safety", { closed: true })], key).map((t) => t.code), ["S2-01"]);
});

test("no enterprise flag anywhere: nothing is missing", () => {
  assert.deepEqual(missingEnterprise("S1", [row("S2", "S2-01", "Basic Safety")], [], key), []);
});
