import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → Browser (board R11-4, w2 and w6): the extension's switch for each browser, in the
// whole app on the mock core, in WebKit and Chromium.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page) => settings(page).getByRole("heading", { name: "Browser", level: 1 });
const chrome = (page: Page) =>
  settings(page).getByRole("switch", { name: "Google Chrome, extension" });
const line = (page: Page) => settings(page).locator(".sq-browser-row .sq-settings-row-detail");
const sent = (page: Page) =>
  page.evaluate(() => window.__settingsMock?.sent("extension.setBrowser") ?? -1);
const enabled = (page: Page) =>
  page.evaluate(() => window.__settingsMock?.library.service.browsers[0]?.enabled);

/** The app with Google Chrome alone (the mock's default, off), Settings open on Browser. */
async function open(page: Page, setup?: () => void) {
  await openStory(page, "app-settings-in-app--from-general");
  if (setup) await page.evaluate(setup);
  await page.evaluate(() => window.__settingsMock?.controls()?.open("browser"));
  await expect(heading(page)).toBeFocused();
}

test("the rail opens Browser between General and Agents", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.keyboard.press("ControlOrMeta+,");
  const links = settings(page).locator("nav").getByRole("link");
  await expect(links).toHaveText(["General", "Browser", "Agents", "Activity", "About"]);
  await settings(page).getByRole("link", { name: "Browser" }).click();
  await expect(heading(page)).toBeFocused();
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Turned off");
});

test("a browser is turned on and off by mouse, shown only once the core agrees", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.__settingsMock?.hold("extension.setBrowser"));
  await chrome(page).click();
  await expect(line(page)).toHaveText("Turning on…");
  await expect(chrome(page)).not.toBeChecked();
  await page.evaluate(() => window.__settingsMock?.release("extension.setBrowser"));
  await expect(chrome(page)).toBeChecked();
  await expect(line(page)).toHaveText(
    "No extension found. Install it from the browser’s store, then come back.",
  );
  expect(await enabled(page)).toBe(true);
  await chrome(page).click();
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Turned off");
  expect(await enabled(page)).toBe(false);
  expect(await sent(page)).toBe(2);
});

test("a browser is turned on and off by keyboard", async ({ page }) => {
  await open(page);
  await chrome(page).focus();
  await page.keyboard.press("Space");
  await expect(chrome(page)).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(chrome(page)).not.toBeChecked();
  expect(await enabled(page)).toBe(false);
  expect(await sent(page)).toBe(2);
});

test("a double click sends one command, answered fast or slow", async ({ page }) => {
  await open(page);
  await chrome(page).dblclick();
  await expect(chrome(page)).toBeChecked();
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe(1);
  await page.evaluate(() => window.__settingsMock?.hold("extension.setBrowser"));
  await chrome(page).dblclick();
  await page.evaluate(() => window.__settingsMock?.release("extension.setBrowser"));
  await expect(chrome(page)).not.toBeChecked();
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe(2);
  expect(await enabled(page)).toBe(false);
});

test("a refusal leaves the switch as it was and says why", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__settingsMock?.fail("extension.setBrowser", true));
  await chrome(page).click();
  await expect(settings(page).getByRole("alert")).toHaveText(
    /^Could not turn on Google Chrome\. The service did not answer/,
  );
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Turned off");
  expect(await enabled(page)).toBe(false);
});

test("from a temporary place the note leads the page and every switch is still", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (!lib) return;
    lib.service.browsers = [
      {
        id: "chrome",
        name: "Google Chrome",
        enabled: true,
        extensionSeenAt: "2026-11-30T09:12:00.000Z",
      },
      { id: "arc", name: "Arc", enabled: false },
    ];
    lib.service.browsersBlocked = "transient_place";
  });
  await expect(settings(page).getByText("Move Squurl to Applications")).toBeVisible();
  await expect(chrome(page)).toBeChecked();
  await expect(chrome(page)).toBeDisabled();
  await expect(settings(page).getByRole("switch", { name: "Arc, extension" })).toBeDisabled();
  await expect(line(page).first()).toHaveText(
    "Can’t connect while Squurl runs from a temporary place",
  );
  await expect(line(page).last()).toHaveText("Turned off");
  await settings(page).getByRole("button", { name: "Show in Finder" }).dblclick();
  await expect
    .poll(() =>
      page.evaluate(() => (window.__hostMock?.calls ?? []).filter(([k]) => k === "revealApp")),
    )
    .toHaveLength(1);
  expect(await sent(page)).toBe(0);
});

test("the page reads again when the extension connects", async ({ page }) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [{ id: "chrome", name: "Google Chrome", enabled: true }];
  });
  await expect(line(page)).toHaveText(
    "No extension found. Install it from the browser’s store, then come back.",
  );
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    const b = lib?.service.browsers[0];
    if (!lib || !b) return;
    b.extensionSeenAt = new Date().toISOString();
    lib.connect({ kind: "extension", name: "Google Chrome" });
  });
  await expect(line(page)).toHaveText("Extension connected");
});
