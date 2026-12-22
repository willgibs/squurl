import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The Collections mode end to end on the mock core, with real pointer and keyboard events, in
// WebKit and Chromium. Waits are on state, never on time.

const PLAYGROUND = "app-collections--playground";

const board = (page: Page) => page.getByRole("list", { name: "Collections" });
const card = (page: Page, name: string) =>
  board(page).getByRole("link", { name: new RegExp(`^${name},`) });
const names = (page: Page) => board(page).locator(".sq-collection-title").allTextContents();
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

/** Items in a collection, by name, read from the core. */
async function countOf(page: Page, name: string): Promise<number> {
  return page.evaluate(async (n) => {
    const client = window.__collectionsMock?.client;
    const list = (await client?.call("collections.list"))?.collections ?? [];
    return list.find((c) => c.name === n)?.itemCount ?? -1;
  }, name);
}

async function toCollections(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(board(page)).toBeVisible();
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
}

async function focusCard(page: Page, c: Locator): Promise<void> {
  await c.focus();
  await expect(c).toBeFocused();
  void page;
}

test.beforeEach(async ({ page }) => {
  // Tall enough for every shelf of the sample: one out of view has no element to find.
  await page.setViewportSize({ width: 1280, height: 1500 });
  await openStory(page, PLAYGROUND);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("create from the toolbar and with Cmd+N, then undo", async ({ page }) => {
  await toCollections(page);
  const before = (await names(page)).length;
  await page.getByRole("button", { name: "New Collection" }).click();
  const field = page.getByRole("textbox", { name: "New collection name" });
  await expect(field).toBeFocused();
  await field.fill("Moodboard");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Created the collection Moodboard")).toBeVisible();
  await expect(card(page, "Moodboard")).toBeFocused();
  // Cmd+N from the Library mode opens the Collections mode with the field.
  await page.keyboard.press("ControlOrMeta+1");
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("textbox", { name: "New collection name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "New collection name" })).toHaveCount(0);
  expect((await names(page)).length).toBe(before + 1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(page, "Moodboard")).toHaveCount(0);
});

test("rename in place with F2; Escape cancels; Cmd+Z undoes", async ({ page }) => {
  await toCollections(page);
  const posters = card(page, "Posters");
  await focusCard(page, posters);
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Rename Posters" });
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(posters).toBeFocused();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Posters" }).fill("Prints");
  await page.keyboard.press("Enter");
  await expect(card(page, "Prints")).toBeFocused();
  await expect(page.getByText("Renamed Posters to Prints")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card(page, "Posters")).toBeVisible();
  await expect(card(page, "Prints")).toHaveCount(0);
});

const calls = (page: Page, command: string) =>
  page.evaluate((c) => window.__collectionsMock?.calls(c) ?? -1, command);

test("leaving the name field (a click elsewhere, Tab) keeps a new name once", async ({ page }) => {
  await toCollections(page);
  await focusCard(page, card(page, "Posters"));
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Posters" }).fill("Prints");
  // A click on the board's margin, away from every card.
  await page.locator(".sq-collections").click({ position: { x: 4, y: 4 } });
  await expect(card(page, "Prints")).toBeVisible();
  await expect(page.locator(".sq-collection-field")).toHaveCount(0);
  expect(await calls(page, "collections.update")).toBe(1);
  await focusCard(page, card(page, "Swiss"));
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Swiss" }).fill("Zurich");
  await page.keyboard.press("Tab");
  await expect(card(page, "Zurich")).toBeVisible();
  await expect(page.locator(".sq-collection-field")).toHaveCount(0);
  expect(await calls(page, "collections.update")).toBe(2);
  // Focus stays where Tab took it, never pulled back to the renamed card.
  await expect(card(page, "Zurich")).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.tagName ?? "BODY")).not.toBe("BODY");
});

test("leaving with an empty or unchanged name closes the field and keeps the old name", async ({
  page,
}) => {
  await toCollections(page);
  for (const text of ["  ", "Posters"]) {
    await focusCard(page, card(page, "Posters"));
    await page.keyboard.press("F2");
    await page.getByRole("textbox", { name: "Rename Posters" }).fill(text);
    await page.keyboard.press("Tab");
    await expect(page.locator(".sq-collection-field")).toHaveCount(0);
    await expect(card(page, "Posters")).toBeVisible();
  }
  // A new collection left empty is not made.
  const before = (await names(page)).length;
  await page.getByRole("button", { name: "New Collection" }).click();
  await expect(page.getByRole("textbox", { name: "New collection name" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".sq-collection-field")).toHaveCount(0);
  expect((await names(page)).length).toBe(before);
  expect(await calls(page, "collections.update")).toBe(0);
  expect(await calls(page, "collections.create")).toBe(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a held Return in the name field renames once", async ({ page }) => {
  await toCollections(page);
  await focusCard(page, card(page, "Posters"));
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Posters" }).fill("Prints");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  // The repeat neither renames again nor opens the card that took focus.
  await expect(card(page, "Prints")).toBeFocused();
  await expect(board(page)).toBeVisible();
  expect(await calls(page, "collections.update")).toBe(1);
});

test("after a held Return is let go, F2 and Return rename again; a name stops at 200", async ({
  page,
}) => {
  await toCollections(page);
  await focusCard(page, card(page, "Posters"));
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Posters" }).fill("Prints");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(card(page, "Prints")).toBeFocused();
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Rename Prints" });
  await field.fill("p".repeat(250));
  await expect(field).toHaveValue("p".repeat(200));
  await page.keyboard.press("Enter");
  await expect(card(page, "p".repeat(200))).toBeVisible();
  expect(await calls(page, "collections.update")).toBe(2);
});

// The sample's collections, in order: Typography, Motion (inside Typography), Interiors,
// Posters, Swiss, Color studies. These tests use top-level collections with no children.
const swap = (list: string[], i: number, j: number) => {
  const out = [...list];
  const [x] = out.splice(i, 1);
  out.splice(j, 0, x as string);
  return out;
};

test("delete with the key moves focus on; Undo brings it back with its saves", async ({ page }) => {
  await toCollections(page);
  const items = await countOf(page, "Posters");
  await focusCard(page, card(page, "Posters"));
  await page.keyboard.press("Delete");
  await expect(page.getByText("Deleted the collection Posters")).toBeVisible();
  await expect(card(page, "Posters")).toHaveCount(0);
  await expect(card(page, "Swiss")).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(page, "Posters")).toBeVisible();
  await expect.poll(() => countOf(page, "Posters")).toBe(items);
});

test("reorder by dragging and by keyboard, each undoable", async ({ page }) => {
  await toCollections(page);
  const order = await names(page);
  const at = order.indexOf("Interiors");
  // Drag Interiors down past Swiss, two places on: its name passes the middle of Swiss's shelf.
  const from = await card(page, "Interiors").boundingBox();
  const to = await card(page, "Swiss").boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 20, { steps: 4 });
  // The page scrolls under a shelf held at its foot, so the pointer goes no further than it must.
  await page.mouse.move(to.x + 20, to.y - 60, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText("Moved Interiors")).toBeVisible();
  await expect.poll(() => names(page)).toEqual(swap(order, at, at + 2));
  // Opening on the drop is suppressed: still in the Collections mode.
  await expect(board(page)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => names(page)).toEqual(order);
  // Option+Down moves the focused shelf one place down and keeps focus on it.
  await focusCard(page, card(page, "Interiors"));
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => names(page)).toEqual(swap(order, at, at + 1));
  await expect(card(page, "Interiors")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => names(page)).toEqual(order);
});

test("the card menu sets a color and is reachable from the keyboard", async ({ page }) => {
  await toCollections(page);
  const swiss = card(page, "Swiss");
  await focusCard(page, swiss);
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Actions for Swiss" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(swiss).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Color…" }).click();
  await page.getByRole("button", { name: "Cobalt" }).click();
  await expect(page.getByText("Changed the color of Swiss")).toBeVisible();
  await expect(card(page, "Swiss")).toHaveAccessibleName(/, Cobalt$/);
  await expect(card(page, "Swiss")).toBeFocused();
});

test("arrows move between shelves and Enter opens a collection", async ({ page }) => {
  await toCollections(page);
  const order = await names(page);
  await focusCard(page, card(page, order[0] as string));
  await page.keyboard.press("ArrowDown");
  await expect(card(page, order[1] as string)).toBeFocused();
  await page.keyboard.press("End");
  await expect(card(page, order[order.length - 1] as string)).toBeFocused();
  await page.keyboard.press("Home");
  const first = order[0] as string;
  const n = await countOf(page, first);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox", { name: "Collection" })).toBeVisible();
  await expect(page.getByRole("link", { name: first, exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect.poll(() => total(page)).toBe(n);
});

test("add the selection from the selection bar and from the context menu", async ({ page }) => {
  const before = await countOf(page, "Swiss");
  await page.getByRole("option").nth(0).click();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await bar.getByRole("button", { name: "Add to Collection" }).click();
  await page.getByRole("menuitem", { name: "Swiss" }).click();
  await expect(page.getByText("Added 1 item to Swiss")).toBeVisible();
  // The context menu acts on the card it opens on.
  await page.getByRole("option").nth(5).click({ button: "right" });
  await expect(page.getByRole("option").nth(5)).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("menu", { name: "1 selected item" })
    .getByRole("menuitem", { name: "Add to Collection" })
    .click();
  await page
    .getByRole("menu", { name: "Add to Collection" })
    .getByRole("menuitemcheckbox", { name: "Swiss" })
    .click();
  await expect(page.getByText("Added 1 item to Swiss")).toHaveCount(2);
  await expect.poll(() => countOf(page, "Swiss")).toBeGreaterThan(before);
  // Undo takes the newest one back.
  const after = await countOf(page, "Swiss");
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => countOf(page, "Swiss")).toBeLessThan(after);
});

test("drag saves onto a collection in the rail", async ({ page }) => {
  await page.getByRole("option").nth(1).click();
  await page
    .getByRole("option")
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  const target = page.getByRole("link", { name: "Interiors", exact: true });
  const from = await page.getByRole("option").nth(2).boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 10 });
  await expect(target).toHaveAttribute("data-drop-target", "");
  await page.mouse.up();
  await expect(page.getByText("Added 2 items to Interiors")).toBeVisible();
  await expect(target).not.toHaveAttribute("data-drop-target", "");
});

test("remove saves from an open collection; undo puts them back", async ({ page }) => {
  // Two saves go into Swiss first (from an agent), so there is something to remove.
  await page.evaluate(async () => {
    const m = window.__collectionsMock;
    const list = (await m?.client.call("collections.list"))?.collections ?? [];
    const swiss = list.find((c) => c.name === "Swiss");
    const rows = (await m?.client.call("items.query", { filter: {}, limit: 2 }))?.rows ?? [];
    const itemIds = rows.map((r) => r[0]);
    if (swiss) await m?.agent.call("collections.addItems", { id: swiss.id, itemIds });
  });
  await toCollections(page);
  await card(page, "Swiss").click();
  await expect(page.getByRole("listbox", { name: "Collection" })).toBeVisible();
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  const before = await total(page);
  await page.getByRole("option").first().click();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Remove from Swiss" })
    .click();
  await expect(page.getByText("Removed 1 item from Swiss")).toBeVisible();
  await expect.poll(() => total(page)).toBe(before - 1);
  // The toast's Undo (the agent's additions give the collection a line with an Undo of its own).
  await page
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect.poll(() => total(page)).toBe(before);
  // The context menu offers removal and a cover too.
  await page.getByRole("option").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Use as Cover" }).click();
  await expect(page.getByText("Set the cover of Swiss")).toBeVisible();
});

test("a new collection for the selection, from the context menu's dialog", async ({ page }) => {
  await page.getByRole("option").nth(0).click();
  await page.getByRole("option").nth(0).focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Add to Collection" }).click();
  await page.getByRole("menuitem", { name: "New Collection…" }).click();
  const dialog = page.getByRole("dialog", { name: "New Collection" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Collection name" }).fill("Picked");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added 1 item to the new collection Picked")).toBeVisible();
  await expect.poll(() => countOf(page, "Picked")).toBe(1);
  // One Undo takes back both the add and the collection.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => countOf(page, "Picked")).toBe(-1);
});

test("a partial failure says how much went in and undoes that part", async ({ page }) => {
  await openStory(page, "app-collections--partial-failure");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  const before = await countOf(page, "Motion");
  // Every save, sent in runs of three; the second run fails.
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+a");
  const n = await total(page);
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Add to Collection" })
    .click();
  await page.getByRole("menuitem", { name: "Motion" }).click();
  await expect(
    page.getByText(`Added 3 items to Motion. ${n - 3} items could not be changed`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => countOf(page, "Motion")).toBe(before);
});
