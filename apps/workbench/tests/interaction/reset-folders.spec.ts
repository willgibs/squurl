import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Reset paired apps (Settings › Agents, in the panel for a list that cannot be read) takes every
// watched folder's client and the iPhone's with the others: the page then stops watching each
// one, so Capture shows its empty states at once (FX1, Fable's (a)). On the mock core, in WebKit
// and Chromium.

const HOME = "/Users/you";
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const rows = (page: Page) => settings(page).locator(".sq-capture-row[data-state]");
const qr = (page: Page) => settings(page).getByRole("img", { name: "QR code" });
const confirm = (page: Page) => page.getByRole("dialog", { name: "Reset paired apps?" });

/** Two watched folders and the iPhone's entry, and a list of paired apps that cannot be read. */
async function setUp(page: Page): Promise<void> {
  await openStory(page, "app-settings-in-app--from-general");
  await page.evaluate((home) => {
    const svc = window.__settingsMock?.library.service;
    if (!svc) return;
    const row = (i: number, name: string, kind: "folder" | "phone") => ({
      id: `wf_01JEZ00000000000000000R${String(i).padStart(3, "0")}`,
      path: kind === "phone" ? "~/Phone" : `${home}/Watch/${name}`,
      displayPath: kind === "phone" ? "iCloud Drive/Shortcuts/Squurl" : `~/Watch/${name}`,
      name,
      after: kind === "phone" ? "trash" : "leave",
      kind,
      state: "watching",
      added: 0,
      screenshots: false,
    });
    svc.folders.set([
      row(0, "Moodboard", "folder"),
      row(1, "Screens", "folder"),
      row(2, "iPhone", "phone"),
    ] as never);
    svc.registryUnavailable = true;
  }, HOME);
}

/** Opens Settings on a page, or goes there by the rail when Settings is open. */
async function open(page: Page, which: "Capture" | "Agents"): Promise<void> {
  if (await settings(page).isVisible())
    await settings(page).locator("nav").getByRole("link", { name: which }).click();
  else
    await page.evaluate(
      (p) => window.__settingsMock?.controls()?.open(p),
      which === "Capture" ? ("capture" as const) : ("agents" as const),
    );
  await expect(settings(page).getByRole("heading", { name: which, level: 1 })).toBeVisible();
}

async function reset(page: Page): Promise<void> {
  await open(page, "Agents");
  await settings(page).getByRole("button", { name: "Reset paired apps…" }).click();
  await expect(confirm(page)).toContainText(
    "Every app is unpaired and any waiting request is canceled. Agent access turns off; when you turn it back on, each app asks to connect again. Watched folders and your iPhone stop saving until you add them again on the Capture page.",
  );
  await confirm(page).getByRole("button", { name: "Reset" }).click();
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
}

test("after a Reset, Capture lists no folders and offers to set up the iPhone", async ({
  page,
}) => {
  await setUp(page);
  await open(page, "Capture");
  await expect(rows(page)).toHaveCount(2);
  await expect(qr(page)).toHaveCount(0);
  await reset(page);
  await expect
    .poll(() => page.evaluate(() => window.__settingsMock?.sent("inbox.removeFolder") ?? -1))
    .toBe(3);
  await open(page, "Capture");
  await expect(settings(page).getByText("No folders yet")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(qr(page)).toBeVisible();
  await expect(settings(page).getByRole("button", { name: "I’ve Added It" })).toBeVisible();
  await expect(settings(page).getByRole("alert")).toHaveCount(0);
});

test("a removal refused after a Reset leaves its rows and the page's notice", async ({ page }) => {
  await setUp(page);
  await page.evaluate(() => window.__settingsMock?.fail("inbox.removeFolder", true));
  await reset(page);
  await expect(settings(page).getByText("The service did not answer").first()).toBeVisible();
  await open(page, "Capture");
  await expect(rows(page)).toHaveCount(2);
  await expect(qr(page)).toHaveCount(0);
});
