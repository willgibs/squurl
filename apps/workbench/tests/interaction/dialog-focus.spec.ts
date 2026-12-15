import { expect, type Locator, type Page, test } from "@playwright/test";
import { tabStaysInside } from "../helpers/focus.ts";
import { openStory } from "../helpers/story.ts";

// While a dialog is open, Tab and Shift-Tab go round its own controls only: every modal surface
// the interface has, in both engines. Over Settings, "the dialog" is the topmost one.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });

/** Controls and headings outside the topmost `dialog` that a screen reader could still read. */
function readBehind(dialog: Locator): Promise<string[]> {
  return dialog.evaluate((top) =>
    [...document.querySelectorAll<HTMLElement>("button, a[href], input, h1, h2")]
      .filter(
        (el) =>
          !top.contains(el) &&
          el.closest("[aria-hidden='true'], [inert], [hidden]") === null &&
          el.checkVisibility(),
      )
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`),
  );
}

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
  await settings(page).getByRole("button", { name: "Connect an App" }).click();
  const connect = page.getByRole("dialog", { name: "Connect an App" });
  await expect(connect.getByRole("button", { name: "Claude Desktop" })).toBeFocused();
  expect(await readBehind(connect)).toEqual([]);
  await tabStaysInside(page, connect);
  // Escape closes the topmost only; focus goes back to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(connect).toHaveCount(0);
  await expect(settings(page).getByRole("button", { name: "Connect an App" })).toBeFocused();
});

test("Connect an app, over Settings, with no frame drawn between the keys", async ({ page }) => {
  await openSettings(page, "paired");
  await settings(page).getByRole("button", { name: "Connect an App" }).click();
  const connect = page.getByRole("dialog", { name: "Connect an App" });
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
  expect(await readBehind(ask)).toEqual([]);
  await tabStaysInside(page, ask);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(s.getByRole("button", { name: "Remove Cursor" })).toBeFocused();
});

test("Reset, over Settings", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  await page.evaluate(() => {
    const svc = window.__settingsMock?.library.service;
    if (svc) svc.registryUnavailable = true;
  });
  await page.keyboard.press("ControlOrMeta+,");
  await settings(page).getByRole("button", { name: "Reset Paired Apps…" }).click();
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

test("the side sheet", async ({ page }) => {
  await openStory(page, "ui-overlays--sheet-closed");
  await page.getByRole("button", { name: "Inspect" }).click();
  const sheet = page.getByRole("dialog", { name: "Form und Zeit" });
  await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused();
  await tabStaysInside(page, sheet);
});

test("New Collection", async ({ page }) => {
  await openStory(page, "app-collections--playground");
  await page.getByRole("option").nth(0).click();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Add to Collection" }).click();
  await page.getByRole("menuitem", { name: "New Collection…" }).click();
  const ask = page.getByRole("dialog", { name: "New Collection" });
  await expect(ask.getByRole("textbox", { name: "Collection name" })).toBeFocused();
  await tabStaysInside(page, ask);
});

test("the command palette", async ({ page }) => {
  await openStory(page, "app-palette--library");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(
    page.getByRole("combobox", { name: "Search items, collections, tags and commands" }),
  ).toBeFocused();
  await tabStaysInside(page, palette);
});

test("the focused view", async ({ page }) => {
  await openStory(page, "app-focused-view--playground");
  const view = page.locator(".sq-morph[data-open]");
  await expect(view).toBeAttached();
  await expect.poll(() => view.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  expect(await readBehind(view)).toEqual([]);
  await tabStaysInside(page, view);
});
