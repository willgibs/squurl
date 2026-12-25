import { expect, type Locator, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The way round the window by keyboard: few stops of Tab, however much there is; the arrows inside
// what is one stop; and F6 or Control Tab from one part to the next, from wherever the focus is.

const card = (page: Page, n: number) => page.locator(`.sq-grid [aria-posinset='${n}']`);
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Library views" });
const link = (at: Locator, name: string | RegExp) =>
  at.getByRole("link", typeof name === "string" ? { name, exact: true } : { name });
// The board that is open: the page behind it draws small ones.
const surface = (page: Page) => page.locator(".sq-board-host > .sq-board");
const chosen = (page: Page) =>
  page
    .locator(".sq-board-host [data-node-id][aria-selected='true']")
    .evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.nodeId));
const back = (key: string) => key.replace("Tab", "Shift+Tab");

/** The part of the window that has the focus. */
const place = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    const parts: Record<string, string> = {
      ".sq-toast": "message",
      ".sq-grid": "pictures",
      ".sq-shell-selection": "selection's bar",
      ".sq-shell-rail-hide": "sidebar's button",
      ".sq-rail": "sidebar",
      ".sq-mode": "places",
      ".sq-search": "search",
      ".sq-board-bar": "board's bar",
      ".sq-board-host": "board",
      ".sq-toolbar-actions": "actions",
    };
    return Object.entries(parts).find(([sel]) => at?.closest(sel))?.[1] ?? at?.localName;
  });

test("one round by Tab is six stops with more than thirty collections", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-dragging--many-collections");
  expect(await sidebar(page).getByRole("link").count()).toBeGreaterThan(30);
  await card(page, 1).focus();
  const round = [await place(page)];
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press(tabKey(browserName));
    round.push(await place(page));
  }
  expect(round).toEqual(["pictures", "sidebar's button", "sidebar", "places", "search", "actions"]);
});

test("the bar of what is selected is the next stop after the pictures", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-shell--playground");
  await card(page, 1).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-shell-selection[data-open]")).toBeVisible();
  await page.keyboard.press(tabKey(browserName));
  expect(await place(page)).toBe("selection's bar");
  await page.keyboard.press(back(tabKey(browserName)));
  await expect(card(page, 2)).toBeFocused();
});

test("up and down go through the sidebar, over its sections, and stay at its ends", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-views--inbox-open");
  const rows = sidebar(page);
  await link(rows, "All").focus();
  await page.keyboard.press("ArrowUp");
  await expect(link(rows, "All")).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await expect(link(rows, "Go to Collections")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(link(rows, "Typography")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await expect(link(rows, "Trash")).toBeFocused();
  // Left and come back to, it is on the page that shows.
  await page.keyboard.press(tabKey(browserName));
  expect(await place(page)).toBe("places");
  await page.keyboard.press(back(tabKey(browserName)));
  await expect(rows.locator("[aria-current='page']")).toBeFocused();
});

test("on the Collections page F6 comes to its heading in the sidebar", async ({ page }) => {
  await openStory(page, "app-views--inbox-open");
  const heading = link(sidebar(page), "Go to Collections");
  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(heading).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("F6");
  expect(await place(page)).toBe("places");
  await page.keyboard.press("Shift+F6");
  await expect(heading).toBeFocused();
});

test("F6 goes from part to part, Shift F6 back", async ({ page }) => {
  await openStory(page, "app-shell--playground");
  await card(page, 1).focus();
  const round: unknown[] = [];
  for (const key of ["F6", "F6", "F6", "Shift+F6", "Control+Tab", "Control+Shift+Tab"]) {
    await page.keyboard.press(key);
    round.push(await place(page));
  }
  expect(round).toEqual(["sidebar", "places", "pictures", "places", "pictures", "places"]);
});

for (const key of ["F6", "Control+Tab"]) {
  test(`a message that waits is first with ${key}, on its Undo, and is left for the next part`, async ({
    page,
  }) => {
    await openStory(page, "app-shell--playground");
    await card(page, 1).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Delete");
    const undo = page.locator(".sq-toast").getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await page.keyboard.press(key);
    await expect(undo).toBeFocused();
    expect(await undo.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
    await page.keyboard.press(key);
    expect(await place(page)).toBe("sidebar");
  });
}

test("on a board Control Shift Tab goes to the bar with what is chosen, and Control Tab back", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-boards--open");
  await expect(surface(page)).toBeFocused();
  // Shift Tab from the first thing is on the bar.
  await page.keyboard.press("Tab");
  await page.keyboard.press(back(tabKey(browserName)));
  expect(await place(page)).toBe("board's bar");
  await page.keyboard.press("Control+Tab");
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Tab");
  const held = await chosen(page);
  expect(held).toHaveLength(1);
  await page.keyboard.press("Control+Shift+Tab");
  expect(await place(page)).toBe("board's bar");
  expect(await chosen(page)).toEqual(held);
  await page.keyboard.press("Control+Tab");
  await expect(surface(page)).toBeFocused();
  expect(await chosen(page)).toEqual(held);
});

for (const key of ["Enter", "ArrowDown"]) {
  test(`${key} in the search goes to the first of what it finds, also right after the last letter`, async ({
    page,
  }) => {
    await openStory(page, "app-shell--playground");
    const all = await page.locator(".sq-grid").getAttribute("aria-label");
    await page.getByRole("searchbox").first().focus();
    await page.keyboard.type("kiln");
    await page.keyboard.press(key);
    await expect(card(page, 1)).toBeFocused();
    expect(all).toBeTruthy();
    expect((await card(page, 1).getAttribute("aria-label"))?.toLowerCase()).toContain("kiln");
  });
}

test("the tags are one stop: up and down from tag to tag, left and right in a row", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-settings--tags");
  const act = (row: number, which: "rename" | "delete") =>
    page.locator(".sq-tags-row").nth(row).locator(`[data-act='${which}']`);
  await act(0, "rename").focus();
  await page.keyboard.press("ArrowDown");
  await expect(act(1, "rename")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(act(1, "delete")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(act(0, "delete")).toBeFocused();
  await page.keyboard.press(back(tabKey(browserName)));
  expect(await page.evaluate(() => !document.activeElement?.closest(".sq-tags-list"))).toBe(true);
});
