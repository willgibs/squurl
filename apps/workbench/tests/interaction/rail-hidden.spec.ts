// Round 15, R15-1: the rail hides by hand (its toggle, the 40 px toggle, ⌃⌘S, a menu bar item),
// remembered as the card size is. A stand-in for the Mac host records what the page tells the
// menu bar and the window buttons (`window.__menuMock`); the story's preferences are in memory.
// Keys are the page's own (Playwright's), never a key posted to the Mac.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const SHOWN = "app-rail-hidden--shown-720";
const HIDDEN = "app-rail-hidden--hidden-720";

const rail = (page: Page) => page.locator(".sq-shell-rail");
const hideToggle = (page: Page) => page.getByRole("button", { name: "Hide Sidebar", exact: true });
const showToggle = (page: Page) => page.getByRole("button", { name: "Show Sidebar", exact: true });
const stored = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["rail.hidden"] ?? null);
const lastItems = (page: Page) =>
  page.evaluate(() =>
    window.__menuMock?.items
      .at(-1)
      ?.filter((i) => i.command === "rail.toggle")
      .map((i) => `${i.title}:${i.enabled}`),
  );
const buttons = (page: Page) => page.evaluate(() => window.__menuMock?.buttons ?? []);

/** The cards' left edges in the first row, from the window's left. */
async function firstRow(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>(".sq-grid [aria-setsize]")].map((c) =>
      c.getBoundingClientRect(),
    );
    const top = Math.min(...cards.map((r) => r.top));
    return cards
      .filter((r) => Math.abs(r.top - top) < 1)
      .map((r) => Math.round(r.left))
      .sort((a, b) => a - b);
  });
}

async function open(page: Page, story: string, height = 800, width = 720) {
  await page.setViewportSize({ width, height });
  await openStory(page, story);
  await expect(page.locator(".sq-grid [aria-setsize]").first()).toBeVisible();
}

test("the rail's toggle hides the rail and the 40 px toggle shows it, remembered and told to the host", async ({
  page,
}) => {
  await open(page, SHOWN);
  await expect(rail(page)).toBeVisible();
  await expect(hideToggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => lastItems(page)).toEqual(["Hide Sidebar:true"]);
  expect(await buttons(page)).toEqual([null]);
  expect(await stored(page)).toBeNull();

  await hideToggle(page).click();
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toHaveAttribute("aria-expanded", "false");
  const box = await showToggle(page).boundingBox();
  expect(box && [box.x, box.y, box.width, box.height]).toEqual([84, 12, 40, 40]);
  // The grid's first card at 16, three columns at 720; the toolbar from 136.
  await expect.poll(() => firstRow(page).then((r) => r[0])).toBe(16);
  await expect.poll(() => firstRow(page).then((r) => r.length)).toBe(3);
  const toolbar = await page.locator(".sq-shell-toolbar-wrap").boundingBox();
  expect(toolbar?.x).toBe(136);
  // The window still drags by its top left, the toggle excepted.
  await expect(page.locator(".sq-shell-rail-hidden > [data-drag-region]")).toHaveCount(1);
  await expect(showToggle(page)).toHaveAttribute("data-no-drag", "");
  expect(await stored(page)).toBe("true");
  await expect.poll(() => lastItems(page)).toEqual(["Show Sidebar:true"]);
  expect(await buttons(page)).toEqual([null, 32]);

  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("false");
  await expect.poll(() => lastItems(page)).toEqual(["Hide Sidebar:true"]);
  expect(await buttons(page)).toEqual([null, 32, null]);
  await expect.poll(() => firstRow(page).then((r) => r[0])).toBe(220);
});

test("a double click on a toggle turns the rail once", async ({ page }) => {
  await open(page, SHOWN);
  await hideToggle(page).dblclick();
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeVisible();
  // Guard: the second click must not turn the rail back; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  expect(await buttons(page)).toEqual([null, 32]);
});

test("Control-Command-S turns the rail both ways, but not while a dialog is open", async ({
  page,
}) => {
  // Wide enough that the search shows as a field.
  await open(page, SHOWN, 800, 1280);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toBeVisible();
  // From inside the search field too.
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("searchbox", { name: "Search this view" })).toBeFocused();
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toBeVisible();
  // It types nothing there.
  await expect(page.getByRole("searchbox", { name: "Search this view" })).toHaveValue("");
  // The palette is open: the key does nothing.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Control+Meta+s");
  // Guard: the key does nothing while the palette is open; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("false");
});

test("a rail brought back behind the focused view takes no focus until the view closes", async ({
  page,
}) => {
  await open(page, HIDDEN);
  await page.locator(".sq-grid [aria-setsize]").first().dblclick();
  await expect(page.locator("[role='dialog'].sq-morph")).toHaveCount(1);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(1);
  await expect(rail(page)).toHaveJSProperty("inert", true);
  await page.keyboard.press("Escape");
  await expect(rail(page)).toHaveJSProperty("inert", false);
});

test("a menu bar item for rail.toggle turns the rail, and the palette's row turns with it", async ({
  page,
}) => {
  await open(page, SHOWN);
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toHaveCount(0);
  await expect.poll(() => lastItems(page)).toEqual(["Show Sidebar:true"]);
  // An id no command has does nothing.
  await page.evaluate(() => window.__menuMock?.choose("rail.nope"));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("rail");
  await expect(page.getByRole("option", { name: /Show Sidebar/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(rail(page)).toBeVisible();
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toHaveCount(0);
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("sidebar");
  await expect(page.getByRole("option", { name: /Hide Sidebar/ })).toBeVisible();
});

test("a stored rail.hidden is read back on reload; a value this build cannot read shows the rail", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__storyPreferences = { "rail.hidden": "true" };
  });
  await open(page, SHOWN, 500);
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeVisible();
  await expect.poll(() => buttons(page)).toEqual([32]);

  const odd = await page.context().newPage();
  await odd.addInitScript(() => {
    window.__storyPreferences = { "rail.hidden": '"yes"' };
  });
  await open(odd, SHOWN);
  await expect(rail(odd)).toBeVisible();
  // Kept as it was until the person toggles.
  expect(await stored(odd)).toBe('"yes"');
  await hideToggle(odd).click();
  expect(await stored(odd)).toBe("true");
});

test("from a temporary place the rail shows whatever is stored; the toggle hides it and writes nothing", async ({
  page,
}) => {
  await open(page, "app-rail-hidden--hidden-stored-temporary-place");
  await expect(rail(page)).toBeVisible();
  await expect(page.getByText("Move Squurl to Applications")).toBeVisible();
  expect(await stored(page)).toBe("true");
  await hideToggle(page).click();
  await expect(rail(page)).toHaveCount(0);
  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("true");
});

test("a drop onto the window still adds while the rail is hidden", async ({ page }) => {
  await open(page, HIDDEN);
  await expect(rail(page)).toHaveCount(0);
  const total = () => page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
  const before = await total();
  await page.evaluate(() => {
    const b64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    bytes[bytes.length - 20] = 77;
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "rail-hidden.png", { type: "image/png" }));
    const target = document.querySelector(".sq-grid") ?? document.body;
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
    }
  });
  await expect.poll(total).toBe(before + 1);
});

test("the toggle works while the library loads, and the empty library centers in the wider area", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-rail-hidden--hidden-loading");
  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  await openStory(page, "app-rail-hidden--hidden-empty");
  const state = page.locator(".sq-shell-state").first();
  await expect(state).toBeVisible();
  const box = await state.boundingBox();
  // The grid area runs from 0 to 1280 with the rail hidden: its center is the window's.
  expect(box && Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(2);
});

test("a held Control-Command-S turns the rail once; its repeats are taken and do nothing", async ({
  page,
}) => {
  await open(page, SHOWN);
  await page.keyboard.down("Control");
  await page.keyboard.down("Meta");
  // A second and a third keydown of a key still down are repeats.
  await page.keyboard.down("s");
  await page.keyboard.down("s");
  await page.keyboard.down("s");
  await page.keyboard.up("s");
  await page.keyboard.up("Meta");
  await page.keyboard.up("Control");
  await expect(rail(page)).toHaveCount(0);
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  expect(await buttons(page)).toEqual([null, 32]);
});

test("a held Return on each toggle turns the rail once, and the focus moves to the other toggle", async ({
  page,
}) => {
  await open(page, SHOWN);
  await hideToggle(page).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeFocused();
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(rail(page)).toBeVisible();
  await expect(hideToggle(page)).toBeFocused();
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toBeVisible();
  expect(await buttons(page)).toEqual([null, 32, null]);
});

test("hidden, the window drags by its top left of the toolbar, the 40 px toggle excepted", async ({
  page,
}) => {
  await open(page, HIDDEN, 500);
  // As the bridge script collects them for shell.setDragRegions.
  const regions = await page.evaluate(() => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map(Math.round);
    };
    return {
      drag: [...document.querySelectorAll("[data-drag-region]")].map(rect),
      noDrag: [...document.querySelectorAll("[data-no-drag]")].map(rect),
    };
  });
  expect(regions.drag).toEqual([[0, 0, 136, 64]]);
  expect(regions.noDrag).toContainEqual([84, 12, 40, 40]);
});
