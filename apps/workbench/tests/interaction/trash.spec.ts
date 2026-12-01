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

const bar = (page: Page) => page.locator(".sq-shell-selection[data-open]");

/** Opens the Delete Forever question from the selection bar and checks Cancel holds focus. */
async function askDelete(page: Page, title = "Delete 3 items forever?"): Promise<Locator> {
  await bar(page).getByRole("button", { name: "Delete Forever…" }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("This can’t be undone.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  return dialog;
}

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

test("Delete Forever: the cards leave once the core has deleted them, with no Undo", async ({
  page,
}) => {
  await open(page, "selection");
  const { selected } = await grid(page);
  expect(selected).toHaveLength(3);
  // Restore and Delete Forever… only: no Hide, Tag or Add to collection.
  const offered = await bar(page)
    .getByRole("button")
    .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent));
  expect(offered).toEqual(["Clear selection", "Restore", "Delete Forever…"]);
  await setHook(page, "hold", "items.deleteForever");
  const dialog = await askDelete(page);
  await expect(dialog).toContainText(
    "They leave your library and this Mac, and every collection and board they were in.",
  );
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(dialog).toBeHidden();
  // Nothing leaves before the core answers.
  await expect.poll(() => calls(page, "items.deleteForever")).toBe(1);
  expect((await grid(page)).rows).toEqual(expect.arrayContaining(selected));
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect
    .poll(async () => (await grid(page)).rows.filter((id) => selected.includes(id)))
    .toEqual([]);
  const toast = page.locator(".sq-toast", { hasText: "Deleted 3 items forever" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  // Cmd+Z has nothing to take back: no undo is sent and the items stay gone.
  // The answered question hands focus to the grid (its tab-stop card).
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-grid")))
    .toBe(true);
  await page.keyboard.press("Meta+z");
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  expect(await calls(page, "history.undo")).toBe(0);
  expect((await grid(page)).rows.filter((id) => selected.includes(id))).toEqual([]);
  const gone = await page.evaluate(
    (ids) => ids.filter((id) => window.__trashMock?.library.tables.item.has(id as never)),
    selected,
  );
  expect(gone).toEqual([]);
});

test("Cancel, Escape and Return on the open question change nothing", async ({ page }) => {
  await open(page, "selection");
  const before = await grid(page);
  let dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  dialog = await askDelete(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  dialog = await askDelete(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await calls(page, "items.deleteForever")).toBe(0);
  expect(await grid(page)).toEqual(before);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a double click on Delete Forever sends one command", async ({ page }) => {
  await open(page, "selection");
  await setHook(page, "hold", "items.deleteForever");
  const dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).dblclick();
  await expect(dialog).toBeHidden();
  await setHook(page, "hold", null);
  await page.evaluate(() => window.__trashMock?.release());
  await expect(page.locator(".sq-toast", { hasText: "Deleted 3 items forever" })).toBeVisible();
  expect(await calls(page, "items.deleteForever")).toBe(1);
  await expect(page.locator(".sq-toast")).toHaveCount(1);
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

test("a refusal leaves every card in place and says why", async ({ page }) => {
  await open(page, "selection");
  const before = await grid(page);
  await setHook(page, "refuse", "items.deleteForever");
  const dialog = await askDelete(page);
  await dialog.getByRole("button", { name: "Delete Forever", exact: true }).click();
  await expect(
    page.locator(".sq-toast", {
      hasText: "Could not change 3 items: items.deleteForever needs the destroy scope",
    }),
  ).toBeVisible();
  expect((await grid(page)).rows).toEqual(before.rows);
});

test("the card menu offers Restore, Delete Forever…, Open and Copy link address", async ({
  page,
}) => {
  await open(page, "card-menu");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Restore",
    "Delete Forever…",
    "Open",
    "Copy link address",
  ]);
  const title = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const id = ctl?.selection.toArray(ctl.selection.set)[0];
    return id === undefined ? "" : (ctl?.records?.get(id)?.title ?? "");
  });
  await menu.getByRole("menuitem", { name: "Delete Forever…" }).click();
  const name = title ? `Delete “⁨${title}⁩” forever?` : "Delete this item forever?";
  await expect(page.getByRole("dialog", { name })).toBeVisible();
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
