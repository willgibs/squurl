import { expect, type Page, test } from "@playwright/test";
import type { BackupState } from "@squurl/api/types";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// The note once the library's daily copies have failed for days: told once for each time they
// stop, at the rail's foot, or as a toast while the rail is hidden.

const foot = (page: Page) => page.locator(".sq-shell-rail-foot");
const note = (page: Page) => foot(page).locator(".sq-shell-update");
const announcer = (page: Page) => page.locator("[data-announcer]");
const toast = (page: Page) => page.locator(FRONT_TOAST);
/** Base UI keeps a toast's close button out of the accessibility tree. */
const dismissToast = (page: Page) =>
  toast(page).getByRole("button", { name: "Dismiss", includeHidden: true }).click();
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const row = (page: Page) => settings(page).locator(".sq-settings-row", { hasText: "Backups" });
const set = (page: Page, backup: BackupState) =>
  page.evaluate((b) => window.__backupMock?.set(b), backup);

const lastAt = "2026-11-02T14:12:00.000Z";
const since = "2026-11-03T14:13:00.000Z";
const WORDS =
  "The last backup was made Nov 2. The library’s disk is too full: the next one needs 215\u00a0MB free.";
/** After the window has read the library's state again: a note that comes back would have. */
const settled = async (page: Page) => {
  await set(page, { lastAt, failing: { since, reason: "failed" } });
  await page.waitForTimeout(300);
};

test("the note is put away once, and stays away while the same copies fail", async ({ page }) => {
  await openStory(page, "app-backups--no-room");
  await expect(note(page)).toContainText(WORDS);
  await expect(announcer(page)).toHaveText(`Backups are not working. ${WORDS}`);
  await note(page).getByRole("button", { name: "Dismiss" }).focus();
  await page.keyboard.press("Enter");
  await expect(note(page)).toHaveCount(0);
  // Focus goes on to the foot's next control, not to the page.
  await expect(foot(page).getByRole("link", { name: "Hidden" })).toBeFocused();
  await settled(page);
  await expect(note(page)).toHaveCount(0);
  // Copies worked again and stopped anew: that is told.
  await set(page, { lastAt: since });
  await set(page, {
    lastAt: since,
    failing: { since: "2026-11-05T00:00:00.000Z", reason: "failed" },
  });
  await expect(note(page)).toContainText("Every try since has failed.");
});

test("the note leads to the row in Settings, and is told with that", async ({ page }) => {
  await openStory(page, "app-backups--no-room");
  await note(page).getByRole("button", { name: "Show in Settings" }).click();
  await expect(settings(page).getByRole("heading", { name: "General", level: 1 })).toBeFocused();
  await expect(row(page)).toContainText(`${WORDS} Squurl tries again every hour.`);
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeHidden();
  await expect(note(page)).toHaveCount(0);
});

test("a folder that cannot be written to: Settings says how to reach it", async ({ page }) => {
  await openStory(page, "app-backups--no-access-small");
  await expect(note(page)).toContainText("The library’s “snapshots” folder cannot be written to.");
  await note(page).getByRole("button", { name: "Show in Settings" }).click();
  await expect(row(page)).toContainText("choose Show Package Contents on the library in Finder.");
  await expect(settings(page).getByRole("button", { name: "Show in Finder" })).toBeVisible();
});

test("a copy that fails after the window has opened is told in a window nobody leaves", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-backups--quiet");
  await page.evaluate((b) => window.__backupMock?.set(b, false), {
    lastAt,
    failing: { since, reason: "failed" },
  } satisfies BackupState);
  await page.clock.fastForward(5_000);
  await expect(note(page)).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(note(page)).toContainText("Backups are not working");
});

test("what was read in one library is still told in another", async ({ page }) => {
  await openStory(page, "app-backups--told-elsewhere");
  await expect(note(page)).toContainText(WORDS);
});

test("the note goes by itself when a copy works again", async ({ page }) => {
  await openStory(page, "app-backups--no-room");
  await expect(note(page)).toBeVisible();
  await set(page, { lastAt: "2026-11-13T09:00:00.000Z" });
  await expect(note(page)).toHaveCount(0);
});

test("nothing shows while copies work; an update waits for the note", async ({ page }) => {
  await openStory(page, "app-backups--quiet");
  await expect(foot(page).getByRole("link", { name: "Hidden" })).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await openStory(page, "app-backups--with-update");
  await expect(note(page)).toHaveCount(1);
  await expect(note(page)).toContainText("Backups are not working");
  await note(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(note(page)).toContainText("It installs the next time you quit");
});

test("the card of a temporary place waits for the note, and is back after it", async ({ page }) => {
  await openStory(page, "app-backups--with-place-small");
  const cards = foot(page).locator(".sq-shell-place");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Backups are not working");
  await cards.getByRole("button", { name: "Dismiss" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Move Squurl to Applications");
});

test("with the rail hidden it is a toast that stays, and one note at a time", async ({ page }) => {
  await openStory(page, "app-backups--rail-hidden");
  await expect(toast(page)).toContainText("Backups are not working");
  await expect(toast(page)).toContainText("The last backup was made Nov 2.");
  // The rail comes back, and the note is in its place; it goes, and the toast is back.
  await page.getByRole("button", { name: "Show Sidebar" }).click();
  await expect(note(page)).toContainText(WORDS);
  await expect(toast(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Hide Sidebar" }).click();
  await expect(toast(page)).toContainText("Backups are not working");
  await dismissToast(page);
  await expect(toast(page)).toHaveCount(0);
  await settled(page);
  await expect(toast(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show Sidebar" }).click();
  await expect(foot(page).getByRole("link", { name: "Hidden" })).toBeVisible();
  await expect(note(page)).toHaveCount(0);
});

test("the toast stays for as long as nobody reads it", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-backups--rail-hidden");
  await expect(toast(page)).toContainText("Backups are not working");
  await page.clock.fastForward(10 * 60_000);
  await expect(toast(page)).toContainText("Backups are not working");
});

test("an update has no place while the rail is hidden", async ({ page }) => {
  await openStory(page, "app-backups--rail-hidden-with-update");
  await expect(page.locator(".sq-shell-update")).toHaveCount(0);
  await page.getByRole("button", { name: "Show Sidebar" }).click();
  await expect(note(page)).toContainText("It installs the next time you quit");
});

test("the toast leads to Settings, and goes when a copy works again", async ({ page }) => {
  await openStory(page, "app-backups--rail-hidden");
  await toast(page).getByRole("button", { name: "Show in Settings" }).click();
  await expect(row(page)).toContainText(WORDS);
  await expect(toast(page)).toHaveCount(0);
  await openStory(page, "app-backups--rail-hidden");
  await expect(toast(page)).toBeVisible();
  await set(page, { lastAt: "2026-11-13T09:00:00.000Z" });
  await expect(toast(page)).toHaveCount(0);
});

test("another toast has its turn, and the one about backups is there again after it", async ({
  page,
}) => {
  await openStory(page, "app-backups--rail-hidden");
  await expect(toast(page)).toContainText("Backups are not working");
  await page
    .locator(".sq-shell-grid [role='option']")
    .first()
    .click({ modifiers: ["Meta"] });
  await page.keyboard.press("Backspace");
  await expect(toast(page)).toContainText("Moved 1 item to Trash");
  await dismissToast(page);
  await expect(toast(page)).toContainText("Backups are not working");
  await settled(page);
  await expect(toast(page)).toContainText("Backups are not working");
});

const LEFT_OUT =
  "Squurl left that part out, and kept the library as it was in its “snapshots” folder.";
const toldOf = (page: Page) => page.evaluate(() => window.__toldOfMended ?? []);

test("what was left out of the library is told once, before that its copies fail", async ({
  page,
}) => {
  await openStory(page, "app-backups--left-out");
  await expect(note(page)).toContainText(LEFT_OUT);
  await expect(announcer(page)).toHaveText(`Part of your library could not be read. ${LEFT_OUT}`);
  expect(await toldOf(page)).toEqual([]);
  await note(page).getByRole("button", { name: "Show in Finder" }).click();
  expect(await toldOf(page)).toEqual([true]);
  await expect(note(page)).toContainText("Backups are not working");
  await expect(note(page)).not.toContainText(LEFT_OUT);
});

test("while the rail is hidden it is a toast that stays until it is put away", async ({ page }) => {
  await openStory(page, "app-backups--left-out-rail-hidden");
  await expect(toast(page)).toContainText(LEFT_OUT);
  await page.waitForTimeout(300);
  expect(await toldOf(page)).toEqual([]);
  await dismissToast(page);
  await expect.poll(() => toldOf(page)).toEqual([false]);
  await expect(toast(page)).toContainText("Backups are not working");
});
