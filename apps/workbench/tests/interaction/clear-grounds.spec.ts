import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory, type Scheme } from "../helpers/story.ts";

// A logo on nothing is seen wherever the app shows it, in Light and in Dark
// (src/shell/ClearGrounds.stories.tsx): looked at as a person would, from the pixels of the page.

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 1280, height: 800 }, contextOptions: { reducedMotion: "reduce" } });

const LOGOS = ["logo-white", "logo-black", "logo-blue"] as const;
const card = (page: Page, name: string) => page.locator(`.sq-grid-card[aria-label^="${name}"]`);
const stage = (page: Page) => page.locator(".sq-morph-image");

/**
 * The contrast of the lightest and the darkest part of what an element shows, a hundredth of its
 * pixels each: 1 is one flat color. Its own rim is left out, where a card has its edge.
 */
async function contrast(page: Page, at: Locator): Promise<number> {
  const shot = await at.screenshot();
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    const [x, y] = [picture.width * 0.1, picture.height * 0.1].map(Math.ceil) as [number, number];
    canvas.width = picture.width - 2 * x;
    canvas.height = picture.height - 2 * y;
    const g = canvas.getContext("2d") as CanvasRenderingContext2D;
    g.drawImage(picture, -x, -y);
    const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
    const linear = (v: number) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
    const light: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const [r = 0, g = 0, b = 0] = data.subarray(i, i + 3);
      light.push(0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b));
    }
    light.sort((a, b) => a - b);
    const part = Math.floor(light.length / 100);
    return ((light.at(-1 - part) ?? 0) + 0.05) / ((light[part] ?? 0) + 0.05);
  }, shot.toString("base64"));
}
/** As much as the core asks of a logo's edge on its tile (ClearGround.swift). */
const isSeen = async (page: Page, at: Locator, what: string) =>
  expect.poll(() => contrast(page, at), { message: what }).toBeGreaterThan(1.6);

/** Out of what is open; a small picture opens enlarged, and goes back to its size first. */
async function close(page: Page): Promise<void> {
  const open = page.locator(".sq-morph[data-open]");
  await expect(async () => {
    if ((await open.count()) > 0) await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

for (const scheme of ["light", "dark"] satisfies Scheme[]) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });
    const open = (page: Page, story = "library") =>
      openStory(page, `app-clear-grounds--${story}`, scheme);

    test("on its card, opened and close to", async ({ page }) => {
      await open(page);
      for (const name of LOGOS) {
        await isSeen(page, card(page, name), `${name}, its card`);
        await card(page, name).focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(".sq-morph")).toHaveAttribute("aria-label", name);
        await isSeen(page, stage(page), `${name}, opened`);
        // Its tile reaches past it and the picture is as large as its file.
        const box = await stage(page).boundingBox();
        expect([box?.width, box?.height]).toEqual([640 + 48, 360 + 48]);
        await expect(stage(page)).toHaveCSS("padding", "24px");
        for (let i = 0; i < 4; i++) await page.keyboard.press("Meta+=");
        await isSeen(page, page.locator(".sq-focus-overview-picture"), `${name}, the overview`);
        await close(page);
      }
    });

    test("among what is like it", async ({ page }) => {
      await open(page);
      await card(page, "logo-blue").focus();
      await page.keyboard.press("Enter");
      const near = page.locator(".sq-inspector-near[aria-label^='logo-']").first();
      await expect(near.locator("img")).toBeVisible();
      await isSeen(page, near, "More Like This");
    });

    test("on shelves, on a board and on its cover", async ({ page }) => {
      await open(page);
      await page.keyboard.press("Meta+2");
      for (const color of ["White", "Black", "Blue"]) {
        const shelf = page.locator(".sq-collection", { hasText: `${color} logo` });
        await isSeen(page, shelf.locator(".sq-shelf-picture"), `the shelf ${color} logo`);
      }
      await page.keyboard.press("Meta+3");
      const board = page.locator(".sq-board-card", { hasText: "Three logos" });
      const covered = board.locator(".sq-node--item");
      await expect(covered).toHaveCount(3);
      for (const i of [0, 1, 2]) await isSeen(page, covered.nth(i), `thing ${i} on the cover`);
      await board.getByRole("link").click();
      const things = page.locator(".sq-board-page .sq-board-host .sq-node--item");
      await expect(things).toHaveCount(3);
      await expect(page.locator(".sq-board-host [role='listbox']")).not.toHaveAttribute(
        "data-moving",
      );
      for (const i of [0, 1, 2]) await isSeen(page, things.nth(i), `thing ${i} on the board`);
    });

    test("in the palette, whole", async ({ page }) => {
      await open(page);
      await page.keyboard.press("Meta+k");
      await page.keyboard.type("logo");
      const thumb = page.getByRole("option", { name: /^logo-white/ }).locator(".sq-palette-thumb");
      await isSeen(page, thumb, "the palette");
      await expect(thumb.locator("img")).toHaveCSS("object-fit", "contain");
    });

    test("in the panel over another app, in its rows and looked at large", async ({ page }) => {
      await open(page, "panel");
      const tile = (name: string) => page.locator(`.sq-any-tile[aria-label^="${name}"]`);
      for (const name of LOGOS) await isSeen(page, tile(name), `${name}, its row`);
      await expect(tile("logo-white").locator("img")).toHaveCSS("object-fit", "contain");
      // They were saved last, so they come first, and the arrows go from one to the next.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press(" ");
      for (const name of LOGOS) {
        const large = page.locator(".sq-any-picture");
        await expect(large.locator(`img[alt^="${name}"]`)).toBeVisible();
        await isSeen(page, large, `${name}, large`);
        await page.keyboard.press("ArrowRight");
      }
    });

    test("in Sort and at the end of Rediscover", async ({ page }) => {
      await open(page, "inbox");
      await page.keyboard.press("Meta+Shift+i");
      await expect(page.locator(".sq-shell")).toHaveAttribute("data-sort", "save");
      await isSeen(page, stage(page), "Sort");

      await open(page, "old");
      await page.keyboard.press("Meta+Shift+r");
      const end = page.locator(".sq-rediscover-end");
      for (let i = 0; i < 12 && !(await end.isVisible()); i++) {
        await page.keyboard.press("j");
        await page.waitForTimeout(150);
      }
      const logo = end.locator("[aria-label^='logo-']").first();
      await isSeen(page, logo, "the end of Rediscover");
    });
  });
}

test("what covers its place is drawn as ever", async ({ page }) => {
  await openStory(page, "app-clear-grounds--panel");
  await page.keyboard.type("photo");
  const photo = page.locator(".sq-any-tile[aria-label^='photo-hair-edge']").locator("img");
  await expect(photo).toHaveCSS("object-fit", "cover");
  await expect(photo).toHaveCSS("scale", "none");
  await openStory(page, "app-clear-grounds--library");
  for (const name of ["photo-round-corners", "photo-hair-edge", "app-icon"]) {
    const img = card(page, name).locator("img");
    await expect(img).toHaveCSS("scale", "none");
    await card(page, name).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".sq-morph")).toHaveAttribute("aria-label", name);
    await expect(stage(page)).not.toHaveAttribute("data-tile");
    await expect(stage(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await close(page);
  }
});
