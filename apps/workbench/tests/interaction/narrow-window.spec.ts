// Round 15, option C: the window narrows to 720 by 500. Under the first fold point the search is a
// button, opened across the toolbar on demand; under the second Add is its icon. The palette and
// the agents popover end at least 24 px above the window's foot.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const HOLDING = "app-search-chips--folded-holding";
const EMPTY = "app-search-chips--folded";

const button = (page: Page) => page.locator(".sq-toolbar .sq-shell-search-button");
const field = (page: Page) => page.getByRole("searchbox", { name: "Search the library" });
const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`No box for ${selector}`);
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height, width: b.width };
};
const frames = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function at(page: Page, story: string, width: number, height = 800) {
  await page.setViewportSize({ width, height });
  await openStory(page, story);
  await frames(page);
}

/** Opened, the search lies from the toolbar's left edge to 12 px before the actions capsule. */
async function expectAcross(page: Page) {
  const bar = await box(page, ".sq-toolbar");
  const search = await box(page, ".sq-toolbar .sq-search");
  const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
  expect(Math.abs(search.left - bar.left)).toBeLessThan(1);
  expect(Math.abs(actions.left - 12 - search.right)).toBeLessThan(1);
}

for (const width of [720, 800]) {
  test(`at ${width} the search is a button; a click and Cmd+F open it across, Escape and a click outside fold it`, async ({
    page,
  }) => {
    await at(page, HOLDING, width);
    await expect(button(page)).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    // 12 px before the actions capsule.
    const b = await box(page, ".sq-toolbar .sq-shell-search-button");
    const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
    expect(Math.abs(actions.left - 12 - b.right)).toBeLessThan(1);

    await button(page).click();
    await expect(field(page)).toBeFocused();
    await expectAcross(page);
    await expect(field(page)).toHaveValue("grid");
    // Its chips, shown or folded into "+N" at the width it has (SC2's rule).
    await expect(page.locator(".sq-toolbar .sq-search")).toContainText(/poster|\+2/);
    // The places are covered, out of sight and out of the tab order.
    await expect(page.getByRole("link", { name: "Collections", exact: true })).toBeHidden();

    await page.keyboard.press("Escape");
    await expect(field(page)).toHaveCount(0);
    await expect(button(page)).toBeFocused();
    await expect(button(page)).toHaveAccessibleName("Search, 3 conditions");

    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toBeFocused();
    await expectAcross(page);

    // A click outside (on the grid's empty foot) folds it, with its chips and words kept.
    const grid = await box(page, ".sq-shell-grid-area");
    await page.mouse.click(grid.left + 8, grid.bottom - 8);
    await expect(field(page)).toHaveCount(0);
    await expect(button(page)).toHaveAccessibleName("Search, 3 conditions");
  });
}

test("folded, the button counts what the search holds and reads as pressed", async ({ page }) => {
  await at(page, HOLDING, 720);
  await expect(button(page)).toHaveAccessibleName("Search, 3 conditions");
  await expect(button(page)).toHaveAttribute("data-pressed", "");
  await expect(button(page).locator(".sq-shell-search-count")).toHaveText("3");
  await at(page, EMPTY, 720);
  await expect(button(page)).toHaveAccessibleName("Search");
  await expect(button(page)).not.toHaveAttribute("data-pressed", /.*/);
  await expect(button(page).locator(".sq-shell-search-count")).toHaveCount(0);
});

test("a double click on the folded button opens the search once and keeps it open", async ({
  page,
}) => {
  await at(page, HOLDING, 720);
  await button(page).dblclick();
  await expect(field(page)).toBeFocused();
  await expectAcross(page);
  // The second click did not clear the search.
  await expect(field(page)).toHaveValue("grid");
  await expect(page.locator(".sq-toolbar .sq-search")).toContainText(/poster|\+2/);
});

test("Tab out of the opened search folds it", async ({ page }) => {
  await at(page, EMPTY, 720);
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  // Out past the field and its clear button, whatever comes next.
  for (let i = 0; i < 4 && (await field(page).count()) > 0; i++) await page.keyboard.press("Tab");
  await expect(field(page)).toHaveCount(0);
  await expect(button(page)).toBeVisible();
});

test("the palette's Search the Library opens the folded search", async ({ page }) => {
  await at(page, EMPTY, 720);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("search the");
  await expect(page.getByRole("option", { name: "Search the Library" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expectAcross(page);
});

/** The fold points from the toolbar's parts, as the rule reads them (all buttons, Add with its word). */
const points = (page: Page) =>
  page.evaluate(() => {
    const w = (sel: string) => document.querySelector(sel)?.getBoundingClientRect().width ?? 0;
    const bar = document.querySelector(".sq-toolbar") as HTMLElement;
    const gap = Number.parseFloat(getComputedStyle(bar).columnGap);
    const before = w(".sq-toolbar > :first-child") + 2 * gap + w(".sq-toolbar .sq-toolbar-actions");
    const inset = window.innerWidth - w(".sq-toolbar");
    const actions = document.querySelector(".sq-toolbar-actions") as HTMLElement;
    const everything =
      w(".sq-shell-everything") + Number.parseFloat(getComputedStyle(actions).columnGap);
    const least = before + 40 + inset;
    return { search: before + 200 + inset, everything: least, add: least - everything };
  });

test("the search folds, See Everything steps aside and Add drops its word at the toolbar's own fold points, the same both ways", async ({
  page,
}) => {
  // From where the sidebar has folded: beside it the toolbar never gets that narrow.
  await at(page, EMPTY, 890);
  const p = await points(page);
  const add = page.locator(".sq-toolbar .sq-toolbar-actions .sq-button[data-variant='ink']");
  const everything = page.getByRole("button", { name: "See Everything", exact: true });
  await expect(everything).toBeVisible();
  expect(p.everything - p.add).toBeGreaterThan(20);
  const sizes = (edge: number) => [Math.ceil(edge) + 1, Math.floor(edge) - 1];
  for (const pass of ["down", "up"]) {
    const widths = [...sizes(p.search), ...sizes(p.everything), ...sizes(p.add)];
    for (const width of pass === "down" ? widths : widths.reverse()) {
      await page.setViewportSize({ width, height: 800 });
      await frames(page);
      const where = `${width} (${pass})`;
      await expect(button(page), where).toHaveCount(width < p.search ? 1 : 0);
      await expect(everything, where).toHaveCount(width < p.everything ? 0 : 1);
      if (width < p.add) {
        await expect(add, where).toHaveText("");
        await expect(add, where).toHaveAccessibleName("Add");
        const b = await box(page, ".sq-toolbar .sq-toolbar-actions .sq-button[data-variant='ink']");
        expect(Math.abs(b.width - (b.bottom - b.top)), where).toBeLessThan(0.5);
      } else await expect(add, where).toHaveText("Add");
    }
  }
});

test("a double click on Add with its word asks for files once, and on its icon too", async ({
  page,
}) => {
  await at(page, "app-search-chips--folded-add-icon", 1280);
  let asked = 0;
  page.on("filechooser", () => {
    asked++;
  });
  const word = page.locator(".sq-toolbar").getByRole("button", { name: "Add", exact: true });
  await expect(word).toHaveText("Add");
  await word.dblclick();
  await frames(page);
  await frames(page);
  expect(asked).toBe(1);
  await page.setViewportSize({ width: 640, height: 800 });
  await page.locator(".sq-shell-add-icon").dblclick();
  await frames(page);
  await frames(page);
  expect(asked).toBe(2);
});

test("under Add's fold point a double click on its icon asks for files once", async ({ page }) => {
  await at(page, "app-search-chips--folded-add-icon", 640);
  let asked = 0;
  page.on("filechooser", () => {
    asked++;
  });
  await page.locator(".sq-shell-add-icon").dblclick();
  await frames(page);
  await frames(page);
  expect(asked).toBe(1);
});

for (const width of [896, 960]) {
  test(`at ${width} the field is at least 200 wide and nothing ends outside the toolbar`, {
    tag: "@mac",
  }, async ({ page }) => {
    await at(page, "app-search-chips--holding-at-the-fold-point", width);
    await expect(button(page)).toHaveCount(0);
    const bar = await box(page, ".sq-toolbar");
    const search = await box(page, ".sq-toolbar .sq-search");
    const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
    expect(search.width).toBeGreaterThanOrEqual(200 - 0.5);
    expect(actions.right).toBeLessThanOrEqual(bar.right + 0.5);
    expect(search.right).toBeLessThanOrEqual(actions.left);
  });
}

test("where the sidebar stays in the narrowest window, See Everything steps aside, and is there again with room", async ({
  page,
}) => {
  // It stays while the app runs from a temporary place, for its card stands there.
  await at(page, "app-temporary-place--card", 1200);
  const everything = page.getByRole("button", { name: "See Everything", exact: true });
  const view = page.getByRole("button", { name: "View", exact: true });
  await expect(everything).toBeVisible();
  for (const pass of [1, 2]) {
    await page.setViewportSize({ width: 720, height: 800 });
    await frames(page);
    await expect(page.locator(".sq-shell-rail")).toBeVisible();
    await expect(everything, `pass ${pass}`).toHaveCount(0);
    await expect(view).toBeVisible();
    // Nothing touches, in any font; in the Mac's own the toolbar's gap is kept (the next test).
    const places = await box(page, ".sq-toolbar > :first-child");
    const search = await box(page, ".sq-toolbar .sq-shell-search-button");
    const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
    const bar = await box(page, ".sq-toolbar");
    expect(search.left).toBeGreaterThan(places.right);
    expect(actions.left).toBeGreaterThan(search.right);
    expect(actions.right).toBeLessThanOrEqual(bar.right + 0.5);
    // Its command goes on.
    await page.keyboard.press("Meta+0");
    await expect(page.locator(".sq-shell-grid-area")).toHaveAttribute("data-wall", "everything");
    // So does that of its picture, whose panel stands under the toolbar's buttons then.
    await expect(page.getByRole("button", { name: "Keep as Picture" })).toHaveCount(0);
    await view.click();
    await page.getByRole("menuitem", { name: "Keep as Picture" }).click();
    const panel = page.getByRole("dialog", { name: "Keep as Picture" });
    await expect(panel).toBeVisible();
    const panelBox = await box(page, ".sq-wall-keep");
    expect(panelBox.top).toBeGreaterThan(actions.bottom - 1);
    expect(panelBox.left).toBeGreaterThanOrEqual(0);
    expect(panelBox.right).toBeLessThanOrEqual(720);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".sq-shell-grid-area")).not.toHaveAttribute(
      "data-wall",
      "everything",
    );
    await page.setViewportSize({ width: 1200, height: 800 });
    await frames(page);
    await expect(everything, `pass ${pass}`).toBeVisible();
  }
});

// All that can fold has folded there, and what is left of the 460 px is the words' own width: 2 px too
// little for the gaps in a font as wide as Linux's, which draws neither this card nor the app.
test("there the switcher, the search's button and the actions keep the toolbar's gap", {
  tag: "@mac",
}, async ({ page }) => {
  await at(page, "app-temporary-place--card", 720);
  const places = await box(page, ".sq-toolbar > :first-child");
  const search = await box(page, ".sq-toolbar .sq-shell-search-button");
  const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
  expect(search.left - places.right).toBeGreaterThanOrEqual(12 - 0.5);
  expect(actions.left - search.right).toBeGreaterThanOrEqual(12 - 0.5);
});

test("New Collection and New Board keep their words while they fit, and nothing ends outside the toolbar", async ({
  page,
}) => {
  const add = page.locator(".sq-toolbar .sq-toolbar-actions .sq-button[data-variant='ink']");
  await at(page, EMPTY, 720);
  for (const [place, label] of [
    ["Collections", "New Collection"],
    ["Boards", "New Board"],
    ["Collections", "New Collection"],
  ] as const) {
    await page.getByRole("link", { name: place, exact: true }).click();
    for (const [width, word] of [
      [720, null],
      [900, label],
      [720, null],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await frames(page);
      await expect(add).toHaveAccessibleName(label);
      if (word) await expect(add).toHaveText(word);
      const bar = await box(page, ".sq-toolbar");
      const b = await box(page, ".sq-toolbar .sq-toolbar-actions");
      expect(b.right, `${label} at ${width}`).toBeLessThanOrEqual(bar.right + 0.5);
    }
  }
});

test("with the search folded the palette is centered on the window and ends 24 px above its foot", async ({
  page,
}) => {
  await at(page, "app-search-palette--palette-folded", 720, 500);
  const palette = await box(page, ".sq-palette");
  expect(Math.abs((palette.left + palette.right) / 2 - 360)).toBeLessThan(1);
  expect(palette.bottom).toBeLessThanOrEqual(500 - 24 + 0.5);
  await expect(page.locator(".sq-palette-input")).toBeVisible();
});

test("the agents popover with twelve apps ends 24 px above the foot; its head and foot stay, its middle scrolls", async ({
  page,
}) => {
  await at(page, "app-agents-at-work--popover-twelve-apps", 720, 500);
  const pop = await box(page, ".sq-shell-agents-pop");
  expect(pop.bottom).toBeLessThanOrEqual(500 - 24 + 0.5);
  const within = async (selector: string) => {
    const b = await box(page, selector);
    expect(b.top, selector).toBeGreaterThanOrEqual(pop.top - 0.5);
    expect(b.bottom, selector).toBeLessThanOrEqual(pop.bottom + 0.5);
  };
  await within(".sq-shell-agents-pop .sq-popover-title");
  await within(".sq-shell-agents-pop .sq-shell-agents-all");
  await within(".sq-shell-agents-pop .sq-shell-agents-link");
  const middle = page.locator(".sq-shell-agents-middle");
  const [scroll, client] = await middle.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  expect(scroll).toBeGreaterThan(client);
  await middle.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.locator(".sq-shell-agents-done")).toBeInViewport();
});

test("the selection bar folds its words from the right until it fits, and Trash stays in the window", async ({
  page,
}) => {
  await at(page, "app-boards--selected", 460);
  const bar = page.getByRole("toolbar", { name: "Selection" });
  const buttons = bar.getByRole("button");
  const words = () =>
    buttons.evaluateAll((all) => all.map((b) => b.textContent ?? "").filter((t) => t !== ""));
  const all = ["Add to Collection", "Add to Board", "Tag"];
  for (const [width, left] of [
    [460, 1],
    [1280, 3],
    [460, 1],
  ] as const) {
    await page.setViewportSize({ width, height: 600 });
    await expect.poll(words).toEqual(all.slice(0, left));
    // An icon alone keeps its word as its name.
    for (const name of [...all, "Move to Trash"])
      await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
    const last = await bar.getByRole("button", { name: "Move to Trash" }).boundingBox();
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThan(width - 6);
  }
  await page.setViewportSize({ width: 460, height: 600 });
  await expect.poll(words).toEqual(["Add to Collection"]);
  await bar.getByRole("button", { name: "Add to Board" }).click();
  await expect(page.getByRole("menuitem", { name: "New Board" })).toBeVisible();
});
