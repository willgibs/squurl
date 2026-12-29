import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The Inspector's palette in WebKit and Chromium: one strip, each color as wide as its share; a
// color says its value under the pointer and with focus, copies it by click, by keyboard and from
// its menu, once on a double click, and says so for 1.5 s; the colors arrive with `analysis.ready`. The page's clipboard is a recorder, set before the app.

declare global {
  interface Window {
    __copied: string[];
    __refuseCopy: boolean;
  }
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const section = (page: Page) => panel(page).getByRole("region", { name: "Palette" });
/** The label has set itself, line by line, beside the opened picture: its places are final. */
const labelSet = (page: Page) =>
  expect(page.locator(".sq-shell-inspector[data-setting]")).toHaveCount(0);
/** The one line under the strip: a color's value, or that it was copied. */
const said = (page: Page) => section(page).locator(".sq-inspector-hex");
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
  await expect(said(page)).toHaveText("#F05A28");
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

test("the colors are buttons named by their values, in the palette's order and proportion", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  const buttons = section(page).getByRole("button");
  await expect(buttons).toHaveCount(5);
  for (const [i, value] of BOARD.entries()) {
    await expect(buttons.nth(i)).toHaveAccessibleName(value);
  }
  // The story's shares, 300 to 100 of 930: one strip the label's 264 px wide, without a gap.
  const widths = await buttons.evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().width),
  );
  for (const [i, share] of [300, 220, 170, 140, 100].entries())
    expect(widths[i]).toBeCloseTo((share / 930) * 264, 0);
  expect(widths.reduce((a, b) => a + b, 0)).toBeCloseTo(264, 0);
});

test("the pointer names a color under it, between the label's edges, and moves nothing", {
  tag: "@mac",
}, async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  const facts = panel(page).getByRole("region", { name: "Details" });
  await labelSet(page);
  const at = await facts.boundingBox();
  const strip = await section(page).boundingBox();
  if (!strip) throw new Error("no strip");
  await expect(said(page)).toHaveCount(0);
  for (const value of BOARD) {
    await swatch(page, value).hover();
    await expect(said(page)).toHaveText(value);
    const b = await said(page).boundingBox();
    expect(b?.x ?? 0).toBeGreaterThanOrEqual(strip.x - 1);
    expect((b?.x ?? 0) + (b?.width ?? 999)).toBeLessThanOrEqual(strip.x + strip.width + 1);
  }
  await page.mouse.move(300, 400);
  await expect(said(page)).toHaveCount(0);
  expect(await facts.boundingBox()).toEqual(at);
});

test("a click copies the value and says so for 1.5 s; a double click copies once", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#F05A28").click();
  await expect.poll(() => copied(page)).toEqual(["#F05A28"]);
  await expect(said(page)).toHaveText("Copied #F05A28");
  await expect(page.locator("[aria-live='polite']", { hasText: "Copied #F05A28" })).toHaveCount(1);
  // Then the value again, for as long as the pointer rests there.
  await expect(said(page)).toHaveText("#F05A28", { timeout: 3000 });
  await swatch(page, "#2E3FA8").dblclick();
  await expect(said(page)).toHaveText("Copied #2E3FA8");
  expect(await copied(page)).toEqual(["#F05A28", "#2E3FA8"]);
});

test("Tab reaches the next swatch; Return and Space copy it", async ({ page, browserName }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#EDE6D8").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => copied(page)).toEqual(["#EDE6D8"]);
  await page.keyboard.press(tabKey(browserName));
  await expect(swatch(page, "#1F2A44")).toBeFocused();
  await page.keyboard.press("Space");
  await expect.poll(() => copied(page)).toEqual(["#EDE6D8", "#1F2A44"]);
  await expect(said(page)).toHaveText("Copied #1F2A44");
});

test("the right-click menu has Copy, then Show items of this color", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await swatch(page, "#D9C7A3").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "#D9C7A3" });
  // "Pick a Color" comes after them once the picture can be read (pick-color.spec.ts).
  await expect(menu.getByRole("menuitem").nth(0)).toHaveText("Copy");
  await expect(menu.getByRole("menuitem").nth(1)).toHaveText("Show Items of This Color");
  await menu.getByRole("menuitem", { name: "Copy" }).click();
  await expect.poll(() => copied(page)).toEqual(["#D9C7A3"]);
  await expect(menu).toBeHidden();
  await expect(said(page)).toHaveText("Copied #D9C7A3");
});

test("an unread picture holds the Palette's place; its colors arrive with analysis.ready", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-pending");
  await expect(panel(page).getByRole("region", { name: "Details" })).toBeVisible();
  // A blank strip, nothing to press or read, and the section says it is still busy.
  await expect(section(page)).toHaveAttribute("aria-busy", "true");
  await expect(section(page).getByRole("button")).toHaveCount(0);
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(section(page).getByRole("button").first()).toBeVisible();
  // The mock's rule gives 3 to 5 colors; the order is the palette's, not reloaded.
  const count = await section(page).getByRole("button").count();
  expect(count).toBeGreaterThanOrEqual(3);
  await expect(section(page)).not.toHaveAttribute("aria-busy", "true");
});

test("the Inspector holds its shape while a picture is read: what was there does not move", async ({
  page,
}) => {
  // Looks pass 2, fault 7: no line that shows and then goes. The strip holds its place from the
  // start; what comes with the reading comes under it, and the facts are at the foot throughout.
  await openStory(page, "app-inspector--edit-pending-similar");
  const tops = () =>
    panel(page)
      .locator(".sq-shell-inspector-body > :not(.sq-shell-similar)")
      .evaluateAll((els) =>
        els.map((el) => `${el.className} @ ${Math.round(el.getBoundingClientRect().top)}`),
      );
  await expect(panel(page).getByRole("region", { name: "Details" })).toBeVisible();
  await expect(panel(page).locator("[aria-busy='true']")).toHaveCount(1);
  await expect(panel(page).getByRole("button", { name: "More Like This" })).toHaveCount(0);
  await labelSet(page);
  const opened = await tops();
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(section(page).getByRole("button").first()).toBeVisible();
  await expect(panel(page).locator(".sq-inspector-near")).toHaveCount(1);
  await expect(panel(page).locator("[aria-busy='true']")).toHaveCount(0);
  await expect(panel(page).getByRole("heading", { name: "Text in Picture" })).toHaveCount(0);
  expect(await tops()).toEqual(opened);
});

test("one that is open before it was read is asked about, by which the core reads it next", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-pending-similar");
  const asked = () =>
    page.evaluate(
      () => window.__inspectorMock?.calls.filter((c) => c === "items.similar").length ?? -1,
    );
  await expect.poll(asked).toBe(1);
  await expect(panel(page).locator(".sq-shell-similar")).toHaveCount(0);
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(panel(page).locator(".sq-inspector-near")).toHaveCount(1);
  expect(await asked()).toBe(2);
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
    page.getByRole("button", { name: "Color: Orange. Remove", exact: true }),
  ).toBeVisible();
  expect(await copied(page)).toEqual([]);
});
