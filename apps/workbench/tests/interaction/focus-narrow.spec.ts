import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The focused view under 832 (round 15, option B) in WebKit and Chromium: the Inspector aside and
// the picture taking the view, the Inspector button and Cmd+I bringing it over the picture on the
// overlay surface, focus and Escape, stepping, crossing 832, and what stays with the picture.

const H = 800;
const EDGE = 368 + 12; // the Inspector's left edge, in from the view's right

const img = (p: Page) => p.locator(".sq-morph-image");
const inspector = (p: Page) => p.getByRole("complementary", { name: "Inspector" });
const button = (p: Page) => p.locator(".sq-focus-inspector-button");
const title = (p: Page) => p.locator(".sq-shell-inspector-title");
const count = (p: Page) => p.locator(".sq-focus-count");

async function box(p: Page, l = img(p)) {
  const b = await l.boundingBox();
  if (!b) throw new Error("no box");
  return b;
}

async function open(page: Page, width: number, story = "app-focused-view--playground") {
  await page.setViewportSize({ width, height: H });
  await openStory(page, story);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
}

/** Whether Cmd+I reached the window untaken. */
async function cmdITaken(page: Page): Promise<boolean> {
  await page.evaluate(() => {
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "i") document.body.dataset.cmdI = e.defaultPrevented ? "taken" : "free";
      },
      { once: true },
    );
  });
  await page.keyboard.press("Meta+i");
  return (await page.evaluate(() => document.body.dataset.cmdI)) === "taken";
}

for (const width of [1280, 832]) {
  test(`at ${width} the Inspector is beside the picture, no button shows and Cmd+I does nothing`, async ({
    page,
  }) => {
    await open(page, width);
    await expect(inspector(page)).toBeVisible();
    await expect(inspector(page)).not.toHaveAttribute("data-material", "overlay");
    await expect(button(page)).toHaveCount(0);
    // The picture is centered on the stage left of the Inspector.
    const b = await box(page);
    expect(Math.abs(b.x + b.width / 2 - (width - 392) / 2)).toBeLessThanOrEqual(1);
    expect(await cmdITaken(page)).toBe(false);
    await expect(inspector(page)).toBeVisible();
  });
}

for (const width of [831, 720]) {
  test(`at ${width} the Inspector is aside, the picture takes the view and the button shows`, async ({
    page,
  }) => {
    await open(page, width);
    await expect(inspector(page)).toBeHidden();
    await expect(button(page)).toHaveAccessibleName("Show Inspector");
    await expect(button(page)).toHaveAttribute("aria-expanded", "false");
    const id = await page.locator(".sq-shell-inspector").getAttribute("id");
    expect(id).toBeTruthy();
    await expect(button(page)).toHaveAttribute("aria-controls", id ?? "");
    const b = await box(page);
    expect(Math.abs(b.x + b.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    // The button at the stage's top right, the zoom capsule before it.
    const bt = await box(page, button(page));
    expect([bt.width, bt.height]).toEqual([40, 40]);
    expect(Math.round(bt.x + bt.width)).toBe(width - 12);
    expect(Math.round(bt.y)).toBe(12);
    const zoom = await box(page, page.locator(".sq-focus-zoom"));
    expect(Math.round(zoom.x + zoom.width)).toBe(width - 64);
  });
}

test("a click brings the Inspector over the picture, which does not move", async ({ page }) => {
  await open(page, 720);
  const before = await box(page);
  await button(page).click();
  await expect(inspector(page)).toBeVisible();
  await expect(inspector(page)).toHaveAttribute("data-material", "overlay");
  await expect(inspector(page)).toBeFocused();
  await expect(title(page)).not.toBeFocused();
  expect(await box(page)).toEqual(before);
  await expect(button(page)).toHaveAccessibleName("Hide Inspector");
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(button(page)).toHaveAttribute("data-pressed", "true");
  // Pressed, 12 px left of the Inspector's left edge; the zoom capsule waits under it.
  const bt = await box(page, button(page));
  await expect.poll(async () => Math.round((await box(page, inspector(page))).x)).toBe(720 - EDGE);
  expect(Math.round(bt.x + bt.width)).toBe(720 - EDGE - 12);
  const zoom = await box(page, page.locator(".sq-focus-zoom"));
  expect(Math.round(zoom.x + zoom.width)).toBe(720 - 64);
  // Tab reaches the Inspector's controls.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".sq-shell-inspector"))).toBe(
    true,
  );
});

test("a double click on the button brings the Inspector over once", async ({ page }) => {
  await open(page, 720);
  // The second click lands where the Inspector's Close now is: it closes nothing.
  await button(page).dblclick();
  await expect(inspector(page)).toBeVisible();
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("Escape sends the Inspector away first, focus returns to the button, then closes the view", async ({
  page,
}) => {
  await open(page, 720);
  const before = await box(page);
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await expect(inspector(page)).toBeFocused();
  expect(await box(page)).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(inspector(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Cmd+I from the title field sends the Inspector away and the title is saved", async ({
  page,
}) => {
  await open(page, 720);
  await page.keyboard.press("Meta+i");
  await title(page).click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("A poster renamed by hand");
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(
    page.locator(".sq-grid [role='option'][aria-label*='A poster renamed by hand']"),
  ).toHaveCount(1);
});

test("J and the arrows step between saves while the Inspector stays over", async ({ page }) => {
  await open(page, 720);
  await page.keyboard.press("Meta+i");
  const at = await count(page).textContent();
  await page.keyboard.press("k");
  await expect(count(page)).not.toHaveText(at ?? "");
  await expect(inspector(page)).toBeVisible();
  await page.keyboard.press("j");
  await expect(count(page)).toHaveText(at ?? "");
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).not.toHaveText(at ?? "");
  await expect(inspector(page)).toBeVisible();
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
});

test("crossing 832 starts over: beside from 832, aside under it, nothing remembered", async ({
  page,
}) => {
  await open(page, 720);
  await button(page).click();
  await expect(inspector(page)).toBeVisible();
  await page.setViewportSize({ width: 900, height: H });
  await expect(button(page)).toHaveCount(0);
  await expect(inspector(page)).toBeVisible();
  await expect(inspector(page)).not.toHaveAttribute("data-material", "overlay");
  const middle = async () => {
    const b = await box(page);
    return Math.round(b.x + b.width / 2);
  };
  await expect
    .poll(async () => Math.abs((await middle()) - (900 - 392) / 2))
    .toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 720, height: H });
  await expect(inspector(page)).toBeHidden();
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  await expect.poll(async () => Math.abs((await middle()) - 360)).toBeLessThanOrEqual(1);
});

test("closed and opened again under 832, the view starts with the Inspector aside", async ({
  page,
}) => {
  await open(page, 720);
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator(".sq-grid [role='option']:focus")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  await expect(inspector(page)).toBeHidden();
});

test("a video at 720 with the Inspector over keeps its whole capsule left of the Inspector", async ({
  page,
}) => {
  await open(page, 720, "app-focused-view-video--playground");
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
  const before = await box(page);
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  expect(await box(page)).toEqual(before);
  const capsule = page.locator(".sq-focus-video");
  await expect(capsule).toBeAttached();
  const c = await box(page, capsule);
  expect(c.x).toBeGreaterThanOrEqual(12);
  expect(Math.round(c.x + c.width)).toBeLessThanOrEqual(720 - EDGE - 12);
  expect(c.width).toBeGreaterThanOrEqual(280);
});

test("the panel of a video that cannot be played stays left of the brought-over Inspector", async ({
  page,
}) => {
  await open(page, 720, "app-focused-view-video--cannot-play-playground");
  const panel = page.locator(".sq-focus-failed");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  const p = await box(page, panel);
  expect(p.x).toBeGreaterThanOrEqual(12);
  expect(Math.round(p.x + p.width)).toBeLessThanOrEqual(720 - EDGE - 12);
});
