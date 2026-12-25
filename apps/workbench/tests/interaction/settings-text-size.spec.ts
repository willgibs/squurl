import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → General → Text size on the recording host, which only records: the Mac app zooms the
// page, and no browser test can show that.

const STORY = "app-settings--general";
/** A picture of 1600 by 2000, open with the Inspector. */
const PICTURE = "app-inspector--show-in-finder";
const control = (page: Page) => page.getByRole("group", { name: "Text size" });
const step = (page: Page, percent: number) =>
  control(page).getByRole("button", { name: `${percent}%`, exact: true });
const calls = (page: Page) =>
  page.evaluate(() =>
    (window.__hostMock?.calls ?? []).filter(([c]) => c === "setTextSize").map(([, v]) => v),
  );
const kept = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["window.textSize"] ?? null);

const at150 = (page: Page) =>
  page.addInitScript(() => {
    window.__storyPreferences = { "window.textSize": "150" };
  });

test.describe("on a screen with room for all four", () => {
  test.use({ viewport: { width: 1280, height: 800 }, screen: { width: 1440, height: 900 } });

  test("100 is chosen first; another is asked of the host once and kept", async ({ page }) => {
    await openStory(page, STORY);
    await expect(control(page).getByRole("button")).toHaveText(["100%", "110%", "125%", "150%"]);
    await expect(step(page, 100)).toHaveAttribute("aria-pressed", "true");
    expect(await kept(page)).toBeNull();
    await step(page, 125).dblclick();
    await expect(step(page, 125)).toHaveAttribute("aria-pressed", "true");
    expect(await calls(page)).toEqual(["125"]);
    expect(await kept(page)).toBe("125");
  });

  test("one the host refuses changes nothing", async ({ page }) => {
    await openStory(page, STORY);
    await page.evaluate(() => {
      if (window.__hostMock) window.__hostMock.refuse = "setTextSize";
    });
    await step(page, 150).click();
    await expect.poll(() => calls(page)).toEqual(["150"]);
    await expect(step(page, 100)).toHaveAttribute("aria-pressed", "true");
    expect(await kept(page)).toBeNull();
  });

  test("by keyboard: the arrows move between them, Space chooses", async ({ page }) => {
    await openStory(page, STORY);
    await step(page, 100).focus();
    await page.keyboard.press("ArrowRight");
    await expect(step(page, 110)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(step(page, 110)).toHaveAttribute("aria-pressed", "true");
    expect(await calls(page)).toEqual(["110"]);
  });
});

test.describe("on a small screen", () => {
  test.use({ viewport: { width: 900, height: 660 }, screen: { width: 900, height: 660 } });

  test("a size it has no room for is not offered, unless it is the one that is chosen", async ({
    page,
  }) => {
    await openStory(page, STORY);
    await expect(control(page).getByRole("button")).toHaveText(["100%", "110%", "125%"]);
    await at150(page);
    await openStory(page, STORY);
    await expect(control(page).getByRole("button")).toHaveText(["100%", "110%", "125%", "150%"]);
    await expect(step(page, 150)).toHaveAttribute("aria-pressed", "true");
  });
});

// What the page is at 150 percent on a small display that is set to larger text itself: 1024 by 556
// points are left beside the menu bar and the Dock.
test.describe("in 683 by 371 of its own pixels", () => {
  const [W, H] = [683, 371];
  test.use({ viewport: { width: W, height: H }, screen: { width: 1024, height: 556 } });
  const boxes = (page: Page, selector: string) =>
    page.locator(selector).evaluateAll((all) =>
      all
        .filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0)
        .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
    );

  test("Settings has all four sizes in sight, and nothing goes past its edge", async ({ page }) => {
    await at150(page);
    await openStory(page, STORY);
    await expect(control(page).getByRole("button")).toHaveCount(4);
    for (const box of await boxes(page, ".sq-settings button, .sq-settings a[href]")) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(W);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(W);
  });

  test("an open picture has the room, and stands beside the Inspector once that is asked for", async ({
    page,
  }) => {
    await at150(page);
    await openStory(page, PICTURE);
    const picture = async () => {
      const [box] = await boxes(page, ".sq-morph-image");
      if (!box) throw new Error("no picture");
      return box;
    };
    /** The controls stand clear of each other and inside the window. */
    const controlsStandClear = async () => {
      const capsules = await boxes(page, ".sq-focus-controls .sq-focus-capsule");
      expect(capsules.length).toBeGreaterThan(1);
      for (const [i, a] of capsules.entries()) {
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(W);
        for (const b of capsules.slice(i + 1))
          expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top).toBe(true);
      }
    };
    const inspector = async () => (await boxes(page, ".sq-shell-inspector"))[0];
    expect(await inspector()).toBeUndefined();
    expect((await picture()).bottom - (await picture()).top).toBeGreaterThan(200);
    await controlsStandClear();

    await page.getByRole("button", { name: "Show Inspector" }).click();
    await expect.poll(async () => (await inspector())?.left ?? W).toBeLessThan(W - 200);
    const { left: x = 0, right = W + 1 } = (await inspector()) ?? {};
    expect(right).toBeLessThanOrEqual(W);
    await expect.poll(async () => (await picture()).right).toBeLessThanOrEqual(x);
    expect((await picture()).bottom - (await picture()).top).toBeGreaterThan(200);
    await controlsStandClear();
  });
});

test.describe("a picture at 100%", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  for (const percent of [100, 150]) {
    test(`is a point of the screen for each of its pixels, with the text at ${percent}`, async ({
      page,
    }) => {
      if (percent === 150) await at150(page);
      await openStory(page, PICTURE);
      const image = page.locator(".sq-morph-image");
      const zoom = page.locator(".sq-focus-zoom");
      await page.keyboard.press("ControlOrMeta+1");
      await expect(zoom.getByRole("button", { name: "100%" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // The Mac app draws each of the page's pixels that much larger.
      const points = async () =>
        Math.round(((await image.boundingBox())?.width ?? 0) * percent) / 100;
      await expect.poll(points).toBeCloseTo(1600, 0);
    });
  }
});

test.describe("the lens a color is picked with", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  for (const percent of [100, 150]) {
    test(`draws a pixel of the picture as large with the text at ${percent}`, async ({ page }) => {
      if (percent === 150) await at150(page);
      await openStory(page, PICTURE);
      const b = await page.locator(".sq-morph-image").boundingBox();
      if (!b) throw new Error("no picture");
      const point = { x: b.x + b.width / 2, y: b.y + b.height * 0.7 };
      await page.mouse.move(point.x, point.y);
      await page.keyboard.down("Alt");
      const lens = page.locator(".sq-pick-lens");
      await expect(lens).toBeVisible();
      const l = await lens.boundingBox();
      await page.keyboard.up("Alt");
      if (!l) throw new Error("no lens");
      // The Mac app draws each of the page's pixels that much larger. 11 of the picture's by 9 points,
      // and the ring.
      const points = (n: number) => (n * percent) / 100;
      expect(points(l.width)).toBeCloseTo(109, 0);
      expect(points(l.height)).toBeCloseTo(109, 0);
      // It never covers the point, and stands as near it, on a whole pixel.
      expect(Math.abs(point.y - (l.y + l.height) - 16)).toBeLessThan(1.5);
    });
  }
});
