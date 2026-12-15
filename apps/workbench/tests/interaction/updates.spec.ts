import { expect, type Locator, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// Squurl's own updates (rounds 13, 16 and 18): Settings' Updates group, the note at the rail's
// foot, the toast once after an update and About's list, with the fake host's update state
// (src/shell/fakeHost.ts). Nothing here restarts anything: the fake host only records.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page, name: string) =>
  settings(page).getByRole("heading", { name, level: 1 });
const calls = (page: Page, command: string) =>
  page.evaluate((c) => (window.__hostMock?.calls ?? []).filter(([k]) => k === c), command);
const note = (page: Page) => page.locator(".sq-shell-rail-foot .sq-shell-update");
const toast = (page: Page) => page.locator(FRONT_TOAST);

async function holdReturn(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
}

test("the switch turns automatic checks off and on", async ({ page }) => {
  await openStory(page, "app-settings--updates-up-to-date");
  const sw = settings(page).getByRole("switch", { name: "Check for updates automatically" });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect
    .poll(() => calls(page, "setAutomaticUpdateChecks"))
    .toEqual([["setAutomaticUpdateChecks", "false"]]);
  // The state is the shell's: the switch shows what it says.
  await page.evaluate(() => {
    const m = window.__updateMock;
    m?.set({ ...m.state, automatic: false });
  });
  await expect(sw).not.toBeChecked();
  await expect(settings(page)).toContainText("Squurl will not look again until you check.");
});

test("Check now asks once on a double click or a held Return; the row then says it looks", async ({
  page,
}) => {
  await openStory(page, "app-settings--updates-up-to-date");
  const button = settings(page).getByRole("button", { name: "Check Now" });
  await button.dblclick();
  await expect.poll(() => calls(page, "checkForUpdates")).toHaveLength(1);
  await holdReturn(page, button);
  await expect.poll(() => calls(page, "checkForUpdates")).toHaveLength(2);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await calls(page, "checkForUpdates")).toHaveLength(2);
  await page.evaluate(() => {
    const m = window.__updateMock;
    m?.set({ ...m.state, phase: "checking" });
  });
  await expect(settings(page)).toContainText("Checking for updates…");
  await expect(settings(page).getByRole("button", { name: "Check Now" })).toHaveCount(0);
});

test("ready: Restart to update asks the host once; What’s new opens About's list", async ({
  page,
}) => {
  await openStory(page, "app-settings--updates-ready");
  await settings(page).getByRole("button", { name: "Restart to Update" }).dblclick();
  await expect.poll(() => calls(page, "restartToUpdate")).toHaveLength(1);
  await settings(page).getByRole("button", { name: "What’s New" }).click();
  await expect(heading(page, "What’s New")).toBeFocused();
  await expect(settings(page)).toContainText("Version 1.0");
});

test("About's list opens in place; ‹ About and Escape go back, Settings stays open", async ({
  page,
}) => {
  await openStory(page, "app-settings--about");
  const row = settings(page).getByRole("button", { name: "What’s New" });
  await row.click();
  await expect(heading(page, "What’s New")).toBeFocused();
  await expect(settings(page).getByRole("listitem").first()).toHaveText(
    "The first release of Squurl.",
  );
  await settings(page).getByRole("button", { name: "About" }).click();
  await expect(heading(page, "Squurl")).toBeVisible();
  await expect(row).toBeFocused();
  await row.press("Enter");
  await expect(heading(page, "What’s New")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(heading(page, "Squurl")).toBeVisible();
  await expect(row).toBeFocused();
  await expect(settings(page)).toBeVisible();
});

test("the note: Later hides it and puts it away for its version, focus moves to Hidden", async ({
  page,
}) => {
  await openStory(page, "app-updates--note");
  await expect(note(page)).toContainText("It installs the next time you quit Squurl.");
  const later = note(page).getByRole("button", { name: "Later" });
  await later.focus();
  await later.press("Enter");
  await expect(note(page)).toHaveCount(0);
  expect(await calls(page, "dismissUpdateNote")).toEqual([["dismissUpdateNote", "1.1"]]);
  await expect(
    page.locator(".sq-shell-rail-foot").getByRole("link", { name: "Hidden" }),
  ).toBeFocused();
});

test("the note: Restart to update asks once on a double click", async ({ page }) => {
  await openStory(page, "app-updates--note");
  await note(page).getByRole("button", { name: "Restart to Update" }).dblclick();
  await expect.poll(() => calls(page, "restartToUpdate")).toHaveLength(1);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await calls(page, "restartToUpdate")).toHaveLength(1);
});

test("the failed note: Try again checks; Later hides it for this run only", async ({ page }) => {
  await openStory(page, "app-updates--note-not-installed");
  await expect(note(page)).toContainText("The update was not installed");
  await note(page).getByRole("button", { name: "Try Again" }).click();
  await expect.poll(() => calls(page, "checkForUpdates")).toHaveLength(1);
  await note(page).getByRole("button", { name: "Later" }).click();
  await expect(note(page)).toHaveCount(0);
  expect(await calls(page, "dismissUpdateNote")).toEqual([]);
});

test("the note appears when the shell says an update is ready", async ({ page }) => {
  await openStory(page, "app-updates--quiet");
  await expect(note(page)).toHaveCount(0);
  await page.evaluate(() => {
    const m = window.__updateMock;
    m?.set({ ...m.state, phase: "ready", available: "1.1" });
  });
  await expect(note(page)).toContainText("is ready");
});

test("the toast shows once after an update; What’s new opens About's list", async ({ page }) => {
  await openStory(page, "app-updates--updated");
  await expect(toast(page)).toContainText("Updated to Squurl");
  await expect.poll(() => calls(page, "acknowledgeUpdated")).toHaveLength(1);
  // The shell would say so again before it heard: still once.
  await page.evaluate(() => {
    const m = window.__updateMock;
    m?.set({ ...m.state, lastChecked: "2026-11-13T10:00:00.000Z" });
  });
  await toast(page).getByRole("button", { name: "What’s New" }).click();
  await expect(heading(page, "What’s New")).toBeFocused();
  expect(await calls(page, "acknowledgeUpdated")).toHaveLength(1);
  // All versions opens the site's page in the browser, through the host.
  await settings(page).getByRole("link", { name: "All Versions" }).click();
  await expect
    .poll(() => calls(page, "openExternal"))
    .toEqual([["openExternal", "https://squurl.com/changes#v0.0.0"]]);
});

test("the switch changes once on a double click or a held Return", async ({ page }) => {
  await openStory(page, "app-settings--updates-up-to-date");
  const sw = settings(page).getByRole("switch", { name: "Check for updates automatically" });
  await sw.dblclick();
  await expect.poll(() => calls(page, "setAutomaticUpdateChecks")).toHaveLength(1);
  await holdReturn(page, sw);
  await expect.poll(() => calls(page, "setAutomaticUpdateChecks")).toHaveLength(2);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await calls(page, "setAutomaticUpdateChecks")).toHaveLength(2);
});

test("the note: a double click on Later puts it away once and opens nothing under it", async ({
  page,
}) => {
  await openStory(page, "app-updates--note");
  const current = page.locator('.sq-shell-rail-foot [aria-current="page"]');
  await expect(current).toHaveCount(0);
  await note(page).getByRole("button", { name: "Later" }).dblclick();
  await expect(note(page)).toHaveCount(0);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await calls(page, "dismissUpdateNote")).toEqual([["dismissUpdateNote", "1.1"]]);
  await expect(current).toHaveCount(0);
});

test("the note: a held Return on Restart to update or Try again asks once", async ({ page }) => {
  await openStory(page, "app-updates--note");
  await holdReturn(page, note(page).getByRole("button", { name: "Restart to Update" }));
  await expect.poll(() => calls(page, "restartToUpdate")).toHaveLength(1);
  await openStory(page, "app-updates--note-not-installed");
  await holdReturn(page, note(page).getByRole("button", { name: "Try Again" }));
  await expect.poll(() => calls(page, "checkForUpdates")).toHaveLength(1);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await calls(page, "checkForUpdates")).toHaveLength(1);
});

test("About's list: an earlier version unfolds in place and folds again", async ({ page }) => {
  await openStory(page, "app-whatsnewearlier--earlier");
  const row = page.getByRole("button", { name: /Version 1\.0/ });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("The first release.")).toHaveCount(0);
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("listitem").filter({ hasText: "The first release." })).toBeVisible();
  await row.press("Enter");
  await expect(page.getByText("The first release.")).toHaveCount(0);
});
