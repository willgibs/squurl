import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A video or an animated picture on an open board plays while the pointer rests on it, as on a card
// of the grid. In WebKit and Chromium.

test.use({ viewport: { width: 1280, height: 800 } });

const surface = (page: Page) => page.locator(".sq-board-host > .sq-board");
/** Whatever plays, or is on its way to. */
const moving = (page: Page) => page.locator(".sq-board-moving");
const shown = (page: Page) => page.locator(".sq-board-moving[data-loaded]");
/** Longer than a pointer has to rest. */
const rested = (page: Page) => page.waitForTimeout(700);

async function open(page: Page): Promise<void> {
  await openStory(page, "app-boards--present-moving");
  await expect(surface(page)).toBeFocused();
  await still(page);
}
const still = (page: Page) => expect(surface(page)).not.toHaveAttribute("data-moving");

/** The thing on the open board that shows an item of a kind. */
const thingOf = (page: Page, kind: "video" | "gif" | "image") =>
  page.evaluate(async (kind) => {
    const m = window.__boards;
    const id = (await m?.client.call("boards.list", {}))?.boards.find((b) => b.name === "A")?.id;
    if (!m || !id) throw new Error("no board");
    const { nodes, items } = await m.client.call("boards.get", { id });
    const on = nodes.find((n) => items.find((i) => i.id === n.item?.itemId)?.kind === kind);
    if (!on) throw new Error(`no ${kind} there`);
    return on.id;
  }, kind);

async function middle(page: Page, id: string): Promise<{ x: number; y: number }> {
  const b = await surface(page).locator(`.sq-node[data-node-id="${id}"]`).first().boundingBox();
  if (!b) throw new Error("not on screen");
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}
/** Comes from beside its middle and stays there. */
async function restOn(page: Page, id: string): Promise<void> {
  const { x, y } = await middle(page, id);
  await page.mouse.move(x - 6, y);
  await page.mouse.move(x, y);
}

test("a video plays without sound while the pointer rests on it, and an animated picture moves", async ({
  page,
}) => {
  await open(page);
  const [video, gif, image] = [
    await thingOf(page, "video"),
    await thingOf(page, "gif"),
    await thingOf(page, "image"),
  ];
  await expect(moving(page)).toHaveCount(0);
  await restOn(page, video);
  await expect(shown(page)).toHaveCount(1);
  const v = page.locator(`[data-node-id="${video}"] video`);
  expect(await v.evaluate((v: HTMLVideoElement) => [v.muted, v.paused])).toEqual([true, false]);
  // Chosen by a press, it plays on.
  await page.mouse.down();
  await page.mouse.up();
  await rested(page);
  await expect(shown(page)).toHaveCount(1);
  await restOn(page, gif);
  await expect(
    page.locator(`[data-node-id="${gif}"] img.sq-board-moving[data-loaded]`),
  ).toBeVisible();
  await expect(moving(page)).toHaveCount(1);
  await restOn(page, image);
  await expect(moving(page)).toHaveCount(0);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);
});

test("a pointer that passes by loads nothing", async ({ page }) => {
  await open(page);
  const { x, y } = await middle(page, await thingOf(page, "video"));
  await page.evaluate(() => {
    const w = window as { loaded?: number };
    w.loaded = 0;
    new MutationObserver(() => {
      w.loaded = Math.max(w.loaded ?? 0, document.querySelectorAll(".sq-board-moving").length);
    }).observe(document.body, { childList: true, subtree: true });
  });
  for (let i = -20; i <= 20; i++) {
    await page.mouse.move(x + i * 20, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.move(5, 795);
  await rested(page);
  expect(await page.evaluate(() => (window as { loaded?: number }).loaded)).toBe(0);
});

test("it plays on while the board is zoomed under the pointer, and ends when the board takes it away", async ({
  page,
}) => {
  await open(page);
  const video = await thingOf(page, "video");
  await restOn(page, video);
  await expect(shown(page)).toHaveCount(1);
  await surface(page).evaluate((el) => {
    const v = el.querySelector("video") as HTMLVideoElement & { same?: true };
    v.same = true;
  });
  await page.keyboard.down("Control");
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -20);
  await page.keyboard.up("Control");
  await still(page);
  await rested(page);
  expect(
    await page.locator("video.sq-board-moving").evaluate((v) => (v as { same?: true }).same),
  ).toBe(true);
  // By two fingers, until something else lies under the pointer. That was not pointed at.
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 200);
  await still(page);
  await expect(moving(page)).toHaveCount(0);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -200);
  await still(page);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);
});

test("it ends as it is dragged, and as the board is shown to someone", async ({ page }) => {
  await open(page);
  const video = await thingOf(page, "video");
  await restOn(page, video);
  await expect(shown(page)).toHaveCount(1);
  const { x, y } = await middle(page, video);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 10, { steps: 5 });
  await expect(moving(page)).toHaveCount(0);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);
  await page.mouse.up();
  // With nothing chosen, it is shown from its first page.
  await page.keyboard.press("Escape");
  await restOn(page, video);
  await expect(shown(page)).toHaveCount(1);
  await page.keyboard.press("Alt+Meta+KeyP");
  // The first page has no video on it.
  await expect(moving(page)).toHaveCount(0);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);
});

test("seen very small, or with less motion asked for, it stays still", async ({ page }) => {
  await open(page);
  const video = await thingOf(page, "video");
  await page.mouse.move(640, 400);
  await page.keyboard.down("Control");
  for (let i = 0; i < 60; i++) {
    const b = await surface(page)
      .locator(`.sq-node[data-node-id="${video}"]`)
      .first()
      .boundingBox();
    if (b && Math.min(b.width, b.height) < 40) break;
    await page.mouse.wheel(0, 20);
    await page.waitForTimeout(30);
  }
  await page.keyboard.up("Control");
  await still(page);
  await restOn(page, video);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await restOn(page, video);
  await rested(page);
  await expect(moving(page)).toHaveCount(0);
});
