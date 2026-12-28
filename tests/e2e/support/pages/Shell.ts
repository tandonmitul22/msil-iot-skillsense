import type { Locator, Page } from "@playwright/test";

/** The app frame: left rail, Mode switch, bell, test menu. Routes are hash routes (#/trainings). */
export class Shell {
  readonly heading: Locator;
  readonly modeSwitch: Locator;
  readonly bell: Locator;
  readonly startChoice: Locator;

  constructor(readonly page: Page) {
    this.heading = page.getByRole("heading", { level: 1 });
    this.modeSwitch = page.getByRole("radiogroup", { name: "Mode" });
    this.bell = page.getByRole("button", { name: /^Notifications/ });
    this.startChoice = page.getByRole("dialog", { name: "What do you want to do?" });
  }

  /** Skips the first-visit "What do you want to do?" dialog for this context. Call before the first goto. */
  async rememberStart(mode: "training" | "setup" = "training") {
    await this.page.addInitScript((m) => localStorage.setItem("sk-start", m), mode);
  }

  /** Opens a hash route. On a page that is already open, only the hash changes, so in-memory state is kept. */
  async goto(path: string) {
    if (this.page.url().startsWith("http")) await this.page.evaluate((h) => { window.location.hash = h; }, path);
    else await this.page.goto(`/#${path}`);
    await this.heading.first().waitFor();
  }

  nav(label: string): Locator {
    return this.page.getByRole("link", { name: label, exact: true });
  }

  mode(label: "Run training" | "Setup"): Locator {
    return this.modeSwitch.getByRole("radio", { name: label });
  }
}
