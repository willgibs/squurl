import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The Trash (board R11-1, A, as chosen): Delete Forever and Empty Trash ask first, send one
// command, and say what went in a toast with no Undo. The story fills the Trash with 13 items.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-trash--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/** The ids the grid shows, and those selected. */
const grid = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return { rows: [] as string[], selected: [] as string[] };
    const rows = [...Array(ctl.rows.count).keys()].map((i) => String(ctl.rows.idAt(i)));
    return { rows, selected: ctl.selection.toArray(ctl.selection.set).map(String) };
  });

const calls = (page: Page, command: string) =>
  page.evaluate((c) => window.__trashMock?.calls.filter((x) => x === c).length ?? -1, command);

const setHook = (page: Page, hook: "hold" | "refuse", command: string | null) =>
  page.evaluate(
    ([h, c]) => {
      const m = window.__trashMock;
      if (m) m[h as "hold" | "refuse"] = c;
    },
    [hook, command] as const,
  );

test("the line, and days left on a card only while it is hovered", async ({ page }) => {
  await open(page, "open");
  await expect(page.getByText("Items in the Trash are deleted after 30 days.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Empty Trash…" })).toBeVisible();
  const moved = await page.evaluate(() => window.__trashMock?.moved[0] ?? "");
  const idx = (await grid(page)).rows.indexOf(moved);
  const card = page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
  const caption = card.locator(".sq-grid-caption");
  await expect(caption).toHaveText("12 days left");
  await expect(caption).toHaveCSS("opacity", "0");
  await card.hover();
  await expect(caption).toHaveCSS("opacity", "1");
  await page.mouse.move(640, 790);
  await expect(caption).toHaveCSS("opacity", "0");
});

test("Empty Trash asks, deletes everything, says how many and shows the empty Trash", async ({
  page,
}) => {
  await open(page, "open");
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(dialog).toContainText(
    "All 13 items in the Trash will be deleted for good, including any an app moved there.",
  );
  await expect(dialog.getByText("This can’t be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  const toast = page.locator(".sq-toast", { hasText: "Deleted 13 items forever" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Trash is empty" })).toBeVisible();
  await expect(page.getByText("Items you move to the Trash wait here for 30 days.")).toBeVisible();
  await expect(page.locator(".sq-shell-view-line")).toHaveCount(0);
  expect(await calls(page, "items.emptyTrash")).toBe(1);
});

test("items the thirty-day rule deletes leave without a toast", async ({ page }) => {
  await open(page, "open");
  await page.evaluate(() => {
    const lib = window.__trashMock?.library;
    lib?.advanceClock(13 * 86_400_000);
    lib?.expire();
  });
  await expect(page.getByRole("heading", { name: "Trash is empty" })).toBeVisible();
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

/** Opens the Empty Trash question from the line and checks Cancel holds focus. */
async function askEmpty(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("This can’t be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  return dialog;
}

test("Cancel, Escape and Return on the Empty Trash question change nothing", async ({ page }) => {
  await open(page, "open");
  const before = await grid(page);
  let dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  dialog = await askEmpty(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  dialog = await askEmpty(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await calls(page, "items.emptyTrash")).toBe(0);
  expect(await grid(page)).toEqual(before);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a double click on Empty Trash sends one command", async ({ page }) => {
  await open(page, "open");
  await setHook(page, "hold", "items.emptyTrash");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).dblclick();
  await expect(dialog).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.locator(".sq-toast", { hasText: "Deleted 13 items forever" })).toBeVisible();
  expect(await calls(page, "items.emptyTrash")).toBe(1);
  await expect(page.locator(".sq-toast")).toHaveCount(1);
});

test("a refused Empty Trash leaves every card in place and says why", async ({ page }) => {
  await open(page, "open");
  const before = await grid(page);
  await setHook(page, "refuse", "items.emptyTrash");
  const dialog = await askEmpty(page);
  await dialog.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(
    page.locator(".sq-toast", {
      hasText: "Could not change 13 items: items.emptyTrash needs the destroy scope",
    }),
  ).toBeVisible();
  expect((await grid(page)).rows).toEqual(before.rows);
  await expect(page.locator(".sq-shell-view-line")).toContainText("deleted after 30 days");
});
