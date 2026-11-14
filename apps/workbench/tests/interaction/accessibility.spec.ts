import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The library's main surface through the accessibility tree, in WebKit and Chromium: Playwright's
// own ARIA snapshots and role-based locators only, no audit library.

const STORY = "app-shell--playground";

const grid = (page: Page) => page.getByRole("listbox", { name: "Library" });
/** The grid's own live region (selection counts). */
const gridLive = (page: Page) => page.locator(".sq-grid-live:not([data-announcer])");
/** The shell's live region (undo, the focused view). */
const announcer = (page: Page) => page.locator("[data-announcer]");

async function total(page: Page): Promise<number> {
  return page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
}

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("landmarks lead to the rail, the toolbar and the grid", async ({ page }) => {
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Toolbar" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listbox", { name: "Library" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Toolbar" })).toMatchAriaSnapshot(`
    - region "Toolbar":
      - navigation "Mode":
        - link "Library"
        - link "Collections"
        - link "Boards"
      - searchbox "Search this view"
      - toolbar "Library actions":
        - button "Card size"
        - 'button "Agents: none working"'
        - button "Add"
  `);
  // ARIA snapshots carry no aria-current, so the current mode is checked on the link.
  await expect(
    page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name: "Library" }),
  ).toHaveAttribute("aria-current", "page");
});

test("the rail is navigation with the current destination marked", async ({ page }) => {
  const views = page.getByRole("navigation", { name: "Library views" });
  await expect(views).toMatchAriaSnapshot(`
    - navigation "Library views":
      - link "All"
      - link /^Inbox(, \\d+)?$/
      - link "Rediscover"
      - link "Hidden"
      - link "Trash"
  `);
  await expect(views.getByRole("link", { name: "All", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // The count is part of the name, set apart from the label.
  const inbox = views.getByRole("link", { name: /^Inbox/ });
  const count = await inbox.locator(".sq-rail-count").count();
  if (count > 0) await expect(inbox).toHaveAccessibleName(/^Inbox, \d+$/);
  await inbox.click();
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(views.getByRole("link", { name: "All", exact: true })).not.toHaveAttribute(
    "aria-current",
  );
  // Collections are their own named group.
  const collections = page.getByRole("navigation", { name: "Collections" });
  if ((await collections.count()) > 0) {
    await expect(collections.getByRole("link").first()).toBeVisible();
  }
});

test("a card has a role, a useful name, its position and its selection state", async ({ page }) => {
  const n = await total(page);
  const cards = grid(page).getByRole("option");
  const first = cards.first();
  await expect(first).toHaveAttribute("aria-posinset", "1");
  await expect(first).toHaveAttribute("aria-setsize", String(n));
  await expect(first).toHaveAttribute("aria-selected", "false");
  // Every mounted card is named, never by its id, and its image is not read a second time.
  const named = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [...document.querySelectorAll<HTMLElement>(".sq-grid [role='option']")].map((el) => ({
      name: el.getAttribute("aria-label") ?? "",
      id: String(ctl?.rows.idAt(Number(el.dataset.idx)) ?? ""),
    }));
  });
  expect(named.length).toBeGreaterThan(0);
  for (const { name, id } of named) {
    expect(name.trim()).not.toBe("");
    expect(name).not.toContain(id);
    expect(name).not.toMatch(/^[0-9a-f]{16,}/i);
  }
  const name = named[0]?.name ?? "";
  const snap = await first.ariaSnapshot();
  expect(snap).not.toContain("img");
  await expect(cards.first()).toMatchAriaSnapshot(`- option ${JSON.stringify(name)}`);
  await expect(grid(page).getByRole("option", { name, exact: true }).first()).toBeVisible();
});

test("a card can be pressed the way assistive technology presses it", async ({ page }) => {
  const first = grid(page).getByRole("option").first();
  const second = grid(page).getByRole("option").nth(1);
  // A press with no pointer before it (AXPress, a default action, element.click()).
  await first.dispatchEvent("click");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first).toBeFocused();
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(1);
  await expect(gridLive(page)).toHaveText("1 selected");
  // A second press adds to the selection, as Space does in a multi-select list.
  await second.dispatchEvent("click");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(2);
  await expect(gridLive(page)).toHaveText("2 selected");
  await expect(page.getByRole("toolbar", { name: "Selection" })).toMatchAriaSnapshot(`
    - toolbar "Selection":
      - text: 2 selected
      - button "Clear selection"
      - button "Tag"
      - button "Hide"
      - button "Move to Trash"
  `);
  // Pressing a selected card takes it out again; clearing is announced.
  await first.dispatchEvent("click");
  await second.dispatchEvent("click");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(0);
  await expect(gridLive(page)).toHaveText("Selection cleared");
});

test("a real click still selects just that card", async ({ page }) => {
  const cards = grid(page).getByRole("option");
  await cards.nth(1).click();
  await cards.nth(2).click();
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(1);
  await expect(cards.nth(2)).toHaveAttribute("aria-selected", "true");
});

test("opening, stepping and closing the focused view is announced", async ({ page }) => {
  await expect(grid(page)).toHaveAccessibleDescription(/Return to open/);
  const first = grid(page).getByRole("option").first();
  const name = (await first.getAttribute("aria-label")) ?? "";
  await first.focus();
  await page.keyboard.press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  await expect(announcer(page)).toHaveText(`Opened ${name}`);
  await expect(inspector.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Close" })).toBeVisible();
  // J steps to the next item, which is read by name.
  const next =
    (await page.locator(".sq-grid [aria-posinset='2']").getAttribute("aria-label")) ?? "";
  await page.keyboard.press("j");
  await expect(announcer(page)).toHaveText(next);
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
});

test("a save, a move to Trash and an undo are announced", async ({ page }) => {
  const before = await total(page);
  const notifications = page.getByRole("region", { name: "Notifications" });
  await expect(notifications).toHaveAttribute("aria-live", "polite");
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", { inputs: [{ kind: "note", text: "x" }] }),
  );
  await expect.poll(() => total(page)).toBe(before + 1);
  await grid(page).getByRole("option").first().click();
  await page.keyboard.press("Delete");
  await expect(notifications).toContainText("Moved 1 item to Trash");
  await notifications.getByRole("button", { name: "Undo" }).click();
  await expect(announcer(page)).toHaveText("Undone");
  await expect.poll(() => total(page)).toBe(before + 1);
});

test("the card size menu exposes which size is chosen", async ({ page }) => {
  await page.getByRole("button", { name: "Card size" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemradio", { name: "Medium" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(menu.getByRole("menuitemradio", { name: "Small" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await menu.getByRole("menuitemradio", { name: "Large" }).click();
  await page.getByRole("button", { name: "Card size" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Large" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
