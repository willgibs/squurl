import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The command palette end to end on the mock core (App/Palette), with real keys, in WebKit and
// Chromium. The mock core can hold its answer for one text (`__paletteMock.hold`), so the order
// in which answers arrive is set by the test, not by the machine's speed.

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const field = (page: Page) =>
  page.getByRole("combobox", { name: "Search saves, collections, tags and commands" });
const group = (page: Page, name: string) =>
  palette(page).getByRole("listbox", { name: "Results" }).getByRole("group", { name });
const searches = (page: Page) => page.evaluate(() => window.__paletteMock?.searches() ?? []);
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

const saveTitles = (page: Page) =>
  group(page, "Saves").locator(".sq-palette-title").allTextContents();

/** Waits until the saves shown are the core's answer for `text`. */
async function answered(page: Page, text: string): Promise<string[]> {
  const want = await page.evaluate((t) => window.__paletteMock?.titles(t) ?? [], text);
  expect(want.length).toBeGreaterThan(0);
  await expect.poll(() => saveTitles(page)).toEqual(want);
  return want;
}

async function open(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-palette--library");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("Cmd+K opens and closes it from a text field, and focus goes back there", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search this view" });
  await search.click();
  await open(page);
  // Nothing is asked of the core until the person types.
  expect(await searches(page)).toEqual([]);
  await expect(field(page)).toHaveValue("");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeHidden();
  await expect(search).toBeFocused();
  await open(page);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(search).toBeFocused();
});

test("focus goes back to the card it was on", async ({ page }) => {
  const card = page.getByRole("option").first();
  await card.focus();
  await open(page);
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  // Keys in the palette never reach the grid behind it.
  await open(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-shell-selection")).not.toHaveAttribute("data-open");
});

test("the combobox points at the active row, and arrows move it", async ({ page }) => {
  await open(page);
  await page.keyboard.type("post");
  await answered(page, "post");
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute(
    "aria-activedescendant",
    (await first.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("ArrowDown");
  const second = palette(page).getByRole("option").nth(1);
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute(
    "aria-activedescendant",
    (await second.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("ArrowUp");
  await expect(first).toHaveAttribute("aria-selected", "true");
});

test("a save opens in the focused view, keyboard only", async ({ page }) => {
  await open(page);
  await page.keyboard.type("harbour");
  await answered(page, "harbour");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a save outside the current view opens after the library loads", async ({ page }) => {
  await page.getByRole("link", { name: "Trash" }).click();
  await open(page);
  await page.keyboard.type("harbour");
  await answered(page, "harbour");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "All" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a collection opens its view", async ({ page }) => {
  await open(page);
  await page.keyboard.type("posters");
  const row = group(page, "Collections").getByRole("option", { name: /Posters/ });
  await expect(row).toBeVisible();
  // Move down to it with the keys only.
  for (let i = 0; i < 12; i++) {
    if ((await row.getAttribute("aria-selected")) === "true") break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(row).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /Posters/ })).toHaveAttribute("aria-current", "page");
});

test("a tag shows the library narrowed to it", async ({ page }) => {
  const before = await total(page);
  await open(page);
  await page.keyboard.type("grain");
  const row = group(page, "Tags").getByRole("option").first();
  await expect(row).toBeVisible();
  const count = Number(
    ((await row.textContent()) ?? "").match(/Tag · ([\d,]+) save/)?.[1]?.replace(/,/g, ""),
  );
  await row.click();
  await expect(palette(page)).toBeHidden();
  await expect.poll(() => total(page)).toBe(count);
  expect(count).toBeLessThan(before);
});

test("a command does what it says", async ({ page }) => {
  await open(page);
  await page.keyboard.type("go to boards");
  await expect(group(page, "Commands").getByRole("option", { name: "Go to Boards" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Boards" })).toBeVisible();
  await open(page);
  await page.keyboard.type("search this");
  await expect(
    group(page, "Commands").getByRole("option", { name: /Search this view/ }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Search this view" })).toBeFocused();
});

test("an older answer never replaces a newer one", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("ha"));
  await page.keyboard.type("ha");
  await expect.poll(() => searches(page)).toContain("ha");
  await page.keyboard.type("rbour");
  const shown = await answered(page, "harbour");
  // The answer for "ha" arrives last. Waiting on a fixed time here is checking that nothing
  // happens; the answer itself is released at once.
  await page.evaluate(() => window.__paletteMock?.release("ha"));
  await page.waitForTimeout(300);
  expect(await saveTitles(page)).toEqual(shown);
  await expect(field(page)).toHaveValue("harbour");
});

test("Return right after typing chooses from the answer to what was typed", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__paletteMock?.hold("go to boards"));
  await page.keyboard.type("go to boards");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeVisible();
  await page.evaluate(() => window.__paletteMock?.release("go to boards"));
  await expect(page.getByRole("heading", { name: "Boards" })).toBeVisible();
});

test("no results says so, and input-method composition never chooses", async ({ page }) => {
  await open(page);
  await page.keyboard.type("zzqx");
  await expect(palette(page).getByText("No results for “zzqx”")).toBeVisible();
  await field(page).fill("go to boards");
  await expect(group(page, "Commands").getByRole("option")).toHaveCount(1);
  await field(page).evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
    ),
  );
  await expect(palette(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Boards" })).toHaveCount(0);
});

test.describe("with the pairing panel", () => {
  const panel = (page: Page) => page.getByRole("alertdialog", { name: /wants to connect$/ });

  test("Cmd+K does nothing while the panel is open", async ({ page }) => {
    await openStory(page, "app-pairing--request");
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toBeHidden();
    await expect(panel(page)).toBeVisible();
  });

  test("a request that arrives while the palette is open shows above it", async ({ page }) => {
    await openStory(page, "app-pairing--idle");
    await open(page);
    await page.evaluate(() => window.__pairingMock?.ask("Claude Desktop"));
    await expect(panel(page)).toBeVisible();
    const onTop = await panel(page).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return !!hit && el.contains(hit);
    });
    expect(onTop).toBe(true);
    // It takes focus, so its keys are its own: Escape closes the panel, not the palette.
    await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await expect(palette(page)).toBeVisible();
  });
});
