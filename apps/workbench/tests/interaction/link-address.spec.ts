import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// A link's own address in WebKit and Chromium: on the stage where the link has
// no picture, the page it was found on in the Inspector, their tooltips, and the item menu's link
// actions. Opening and copying are recorded in the page (a click on a new-window link, a clipboard
// write), not performed.

const LINK = "https://studio.example.com/work/harbour-festival-posters";
const PAGE = "https://journal.example.org/2026/11/notes-on-poster-type";
const LONG =
  "https://www.archive.example.co.uk/collections/2026/posters/swiss-style/plakat-f%C3%BCr-die-ausstellung-%E2%80%9Eform%E2%80%9C-z%C3%BCrich?ref=feed&page=2#detail";

declare global {
  interface Window {
    __opened: string[];
    __rels: string[];
    __copied: string[];
    __copyEvents: string[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__opened = [];
    window.__rels = [];
    window.__copied = [];
    window.__copyEvents = [];
    // The older copy command, seen from the page: what was selected when it ran.
    document.addEventListener("copy", () => {
      const el = document.activeElement;
      window.__copyEvents.push(el instanceof HTMLTextAreaElement ? el.value : "");
    });
    window.addEventListener(
      "click",
      (e) => {
        const a = (e.target as Element | null)?.closest?.("a[target='_blank']");
        if (!a) return;
        e.preventDefault();
        window.__opened.push(a.getAttribute("href") ?? "");
        window.__rels.push(a.getAttribute("rel") ?? "");
      },
      true,
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.__copied.push(text);
        },
      },
    });
  });
});

const opened = (page: Page) => page.evaluate(() => window.__opened);
const copied = (page: Page) => page.evaluate(() => window.__copied);
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
/** What the focused view shows in place of the picture a link does not have. */
const stage = (page: Page) => page.locator(".sq-focus-page[data-kind='link']");
/** The label's own ground, clear of every link and tooltip. */
const away = (page: Page) => inspector(page).getByRole("region", { name: "Details" });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });

test("the menu on a link found on another page opens either address and copies the link", async ({
  page,
}) => {
  await openStory(page, "app-link-address--menu-found-on-a-page");
  await expect(item(page, "Open Link")).toBeVisible();
  await expect(item(page, "Open Page It Was Found On")).toBeVisible();
  await expect(item(page, "Copy Link Address")).toBeVisible();
  await item(page, "Open Page It Was Found On").click();
  await expect(item(page, "Open Link")).toBeHidden();
  expect(await opened(page)).toEqual([PAGE]);

  await page.getByRole("option").first().click({ button: "right" });
  await item(page, "Open Link").click();
  expect(await opened(page)).toEqual([PAGE, LINK]);

  await page.getByRole("option").first().click({ button: "right" });
  await item(page, "Copy Link Address").click();
  await expect.poll(() => copied(page)).toEqual([LINK]);
  // The menu opens through the same kind of link as the Inspector's Source link.
  expect(await page.evaluate(() => window.__rels)).toEqual(["noreferrer", "noreferrer"]);
});

for (const clipboard of ["missing", "refusing"] as const) {
  test(`with the clipboard API ${clipboard}, copying uses the older command and leaves nothing behind`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value:
          mode === "missing"
            ? undefined
            : { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) },
      });
    }, clipboard);
    await openStory(page, "app-link-address--menu-found-on-a-page");
    const before = await page.evaluate(() => ({
      x: window.scrollX,
      y: window.scrollY,
      fields: document.querySelectorAll("textarea").length,
    }));
    await item(page, "Copy Link Address").click();
    await expect.poll(() => page.evaluate(() => window.__copyEvents)).toEqual([LINK]);
    const after = await page.evaluate(() => ({
      x: window.scrollX,
      y: window.scrollY,
      fields: document.querySelectorAll("textarea").length,
    }));
    expect(after).toEqual(before);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("TEXTAREA");
  });
}

test("the menu on a link saved on its own has no found-on page", async ({ page }) => {
  await openStory(page, "app-link-address--menu-saved-on-its-own");
  await expect(item(page, "Open Link")).toBeVisible();
  await expect(item(page, "Copy Link Address")).toBeVisible();
  await expect(item(page, "Open Page It Was Found On")).toHaveCount(0);
});

test("no link actions for several items, an image, or a link without its own address", async ({
  page,
}) => {
  const linkItems = ["Open Link", "Open Page It Was Found On", "Copy Link Address"];
  await openStory(page, "app-link-address--pair");
  await page.keyboard.press("Escape");
  const cards = page.getByRole("option");
  await expect(cards).toHaveCount(2);
  await cards.nth(0).click();
  await cards.nth(1).click({ modifiers: ["Shift"] });
  await cards.nth(1).click({ button: "right" });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  for (const name of linkItems) await expect(item(page, name)).toHaveCount(0);
  for (const story of ["app-link-address--image-source", "app-link-address--legacy"]) {
    await openStory(page, story);
    // A small picture opens zoomed in: Escape returns it to Fit, then closes.
    while ((await page.locator(".sq-morph[data-open]").count()) > 0)
      await page.keyboard.press("Escape");
    await page.getByRole("option").first().click({ button: "right" });
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    for (const name of linkItems) await expect(item(page, name)).toHaveCount(0);
  }
});

test("the address opens the link and the found-on site opens the page", async ({ page }) => {
  await openStory(page, "app-link-address--found-on-a-page");
  const panel = inspector(page);
  await stage(page)
    .getByRole("link", { name: "studio.example.com/work/harbour-festival-posters" })
    .click();
  await panel.getByRole("link", { name: "journal.example.org" }).click();
  expect(await opened(page)).toEqual([LINK, PAGE]);
});

test("Space opens the link reached by keyboard, once while it is held, and the view stays", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-link-address--found-on-a-page");
  const link = stage(page).getByRole("link");
  for (let i = 0; i < 20; i++) {
    if (await link.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press(tabKey(browserName));
  }
  await expect(link).toBeFocused();
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect.poll(() => opened(page)).toEqual([LINK]);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a link saved on its own shows one address and no found-on line", async ({ page }) => {
  await openStory(page, "app-link-address--saved-on-its-own");
  // On the stage, and not again in the label beside it.
  await expect(stage(page).getByRole("link")).toHaveCount(1);
  await expect(inspector(page).getByRole("link")).toHaveCount(0);
  await expect(inspector(page).getByText("Found on")).toHaveCount(0);
});

test("the whole address shows on hover and on keyboard focus", async ({ page }) => {
  await openStory(page, "app-link-address--long-address");
  // The story leaves the pointer on the address, its tooltip open.
  const tip = page.locator(".sq-tooltip");
  await expect(tip).toHaveText(LONG);
  const panel = inspector(page);
  const link = stage(page).getByRole("link");
  await expect(link).toHaveText("archive.example.co.uk/…/plakat-für-die-ausstellung-„form“-zürich");
  await link.hover();
  await away(page).hover();
  await expect(tip).toBeHidden();
  // Keyboard focus opens it at once; leaving closes it.
  await link.focus();
  await expect(tip).toHaveText(LONG);
  await panel.getByRole("textbox", { name: "Title" }).focus();
  await expect(tip).toBeHidden();
  await link.hover();
  await expect(tip).toHaveText(LONG);
  // The found-on site's hover text is the page's title.
  await away(page).hover();
  await expect(tip).toBeHidden();
  await panel.getByRole("link", { name: "forum.example.net" }).hover();
  await expect(tip).toHaveText("Swiss posters, a thread");
});

test("the address's tooltip is 320 wide; the found-on line's sits below the whole source", async ({
  page,
}) => {
  await openStory(page, "app-link-address--long-address");
  const section = inspector(page).locator(".sq-inspector-source");
  const tip = page.locator(".sq-tooltip");
  await expect(tip).toBeVisible();
  const s = await section.boundingBox();
  const t = await tip.boundingBox();
  // Above the address, clear of it and of Open Link under it.
  const link = await stage(page).getByRole("link").boundingBox();
  expect((t?.y ?? 0) + (t?.height ?? 999)).toBeLessThanOrEqual(link?.y ?? 0);
  expect(t?.width).toBeCloseTo(320, 0);
  // 14 px below the source.
  await section.getByRole("link", { name: "forum.example.net" }).focus();
  const open = page.locator(".sq-tooltip[data-open]");
  await expect(open).toContainText("Swiss posters, a thread");
  const f = await open.boundingBox();
  expect((f?.y ?? 0) - ((s?.y ?? 0) + (s?.height ?? 0))).toBeCloseTo(14, 0);
  expect(f?.width ?? 999).toBeLessThanOrEqual(320);
});

test("a hostile address: the real site, read left to right, its tooltip inside the window", async ({
  page,
}) => {
  await openStory(page, "app-link-address--odd-address");
  const link = stage(page).getByRole("link");
  await expect(link).toHaveText("evil.example/שלום/עולם/123");
  // The site and each segment are isolated: the site stands first, on a line of its own, and what
  // follows runs left to right under it.
  const [own, ...rest] = await link.locator(":scope > bdi").evaluateAll((els) =>
    els.map((el) => {
      const { left, top, bottom } = el.getBoundingClientRect();
      return { left, top, bottom };
    }),
  );
  expect(rest).toHaveLength(3);
  for (const part of rest) expect(part.top).toBeGreaterThanOrEqual((own?.bottom ?? 9999) - 1);
  const lefts = rest.map((part) => part.left);
  expect([...lefts].sort((a, b) => a - b)).toEqual(lefts);
  // The tooltip holds the stored address from its start, wrapped and cut, inside the window.
  const tip = page.locator(".sq-tooltip");
  await expect(tip).toContainText("https://good.example@evil.example/%D7%A9");
  const t = await tip.boundingBox();
  const view = page.viewportSize();
  expect(t && view && t.y >= 0 && t.y + t.height <= view.height).toBe(true);
  expect(t && view && t.x >= 0 && t.x + t.width <= view.width).toBe(true);
  // The page stays usable with it open.
  const title = inspector(page).getByRole("textbox", { name: "Title" });
  await title.click();
  await expect(title).toBeFocused();
  await away(page).hover();
  await expect(tip).toBeHidden();
});

test("a link with no address of its own gives the page it came from", async ({ page }) => {
  await openStory(page, "app-link-address--legacy");
  const panel = inspector(page);
  await expect(panel.getByRole("link", { name: "Notes on poster type" })).toBeVisible();
});

test("a menu taller than the window scrolls, and every item is reachable by key and pointer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 260 });
  await openStory(page, "app-link-address--menu-found-on-a-page");
  const menu = page.getByRole("menu", { name: "1 selected item" });
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toBeVisible();
  // The menu settles first (its entrance, then its place and height from the space left): an
  // item scrolled into view before that can end half a pixel outside it once the height lands.
  await menu.evaluate(async (m) => {
    await Promise.all(m.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
    let last = "";
    for (;;) {
      await new Promise((r) => requestAnimationFrame(r));
      const r = m.getBoundingClientRect();
      const now = `${r.y} ${r.height}`;
      if (now === last) return;
      last = now;
    }
  });
  const box = await menu.boundingBox();
  expect(box && box.y >= 0 && box.y + box.height <= 260).toBe(true);
  expect(
    await menu.locator("> .sq-menu-rows").evaluate((m) => m.scrollHeight > m.clientHeight),
  ).toBe(true);
  const last = items.last();
  // By key: the highlighted item scrolls into view, down and back up.
  await page.keyboard.press("End");
  await expect(last).toHaveAttribute("data-highlighted", "");
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(items.first()).toHaveAttribute("data-highlighted", "");
  await expect(items.first()).toBeInViewport({ ratio: 1 });
  // By pointer: the wheel scrolls the menu, and the last item takes the pointer. The pointer rests
  // where Add to Collection is neither before the scroll nor after it: resting on that row opens its
  // own menu, which in a window this small covers the last item.
  const y = await menu.evaluate((m) => {
    const top = m.getBoundingClientRect().top;
    const row = m.querySelector("[aria-haspopup]")?.getBoundingClientRect();
    const rows = m.querySelector(".sq-menu-rows") ?? m;
    const end = rows.scrollHeight - rows.clientHeight;
    const clear = (at: number) => !row || at < row.top - top - 4 || at > row.bottom - top + 4;
    for (let at = 12; at < m.clientHeight - 12; at += 4)
      if (clear(at) && clear(at + end)) return at;
    throw new Error("Add to Collection passes under every place in the menu");
  });
  await menu.hover({ position: { x: 40, y } });
  await page.mouse.wheel(0, 2000);
  await expect(last).toBeInViewport({ ratio: 1 });
  await last.hover();
  await expect(last).toHaveAttribute("data-highlighted", "");
  // Its corners stay round.
  expect(await menu.evaluate((m) => getComputedStyle(m).borderTopLeftRadius)).not.toBe("0px");
});
