// Choosing dates and forgetting recent searches (round 13, board 1, A).
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory, remountStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const picker = (page: Page) => page.locator(".sq-shell-dates");
const from = (page: Page) => picker(page).getByLabel("From", { exact: true });
const to = (page: Page) => picker(page).getByLabel("To", { exact: true });
const day = (page: Page, name: string) => picker(page).getByRole("button", { name });
const dateChips = (page: Page) => page.locator(".sq-search .sq-shell-search-chip-open");
const recentRows = (page: Page) =>
  page.locator(".sq-shell-suggest [role='option']:has(.sq-shell-suggest-forget)");

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-search-dates--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}
/** Mounts the window again and waits for the new one: acting sooner reaches the old field. */
const remount = (page: Page) =>
  remountStory(page, input(page), () => window.__datesMock?.remount?.());
/** Another library's recent searches, as kept: forgetting never touches them. */
const otherLibrary = (page: Page) =>
  page.evaluate(() => window.__datesMock?.preferences?.initial["search.recent:lib_other"]);
const OTHER = JSON.stringify([{ words: "kept", conditions: [] }]);
/** The recent searches as kept in the preference store. */
const kept = (page: Page) =>
  page.evaluate(() => {
    const m = window.__datesMock;
    return JSON.parse(m?.preferences?.initial[m.key ?? ""] ?? "[]") as { words: string }[];
  });

test("Choose dates… by keyboard: arrows, Page Up and Down, Return on a day, Escape back", async ({
  page,
}) => {
  await open(page, "chip-since");
  await input(page).focus();
  await input(page).fill("added:");
  const choose = page.locator(".sq-shell-suggest").getByRole("option", { name: "Choose Dates…" });
  await expect(choose).toBeVisible();
  const ring = () => page.locator(".sq-search").evaluate((el) => getComputedStyle(el).boxShadow);
  const focusedRing = await ring();
  // Choose dates… is the last row, after Before this year.
  for (let i = 0; i < 5; i++) await input(page).press("ArrowDown");
  await expect(choose).toHaveAttribute("aria-selected", "true");
  await input(page).press("Enter");
  await expect(from(page)).toBeFocused();
  await expect(page.getByText("Added: choose dates")).toBeVisible();
  // The capsule keeps its ring while focus is in the picker, as drawn (w1).
  await expect.poll(ring).toBe(focusedRing);
  // The month's one Tab stop is today; WebKit does not Tab to buttons, so focus it.
  const stop = picker(page).locator(".sq-shell-dates-grid [tabindex='0']");
  await expect(stop).toHaveAccessibleName("Monday, March 9, 2026");
  await stop.focus();
  await page.keyboard.press("ArrowRight");
  await expect(day(page, "Tuesday, March 10, 2026")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(day(page, "Tuesday, March 17, 2026")).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(picker(page).getByText("April 2026")).toBeVisible();
  await expect(day(page, "Friday, April 17, 2026")).toBeFocused();
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowLeft");
  await expect(day(page, "Monday, March 16, 2026")).toBeFocused();
  // Return sets the field that last had focus (From), and focus moves to To.
  await page.keyboard.press("Enter");
  await expect(from(page)).toHaveValue("Mar 16, 2026");
  await expect(to(page)).toBeFocused();
  // Escape goes back to the presets; a second Escape closes the list.
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(input(page)).toBeFocused();
  await expect(page.getByRole("option", { name: "Last 7 days" })).toBeVisible();
  await input(page).press("Escape");
  await expect(page.locator(".sq-shell-suggest")).toHaveCount(0);
});

test("Tab goes From, To, the month, Add", async ({ page, browserName }) => {
  const tab = tabKey(browserName);
  await open(page, "picker-filled");
  await from(page).focus();
  await page.keyboard.press(tab);
  await expect(to(page)).toBeFocused();
  await page.keyboard.press(tab);
  await expect(day(page, "Friday, March 27, 2026")).toBeFocused();
  await page.keyboard.press(tab);
  await expect(picker(page).getByRole("button", { name: "Add" })).toBeFocused();
});

test("typing both dates and Return makes one date chip, To included", async ({ page }) => {
  await open(page, "picker-empty");
  await from(page).fill("3/9");
  await to(page).fill(" 2026-03-27 ");
  await to(page).press("Enter");
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Added: Mar 9 – 27. Remove" })).toBeVisible();
  await expect(input(page)).toHaveValue("");
  await expect(input(page)).toBeFocused();
  // A second range replaces the first: one date chip.
  await input(page).fill("added:");
  await input(page).press("Enter");
  await expect(dateChips(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Added: Today. Remove" })).toBeVisible();
});

test("a To before the From is swapped, and Add is disabled while both are empty", async ({
  page,
}) => {
  await open(page, "picker-empty");
  const add = picker(page).getByRole("button", { name: "Add" });
  await expect(add).toBeDisabled();
  await from(page).fill("Apr 17");
  await to(page).fill("Mar 9, 2026");
  await add.click();
  await expect(dateChips(page)).toHaveText("Mar 9 – Apr 17");
});

test("Add acts once on a double click", async ({ page }) => {
  await open(page, "picker-empty");
  await from(page).fill("Mar 9, 2026");
  await picker(page).getByRole("button", { name: "Add" }).dblclick();
  await expect(dateChips(page)).toHaveCount(1);
  await expect(dateChips(page)).toHaveText("Since Mar 9");
});

test("a date that cannot be read keeps its text and says what to type", async ({ page }) => {
  await open(page, "picker-empty");
  await from(page).fill("Mar 32");
  await from(page).press("Enter");
  await expect(picker(page).getByText("Type a date like Mar 9, 2026.")).toBeVisible();
  await expect(from(page)).toHaveValue("Mar 32");
  await expect(dateChips(page)).toHaveCount(0);
  await from(page).fill("Mar 3");
  await expect(picker(page).getByText(/Type a date or pick one/)).toBeVisible();
});

test("the chip says its dates whole to whoever comes to it by Tab", async ({
  page,
  browserName,
}) => {
  await open(page, "chip-same-month");
  const hint = page.locator(".sq-tooltip");
  // The hint is the whole chip's, and the focus is on the button in it.
  await input(page).focus();
  await expect(hint).toHaveCount(0);
  const back = tabKey(browserName).replace("Tab", "Shift+Tab");
  for (let i = 0; i < 4; i++) {
    if (await dateChips(page).evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press(back);
  }
  await expect(dateChips(page)).toBeFocused();
  await expect(hint).toHaveText("Added Mar 9 – 27, 2026. Click to change the dates.");
});

test("a click on a day sets From, then To; a click on the chip opens the picker filled", async ({
  page,
}) => {
  await open(page, "chip-same-month");
  const chip = dateChips(page);
  await chip.hover();
  await expect(page.getByText("Added Mar 9 – 27, 2026. Click to change the dates.")).toBeVisible();
  await chip.click();
  await expect(from(page)).toHaveValue("Mar 9, 2026");
  await expect(to(page)).toHaveValue("Mar 27, 2026");
  await day(page, "Friday, March 13, 2026").click();
  await expect(from(page)).toHaveValue("Mar 13, 2026");
  await expect(to(page)).toBeFocused();
  await day(page, "Wednesday, March 18, 2026").click();
  await expect(to(page)).toHaveValue("Mar 18, 2026");
  await to(page).press("Enter");
  await expect(dateChips(page)).toHaveText("Mar 13 – 18");
  await expect(dateChips(page)).toHaveCount(1);
});

test("the × forgets one recent search; it never runs it, and stays forgotten", async ({ page }) => {
  await open(page, "recent-forget");
  await expect(recentRows(page)).toHaveCount(4);
  const x = recentRows(page).nth(1).locator(".sq-shell-suggest-forget");
  await recentRows(page).nth(1).hover();
  await x.hover();
  await expect(page.getByText("Remove from Recent", { exact: true }).first()).toBeVisible();
  await x.dblclick();
  await expect(recentRows(page)).toHaveCount(3);
  expect(await otherLibrary(page)).toBe(OTHER);
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("");
  expect((await kept(page)).map((s) => s.words)).toEqual(["grid", "", ""]);
  await remount(page);
  await input(page).focus();
  await input(page).dispatchEvent("pointerdown");
  await expect(recentRows(page)).toHaveCount(3);
  await expect(recentRows(page).nth(1)).toContainText("Mar 9 – 27");
});

test("⌘⌫ forgets the highlighted one; the highlight goes on, then back", async ({ page }) => {
  await open(page, "recent-forget");
  const foot = page.locator(".sq-shell-suggest-foot");
  await expect(foot).toContainText("Remove from Recent");
  await input(page).press("ArrowDown");
  await input(page).press("ArrowDown");
  await input(page).press("ArrowDown");
  await input(page).press("Meta+Backspace");
  await expect(recentRows(page)).toHaveCount(3);
  // The last was removed: the highlight goes to the one before.
  await expect(recentRows(page).nth(2)).toHaveAttribute("aria-selected", "true");
  await input(page).press("ArrowUp");
  await input(page).press("Meta+Backspace");
  await expect(recentRows(page)).toHaveCount(2);
  await expect(recentRows(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await input(page).press("Meta+Backspace");
  await input(page).press("Meta+Backspace");
  await expect(recentRows(page)).toHaveCount(0);
  await expect(page.getByText("Add a condition")).toBeVisible();
  await expect(foot).toContainText("Or type");
  expect(await kept(page)).toEqual([]);
});

test("Clear forgets them all and the list stays open", async ({ page }) => {
  await open(page, "recent-forget");
  await page.locator(".sq-shell-suggest-clear").dblclick();
  await expect(recentRows(page)).toHaveCount(0);
  expect(await otherLibrary(page)).toBe(OTHER);
  await expect(page.locator(".sq-shell-suggest")).toBeVisible();
  await expect(input(page)).toBeFocused();
  expect(await kept(page)).toEqual([]);
  await remount(page);
  await input(page).focus();
  await input(page).dispatchEvent("pointerdown");
  await expect(page.getByText("Add a condition")).toBeVisible();
  await expect(recentRows(page)).toHaveCount(0);
});

test("the picker stays inside a 1024 px window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await open(page, "narrow-picker");
  const box = await picker(page).boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 1024).toBe(true);
  expect(box?.width).toBe(586);
});

test("Choose dates… stays while its own name is typed", async ({ page }) => {
  await open(page, "chip-since");
  await input(page).focus();
  await input(page).fill("added: choose");
  const choose = page.locator(".sq-shell-suggest").getByRole("option", { name: "Choose Dates…" });
  await expect(choose).toBeVisible();
  await expect(page.locator(".sq-shell-suggest [role='option']")).toHaveCount(1);
  await input(page).press("Enter");
  await expect(from(page)).toBeFocused();
});

// --- a window that stays open ---

/** The day the calendar opens on with none chosen: today, in a window whose clock no story pins. */
async function todayIs(page: Page, name: string): Promise<void> {
  const field = input(page);
  await field.focus();
  await field.fill("added:");
  await page.locator(".sq-shell-suggest").getByRole("option", { name: "Choose Dates…" }).click();
  await expect(picker(page).locator(".sq-shell-dates-grid [tabindex='0']")).toHaveAccessibleName(
    name,
  );
  await page.keyboard.press("Escape");
  await field.fill("");
}

test("today is the day it is: past midnight, and after a sleep over it", async ({ page }) => {
  // In the pages' own zone (playwright.config.ts), whatever the zone of the machine.
  await page.clock.install({ time: "2026-03-09T23:50:00-04:00" });
  await openStory(page, "app-shell--populated");
  await todayIs(page, "Monday, March 9, 2026");
  await page.clock.runFor(12 * 60_000);
  await todayIs(page, "Tuesday, March 10, 2026");
  // Asleep, the clock goes on and no timer does.
  await page.clock.setSystemTime("2026-03-12T08:00:00-04:00");
  await page.clock.runFor(61_000);
  await todayIs(page, "Thursday, March 12, 2026");
  // Back at the window it is looked at at once.
  await page.clock.setSystemTime("2026-03-13T08:00:00-04:00");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await todayIs(page, "Friday, March 13, 2026");
});

test("today is the day it is where the Mac is now", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can be told of another time zone");
  // Without the zone every other page is given: Chromium takes one override, not a second over it.
  const none = { timezoneId: undefined } as unknown as { timezoneId: string };
  const context = await browser.newContext(none);
  const page = await context.newPage();
  const devtools = await context.newCDPSession(page);
  const zone = (timezoneId: string) =>
    devtools.send("Emulation.setTimezoneOverride", { timezoneId });
  await zone("Europe/Paris");
  await page.clock.install({ time: new Date("2026-03-09T20:00:00Z") });
  await openStory(page, "app-shell--populated");
  await todayIs(page, "Monday, March 9, 2026");
  await zone("Asia/Tokyo");
  await page.clock.runFor(61_000);
  await todayIs(page, "Tuesday, March 10, 2026");
  await context.close();
});
