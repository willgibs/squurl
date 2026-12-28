// A collection kept out of sight: hidden from its menu, found on top of Hidden, and brought back.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const open = (page: Page, story: string) => openStory(page, `app-hidden-collections--${story}`);
const nav = (page: Page) => page.getByRole("navigation", { name: "Collections" });
const rail = (page: Page, name: string) => nav(page).getByRole("link", { name });
const hiddenRow = (page: Page) => page.locator(".sq-shell-rail a[href='#hidden']");
const toast = (page: Page, text: string) => page.locator(".sq-toast", { hasText: text });
const shelves = (page: Page) => page.getByRole("list", { name: "Hidden collections" });
const shelf = (page: Page, name: string) => shelves(page).getByRole("link", { name });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
/** How many items the grid itself has, not how many the core would answer. */
const cards = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.rows.count ?? 0);

test("its menu hides it, a message says where it went, and Undo brings it back", async ({
  page,
}) => {
  await open(page, "before");
  await expect.poll(() => cards(page)).toBeGreaterThan(0);
  const before = await cards(page);
  await expect(hiddenRow(page)).toHaveCount(0);
  await rail(page, "Northlight").click({ button: "right" });
  await item(page, "Hide").click();
  const said = toast(page, "Northlight and Campaign inside it are in Hidden now");
  await expect(said).toBeVisible();
  await expect(said).toContainText("items in them are also in Posters and stay in sight");
  await expect(rail(page, "Northlight")).toHaveCount(0);
  await expect(rail(page, "Campaign")).toHaveCount(0);
  await expect(hiddenRow(page)).toBeVisible();
  await expect.poll(() => cards(page)).toBeLessThan(before);

  await said.getByRole("button", { name: "Undo" }).click();
  await expect(rail(page, "Northlight")).toBeVisible();
  await expect(rail(page, "Campaign")).toBeVisible();
  await expect(hiddenRow(page)).toHaveCount(0);
  await expect.poll(() => cards(page)).toBe(before);
});

test("Hidden has it on top, it opens there, and Unhide leaves its page open", async ({ page }) => {
  await open(page, "before");
  await rail(page, "Harbor Museum").click({ button: "right" });
  await item(page, "Hide").click();
  await hiddenRow(page).click();
  await expect(shelf(page, "Harbor Museum")).toHaveAccessibleName(/2 collections inside$/);
  await shelf(page, "Harbor Museum").click();
  const head = page.locator(".sq-shell-head");
  await expect(head.getByRole("heading")).toHaveText("Hidden / Harbor Museum");
  // The sidebar shows where one is, and still does not name it.
  await expect(hiddenRow(page)).toHaveAttribute("aria-current", "page");
  await expect(rail(page, "Harbor Museum")).toHaveCount(0);

  await head.getByRole("link", { name: /^Signs/ }).click();
  await expect(head.getByRole("heading")).toHaveText("Harbor Museum / Signs");
  await expect(head).toContainText("Hidden with Harbor Museum");
  await expect(head.getByRole("button", { name: "Unhide" })).toHaveCount(0);

  await head.getByRole("link", { name: "Harbor Museum" }).click();
  await head.getByRole("button", { name: "Unhide" }).click();
  await expect(toast(page, "Harbor Museum is back where it was")).toBeVisible();
  await expect(rail(page, "Harbor Museum")).toHaveAttribute("aria-current", "page");
  await expect(head.getByRole("heading")).toHaveText("Harbor Museum");
  await expect(hiddenRow(page)).toHaveCount(0);
});

test("its shelf, its page and the message count what one sees in it", async ({ page }) => {
  await open(page, "before");
  // One of its items is hidden itself, and some are in Posters too.
  const [seen, held] = await page.evaluate(async () => {
    const w = window.__hidden;
    if (!w) throw new Error("no library");
    const id = w.id("Harbor Museum");
    const filter = { collectionIds: [id] };
    const { rows } = await w.agent.call("items.query", { filter });
    await w.agent.call("items.hide", { ids: [rows[0]?.[0] as never] });
    for (const c of ["Floor plans", "Signs"])
      await w.agent.call("collections.delete", { id: w.id(c) });
    await w.agent.call("collections.addItems", {
      id: w.id("Posters"),
      itemIds: [rows[1]?.[0] as never, rows[2]?.[0] as never],
    });
    const { total } = await w.agent.call("items.query", { filter });
    const { collections } = await w.agent.call("collections.list", {});
    return [total, collections.find((c) => c.id === id)?.itemCount];
  });
  expect(held).toBe((seen ?? 0) + 1);
  await rail(page, "Harbor Museum").click({ button: "right" });
  await item(page, "Hide").click();
  await expect(toast(page, "Harbor Museum is in Hidden now")).toContainText(
    `of its ${seen} items are also in Posters`,
  );
  await hiddenRow(page).click();
  await expect(shelf(page, "Harbor Museum")).toHaveAccessibleName(`Harbor Museum, ${seen} items`);
  await shelf(page, "Harbor Museum").click();
  await expect(page.locator(".sq-shell-head-facts")).toContainText(`${seen} items`);
});

test("hidden from its own page, the page gives way to the library", async ({ page }) => {
  await open(page, "before");
  await rail(page, "Northlight").click();
  await page.getByRole("button", { name: "Actions for Northlight" }).click();
  await item(page, "Hide").click();
  await expect(toast(page, "are in Hidden now")).toBeVisible();
  await expect(page.locator(".sq-shell-rail a[href='#all']")).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("by the keys alone: a shelf's menu unhides, and one hidden with another has no such item", async ({
  page,
}) => {
  await open(page, "one");
  const link = shelf(page, "Northlight");
  await link.press("Shift+F10");
  await expect(item(page, "Move Up")).toHaveCount(0);
  await item(page, "Unhide").press("Enter");
  await expect(rail(page, "Northlight")).toBeVisible();
  await expect(shelves(page)).toHaveCount(0);

  await open(page, "inside");
  await page.getByRole("button", { name: "Actions for Campaign" }).click();
  await expect(item(page, "Delete Collection")).toBeVisible();
  await expect(item(page, "Unhide")).toHaveCount(0);
  await expect(item(page, "Hide")).toHaveCount(0);
});

test("search, the palette and pickers do not know it", async ({ page }) => {
  await open(page, "one");
  await page.keyboard.press("Meta+k");
  const field = page.locator(".sq-palette-layer input");
  await field.fill("Northl");
  await expect(page.locator(".sq-palette-layer")).not.toContainText("Northlight");
});

test("deleted while it is hidden, its items come into sight, and that is said", async ({
  page,
}) => {
  await open(page, "one");
  const go = (view: string) => page.locator(`.sq-shell-rail a[href='#${view}']`).click();
  await go("all");
  await expect.poll(() => cards(page)).toBeGreaterThan(0);
  const before = await cards(page);
  await go("hidden");
  await shelf(page, "Northlight").click({ button: "right" });
  await item(page, "Delete Collection").click();
  await expect(toast(page, "Its items are in sight again")).toBeVisible();
  await go("all");
  await expect.poll(() => cards(page)).toBeGreaterThan(before);
});

test("the Inbox does not name the hidden collection that new items go to", async ({ page }) => {
  await open(page, "the-inbox");
  const line = page.locator(".sq-shell-view-line");
  await expect(line).toContainText("New items go to a hidden collection");
  await expect(page.locator(".sq-shell")).not.toContainText("Northlight");
  await line.getByRole("link", { name: "a hidden collection" }).click();
  await expect(page.locator(".sq-shell-head").getByRole("heading")).toContainText("Northlight");
});
