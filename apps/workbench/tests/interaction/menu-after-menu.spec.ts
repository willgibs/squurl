import { expect, type Locator, type Page, test } from "@playwright/test";
import { atRest, openStory } from "../helpers/story.ts";

// A menu gives the focus back only when it has left the page, a moment after it closed. Whoever
// is quick has gone on to something else by then, and that keeps the focus. The leaving menu is
// held at its last moment here, so that nothing depends on how quick the machine is.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const bar = (page: Page) => board(page).locator(".sq-board-bar");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const row = (page: Page, name: string | RegExp) =>
  page.locator("[role='menu'][data-open]").getByRole("menuitem", { name });

const LEAVING = "[role='menu'][data-closed], .sq-popover[data-closed]";
/** The menu that is open now takes a minute to fade when it closes, or until `letGo`. */
async function holdClosing(page: Page): Promise<void> {
  // One that has not come in yet has nothing to fade from.
  await atRest(page.locator("[role='menu'][data-open]"));
  await page.evaluate((leaving) => {
    const style = document.head.appendChild(document.createElement("style"));
    style.id = "hold-closing";
    style.textContent = `:is(${leaving}) { transition-duration: 60s !important; }`;
  }, LEAVING);
}
async function letGo(page: Page): Promise<void> {
  const leaving = page.locator(LEAVING);
  await expect(leaving).toHaveCount(1);
  await leaving.evaluate((el) => {
    document.getElementById("hold-closing")?.remove();
    for (const fade of el.getAnimations()) fade.finish();
  });
  await expect(leaving).toHaveCount(0);
  // The focus is given back within the frames that follow.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

async function openBoard(page: Page): Promise<void> {
  await openStory(page, "app-boards--open");
  await expect(surface(page)).toBeFocused();
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
/** Chooses three pictures. */
async function choose(page: Page): Promise<void> {
  const pictures = board(page).locator("[data-node-id]:has(img)");
  await expect.poll(() => pictures.count()).toBeGreaterThan(2);
  for (const n of [0, 1, 2]) await pictures.nth(n).click(n > 0 ? { modifiers: ["Shift"] } : {});
}
const holdsFocus = (popup: Locator) => popup.evaluate((el) => el.contains(document.activeElement));

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("a menu opened just after another stays, and what is chosen in it is done", async ({
  page,
}) => {
  await openBoard(page);
  await choose(page);
  await bar(page).getByRole("button", { name: "Align", exact: true }).click();
  await holdClosing(page);
  await row(page, "Top").click();
  await bar(page).getByRole("button", { name: "Tidy Up" }).click();
  await expect(row(page, "Columns")).toBeVisible();
  await letGo(page);
  await expect(row(page, "Columns")).toBeVisible();
  // It has the keys as well: a menu that only looks open is no use to them.
  await expect.poll(() => holdsFocus(page.locator("[role='menu'][data-open]"))).toBe(true);
  await row(page, "Columns").click();
  await expect
    .poll(() => page.evaluate(() => (window.__boards?.sent ?? []).map((s) => s.command)))
    .toContain("boards.arrange");
  // With nothing opened since, the focus goes back to the board.
  await expect(surface(page)).toBeFocused();
});

test("a popover opened just after a menu stays", async ({ page }) => {
  await openBoard(page);
  await board(page).getByRole("button", { name: "Zoom", exact: true }).click();
  await holdClosing(page);
  await row(page, "100%").click();
  await bar(page).getByRole("button", { name: "Color" }).click();
  const colors = page.locator(".sq-popover[data-open]");
  await expect(colors).toBeVisible();
  await letGo(page);
  await expect(colors).toBeVisible();
  await expect.poll(() => holdsFocus(colors)).toBe(true);
  await expect(bar(page).getByRole("button", { name: "Color" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a title that is ready to type in keeps the words", async ({ page }) => {
  await openBoard(page);
  await choose(page);
  await board(page).getByRole("button", { name: "Zoom", exact: true }).click();
  await holdClosing(page);
  await row(page, "Fit Board").click();
  await bar(page).getByRole("button", { name: "Frame", exact: true }).click();
  const title = board(page).getByRole("textbox", { name: "Frame title" });
  await expect(title).toBeFocused();
  await letGo(page);
  await expect(title).toBeFocused();
  await page.keyboard.type("Title pages");
  await expect(title).toHaveText("Title pages");
});

test("a field that is typed in keeps the words, whatever else the menu was for", async ({
  page,
}) => {
  await openBoard(page);
  await board(page).getByRole("button", { name: "Zoom", exact: true }).click();
  await holdClosing(page);
  await row(page, "Fit Board").click();
  await page.keyboard.press("Meta+f");
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await expect(search).toBeFocused();
  await letGo(page);
  await page.keyboard.type("red");
  await expect(search).toHaveValue("red");
});

test("a popover of the toolbar opened just after its View menu stays", async ({ page }) => {
  await openStory(page, "app-boards--page");
  const tools = page.getByRole("toolbar", { name: "Library actions" });
  await tools.getByRole("button", { name: "View" }).click();
  await holdClosing(page);
  await page.locator("[role='menu'][data-open]").getByRole("menuitemradio").last().click();
  await tools.getByRole("button", { name: /is connected$/ }).click();
  const agents = page.getByRole("dialog", { name: "Agents" });
  await expect(agents).toBeVisible();
  await letGo(page);
  await expect(agents).toBeVisible();
  await expect.poll(() => holdsFocus(agents)).toBe(true);
});

test("the View menu of a collection opened just after filing into it stays", async ({ page }) => {
  await openStory(page, "app-collections--playground");
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "Add to Collection" }).click();
  await holdClosing(page);
  await row(page, "Posters").click();
  // The bar goes with the selection, and its menu has nothing of its own to give the focus back to.
  await page
    .locator(".sq-shell-rail")
    .getByRole("link", { name: /^Posters/ })
    .click();
  await expect(page.locator(".sq-shell-selection[data-open]")).toHaveCount(0);
  await page.getByRole("button", { name: "View", exact: true }).click();
  const view = page.locator("[role='menu'][data-open]");
  await expect(view.getByRole("menuitemradio").first()).toBeVisible();
  await letGo(page);
  await expect(view.getByRole("menuitemradio").first()).toBeVisible();
  await expect.poll(() => holdsFocus(view)).toBe(true);
});
