import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A color picked from the open picture (PickColor.tsx), in WebKit and Chromium: Option held over the
// picture, and the same lens started from a menu or the palette and moved by keys. The page's
// clipboard is a recorder, set before the app.

declare global {
  interface Window {
    __copied: string[];
    __refuseCopy: boolean;
  }
}

test.use({ viewport: { width: 1280, height: 800 } });

const lens = (p: Page) => p.locator(".sq-pick-lens");
const value = (p: Page) => p.locator(".sq-pick-value");
const announced = (p: Page) => p.locator("[data-announcer]");
const view = (p: Page) => p.locator(".sq-morph[data-open]");
const fit = (p: Page) => p.locator(".sq-focus-zoom .sq-focus-seg", { hasText: "Fit" });
const copied = (p: Page) => p.evaluate(() => window.__copied);
const row = (p: Page) => p.getByRole("menuitem", { name: "Pick a Color" });

/** The poster's own colors, and a place in its 1600 by 2000 where each is. */
const POSTER = { w: 1600, h: 2000 };
const PAPER = { hex: "#EFE7DA", at: [100, 1000] };
const ORANGE = { hex: "#EE5B2B", at: [500, 760] };
const BLUE = "#2F43A6";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = [];
    window.__refuseCopy = false;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (window.__refuseCopy) throw new Error("Refused");
          window.__copied.push(text);
        },
      },
    });
    const command = document.execCommand.bind(document);
    document.execCommand = (name: string, ...rest: unknown[]) =>
      name === "copy" ? false : command(name, ...(rest as [boolean?, string?]));
  });
});

async function open(page: Page, story = "app-focused-view--playground"): Promise<void> {
  await openStory(page, story);
  await expect(view(page)).toBeAttached();
}

/** A place of the poster in the window. */
async function at(page: Page, [x = 0, y = 0]: readonly number[]): Promise<[number, number]> {
  const b = await page.locator(".sq-morph-image").boundingBox();
  if (!b) throw new Error("no picture");
  return [b.x + (x / POSTER.w) * b.width, b.y + (y / POSTER.h) * b.height];
}

async function fromPalette(page: Page): Promise<void> {
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Pick a Color");
  // The list still holds every command until the core has answered the words, and then closes up: a
  // click made as it does lands where the row was.
  await expect(page.getByRole("option", { name: "Go to Collections" })).toHaveCount(0);
  await page.getByRole("option", { name: "Pick a Color" }).click();
}

test("Option over the picture says the color there, a click copies it, and letting go ends it", {
  tag: "@mac",
}, async ({ page }) => {
  await open(page);
  await page.mouse.move(...(await at(page, ORANGE.at)));
  await expect(lens(page)).toHaveCount(0);
  await page.keyboard.down("Alt");
  await expect(value(page)).toHaveText(ORANGE.hex);
  await page.mouse.move(...(await at(page, PAPER.at)));
  await expect(value(page)).toHaveText(PAPER.hex);
  // Moved and pressed at once: what is under the click is copied, not what was seen before it.
  await page.mouse.click(...(await at(page, ORANGE.at)), { clickCount: 2 });
  await expect(value(page)).toHaveText(`Copied ${ORANGE.hex}`);
  expect(await copied(page)).toEqual([ORANGE.hex]);
  // It was the lens's click: the picture is neither closer nor gone.
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
  // Over another color it says that one, not that it was copied.
  await page.mouse.move(...(await at(page, PAPER.at)));
  await expect(value(page)).toHaveText(PAPER.hex);
  // Beside the picture there is none.
  await page.mouse.move(8, 400);
  await expect(lens(page)).toBeHidden();
  await page.mouse.move(...(await at(page, PAPER.at)));
  await expect(lens(page)).toBeVisible();
  await page.keyboard.up("Alt");
  await expect(lens(page)).toHaveCount(0);
  await expect(view(page)).toBeAttached();
});

test("a refused copy says so once, and nothing says it was copied", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.__refuseCopy = true;
  });
  await page.mouse.move(...(await at(page, ORANGE.at)));
  await page.keyboard.down("Alt");
  await expect(value(page)).toHaveText(ORANGE.hex);
  await page.mouse.click(...(await at(page, ORANGE.at)));
  await expect(page.locator(".sq-toast", { hasText: "Could not copy" }).first()).toBeVisible();
  await expect(value(page)).toHaveText(ORANGE.hex);
  await page.keyboard.up("Alt");
});

test("the lens stands over the pointer, turns under it at the top, and stays in the window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 640 });
  await open(page);
  await page.keyboard.press("Meta+1");
  const parts = async () => {
    const [glass, words] = [page.locator(".sq-pick-lens"), value(page)];
    await expect(glass).toBeVisible();
    const [l, v] = [await glass.boundingBox(), await words.boundingBox()];
    if (!l || !v) throw new Error("no lens");
    return { l, v };
  };
  await page.keyboard.down("Alt");
  await page.mouse.move(380, 500);
  const over = await parts();
  expect(over.v.y + over.v.height).toBeLessThan(over.l.y);
  expect(over.l.y + over.l.height).toBeLessThan(500);
  await page.mouse.move(300, 110);
  const under = await parts();
  expect(under.l.y).toBeGreaterThan(110);
  expect(under.v.y).toBeGreaterThan(under.l.y + under.l.height);
  for (const x of [1, 758]) {
    await page.mouse.move(x, 420);
    if (!(await lens(page).isVisible())) continue;
    const { l, v } = await parts();
    for (const b of [l, v]) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(760);
    }
  }
  await page.keyboard.up("Alt");
});

test("started from the palette: arrows move it by a pixel, Return copies, Escape ends only it", {
  tag: "@mac",
}, async ({ page }) => {
  await open(page);
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(value(page)).toHaveText(BLUE);
  await expect(announced(page)).toHaveText("Dark blue, 2F43A6");
  // The middle is at 800 of 1600, and the blue ends at 1040.
  for (let n = 1; n < 24; n++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(value(page)).toHaveText(BLUE);
  let steps = 0;
  while ((await value(page).textContent()) === BLUE && steps < 4) {
    await page.keyboard.press("ArrowRight");
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));
    steps++;
  }
  expect(steps).toBeLessThanOrEqual(2);
  await expect(value(page)).toHaveText(PAPER.hex);
  // Moved and copied in one go, before a frame is drawn: the color it was moved to.
  await page.evaluate(() => {
    for (const key of ["ArrowLeft", "Enter"])
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
  });
  await expect(value(page)).toHaveText(`Copied ${BLUE}`);
  await expect(announced(page)).toHaveText(`Copied ${BLUE}`);
  expect(await copied(page)).toEqual([BLUE]);
  await expect(page.locator(".sq-morph")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(lens(page)).toHaveCount(0);
  await expect(view(page)).toBeAttached();
  await expect(page.locator(".sq-morph")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
});

test("the keys carry it past the edge of a picture looked at closely", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  const before = (await page.locator(".sq-morph-image").boundingBox())?.y ?? 0;
  for (let n = 0; n < 60; n++) await page.keyboard.press("Shift+ArrowDown");
  await expect
    .poll(async () => (await page.locator(".sq-morph-image").boundingBox())?.y ?? 0)
    .toBeLessThan(before - 100);
  const cross = await page.locator(".sq-pick-cross").boundingBox();
  expect(cross?.y).toBeLessThan(800);
});

test("the arrows only step again once it has ended, and another item ends it", async ({ page }) => {
  await open(page);
  const count = page.locator(".sq-focus-count");
  const place = await count.textContent();
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  // A pointer beside the picture does not take it away, and over it takes it along.
  await page.mouse.move(8, 400);
  await expect(lens(page)).toBeVisible();
  await page.mouse.move(...(await at(page, ORANGE.at)));
  await expect(value(page)).toHaveText(ORANGE.hex);
  await page.mouse.move(8, 400);
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText(place ?? "");
  await page.keyboard.press("k");
  await expect(count).not.toHaveText(place ?? "");
  await expect(lens(page)).toHaveCount(0);
});

test("the swatches' menu starts it", async ({ page }) => {
  await open(page);
  const strip = page.locator(".sq-inspector-strip");
  await strip.hover();
  await expect(page.getByText("Hold ⌥ over the picture to pick any color.")).toBeVisible();
  const swatch = strip.getByRole("button").first();
  await swatch.focus();
  await page.keyboard.press("Shift+F10");
  await row(page).click();
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lens(page)).toHaveCount(0);
  // Wherever it was started, the focus stays on the picture's view, and the next Escape closes it.
  await expect(page.locator(".sq-morph")).toBeFocused();
  // Also once the menu it was chosen in has left the page.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.locator(".sq-morph")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
});

test("neither a letter typed with Option nor a shortcut brings it", async ({ page }) => {
  await open(page);
  await page.mouse.move(...(await at(page, ORANGE.at)));
  await page.locator(".sq-shell-inspector-title").focus();
  await page.keyboard.down("Alt");
  await page.keyboard.press("e");
  await expect(lens(page)).toHaveCount(0);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await page.locator(".sq-morph").focus();
  await page.keyboard.down("Alt");
  await expect(lens(page)).toBeVisible();
  await page.keyboard.down("Meta");
  await expect(lens(page)).toHaveCount(0);
  await page.keyboard.up("Meta");
  await page.keyboard.up("Alt");
});

/**
 * Stops a video on the frame it has come to. Not on one it is sent to: headless WebKit, paused and
 * moved as a film starts, may seek for ever.
 */
const stand = (video: Locator) =>
  video.evaluate(async (v: HTMLVideoElement) => {
    while (v.paused || v.currentTime === 0) await new Promise((r) => requestAnimationFrame(r));
    const paused = new Promise((r) => v.addEventListener("pause", r, { once: true }));
    v.pause();
    await paused;
  });

/** The color a video or a canvas shows at its middle, read apart from the lens. */
const shownColor = (page: Page) =>
  page.locator(".sq-focus-media[data-shown]").evaluate((el) => {
    const media = el as HTMLVideoElement | HTMLCanvasElement;
    const [w, h] =
      media instanceof HTMLVideoElement
        ? [media.videoWidth, media.videoHeight]
        : [media.width, media.height];
    const c = document.createElement("canvas");
    [c.width, c.height] = [w, h];
    const g = c.getContext("2d");
    g?.drawImage(media, 0, 0);
    const [r = 0, gr = 0, b = 0] = g?.getImageData(w / 2, h / 2, 1, 1).data ?? [];
    return `#${((r << 16) | (gr << 8) | b).toString(16).padStart(6, "0").toUpperCase()}`;
  });

test("a video gives the colors of the frame that shows, and one that cannot play gives none", async ({
  page,
}) => {
  await open(page, "app-focused-view-video--playground");
  const video = page.locator("video.sq-focus-media[data-shown]");
  await expect(video).toBeAttached();
  await stand(video);
  const b = await video.boundingBox();
  if (!b) throw new Error("no video");
  await page.mouse.move(b.x + b.width / 2 + 0.2, b.y + b.height / 2 + 0.2);
  await page.keyboard.down("Alt");
  await expect.poll(async () => value(page).textContent()).toBe(await shownColor(page));
  await page.keyboard.up("Alt");

  await open(page, "app-focused-view-video--cannot-play-playground");
  await expect(page.locator(".sq-focus-failed")).toBeVisible();
  const still = await page.locator(".sq-morph-image").boundingBox();
  if (!still) throw new Error("no still");
  await page.mouse.move(still.x + 60, still.y + 60);
  await page.keyboard.down("Alt");
  await page.mouse.move(still.x + 64, still.y + 60);
  await expect(lens(page)).toBeHidden();
  await page.keyboard.up("Alt");
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Pick a Color");
  await expect(page.getByRole("option", { name: "Pick a Color" })).toHaveCount(0);
});

/**
 * What a video draws from now on, whatever it shows: a frame of its own, one whose left half is
 * clear, or nothing, as before its first frame has come and where one is dropped under load.
 */
type Film = "itself" | "half clear" | "nothing";
const film = (page: Page, now: Film) =>
  page.evaluate((now) => {
    const w = window as unknown as { __film?: string };
    const patched = w.__film !== undefined;
    w.__film = now;
    if (patched) return;
    const proto = CanvasRenderingContext2D.prototype;
    const draw = proto.drawImage as (...of: unknown[]) => void;
    proto.drawImage = function (this: CanvasRenderingContext2D, ...of: unknown[]) {
      const [v, ...rest] = of;
      if (!(v instanceof HTMLVideoElement) || w.__film === "itself") return draw.apply(this, of);
      if (w.__film === "nothing") return;
      const half = document.createElement("canvas");
      [half.width, half.height] = [v.videoWidth, v.videoHeight];
      const g = half.getContext("2d");
      if (g) g.fillStyle = "#3366CC";
      g?.fillRect(half.width / 2, 0, half.width / 2, half.height);
      draw.call(this, half, ...rest);
    } as typeof proto.drawImage;
  }, now);

/** A video that stands still, with the pointer a little right of its middle. */
async function stillVideo(page: Page): Promise<{ x: number; y: number }> {
  await open(page, "app-focused-view-video--playground");
  const video = page.locator("video.sq-focus-media[data-shown]");
  await expect(video).toBeAttached();
  await stand(video);
  const b = await video.boundingBox();
  if (!b) throw new Error("no video");
  const at = { x: b.x + b.width / 2 + 20.2, y: b.y + b.height / 2 + 0.2 };
  await page.mouse.move(at.x, at.y);
  return at;
}
/** Everything the lens says in the next while, one after another. */
const saidIn = (page: Page, ms: number) =>
  page.evaluate(
    (ms) =>
      new Promise<string[]>((done) => {
        const said: string[] = [];
        const end = performance.now() + ms;
        const look = () => {
          const it = document.querySelector(".sq-pick:not([hidden]) .sq-pick-value")?.textContent;
          if (it && said.at(-1) !== it) said.push(it);
          if (performance.now() < end) requestAnimationFrame(look);
          else done(said);
        };
        look();
      }),
    ms,
  );

test("over a video that has no frame yet it says nothing, and the color once there is one", async ({
  page,
}) => {
  await stillVideo(page);
  await film(page, "nothing");
  await page.keyboard.down("Alt");
  expect(await saidIn(page, 500)).toEqual([]);
  await expect(lens(page)).toBeHidden();
  // It comes while the video's time stands where it stood.
  await film(page, "half clear");
  await expect(value(page)).toHaveText("#3366CC");
  await page.keyboard.up("Alt");
});

test("a frame that is dropped changes nothing it says, and a clear pixel is still clear", async ({
  page,
}) => {
  const { x, y } = await stillVideo(page);
  await film(page, "half clear");
  await page.keyboard.down("Alt");
  await expect(value(page)).toHaveText("#3366CC");
  await film(page, "nothing");
  // Another moment of it, of which nothing comes.
  await page.locator("video.sq-focus-media").evaluate((v: HTMLVideoElement) => {
    v.currentTime = 3.5;
  });
  expect(await saidIn(page, 500)).toEqual(["#3366CC"]);
  await film(page, "half clear");
  await page.mouse.move(x - 60, y);
  await expect(value(page)).toHaveText("Transparent");
  // Dropped where the pointer has only just come: no color of another place, and none untrue.
  await film(page, "nothing");
  await page.mouse.move(x + 10, y);
  await expect(lens(page)).toBeHidden();
  await film(page, "half clear");
  await expect(value(page)).toHaveText("#3366CC");
  await page.keyboard.up("Alt");
});

test("an SVG gives the colors it is drawn in, and what is clear in it has none", async ({
  page,
}) => {
  await openStory(page, "app-svg--library");
  await page.locator(".sq-grid [role='option'][aria-label*='White mark']").first().focus();
  await page.keyboard.press("Enter");
  const drawn = page.locator(".sq-pdf[data-up] .sq-pdf-page[data-svg]");
  await expect(drawn.locator(":scope > div:nth-of-type(1) > img")).toBeAttached();
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  const b = await drawn.boundingBox();
  if (!b) throw new Error("not drawn");
  await page.mouse.move(b.x + 2, b.y + 2);
  await expect(value(page)).toHaveText("Transparent");
  await page.mouse.click(b.x + 2, b.y + 2);
  expect(await copied(page)).toEqual([]);
  await expect(view(page)).toBeAttached();
});

test("in Rediscover the lens has its keys before the day's saves have theirs", async ({ page }) => {
  await openStory(page, "app-rediscover--closed");
  await page.keyboard.press("Shift+ControlOrMeta+r");
  const count = page.locator(".sq-focus-count");
  await expect(count).toHaveText("1 of 7");
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(value(page)).toHaveText(/^Copied #/);
  await expect(count).toHaveText("1 of 7");
  await page.keyboard.press("Escape");
  await expect(lens(page)).toHaveCount(0);
  await expect(count).toHaveText("1 of 7");
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2 of 7");
});

test("a PDF gives the colors of the page that shows, also looked at closely", async ({ page }) => {
  await openStory(page, "app-pdf-pages--library");
  await page.locator(".sq-grid [role='option'][aria-label*='Orchard Press']").first().focus();
  await page.keyboard.press("Enter");
  const pdf = page.locator(".sq-pdf[data-up] .sq-pdf-page[data-shown]");
  await expect(pdf).toHaveAttribute("data-page", "1");
  await page.keyboard.press("ArrowDown");
  await expect(pdf).toHaveAttribute("data-page", "2");
  await expect(pdf.locator(":scope > div:nth-of-type(1) > img")).toBeAttached();
  /** The color at the middle of the window's part of the page, from the sharpest picture there. */
  const there = () =>
    pdf.evaluate((el) => {
      const cross = document.querySelector(".sq-pick-cross")?.getBoundingClientRect();
      if (!cross) return "";
      const [x, y] = [cross.x + cross.width / 2, cross.y + cross.height / 2];
      const img = [...el.querySelectorAll("img")].reverse().find((i) => {
        const r = i.getBoundingClientRect();
        return i.complete && x >= r.x && y >= r.y && x <= r.right && y <= r.bottom;
      });
      if (!img) return "";
      const r = img.getBoundingClientRect();
      const c = document.createElement("canvas");
      const g = c.getContext("2d");
      const at = [
        ((x - r.x) / r.width) * img.naturalWidth,
        ((y - r.y) / r.height) * img.naturalHeight,
      ];
      g?.drawImage(img, Math.floor(at[0] ?? 0), Math.floor(at[1] ?? 0), 1, 1, 0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0] = g?.getImageData(0, 0, 1, 1).data ?? [];
      return `#${((red << 16) | (green << 8) | blue).toString(16).padStart(6, "0").toUpperCase()}`;
    });
  await fromPalette(page);
  await expect(lens(page)).toBeVisible();
  // On the paper of the page's margin: at the edge of a letter two readings of one place differ.
  for (let n = 0; n < 25; n++) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await value(page).textContent()) === (await there())).toBe(true);
  await page.keyboard.press("Meta+1");
  for (let n = 0; n < 4; n++) await page.keyboard.press("Meta+=");
  await expect(pdf.locator(":scope > div:nth-of-type(2) > img")).toBeAttached();
  await expect(lens(page)).toBeVisible();
  await expect.poll(async () => (await value(page).textContent()) === (await there())).toBe(true);
  await page.keyboard.press("Escape");
  await expect(lens(page)).toHaveCount(0);
  await expect(pdf).toHaveAttribute("data-page", "2");
});
