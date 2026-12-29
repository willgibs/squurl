import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Who made it: a line in the Inspector, written and corrected where it stands, a press on it, and a name
// for several at once. The newest eight items of the story are by Lena Orsund (the first, second and
// fifth), Studio Quarterdeck (the third and sixth) and nobody.

test.use({ viewport: { width: 1440, height: 900 } });

const LENA = "Lena Orsund";
const line = (p: Page) => p.locator(".sq-inspector-maker");
const name = (p: Page) => line(p).getByRole("button", { name: LENA, exact: true });
const field = (p: Page) => p.getByRole("textbox", { name: "Maker" });
const toast = (p: Page) => p.locator(".sq-toast");
const card = (p: Page, at: number) => p.locator(`.sq-grid [role='option'][data-idx='${at}']`);

/** Asked for by its command: the Inspector offers what is added often. */
async function addMaker(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Add Maker");
  await page.getByRole("option", { name: "Add Maker" }).click();
}

async function show(page: Page, at: number): Promise<void> {
  await openStory(page, "app-maker--library");
  await card(page, at).dblclick();
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
}

/** How many of the library's items are by each. */
const makers = (page: Page) =>
  page.evaluate(async () => {
    const m = window.__maker;
    if (!m) throw new Error("no library");
    const { rows } = await m.client.call("items.query", {});
    const got = await m.client.call("items.get", { ids: rows.map((r) => r[0]).slice(0, 8) });
    return got.items.map((item) => item.author ?? "");
  });
const BEFORE = [LENA, LENA, "Studio Quarterdeck", "", LENA, "Studio Quarterdeck", "", ""];

test("a name is corrected where it stands, and one Undo brings it back", async ({ page }) => {
  await show(page, 0);
  await expect(line(page)).toHaveText(`by${LENA}`);
  await line(page).hover();
  await line(page).getByRole("button", { name: "Edit Maker" }).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(LENA);
  await field(page).fill("  Mira Holt ");
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveText("byMira Holt");
  await expect(line(page).getByRole("button", { name: "Edit Maker" })).toBeFocused();
  await expect(toast(page)).toContainText("Saved the maker");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toHaveText(`by${LENA}`);
  expect(await makers(page)).toEqual(BEFORE);
});

test("Escape leaves the name as it was, and the picture stays open", async ({ page }) => {
  await show(page, 0);
  await line(page).hover();
  await line(page).getByRole("button", { name: "Edit Maker" }).click();
  await field(page).fill("Somebody Else");
  await page.keyboard.press("Escape");
  await expect(line(page)).toHaveText(`by${LENA}`);
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  expect(await makers(page)).toEqual(BEFORE);
});

test("where nobody is named no line stands, and an emptied name takes it away again", async ({
  page,
}) => {
  await show(page, 3);
  await expect(line(page)).toHaveCount(0);
  await addMaker(page);
  await field(page).fill("Ada Lind");
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveText("byAda Lind");
  await line(page).getByRole("button", { name: "Edit Maker" }).click();
  await field(page).fill("");
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveCount(0);
  await expect(page.locator("[data-offer]").first()).toBeFocused();
  await expect(toast(page).filter({ hasText: "Removed the maker" })).toHaveCount(1);
  expect(await makers(page)).toEqual(BEFORE);
});

test("a press on the name shows everything by them", async ({ page }) => {
  await show(page, 0);
  await name(page).click();
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator(".sq-shell-search .sq-search-input")).toHaveValue(LENA);
  await expect(page.locator(".sq-grid [role='option']")).toHaveCount(3);
});

test("several get one name from the menu, and one Undo gives each its own back", async ({
  page,
}) => {
  await openStory(page, "app-maker--several");
  const dialog = page.getByRole("dialog", { name: "Maker", exact: true });
  await expect(dialog).toContainText("The name goes on 8 selected items.");
  await expect(field(page)).toHaveValue("");
  await dialog.getByRole("button", { name: /^Lena Orsund/ }).click();
  await expect(field(page)).toHaveValue(LENA);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page)).toContainText("Set the maker of 8 items");
  expect(await makers(page)).toEqual(BEFORE.map(() => LENA));
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => makers(page)).toEqual(BEFORE);
});

test("the palette opens the field for the one on the stage", async ({ page }) => {
  await show(page, 0);
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("edit maker");
  await page
    .getByRole("option", { name: /Edit Maker/ })
    .first()
    .click();
  await expect(field(page)).toBeFocused();
});
