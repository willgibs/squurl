// The demo by itself in a browser's window (/demo), down to a phone's. The home page sends no phone
// there, but whoever has the address sees the whole of it.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { demoFrame, stillHand } from "./live.ts";

const shows = (page: Page) => page.getByRole("button", { name: "Show Sidebar" });
const place = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const search = (page: Page) => page.getByRole("button", { name: /^Search/ });
const rail = (page: Page) => page.locator(".sq-shell-rail");

async function open(page: Page): Promise<void> {
  await page.goto("/demo");
  await expect(page.locator("img[src*='/samples/grid/']").first()).toBeVisible();
  await expect(page.locator(".sq-shell:not([data-settling])")).toBeVisible();
}
const boxOf = async (at: Locator) => {
  const box = await at.boundingBox();
  if (!box) throw new Error("it is not there");
  return box;
};
async function tap(page: Page, at: Locator): Promise<void> {
  const { x, y, width, height } = await boxOf(at);
  await page.touchscreen.tap(x + width / 2, y + height / 2);
}

for (const [width, height] of [
  [390, 844],
  [320, 568],
] as const)
  test.describe(`${width} px wide, by touch`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test("everything the toolbar holds is in the window, apart, and can be tapped", async ({
      page,
    }) => {
      await open(page);
      const all = {
        sidebar: shows(page),
        search: search(page),
        view: page.getByRole("button", { name: "View", exact: true }),
        add: page.getByRole("button", { name: "Add", exact: true }),
        library: place(page, "Library"),
        collections: place(page, "Collections"),
        boards: place(page, "Boards"),
      };
      const boxes: [string, Awaited<ReturnType<typeof boxOf>>][] = [];
      for (const [name, at] of Object.entries(all)) boxes.push([name, await boxOf(at)]);
      for (const [name, { x, y, width: w, height: h }] of boxes) {
        expect(x, name).toBeGreaterThanOrEqual(12);
        expect(x + w, name).toBeLessThanOrEqual(width - 12);
        expect(y + h, name).toBeLessThanOrEqual(height - 12);
        expect(Math.min(w, h), name).toBeGreaterThanOrEqual(32);
        for (const [other, b] of boxes)
          if (other !== name)
            expect(x + w <= b.x || b.x + b.width <= x || y + h <= b.y || b.y + b.height <= y).toBe(
              true,
            );
      }

      await tap(page, all.collections);
      await expect(all.collections).toHaveAttribute("aria-current", "page");
      await tap(page, page.getByRole("button", { name: "New Collection" }));
      await expect(page.getByRole("textbox", { name: "Collection name" })).toBeFocused();
      await page.keyboard.press("Escape");
      await tap(page, all.boards);
      await expect(all.boards).toHaveAttribute("aria-current", "page");
      await tap(page, all.library);
      await expect(all.library).toHaveAttribute("aria-current", "page");
    });

    test("the search takes the row, and a tap on the page gives it back", async ({ page }) => {
      await open(page);
      await tap(page, search(page));
      const field = page.locator(".sq-shell-search .sq-search");
      await expect(page.getByRole("searchbox", { name: "Search" })).toBeFocused();
      expect((await boxOf(field)).width).toBeGreaterThan(width - 100);
      await page.keyboard.type("green");
      await page.touchscreen.tap(width / 2, height / 2);
      await expect(page.getByRole("button", { name: "Search, 1 condition" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
    });

    test("the sidebar goes once a row was tapped", async ({ page }) => {
      await open(page);
      await tap(page, shows(page));
      await expect.poll(async () => (await rail(page).boundingBox())?.x).toBe(8);
      await tap(page, rail(page).getByRole("link", { name: /^Inbox/ }));
      await expect(rail(page)).toHaveCount(0);
      await expect(shows(page)).toBeVisible();
    });

    test("what is selected has its bar where the places are, and the last row is clear of them", async ({
      page,
    }) => {
      await open(page);
      await tap(page, page.locator(".sq-shell-grid [data-idx='0']"));
      const bar = page.locator(".sq-shell-selection-bar");
      await expect(bar).toBeVisible();
      await expect(place(page, "Library")).toBeHidden();
      const { x, width: w } = await boxOf(bar);
      expect(x).toBeGreaterThanOrEqual(8);
      expect(x + w).toBeLessThanOrEqual(width - 8);
      await tap(page, bar.getByRole("button", { name: "Clear Selection" }));
      await expect(place(page, "Library")).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const grid = document.querySelector(".sq-shell .sq-grid");
            const places = document.querySelector(".sq-mode")?.getBoundingClientRect().top ?? 0;
            if (!grid) return false;
            grid.scrollTop = grid.scrollHeight;
            const cards = [...grid.querySelectorAll("[data-idx]")];
            const last = Math.max(...cards.map((card) => card.getBoundingClientRect().bottom));
            return cards.length > 0 && last <= places;
          }),
        )
        .toBe(true);
    });
  });

test("a browser's window keeps no room for a Mac's three buttons", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Hide Sidebar" }).click();
  // As far from its edge as Add is from the other.
  expect((await boxOf(shows(page))).x).toBe(28);
  await page.setViewportSize({ width: 720, height: 800 });
  await expect.poll(async () => (await boxOf(shows(page))).x).toBe(28);
});

test("See Everything and its picture have the samples in them, not their colors alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await page.getByRole("button", { name: "See Everything" }).click();
  // Workers read the pictures, under a policy of their own (static/_headers).
  const drawn = () =>
    page
      .locator(".sq-wall canvas")
      .first()
      .evaluate((el: HTMLElement) => Number(el.dataset.pictures));
  await expect.poll(drawn, { timeout: 20_000 }).toBeGreaterThan(100);

  await page.getByRole("button", { name: "Keep as Picture" }).click();
  const picture = page.getByRole("img", { name: "Everything, by color" });
  await expect(picture).toBeVisible({ timeout: 20_000 });
  // How much of it is as the pixel beside it: nearly all where only colors stand.
  const flat = await picture.evaluate((img: HTMLImageElement) => {
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const at = new OffscreenCanvas(w, h).getContext("2d");
    if (!at) throw new Error("no canvas");
    at.drawImage(img, 0, 0);
    const { data } = at.getImageData(0, 0, w, h);
    const pixels = new Uint32Array(data.buffer);
    let same = 0;
    for (let i = 1; i < pixels.length; i++) if (pixels[i] === pixels[i - 1]) same++;
    return same / pixels.length;
  });
  expect(flat).toBeLessThan(0.8);
});

test.describe("in the home page's window", () => {
  test.use({ ...stillHand, viewport: { width: 900, height: 900 } });

  test("the drawn buttons have their corner to themselves", async ({ page }) => {
    await page.goto("/");
    const frame = await demoFrame(page);
    const toggle = await frame.getByRole("button", { name: "Show Sidebar" }).boundingBox();
    const lights = await page.locator("#live .lights").boundingBox();
    expect(toggle?.x).toBeGreaterThan((lights?.x ?? 0) + (lights?.width ?? 0) + 8);
  });
});

test("a collection told to takes what is pasted, and says so, until it is told to stop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const paste = (url: string) =>
    page.evaluate((url) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", url);
      document.body.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
      );
    }, url);
  const said = (text: string) => page.locator(".sq-toast").filter({ hasText: text });
  const row = page.getByRole("menuitemcheckbox", { name: "Save New Items Here" });
  const spirals = rail(page).getByRole("link", { name: /^Spirals/ });

  await spirals.click({ button: "right" });
  await row.click();
  await paste("https://example.org/spiral");
  await expect(said("Added a link to Spirals")).toBeVisible();
  await rail(page)
    .getByRole("link", { name: /^Inbox/ })
    .click();
  const line = page.locator("main").getByText("New items go to Spirals");
  await expect(line).toBeVisible();

  await spirals.click({ button: "right" });
  await expect(row).toBeChecked();
  await row.click();
  await expect(line).toHaveCount(0);
  await paste("https://example.org/inbox");
  await expect(said("Added a link").filter({ hasNotText: "Spirals" })).toBeVisible();
});
