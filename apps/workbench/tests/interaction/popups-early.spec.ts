// What a person asks for before the code that opens it is here: a menu, a popover, a hint and a
// toast come just after the first screen (packages/ui/src/popupPart.tsx). The code is held back
// here, or refused, so each is asked for in that first moment however quick the machine is.
import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 30_000 });
const PART = /\/popups-[^/]*\.js/;

/** Holds the code back until the answer is called. */
async function hold(page: Page): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  await page.route(PART, async (route) => {
    await held;
    await route.continue();
  });
  return letGo;
}
const frames = (page: Page, n = 5) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);
/** Marks every button there is; the answer says how many of them still are, and how many there were. */
async function markButtons(page: Page): Promise<() => Promise<{ kept: number; were: number }>> {
  const were = await page.evaluate(() => {
    const all = [...document.querySelectorAll("button")];
    Object.assign(window, { __buttons: all });
    return all.length;
  });
  return async () => ({
    were,
    kept: await page.evaluate(
      () =>
        (window as unknown as { __buttons: Element[] }).__buttons.filter((b) => b.isConnected)
          .length,
    ),
  });
}
const menu = (page: Page) => page.getByRole("menu");
const more = (page: Page) => page.getByRole("button", { name: "More" });
const holdsFocus = (l: Locator) => l.evaluate((el) => el.contains(document.activeElement));

/** The first screen with everything after it held back: the shell counts that among its first loads. */
async function openShell(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/iframe.html?id=app-shell--populated&viewMode=story&globals=scheme:light");
  await expect(page.locator(".sq-grid-card img").first()).toBeVisible();
}

test("a menu pressed before its code is here opens when it comes, once, under its button", async ({
  page,
}) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--menu-closed");
  await expect(more(page)).toHaveAttribute("aria-haspopup", "menu");
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  const buttons = await markButtons(page);
  await page.evaluate(() => {
    const opened = new Set<Element>();
    Object.assign(window, { __opened: opened });
    new MutationObserver(() => {
      for (const m of document.querySelectorAll("[role=menu]")) opened.add(m);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await more(page).click();
  await frames(page);
  await expect(menu(page)).toHaveCount(0);
  // The button shows that it was heard.
  await expect(more(page)).toHaveAttribute("data-popup-open", "");

  letGo();
  await expect(menu(page)).toBeVisible();
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
  const [b, m] = [await more(page).boundingBox(), await menu(page).boundingBox()];
  expect(m?.y).toBeGreaterThanOrEqual((b?.y ?? 0) + (b?.height ?? 0));
  expect((m?.y ?? 0) - (b?.y ?? 0) - (b?.height ?? 0)).toBeLessThan(12);
  expect(
    await page.evaluate(() => (window as unknown as { __opened: Set<Element> }).__opened.size),
  ).toBe(1);
  const { kept, were } = await buttons();
  expect(kept).toBe(were);

  // And from then on it is a menu like any other.
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await more(page).click();
  await expect(menu(page)).toBeVisible();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(menu(page)).toHaveCount(0);
});

for (const key of ["Enter", "Space", "ArrowDown"])
  test(`a menu asked for with ${key} before its code is here opens on its first row`, async ({
    page,
  }) => {
    const letGo = await hold(page);
    await openStory(page, "ui-overlays--menu-closed");
    await more(page).focus();
    await page.keyboard.press(key);
    await frames(page);
    await expect(more(page)).toBeFocused();
    letGo();
    await expect(page.getByRole("menuitem", { name: "Add to Collection" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    await expect(more(page)).toBeFocused();
  });

test("a button held down while the code comes in keeps its press", async ({ page }) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--menu-closed");
  const box = await more(page).boundingBox();
  await page.mouse.move((box?.x ?? 0) + 10, (box?.y ?? 0) + 10);
  await page.mouse.down();
  await frames(page);
  letGo();
  await expect(menu(page)).toBeVisible();
  await page.mouse.up();
  await frames(page, 10);
  await expect(menu(page)).toBeVisible();
});

test("what was asked for and taken back does not open", async ({ page }) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--menu-closed");
  // Pressed again, left with Escape, and left for something else.
  await more(page).click();
  await more(page).click();
  await expect(more(page)).not.toHaveAttribute("data-popup-open");
  await more(page).click();
  await page.keyboard.press("Escape");
  await expect(more(page)).not.toHaveAttribute("data-popup-open");
  await more(page).click();
  await page.mouse.click(5, 5);
  await expect(more(page)).not.toHaveAttribute("data-popup-open");
  const came = page.waitForResponse(PART);
  letGo();
  await came;
  await frames(page, 20);
  await expect(menu(page)).toHaveCount(0);
  await more(page).click();
  await expect(menu(page)).toBeVisible();
});

test("a popover asked for before its code is here opens when it comes", async ({ page }) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--popover-closed");
  const button = page.getByRole("button", { name: "Search by color" });
  await expect(button).toHaveAttribute("aria-haspopup", "dialog");
  await button.click();
  await frames(page);
  const popover = page.getByRole("dialog", { name: "Color" });
  await expect(popover).toHaveCount(0);
  letGo();
  await expect(popover).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => holdsFocus(popover)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
});

test("a hint asked for before its code is here shows when it comes, and goes with the pointer", async ({
  page,
}) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--tooltip-closed");
  const button = page.getByRole("button", { name: "Search by color" });
  const hint = page.locator(".sq-tooltip");
  const asked = page.waitForRequest(PART);
  await button.hover();
  await asked;
  await expect(hint).toHaveCount(0);
  letGo();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveCount(1);
  await page.mouse.move(2, 2);
  await expect(hint).toHaveCount(0);
  await button.hover();
  await expect(hint).toBeVisible();
  // A press puts it away, and it stays away.
  await button.click();
  await expect(hint).toHaveCount(0);
});

// Two of Base UI's triggers on one button: each has to reach it.
for (const early of [true, false]) {
  const when = early ? "asked for before their code is here" : "with their code here";
  test(`a button with a hint and a popover shows both, ${when}`, async ({ page }) => {
    const story = "app-agents-at-work--connected";
    const letGo = early ? await hold(page) : () => {};
    // Held back, the shell does not settle, which `openStory` waits for.
    if (early) await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=scheme:light`);
    else await openStory(page, story);
    const button = page.locator("#sq-agents-button");
    const hint = page.locator(".sq-tooltip");
    await button.hover();
    if (early) await expect(hint).toHaveCount(0);
    letGo();
    await expect(hint).toBeVisible();
    await page.mouse.move(2, 500);
    await expect(hint).toHaveCount(0);
    await button.hover();
    await expect(hint).toBeVisible();
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(hint).toHaveCount(0);
  });
}

test("a hint asked for with the keyboard before its code is here shows when it comes", async ({
  page,
}) => {
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--tooltip-closed");
  const asked = page.waitForRequest(PART);
  await page.getByRole("button", { name: "Search by color" }).focus();
  await asked;
  letGo();
  await expect(page.locator(".sq-tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-tooltip")).toHaveCount(0);
});

test("a toast raised before its code is here is shown and said when it comes", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: { region?: number; toast?: number } = {};
    Object.assign(window, { __seen: seen });
    new MutationObserver(() => {
      const region = document.querySelector("[role=region][aria-live=polite]");
      if (region) seen.region ??= performance.now();
      if (region?.querySelector(".sq-toast")) seen.toast ??= performance.now();
    }).observe(document, { childList: true, subtree: true });
  });
  const letGo = await hold(page);
  await openStory(page, "ui-overlays--toast-idle");
  await page.getByRole("button", { name: "Move to Trash" }).click();
  await frames(page);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  letGo();
  await expect(page.locator(".sq-toast")).toBeVisible();
  await expect(page.locator(".sq-toast")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  // A screen reader says what is put in a region it already knows.
  const seen = await page.evaluate(
    () => (window as unknown as { __seen: { region: number; toast: number } }).__seen,
  );
  expect(seen.toast - seen.region).toBeGreaterThan(80);
});

test("code that cannot be fetched is said, asked for again, and opens the menu", async ({
  page,
}) => {
  let refused = 0;
  await page.route(PART, (route) => {
    refused += 1;
    return route.abort();
  });
  await openStory(page, "ui-overlays--menu-closed");
  await more(page).click();
  await expect(page.getByRole("alert")).toContainText("This could not be opened");
  await expect.poll(() => refused).toBeGreaterThan(1);
  await page.unroute(PART);
  await expect(menu(page)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a toast whose code cannot be fetched still says its words", async ({ page }) => {
  await page.route(PART, (route) => route.abort());
  await openStory(page, "ui-overlays--toast-idle");
  await page.getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByRole("alert")).toContainText("Moved 3 items to Trash");
  await page.unroute(PART);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the window's first screen is the same before and after the code comes in", async ({
  page,
}) => {
  const letGo = await hold(page);
  await openShell(page);
  const toolbar = page.locator(".sq-shell-toolbar");
  const view = toolbar.getByRole("button", { name: "View" });
  const spoken = await toolbar.ariaSnapshot();
  expect(spoken).toContain('button "View"');
  // The selection's bar is a part too, and stands unseen at the foot until something is selected.
  const looks = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".sq-shell button")]
        .filter((b) => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        .map((b) => {
          const { x, y, width, height } = b.getBoundingClientRect();
          return [x, y, width, height].map((n) => Math.round(n * 10) / 10).join(" ");
        }),
    );
  const stood = await looks();
  await view.focus();
  const buttons = await markButtons(page);
  letGo();
  await expect(page.locator(".sq-toast-viewport")).toHaveCount(1);
  await frames(page);
  await expect(view).toBeFocused();
  const { kept, were } = await buttons();
  expect(kept).toBe(were);
  expect(await toolbar.ariaSnapshot()).toBe(spoken);
  expect(await looks()).toEqual(stood);
});

test("the card menu, the keys and the menu bar work before the code is here", async ({ page }) => {
  const letGo = await hold(page);
  await openShell(page);
  // The palette is a part of its own, and waits for no other.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator(".sq-palette-layer[data-open]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-palette-layer[data-open]")).toHaveCount(0);

  const card = page.locator(".sq-grid-card").nth(1);
  const box = await card.boundingBox();
  const at = { x: (box?.x ?? 0) + 40, y: (box?.y ?? 0) + 40 };
  await page.mouse.click(at.x, at.y, { button: "right" });
  await frames(page);
  await expect(menu(page)).toHaveCount(0);
  letGo();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveCount(1);
  const m = await menu(page).boundingBox();
  expect(Math.abs((m?.x ?? 0) - at.x)).toBeLessThan(12);
  expect(Math.abs((m?.y ?? 0) - at.y)).toBeLessThan(12);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(() => holdsFocus(page.locator(".sq-shell-grid"))).toBe(true);
});
