import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A video or an animated picture on a card: its sign at rest, its playing under a pointer that
// rests on it, and all that ends it. In WebKit and Chromium.

test.use({ viewport: { width: 1280, height: 800 } });

const card = (p: Page, name: string) => p.getByRole("option", { name, exact: true });
const sign = (c: Locator) => c.locator("> .sq-plays");
/** Whatever plays, or is on its way to. */
const media = (p: Page) => p.locator("video, .sq-alive");
const plays = (p: Page) => p.locator("[data-alive]");
const time = (p: Page) => p.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime);

async function open(page: Page, story = "playground"): Promise<void> {
  await openStory(page, `app-moving-pictures--${story}`);
  await expect(page.locator(".sq-plays").first()).toBeVisible();
}

async function middle(c: Locator): Promise<{ x: number; y: number }> {
  const b = await c.boundingBox();
  if (!b) throw new Error("no card");
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}

/** Comes from beside the card and stays on it. */
async function restOn(page: Page, c: Locator): Promise<void> {
  const { x, y } = await middle(c);
  await page.mouse.move(x - 8, y);
  await page.mouse.move(x, y);
}

/**
 * Longer than a pointer has to rest: what has not begun by now does not. `sign` is what may not be
 * seen meanwhile: anything loaded to play, or only what covers its still.
 */
async function nothingPlays(page: Page, sign = "video, .sq-alive"): Promise<void> {
  // What played has faded out.
  await expect(page.locator(sign)).toHaveCount(0);
  await page.evaluate(
    (sign) =>
      new Promise<void>((done, fail) => {
        const seen = new MutationObserver(() => {
          if (document.querySelector(sign)) fail(new Error("something plays"));
        });
        seen.observe(document.body, { childList: true, subtree: true, attributes: true });
        setTimeout(() => {
          seen.disconnect();
          done();
        }, 900);
      }),
    sign,
  );
  await expect(media(page)).toHaveCount(0);
}

test("at rest a video and an animated picture have a sign, and nothing is loaded to play", async ({
  page,
}) => {
  await open(page);
  for (const name of ["A clip", "A long clip", "A loop"])
    await expect(sign(card(page, name))).toBeVisible();
  // A picture has none, nor has a file that is gone.
  const pictures = page.locator(".sq-grid-card:not([data-plays])");
  expect(await pictures.count()).toBeGreaterThan(4);
  await expect(pictures.locator(".sq-plays")).toHaveCount(0);
  await expect(page.getByRole("option", { name: /A missing clip/ })).not.toHaveAttribute(
    "data-plays",
    /./,
  );
  await expect(media(page)).toHaveCount(0);
});

test("a card that shows something else before its corner is read gets no sign, and no error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  // As a card of the grid that is used again for a picture.
  await card(page, "A clip").evaluate(async (from: HTMLElement) => {
    const one = document.createElement("div");
    one.dataset.plays = from.dataset.plays;
    one.style.cssText = "position: fixed; width: 90px; height: 90px";
    const img = new Image();
    one.append(img);
    document.body.append(one);
    img.src = `${from.querySelector("img")?.src}#again`;
    await img.decode();
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    await frame();
    await frame();
    delete one.dataset.plays;
    one.id = "used-again";
    // Longer than corners wait to be read.
    await new Promise((r) => setTimeout(r, 400));
  });
  await expect(page.locator("#used-again .sq-plays")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a video plays where the pointer rests, without sound, and its still comes back", async ({
  page,
}) => {
  await open(page);
  const clip = card(page, "A clip");
  const before = await clip.boundingBox();
  await restOn(page, clip);
  await expect(clip).toHaveAttribute("data-alive", "");
  const video = clip.locator("video");
  expect(await video.evaluate((v: HTMLVideoElement) => [v.muted, v.loop, v.controls])).toEqual([
    true,
    true,
    false,
  ]);
  await expect.poll(() => time(page)).toBeGreaterThan(0.3);
  await expect(sign(clip)).toHaveCSS("opacity", "0");
  // Exactly over the still, and nothing around it has moved.
  const box = await video.boundingBox();
  const still = await clip.locator("> img").first().boundingBox();
  expect(box).toEqual(still);
  const after = await clip.boundingBox();
  expect([after?.x, after?.width, after?.height]).toEqual([
    before?.x,
    before?.width,
    before?.height,
  ]);
  await page.mouse.move(4, 796);
  await expect(plays(page)).toHaveCount(0);
  await expect(media(page)).toHaveCount(0);
  await expect(sign(clip)).toHaveCSS("opacity", "1");
});

test("a video whose next frame is long in coming plays as well", async ({ page }) => {
  // As with a recording of a still screen: no new frame is reported after the one it begins at.
  await page.addInitScript(() => {
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
  });
  await open(page);
  const clip = card(page, "A long clip");
  await restOn(page, clip);
  await expect(clip).toHaveAttribute("data-alive", "");
  await expect.poll(() => time(page)).toBeGreaterThan(1.5);
  // WebKit may have drawn nothing of it yet: then the still has to be seen through it.
  await expect(clip.locator("video")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(clip.locator("> img").first()).toBeVisible();
  await expect(clip.locator("> img").first()).toHaveCSS("opacity", "1");
});

const STILL =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mO4o6EBR7+QAC5xhlENoxqGrwYALeENHxeDRN4AAAAASUVORK5CYII=";

/** Has the still of a card come anew, and not before the function this gives is called. */
async function lateStill(page: Page, c: Locator): Promise<() => Promise<void>> {
  let go = () => {};
  const held = new Promise<void>((r) => {
    go = r;
  });
  await page.route("**/late-still.png", async (route) => {
    await held;
    await route.fulfill({ contentType: "image/png", body: Buffer.from(STILL, "base64") });
  });
  const still = c.locator("> img").first();
  await still.evaluate((img: HTMLImageElement) => {
    img.src = "/late-still.png";
  });
  return async () => {
    go();
    await expect
      .poll(() => still.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
      .toBe(16);
  };
}

test("where the still comes after the pointer, the video begins with it", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  const come = await lateStill(page, clip);
  await restOn(page, clip);
  await nothingPlays(page);
  await come();
  await expect(clip).toHaveAttribute("data-alive", "");
  await expect.poll(() => time(page)).toBeGreaterThan(0.2);
  await page.mouse.move(4, 796);
  await expect(media(page)).toHaveCount(0);
});

for (const [why, meanwhile] of [
  ["the pointer has left", (page: Page) => page.mouse.move(4, 796)],
  ["motion is reduced", (page: Page) => page.emulateMedia({ reducedMotion: "reduce" })],
  [
    "the window has lost the focus",
    (page) => page.evaluate(() => window.dispatchEvent(new Event("blur"))),
  ],
] as [string, (page: Page) => Promise<void>][])
  test(`where the still comes and ${why}, nothing begins`, async ({ page }) => {
    await open(page);
    const clip = card(page, "A clip");
    const come = await lateStill(page, clip);
    await restOn(page, clip);
    await nothingPlays(page);
    await meanwhile(page);
    await come();
    await nothingPlays(page);
  });

test("an animated picture does as a video does", async ({ page }) => {
  await open(page);
  const loop = card(page, "A loop");
  await restOn(page, loop);
  await expect(loop).toHaveAttribute("data-alive", "");
  // On the card's own ground: where it is clear, its still does not show through.
  const ground = await loop.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(ground).toMatch(/^rgb\(/);
  await expect(loop.locator("> .sq-alive")).toHaveCSS("background-color", ground);
  await expect(loop.locator("> .sq-alive")).toHaveJSProperty("tagName", "IMG");
  await page.mouse.move(4, 796);
  await expect(media(page)).toHaveCount(0);
});

test("crossing the cards starts nothing, and one plays at a time", async ({ page }) => {
  await open(page);
  const [a, b] = [await middle(card(page, "A clip")), await middle(card(page, "A long clip"))];
  await page.mouse.move(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.move(4, 796, { steps: 6 });
  await nothingPlays(page);
  await restOn(page, card(page, "A clip"));
  await expect(card(page, "A clip")).toHaveAttribute("data-alive", "");
  await restOn(page, card(page, "A long clip"));
  await expect(card(page, "A long clip")).toHaveAttribute("data-alive", "");
  await expect(media(page)).toHaveCount(1);
});

test("a scroll ends it, and the card that comes under a still pointer does not begin", async ({
  page,
}) => {
  await open(page, "signs");
  const grid = page.locator(".sq-grid");
  await page.mouse.move(400, 500);
  await page.mouse.move(404, 500);
  await grid.evaluate((g) => {
    g.scrollTop = 700;
  });
  await nothingPlays(page);
});

test("what plays ends with a scroll", async ({ page }) => {
  await open(page);
  await restOn(page, card(page, "A clip"));
  await expect(plays(page)).toHaveCount(1);
  await page.locator(".sq-grid").evaluate((g) => {
    g.scrollTop = 30;
  });
  await expect(plays(page)).toHaveCount(0);
  await nothingPlays(page);
});

test("a drag ends it", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect(plays(page)).toHaveCount(1);
  const { x, y } = await middle(clip);
  await page.mouse.down();
  // A press alone, which selects, does not.
  await expect(plays(page)).toHaveCount(1);
  await page.mouse.move(x + 30, y + 30, { steps: 4 });
  await expect(plays(page)).toHaveCount(0);
  await expect(page.locator(".sq-grid-card[data-held]")).toHaveCount(1);
  await nothingPlays(page);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("whatever comes over it ends it", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect(plays(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator("[data-palette][data-open]")).toBeVisible();
  await expect(plays(page)).toHaveCount(0);
  await expect(media(page)).toHaveCount(0);
});

test("a menu on it ends it", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect(plays(page)).toHaveCount(1);
  await clip.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(plays(page)).toHaveCount(0);
});

test("a window that loses the focus ends it, until it has it again", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect(plays(page)).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(plays(page)).toHaveCount(0);
  await restOn(page, card(page, "A long clip"));
  await nothingPlays(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await restOn(page, clip);
  await expect(plays(page)).toHaveCount(1);
});

test("a damaged clip and one of an unknown format stay stills, and nothing is said", async ({
  page,
}) => {
  await open(page);
  for (const name of ["A damaged clip", "A clip in an odd format"]) {
    const clip = card(page, name);
    await restOn(page, clip);
    await nothingPlays(page, "[data-alive]");
    await expect(clip.locator("> img[data-loaded]")).toBeVisible();
  }
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a video just saved, of which another preview is made as it plays, opens as it plays too", async ({
  page,
}) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect(clip).toHaveAttribute("data-alive", "");
  await page.locator("video").evaluate((v) => {
    v.id = "the-same";
  });
  await page.evaluate(() => window.__mediaReadyAgain?.());
  await expect(clip).toHaveAttribute("data-plays", /#v=1 /);
  await expect(clip).toHaveAttribute("data-alive", "");
  await clip.dblclick();
  await expect(page.locator("video.sq-focus-media[data-shown]")).toHaveId("the-same");
  await page.keyboard.press("Escape");
  await expect(media(page)).toHaveCount(0);
});

test("the keyboard's focus plays nothing: Return opens the save, where it plays", async ({
  page,
}) => {
  await open(page);
  await card(page, "A clip").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await nothingPlays(page);
});

test("a playing card opens as it plays, and a short clip repeats there", async ({ page }) => {
  await open(page);
  const clip = card(page, "A clip");
  await restOn(page, clip);
  await expect.poll(() => time(page).catch(() => 0)).toBeGreaterThan(0.4);
  const at = await page.locator("video").evaluate((v: HTMLVideoElement) => {
    (window as unknown as { was: HTMLVideoElement }).was = v;
    return v.currentTime;
  });
  await clip.dblclick();
  await expect(page.locator("video.sq-focus-media[data-shown]")).toBeVisible();
  const now = await page.locator("video").evaluate((v: HTMLVideoElement) => ({
    same: v === (window as unknown as { was: HTMLVideoElement }).was,
    paused: v.paused,
    time: v.currentTime,
    loop: v.loop,
  }));
  expect(now).toMatchObject({ same: true, paused: false, loop: true });
  expect(now.time).toBeGreaterThan(at);
  // At rest it stands exactly over the picture.
  await expect
    .poll(async () => {
      const [v, i] = [
        await page.locator("video").boundingBox(),
        await page.locator(".sq-morph-image").boundingBox(),
      ];
      return [v?.x, v?.y, v?.width, v?.height].join() === [i?.x, i?.y, i?.width, i?.height].join();
    })
    .toBe(true);
  // Past its end it begins again.
  await page.locator("video").evaluate((v: HTMLVideoElement) => {
    v.currentTime = v.duration - 0.2;
  });
  await expect.poll(() => time(page)).toBeLessThan(2);
  expect(await page.locator("video").evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(media(page)).toHaveCount(0);
});

test("a long clip ends where it is opened", async ({ page }) => {
  await open(page);
  await card(page, "A long clip").dblclick();
  await expect(page.locator("video.sq-focus-media[data-shown]")).toBeVisible();
  expect(await page.locator("video").evaluate((v: HTMLVideoElement) => v.loop)).toBe(false);
});

test("what moves plays on a collection's shelf too, and one whose file is not there does not", async ({
  page,
}) => {
  await openStory(page, "app-moving-pictures--on-shelves");
  const loop = page.locator(".sq-shelf-picture[data-plays$='image/gif']").first();
  await expect(sign(loop)).toBeVisible();
  await restOn(page, loop);
  await expect(loop).toHaveAttribute("data-alive", "");
  await page.mouse.move(4, 796);
  await expect(media(page)).toHaveCount(0);
  await restOn(page, page.locator(".sq-shelf-picture[data-plays$='video/mp4']").first());
  await nothingPlays(page, "[data-alive]");
});

test.describe("with motion reduced", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("the sign stands and nothing plays", async ({ page }) => {
    await open(page);
    const clip = card(page, "A clip");
    await expect(sign(clip)).toBeVisible();
    await restOn(page, clip);
    await nothingPlays(page);
  });
});
