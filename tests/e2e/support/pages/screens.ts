import type { Locator, Page } from "@playwright/test";
import { Shell } from "./Shell";

/** Setup mode: Trainings list. */
export class TrainingsPage extends Shell {
  readonly addButton: Locator;
  readonly addChoice: Locator;
  constructor(page: Page) {
    super(page);
    this.addButton = page.getByRole("button", { name: "Add", exact: true });
    this.addChoice = page.getByRole("dialog").filter({ hasText: "What are you adding?" });
  }
  open() {
    return this.goto("/trainings");
  }
}

/** Setup mode: Pathways. */
export class PathwaysPage extends Shell {
  open(id?: string) {
    return this.goto(id ? `/pathways/${encodeURIComponent(id)}` : "/pathways");
  }
}

/** Setup mode: Papers (question banks). */
export class PapersPage extends Shell {
  open(key?: string) {
    return this.goto(key ? `/papers/${encodeURIComponent(key)}` : "/papers");
  }
}

/** Run-training mode: Training Evaluator, new batch, batch page. */
export class EvaluatorPage extends Shell {
  open() {
    return this.goto("/training");
  }
  openNewBatch() {
    return this.goto("/training/new");
  }
  openBatch(batchId: string) {
    return this.goto(`/training/batch/${encodeURIComponent(batchId)}`);
  }
  /** A titled panel of the batch page ("Results", "Approval", "Mark who attended", "Enter marks"). */
  panel(title: string): Locator {
    return this.page.getByText(title, { exact: true });
  }
}

/** Setup mode: Stations, with its four steps. */
export class StationsPage extends Shell {
  static readonly STEPS = { stations: "The line", allocate: "Who sits where", gaps: "Empty seats", ojt: "New people" } as const;
  open(tab: keyof typeof StationsPage.STEPS = "stations") {
    return this.goto(tab === "stations" ? "/stations" : `/stations/${tab}`);
  }
  step(tab: keyof typeof StationsPage.STEPS): Locator {
    return this.page.getByRole("button", { name: new RegExp(StationsPage.STEPS[tab]) });
  }
  group(g: "A" | "B"): Locator {
    const name = `Group ${g}`;
    return this.page.getByRole("radio", { name, exact: true }).or(this.page.getByRole("button", { name, exact: true }));
  }
}

/** Notifications page: To do, Sent, History. */
export class NotificationsPage extends Shell {
  open() {
    return this.goto("/notifications");
  }
  tab(name: "To do" | "Sent" | "History"): Locator {
    return this.page.getByRole("tab", { name }).or(this.page.getByRole("button", { name, exact: true }));
  }
}
