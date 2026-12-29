import { type Browser, expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The interface where the system always shows its scroll bars, as macOS does beside a mouse.
// Playwright starts Chromium with every bar hidden, so this file starts it without that.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

/** In the first layer of all, so that whatever the interface says of its bars comes before it. */
const CLASSIC = "@layer classic { ::-webkit-scrollbar { width: 15px; } }";

/** From here on every bar of the system takes room, as a classic one does. */
async function barsAlways(page: Page): Promise<void> {
  await page.addInitScript((css) => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.prepend(style);
    });
  }, CLASSIC);
}

/** Where the first of these stand, once they have come to rest. */
async function places(page: Page, what: string): Promise<number[][]> {
  const read = () =>
    page.locator(what).evaluateAll((all) =>
      all.slice(0, 12).map((e) => {
        const r = e.getBoundingClientRect();
        return [r.left, r.top, r.width].map(Math.round);
      }),
    );
  let last = await read();
  await expect(async () => {
    const now = await read();
    const same = now.length > 0 && JSON.stringify(now) === JSON.stringify(last);
    last = now;
    expect(same).toBe(true);
  }).toPass({ intervals: [200] });
  return last;
}

/** The story, and Settings over it where it is Settings that is looked at. */
async function open(page: Page, id: string): Promise<void> {
  await openStory(page, id);
  if (id.startsWith("app-settings")) await page.keyboard.press("ControlOrMeta+,");
}

async function without(browser: Browser, id: string, what: string): Promise<number[][]> {
  const page = await browser.newPage();
  await open(page, id);
  await expect(page.locator("html")).not.toHaveAttribute("data-bars", "");
  const all = await places(page, what);
  await page.close();
  return all;
}

const pages = [
  { name: "the grid", id: "app-views--rail-scrolled", what: ".sq-grid-card", in: ".sq-grid" },
  {
    name: "the sidebar's rows",
    id: "app-views--rail-scrolled",
    what: ".sq-shell-rail-list .sq-rail-row",
    in: ".sq-shell-rail-list",
  },
  { name: "the boards", id: "app-boards--many", what: ".sq-board-card", in: ".sq-boards" },
  {
    name: "the collections",
    id: "app-collections--many",
    what: ".sq-shelf-picture",
    in: ".sq-collections",
  },
  {
    name: "a page of Settings",
    id: "app-settings-in-app--from-general",
    what: ".sq-settings-main > *",
    in: ".sq-settings-main",
  },
];

for (const p of pages)
  test(`a bar that is always there moves nothing: ${p.name}`, async ({ page, browser }) => {
    const usual = await without(browser, p.id, p.what);
    await barsAlways(page);
    await open(page, p.id);
    await expect(page.locator("html")).toHaveAttribute("data-bars", "");
    expect(await places(page, p.what)).toEqual(usual);
    // It has its room, and there is no second one along the foot.
    const takes = await page
      .locator(p.in)
      .evaluate((e: HTMLElement) => [
        e.offsetWidth - e.clientWidth,
        e.offsetHeight - e.clientHeight,
      ]);
    expect(takes).toEqual([p.in === ".sq-shell-rail-list" ? 8 : 16, 0]);
  });

test("it comes and goes with the system's choice while the page is open", async ({ page }) => {
  await openStory(page, "app-by-color--newest");
  const root = page.locator("html");
  await expect(root).not.toHaveAttribute("data-bars", "");
  const style = await page.evaluateHandle((css) => {
    const made = document.createElement("style");
    made.textContent = css;
    document.head.prepend(made);
    return made;
  }, CLASSIC);
  await expect(root).toHaveAttribute("data-bars", "");
  await style.evaluate((e) => e.remove());
  await expect(root).not.toHaveAttribute("data-bars", "");
});

test("in By Color the strip stands in its place all the time, and no card moves", async ({
  page,
}) => {
  const opacity = (part: "ribbon" | "handle" | "track") =>
    expect.poll(() =>
      page
        .locator(`.sq-color-strip > .sq-color-strip-${part}`)
        .evaluate((e) => getComputedStyle(e).opacity),
    );
  const choose = async (name: string) => {
    const view = page.getByRole("button", { name: "View", exact: true });
    await view.click();
    await page
      .locator(".sq-shell-view-menu")
      .getByRole("menuitemradio", { name, exact: true })
      .click();
    await expect(view).toHaveAttribute("aria-expanded", "false");
  };
  await barsAlways(page);
  await openStory(page, "app-by-color--newest");
  const width = () => page.evaluate(() => window.__squurlShell?.grid?.controller.layout.width);
  const before = await width();
  await choose("By Color");
  await expect(page.getByRole("slider", { name: "Color" })).toBeVisible();
  expect(await width()).toBe(before);
  await page.mouse.move(400, 400);
  await opacity("handle").toBe("1");
  await opacity("track").toBe("1");
  await opacity("ribbon").toBe("0");
  await choose("Newest First");
  expect(await width()).toBe(before);
});

/** Selects one card, and says how many are selected from then on. */
async function selectOne(page: Page): Promise<() => Promise<number>> {
  const selected = () => page.locator('.sq-grid-card[aria-selected="true"]').count();
  await page.locator(".sq-grid-card").nth(1).click();
  await expect.poll(selected).toBe(1);
  return () => page.evaluate(() => window.__squurlShell?.grid?.controller.selection.set.size ?? -1);
}
const scrolled = (page: Page) => page.locator(".sq-grid").evaluate((e) => e.scrollTop);

test("a drag of the bar scrolls the page and leaves what is selected", async ({ page }) => {
  await barsAlways(page);
  await openStory(page, "app-views--rail-scrolled");
  const selected = await selectOne(page);
  const box = await page.locator(".sq-grid").boundingBox();
  if (!box) throw new Error("no grid");
  const x = box.x + box.width - 8;
  await page.mouse.move(x, 90);
  await page.mouse.down();
  await page.mouse.move(x, 300, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => scrolled(page)).toBeGreaterThan(200);
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);
  expect(await selected()).toBe(1);
  // A press beside the cards is one on the page still.
  await page.mouse.click(box.x + 6, 500);
  await expect.poll(selected).toBe(0);
});

test("a press that ends on a page that has moved leaves what is selected", async ({ page }) => {
  await openStory(page, "app-views--rail-scrolled");
  const selected = await selectOne(page);
  const box = await page.locator(".sq-grid").boundingBox();
  if (!box) throw new Error("no grid");
  await page.mouse.move(box.x + box.width - 5, 400);
  await page.mouse.down();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(200);
  await page.mouse.up();
  expect(await selected()).toBe(1);
});
