import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A saved SVG in the focused view (Svg.stories.tsx): it fills the stage, is drawn anew for every
// zoom, stands on its tile, and one that cannot be drawn says so and is still the save it was.

const shown = (p: Page) => p.locator(".sq-pdf[data-up] .sq-pdf-page[data-svg]");
const whole = (p: Page) => shown(p).locator(":scope > div:nth-of-type(1) > img");
const part = (p: Page) => shown(p).locator(":scope > div:nth-of-type(2) > img");
const asks = (p: Page) => p.evaluate(() => window.__svgAsks ?? []);

async function open(page: Page, title: string) {
  await openStory(page, "app-svg--library");
  await page.locator(`.sq-grid [role="option"][aria-label*="${title}"]`).first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
}

test("an SVG fills the stage, drawn as wide as it stands there", async ({ page }) => {
  await open(page, "White mark");
  await expect(whole(page)).toBeAttached();
  const box = await shown(page).boundingBox();
  const dpr = await page.evaluate(() => devicePixelRatio);
  expect(box?.width).toBeGreaterThan(400);
  expect(await asks(page)).toContain(`w${Math.round((box?.width ?? 0) * dpr)}`);
  // It is no document to a screen reader, and has no page to turn.
  await expect(shown(page)).toHaveAttribute("aria-label", "White mark");
  await expect(page.locator(".sq-focus-pages")).toHaveCount(0);
});

test("closer, the part on screen is drawn at the screen's own pixels", async ({ page }) => {
  await open(page, "Full poster");
  await expect(whole(page)).toBeAttached();
  for (const key of ["Meta+1", ...Array<string>(12).fill("Meta+=")]) await page.keyboard.press(key);
  await expect(part(page)).toBeAttached();
  const dpr = await page.evaluate(() => devicePixelRatio);
  await expect
    .poll(async () => (await asks(page)).at(-1) ?? "")
    .toMatch(new RegExp(`^z${8000 * dpr}\\.`));
  const [, , , w, h] = ((await asks(page)).at(-1) ?? "").slice(1).split(".").map(Number);
  // The view may still be arriving, a fraction smaller than it will stand.
  await expect
    .poll(async () => {
      const box = await part(page).boundingBox();
      return [box?.width, box?.height];
    })
    .toEqual([(w ?? 0) / dpr, (h ?? 0) / dpr]);
});

test("at 100 percent it has its own size, in the middle", async ({ page }) => {
  await open(page, "White mark");
  await expect(whole(page)).toBeAttached();
  const fit = await shown(page).boundingBox();
  const own = page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "100%" });
  await own.click();
  await expect(own).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await shown(page).boundingBox())?.width).toBe(200);
  const box = await shown(page).boundingBox();
  const middle = (b: typeof box) => (b ? b.x + b.width / 2 : 0);
  expect(Math.abs(middle(box) - middle(fit))).toBeLessThanOrEqual(1);
  await expect(part(page)).toBeAttached();
  await expect(page.getByRole("button", { name: "Zoom Out" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("each picture of it brings its tile, so none shows through another", async ({ page }) => {
  await open(page, "White mark");
  await expect(whole(page)).toBeAttached();
  const grounds = await shown(page).evaluate((el) =>
    [el, ...el.querySelectorAll("img")].map((x) => getComputedStyle(x).backgroundColor),
  );
  expect(grounds.length).toBeGreaterThan(1);
  expect(new Set(grounds)).toEqual(new Set(["rgb(44, 44, 46)"]));
});

test("one that cannot be drawn is a file that says so, and is tried once more", async ({
  page,
}) => {
  await open(page, "Cut short");
  const file = page.locator('.sq-focus-page[data-kind="file"]');
  await expect(file).toContainText("Cut short");
  await expect(file).toContainText("This SVG cannot be drawn here");
  await expect.poll(() => page.evaluate(() => window.__svgTries)).toBe(1);
  expect(await asks(page)).not.toContain("play");
});
