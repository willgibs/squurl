// The menu of a row in the sidebar: a collection's and a board's have on their row what their own page
// gives them, and a name is written where it stands.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const open = (page: Page) => openStory(page, "app-boards--library");
const list = (page: Page, name: string) => page.getByRole("navigation", { name });
const row = (page: Page, of: string, name: string) =>
  list(page, of).getByRole("link", { name, exact: true });
const names = (page: Page, of: string) => list(page, of).locator(".sq-rail-label");
const items = (page: Page) => page.getByRole("menuitem");
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
/** The library behind the sidebar is as it was. */
const stays = (page: Page) =>
  expect(
    page.locator(".sq-shell-rail").getByRole("link", { name: "All", exact: true }),
  ).toHaveAttribute("aria-current", "page");

test("a collection's row has the menu of its page", async ({ page }) => {
  await open(page);
  const [first, second] = await names(page, "Collections").allTextContents();
  if (!first || !second) throw new Error("two collections");
  await row(page, "Collections", second).click({ button: "right" });
  await expect(items(page)).toHaveText([
    "Open",
    "Play",
    "Rename",
    "Color…",
    "New Board from Collection",
    "Move Up",
    "Move Down",
    "Move Into",
    "Hide",
    "Delete Collection",
  ]);
  // While it is open one sees whose it is.
  await expect(row(page, "Collections", second)).toHaveAttribute("data-menu-open", "");
  await item(page, "Move Up").click();
  await expect(names(page, "Collections").first()).toHaveText(second);
  await expect(row(page, "Collections", second)).not.toHaveAttribute("data-menu-open", "");
  await stays(page);
});

test("a board's row has the menu of its card", async ({ page }) => {
  await open(page);
  await row(page, "Boards", "Letterforms").click({ button: "right" });
  await expect(items(page)).toHaveText(["Open", "Rename", "Move to Trash"]);
  await item(page, "Move to Trash").click();
  await expect(row(page, "Boards", "Letterforms")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Boards", "Letterforms")).toBeVisible();
  await stays(page);
});

test("a row is renamed in its place, by the keys alone", async ({ page }) => {
  await open(page);
  const [first] = await names(page, "Collections").allTextContents();
  if (!first) throw new Error("a collection");
  const box = await row(page, "Collections", first).boundingBox();
  await row(page, "Collections", first).press("Shift+F10");
  await item(page, "Rename").press("Enter");
  const field = page.getByRole("textbox", { name: `Rename ${first}` });
  await expect(field).toBeFocused();
  // The row keeps its height: nothing under it moves.
  expect((await list(page, "Collections").locator("[data-naming]").boundingBox())?.height).toBe(
    box?.height,
  );
  await page.keyboard.type("Things");
  await page.keyboard.press("Enter");
  await expect(row(page, "Collections", "Things")).toBeFocused();

  await row(page, "Boards", "Letterforms").press("Control+Enter");
  await item(page, "Rename").press("Enter");
  await page.keyboard.type("Not this");
  await page.keyboard.press("Escape");
  await expect(row(page, "Boards", "Letterforms")).toBeFocused();
  await stays(page);
});

test("a collection deleted from its row while it shows gives way to the library", async ({
  page,
}) => {
  await open(page);
  const [first] = await names(page, "Collections").allTextContents();
  if (!first) throw new Error("a collection");
  await row(page, "Collections", first).click();
  await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
  await row(page, "Collections", first).click({ button: "right" });
  await item(page, "Delete Collection").click();
  await expect(row(page, "Collections", first)).toHaveCount(0);
  await stays(page);
  await expect(page.getByRole("heading", { level: 1, name: first })).toHaveCount(0);
});
