import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The Inspector's Palette (round 10, board 3) in WebKit and Chromium: a swatch copies its value by
// click, by keyboard and from its menu, once on a double click, and says so for 1.5 s; the
// section arrives with `analysis.ready`. The page's clipboard is a recorder, set before the app.

declare global {
  interface Window {
    __copied: string[];
    __refuseCopy: boolean;
  }
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const section = (page: Page) =>
  panel(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Palette" }) });
const swatch = (page: Page, value: string) =>
  section(page).getByRole("button", { name: value, exact: true });
const copied = (page: Page) => page.evaluate(() => window.__copied);
const BOARD = ["#2E3FA8", "#F05A28", "#EDE6D8", "#1F2A44", "#D9C7A3"];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = [];
    window.__refuseCopy = false;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (window.__refuseCopy) throw new Error("Refused");
          window.__copied.push(text);
        },
      },
    });
    // The older copy command is refused with it, as when the page may not copy at all.
    const command = document.execCommand.bind(document);
    document.execCommand = (name: string, ...rest: unknown[]) =>
      name === "copy" && window.__refuseCopy
        ? false
        : command(name, ...(rest as [boolean?, string?]));
  });
});

test("a refused copy says so with the app's toast, and nothing says it was copied", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  await page.evaluate(() => {
    window.__refuseCopy = true;
  });
  await swatch(page, "#F05A28").click();
  const failed = page.locator(FRONT_TOAST, {
    hasText: "Could not copy",
  });
  await expect(failed).toBeVisible();
  await expect(page.locator(".sq-tooltip").filter({ hasText: "Copied #F05A28" })).toHaveCount(0);
  expect(await copied(page)).toEqual([]);
});

test("Shift+F10, the grid's key for a card's menu, opens a swatch's menu", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  const menu = page.getByRole("menu", { name: "#2E3FA8" });
  await swatch(page, "#2E3FA8").focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Copy" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect.poll(() => copied(page)).toEqual(["#2E3FA8"]);
  await expect(swatch(page, "#2E3FA8")).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(swatch(page, "#2E3FA8")).toBeFocused();
  // The menu key, the grid's other key for a card's menu, opens it as well.
  await page.keyboard.press("ContextMenu");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(swatch(page, "#2E3FA8")).toBeFocused();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("the swatches are buttons named by their values, in the palette's order", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  const buttons = section(page).getByRole("button");
  await expect(buttons).toHaveCount(5);
  for (const [i, value] of BOARD.entries()) {
    await expect(buttons.nth(i)).toHaveAccessibleName(value);
    await expect(buttons.nth(i)).toHaveText(value.slice(1));
  }
});

test("a click copies the value and says so for 1.5 s; a double click copies once", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#F05A28").click();
  await expect.poll(() => copied(page)).toEqual(["#F05A28"]);
  const tip = page.locator(".sq-tooltip").filter({ hasText: "Copied #F05A28" });
  await expect(tip).toBeVisible();
  await expect(page.locator("[aria-live='polite']", { hasText: "Copied #F05A28" })).toHaveCount(1);
  await expect(tip).toBeHidden({ timeout: 3000 });
  await swatch(page, "#2E3FA8").dblclick();
  await expect(page.locator(".sq-tooltip").filter({ hasText: "Copied #2E3FA8" })).toBeVisible();
  expect(await copied(page)).toEqual(["#F05A28", "#2E3FA8"]);
});

// Space is not tried: in the focused view it closes the view from any button (Shell's keys).
test("Tab reaches the next swatch and Return copies it", async ({ page, browserName }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#EDE6D8").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => copied(page)).toEqual(["#EDE6D8"]);
  await page.keyboard.press(tabKey(browserName));
  await expect(swatch(page, "#1F2A44")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => copied(page)).toEqual(["#EDE6D8", "#1F2A44"]);
  await expect(page.locator(".sq-tooltip").filter({ hasText: "Copied #1F2A44" })).toBeVisible();
});

test("the right-click menu has Copy, then Show items of this color", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#D9C7A3").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "#D9C7A3" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Copy", "Show Items of This Color"]);
  await menu.getByRole("menuitem", { name: "Copy" }).click();
  await expect.poll(() => copied(page)).toEqual(["#D9C7A3"]);
  await expect(menu).toBeHidden();
  await expect(page.locator(".sq-tooltip").filter({ hasText: "Copied #D9C7A3" })).toBeVisible();
});

test("an unread picture holds the Palette's place; its colors arrive with analysis.ready", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-pending");
  await expect(panel(page).getByRole("heading", { name: "Details" })).toBeVisible();
  // Blank swatches, nothing to press or read, and the section says it is still busy.
  await expect(section(page)).toHaveAttribute("aria-busy", "true");
  await expect(section(page).getByRole("button")).toHaveCount(0);
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(section(page).getByRole("button").first()).toBeVisible();
  // The mock's rule gives 3 to 5 colors; the order is the palette's, not reloaded.
  const count = await section(page).getByRole("button").count();
  expect(count).toBeGreaterThanOrEqual(3);
  await expect(section(page)).not.toHaveAttribute("aria-busy", "true");
  // The section sits after Note and before Details.
  await expect
    .poll(async () => (await panel(page).getByRole("heading").allInnerTexts()).slice(-3))
    .toEqual(["Note", "Palette", "Details"]);
});

test("the Inspector holds its shape while a picture is read: nothing above Details moves", async ({
  page,
}) => {
  // Looks pass 2, fault 7: no line that shows and then goes, and Palette and Similar at their final
  // height from the start. Every section's top, opened and then settled, to the pixel.
  await openStory(page, "app-inspector--edit-pending-similar");
  const tops = () =>
    panel(page)
      .locator("section")
      .evaluateAll((els) =>
        els.map((el) => {
          const name = el.querySelector("h3")?.textContent ?? el.className;
          return `${name.trim()} @ ${Math.round(el.getBoundingClientRect().top)}`;
        }),
      );
  await expect(panel(page).getByRole("heading", { name: "Details" })).toBeVisible();
  await expect(panel(page).locator("[aria-busy='true']")).toHaveCount(2);
  const opened = await tops();
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(section(page).getByRole("button").first()).toBeVisible();
  await expect(panel(page).locator(".sq-shell-similar-grid > button")).toHaveCount(1);
  await expect(panel(page).locator("[aria-busy='true']")).toHaveCount(0);
  await expect(panel(page).getByRole("heading", { name: "Text in Picture" })).toHaveCount(0);
  expect(await tops()).toEqual(opened);
});

test("a collection's color is a small rounded square, in its chip and in the list", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  const radius = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).borderRadius);
  expect(await radius(".sq-shell-chip-collection .sq-tag-swatch")).toBe("3px");
  await panel(page).getByRole("button", { name: "Add to a Collection" }).click();
  await expect(panel(page).getByRole("listbox")).toBeVisible();
  expect(await radius(".sq-shell-picklist-swatch")).toBe("3px");
});

test("a held Return copies once", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#EDE6D8").focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => copied(page)).toEqual(["#EDE6D8"]);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await copied(page)).toEqual(["#EDE6D8"]);
});

test("the menu's Copy gives the focus back to the swatch", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#D9C7A3").focus();
  await swatch(page, "#D9C7A3").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "#D9C7A3" });
  await menu.getByRole("menuitem", { name: "Copy" }).press("Enter");
  await expect(menu).toBeHidden();
  await expect(swatch(page, "#D9C7A3")).toBeFocused();
});

// The focused view's keys leave a menu inside it alone (round 10, decision 10): Escape closes the
// menu first and the view only on the next press.
test("Escape closes the menu and leaves the focused view open", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#D9C7A3").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "#D9C7A3" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(swatch(page, "#D9C7A3")).toBeFocused();
});

test("in the focused view a swatch's menu opened by keyboard keeps its keys", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  const count = page.locator(".sq-focus-count");
  const before = await count.textContent();
  const menu = page.getByRole("menu", { name: "#D9C7A3" });
  // The menu key: the system turns it into a context menu event on the focused swatch.
  const menuKey = async () => {
    await swatch(page, "#D9C7A3").focus();
    await swatch(page, "#D9C7A3").dispatchEvent("contextmenu", { clientX: 0, clientY: 0 });
    await expect(menu).toBeFocused();
  };
  await menuKey();
  // The arrows move in the menu, never to another item; P is not the view's either.
  for (const key of ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "p", "ArrowDown"])
    await page.keyboard.press(key);
  await expect(menu.getByRole("menuitem", { name: "Copy" })).toBeFocused();
  await expect(count).toHaveText(before ?? "");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect.poll(() => copied(page)).toEqual(["#D9C7A3"]);
  await menuKey();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  // The view's own keys work again: → steps, Escape closes.
  await page.keyboard.press(before?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count).not.toHaveText(before ?? "");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Show items of this color closes the focused view and shows the grid under that chip", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#F05A28").click({ button: "right" });
  await page
    .getByRole("menu", { name: "#F05A28" })
    .getByRole("menuitem", { name: "Show Items of This Color" })
    .click();
  await expect(panel(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Color: F05A28. Remove", exact: true }),
  ).toBeVisible();
  expect(await copied(page)).toEqual([]);
});
