import { expect, type Page, test } from "@playwright/test";
import { tabStaysInside } from "../helpers/focus.ts";
import { openStory } from "../helpers/story.ts";

// While a dialog is open, Tab and Shift-Tab go round its own controls only: every modal surface
// the interface has, in both engines. Over Settings, "the dialog" is the topmost one.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });

async function openSettings(page: Page, story: "fresh" | "paired"): Promise<void> {
  await page.clock.install();
  await openStory(page, `app-settings-in-app--${story}`);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
}

test("Settings", async ({ page }) => {
  await openSettings(page, "paired");
  await tabStaysInside(page, settings(page));
});

test("Connect an app, over Settings", async ({ page }) => {
  await openSettings(page, "paired");
  await settings(page).getByRole("button", { name: "Connect an app" }).click();
  const connect = page.getByRole("dialog", { name: "Connect an app" });
  await expect(connect.getByRole("button", { name: "Claude Desktop" })).toBeFocused();
  await tabStaysInside(page, connect);
});

test("Connect an app, over Settings, with no frame drawn between the keys", async ({ page }) => {
  await openSettings(page, "paired");
  await settings(page).getByRole("button", { name: "Connect an app" }).click();
  const connect = page.getByRole("dialog", { name: "Connect an app" });
  await expect(connect.getByRole("button", { name: "Claude Desktop" })).toBeFocused();
  // A busy machine or a held Tab: the page's clock stops, so no animation frame comes.
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 5000);
  await tabStaysInside(page, connect);
});

test("Remove, over Settings", async ({ page }) => {
  await openSettings(page, "paired");
  const s = settings(page);
  await s.getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Revoke Cursor" }).click();
  await s.getByRole("button", { name: "Remove Cursor" }).click();
  const ask = page.getByRole("dialog", { name: "Remove Cursor?" });
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await tabStaysInside(page, ask);
});

test("Reset, over Settings", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  await page.evaluate(() => {
    const svc = window.__settingsMock?.library.service;
    if (svc) svc.registryUnavailable = true;
  });
  await page.keyboard.press("ControlOrMeta+,");
  await settings(page).getByRole("button", { name: "Reset paired apps…" }).click();
  const ask = page.getByRole("dialog", { name: "Reset paired apps?" });
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await tabStaysInside(page, ask);
});

test("the pairing panel, over Settings", async ({ page }) => {
  await openSettings(page, "paired");
  await page.evaluate(() => window.__settingsMock?.ask("Kestrel"));
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel.getByRole("radio", { name: "Read" })).toBeFocused();
  await tabStaysInside(page, panel);
});

test("Empty the Trash?", async ({ page }) => {
  await openStory(page, "ui-overlays--dialog-closed");
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const ask = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await tabStaysInside(page, ask);
});

test("New collection", async ({ page }) => {
  await openStory(page, "app-collections--playground");
  await page.getByRole("option").nth(0).click();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "New collection…" }).click();
  const ask = page.getByRole("dialog", { name: "New collection" });
  await expect(ask.getByRole("textbox", { name: "Collection name" })).toBeFocused();
  await tabStaysInside(page, ask);
});

test("the command palette", async ({ page }) => {
  await openStory(page, "app-palette--library");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(
    page.getByRole("combobox", { name: "Search saves, collections, tags and commands" }),
  ).toBeFocused();
  await tabStaysInside(page, palette);
});

test("the focused view", async ({ page }) => {
  await openStory(page, "app-focused-view--playground");
  const view = page.locator(".sq-morph[data-open]");
  await expect(view).toBeAttached();
  await expect.poll(() => view.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await tabStaysInside(page, view);
});
