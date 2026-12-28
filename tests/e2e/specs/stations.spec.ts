/*
 * E2E-ST: stations and seat allocation. Port of tools/sim-stations.mjs.
 * One page, steps in the sim's order: allocation changes seats that the OJT and area steps then rely on.
 */
import { test, expect } from "../support/fixtures";
import { inApp } from "../support/store";
import { expectChecks } from "../support/checks";
import { StationsPage } from "../support/pages/screens";
import * as ST from "../flows/stations";

test.describe("@store stations and allocation", () => {
  test("E2E-ST station rules, allocation, OJT and area changes", async ({ appPage: page }) => {
    await test.step("ST-01..27 Seed data, Maru rule, L4 per station, gaps", async () => {
      expectChecks(await inApp(page, ST.seedAndRules));
    });
    await test.step("ST-30..43 Allocate and auto allocate", async () => {
      expectChecks(await inApp(page, ST.allocation));
    });
    await test.step("ST-50..66 OJT, one trainee per station, 4M, Maru conditional, file parser", async () => {
      expectChecks(await inApp(page, ST.ojtAndFiles));
    });
    await test.step("ST-70..86 Area gate, level change requests, level sync, area master, trainee to L3", async () => {
      expectChecks(await inApp(page, ST.levelsAndArea));
    });
    await test.step("ST-90 The Empty seats step lists the gaps left by this run", async () => {
      const stations = new StationsPage(page);
      await stations.open("gaps");
      await expect(stations.heading.first()).toHaveText("Stations");
      await expect(stations.step("gaps")).toBeVisible();
    });
  });
});
