import { test as base, expect, type Page } from "@playwright/test";
import { bootStore } from "./store";

type Fixtures = {
  /** Uncaught exceptions in the page during the test. */
  pageErrors: string[];
  /** console.error lines during the test (React dev warnings land here too). */
  consoleErrors: string[];
  /** A page with the store driver installed (window.__sk). Only for @store specs. */
  appPage: Page;
};

export const test = base.extend<Fixtures>({
  pageErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
    await use(errors);
  },
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 200));
    });
    await use(errors);
  },
  appPage: async ({ page, pageErrors }, use) => {
    await bootStore(page);
    await use(page);
    expect(pageErrors, "no uncaught page errors while the stores ran").toEqual([]);
  },
});

export { expect };
