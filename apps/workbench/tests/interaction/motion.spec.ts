import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// Looking closely at what moves: one frame back and on, slowly, a stretch that goes round, and a
// frame kept. The clips have each frame's number along its top (scripts/sample-media.mjs), and it is
// the picture that is asked what is seen, never the player.

test.use({ viewport: { width: 1280, height: 800 } });

const bar = (p: Page) => p.locator(".sq-focus-bar");
const controls = (p: Page) => p.locator(".sq-focus-controls");
const sign = (p: Page) => p.locator(".sq-focus-sign");
const announced = (p: Page) => p.locator("[data-announcer]");
const end = (p: Page, which: "Start" | "End") =>
  p.getByRole("slider", { name: `${which} of the stretch` });

/** The numbers of the 48 frames in the video, which leaves some out. */
const NUMBERS = Array.from({ length: 72 }, (_, i) => i).filter(
  (i) => i < 24 || (i < 48 ? i % 3 > 0 : i % 3 === 0),
);

interface Seen {
  /** The number in the picture that is seen; -1 for none. */
  seen(): number;
  /** Every number seen since `watch`, in turn. */
  trail: number[];
  /** When `watch` began. */
  since: number;
  watch(): void;
  /** What was made into a file: its size and the number in it. */
  kept: { w: number; h: number; number: number }[];
}
declare global {
  interface Window {
    __frames: Seen;
  }
}

async function open(page: Page, story: "numbered" | "numbered-loop"): Promise<void> {
  await page.addInitScript(() => {
    const c = document.createElement("canvas");
    c.width = 10;
    c.height = 1;
    const g = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    g.imageSmoothingEnabled = false;
    const read = (el: HTMLVideoElement | HTMLCanvasElement) => {
      const [w, h] =
        el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.width, el.height];
      if (w === 0) return -1;
      g.drawImage(el, 0, h * 0.04, w, h * 0.08, 0, 0, 10, 1);
      const { data } = g.getImageData(0, 0, 10, 1);
      const light = (n: number) => (data[n * 4] as number) > 127;
      if (!light(0) || light(9)) return -1;
      let n = 0;
      for (let i = 0; i < 8; i++) if (light(i + 1)) n |= 1 << i;
      return n;
    };
    const s: Seen = {
      seen: () => {
        const el = document.querySelector<HTMLVideoElement | HTMLCanvasElement>(".sq-focus-media");
        return el ? read(el) : -1;
      },
      trail: [],
      since: 0,
      watch() {
        const trail: number[] = [];
        s.trail = trail;
        s.since = performance.now();
        const look = () => {
          const n = s.seen();
          if (trail.at(-1) !== n) trail.push(n);
          if (s.trail === trail) requestAnimationFrame(look);
        };
        look();
      },
      kept: [],
    };
    window.__frames = s;
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      s.kept.push({ w: this.width, h: this.height, number: read(this) });
      toBlob.apply(this, args);
    };
  });
  await openStory(page, `app-focused-view-video--${story}-playground`);
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
}
const seen = (p: Page) => p.evaluate(() => window.__frames.seen());

/** Stands on a frame of the video, by its place among them. */
async function standOn(page: Page, i: number): Promise<void> {
  await page.keyboard.press(".");
  // Until it rests there, picture and number are of the frames that went by as it played.
  await page.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>("video.sq-focus-media");
    return !v || (v.paused && !v.seeking);
  });
  const at = await settled(page);
  // An animated picture has them all, in turn.
  const drawn = (await page.locator("video.sq-focus-media").count()) === 0;
  const shown = drawn ? at : NUMBERS.indexOf(at);
  await expect(bar(page).locator(".sq-focus-number > span")).toHaveText(String(shown + 1));
  for (;;) {
    const now = Number(await bar(page).locator(".sq-focus-number > span").textContent()) - 1;
    if (now === i) return;
    await step(page, now < i ? "." : ",", now < i ? now + 1 : now - 1);
  }
}
/** The number in the picture once it has stayed the same for a while. */
async function settled(page: Page): Promise<number> {
  for (let was = await seen(page); ; ) {
    await page.waitForTimeout(150);
    const now = await seen(page);
    if (now === was) return now;
    was = now;
  }
}
async function step(page: Page, key: "." | ",", to: number): Promise<void> {
  await page.keyboard.press(key);
  await expect(bar(page).locator(".sq-focus-number > span")).toHaveText(String(to + 1));
}

test("comma and period show the very next frame, however long each stays", async ({ page }) => {
  await open(page, "numbered");
  await standOn(page, 18);
  expect(await seen(page)).toBe(NUMBERS[18]);
  for (let i = 19; i < 46; i++) {
    await step(page, ".", i);
    expect(await seen(page)).toBe(NUMBERS[i]);
  }
  for (let i = 44; i > 20; i--) {
    await step(page, ",", i);
    expect(await seen(page)).toBe(NUMBERS[i]);
  }
  await expect(announced(page)).toHaveText("Frame 22 of 48");
});

test("an animated picture goes a frame back and on, and round its ends", async ({ page }) => {
  await open(page, "numbered-loop");
  await standOn(page, 3);
  for (const i of [2, 1, 0, 39, 38, 37]) {
    await step(page, ",", i);
    expect(await seen(page)).toBe(i);
  }
  for (const i of [38, 39, 0, 1]) {
    await step(page, ".", i);
    expect(await seen(page)).toBe(i);
  }
});

test("a held key goes on frame by frame, and stops as it is let go", async ({ page }) => {
  await open(page, "numbered");
  await standOn(page, 2);
  await page.evaluate(() => window.__frames.watch());
  for (let i = 0; i < 12; i++) {
    await page.keyboard.down(".");
    await page.waitForTimeout(30);
  }
  await page.keyboard.up(".");
  // The one that was on its way may still come, and none after it.
  await page.waitForTimeout(300);
  const at = await seen(page);
  // Guard: nothing moves once the key is up; only its absence can be checked.
  await page.waitForTimeout(400);
  expect(await seen(page)).toBe(at);
  const trail = await page.evaluate(() => window.__frames.trail);
  expect(trail.length).toBeGreaterThan(3);
  expect(trail).toEqual(NUMBERS.slice(2, 2 + trail.length));
});

test("the controls stay away while keys look closely, and a small sign says the frame or the speed", async ({
  page,
}) => {
  await open(page, "numbered");
  await expect(controls(page)).toHaveAttribute("data-idle", "true", { timeout: 6000 });
  await page.keyboard.press(".");
  await expect(sign(page)).toHaveText(/^Frame \d+$/);
  await expect(sign(page)).toHaveCSS("opacity", "1");
  await expect(controls(page)).toHaveAttribute("data-idle", "true");
  await expect(sign(page)).toHaveCount(0, { timeout: 5000 });
  await page.keyboard.down("s");
  await expect(sign(page)).toHaveText("¼×");
  await page.keyboard.up("s");
  // The pointer brings the bar back, open, as it stands on a frame.
  await page.keyboard.press(".");
  await page.mouse.move(500, 300);
  await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
  await expect(bar(page)).toHaveAttribute("data-open", "true");
  await expect(sign(page)).toHaveCSS("opacity", "0");
  // It goes again, though nothing plays.
  await expect(controls(page)).toHaveAttribute("data-idle", "true", { timeout: 6000 });
  // Paused by P, the controls stay as on any video.
  await page.keyboard.press("p");
  await page.keyboard.press("p");
  // Guard: only their absence can be checked, past their 2 s.
  await page.waitForTimeout(2600);
  await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
});

test("S plays slowly while it is held; tapped it stays, at a quarter, a half and as it was", async ({
  page,
}) => {
  await open(page, "numbered");
  const speed = () => bar(page).locator(".sq-focus-speeds [aria-pressed='true']");
  await page.mouse.move(500, 300);
  await page.keyboard.down("s");
  await expect(speed()).toHaveText("¼×");
  await expect(announced(page)).toHaveText("Quarter speed");
  await page.evaluate(() => window.__frames.watch());
  await page.waitForTimeout(1200);
  // The video plays, whatever its element says of itself.
  await expect(bar(page).getByRole("button", { name: "Pause" })).toBeVisible();
  const { trail, ms } = await page.evaluate(() => {
    const { trail, since } = window.__frames;
    return { trail: [...trail], ms: performance.now() - since };
  });
  // Four times as long as their 33 ms and more: a busy machine may show fewer, never others. The first
  // and the last are not seen for all of their time.
  expect(trail.length).toBeGreaterThan(2);
  expect(trail.length).toBeLessThanOrEqual(Math.ceil(ms / (4 * 33)) + 1);
  const from = NUMBERS.indexOf(trail[0] as number);
  expect(trail).toEqual(trail.map((_, i) => NUMBERS[(from + i) % NUMBERS.length]));
  await page.keyboard.up("s");
  await expect(bar(page).locator(".sq-focus-speeds")).toHaveCount(0);
  for (const text of ["¼×", "½×"]) {
    await page.keyboard.press("s");
    await expect(speed()).toHaveText(text);
  }
  // P stops it on its frame, and goes on as slowly.
  const before = NUMBERS.indexOf(await seen(page));
  await page.keyboard.press("p");
  await expect(bar(page).getByRole("button", { name: "Play" })).toBeVisible();
  // The next frame is asked for before it is due, and one that was asked for still comes.
  await page.waitForTimeout(300);
  const at = NUMBERS.indexOf(await seen(page));
  expect((at - before + NUMBERS.length) % NUMBERS.length).toBeLessThan(4);
  await expect(bar(page).locator(".sq-focus-number > span")).toHaveText(String(at + 1));
  // Guard: it stands; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(NUMBERS.indexOf(await seen(page))).toBe(at);
  await expect(speed()).toHaveText("½×");
  await page.keyboard.press("s");
  await expect(bar(page).getByRole("button", { name: "Pause" })).toBeVisible();
});

test("played slowly, the seconds go on with the frame that is counted", async ({ page }) => {
  await open(page, "numbered");
  await page.mouse.move(500, 300);
  await standOn(page, 25);
  await page.keyboard.press("s");
  const told = await page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const text = (of: string) => document.querySelector(of)?.textContent ?? "";
        const out: string[] = [];
        const last: string[] = [];
        const look = () => {
          const number = text(".sq-focus-bar .sq-focus-number > span");
          last.push(`${number} at ${text(".sq-focus-time:not(.sq-focus-frame, .sq-focus-long)")}`);
          // What is there for three ticks was read by somebody; a render may take one.
          const [a, b, c] = last.slice(-3);
          if (a === b && b === c && a && out.at(-1) !== a) out.push(a);
          if (Number(number) < 33) requestAnimationFrame(look);
          else done(out);
        };
        look();
      }),
  );
  // The 29th is the first that begins after a whole second.
  expect(told.length).toBeGreaterThan(3);
  expect(told).toEqual(
    told.map(
      (at) => `${Number.parseInt(at, 10)} at ${Number.parseInt(at, 10) < 29 ? "0:00" : "0:01"}`,
    ),
  );
});

test("a stretch set by keys goes round, and Escape lets go of it before it closes the view", async ({
  page,
}) => {
  await open(page, "numbered");
  await standOn(page, 6);
  await page.keyboard.press("[");
  await expect(end(page, "Start")).toHaveAttribute("aria-valuetext", "Frame 7 of 48");
  for (let i = 7; i <= 12; i++) await step(page, ".", i);
  await page.keyboard.press("]");
  await expect(end(page, "End")).toHaveAttribute("aria-valuetext", "Frame 13 of 48");
  await page.keyboard.press("s");
  await page.evaluate(() => window.__frames.watch());
  // Slowly, so that every picture is seen: twice round and more.
  await expect
    .poll(() => page.evaluate(() => window.__frames.trail.length), { timeout: 15_000 })
    .toBeGreaterThan(16);
  const trail = await page.evaluate(() => window.__frames.trail);
  expect([...new Set(trail)].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10, 11, 12]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-focus-end[data-set]")).toHaveCount(0);
  // Then what it does on any picture: one as small as this goes to Fit, and the view closes.
  const fit = page.locator(".sq-focus-zoom").getByRole("button", { name: "Fit" });
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("the bar opens over a line that does not move, and an end is dragged to a frame", async ({
  page,
}) => {
  await open(page, "numbered");
  await page.mouse.move(500, 300);
  await page.keyboard.press("p");
  const track = page.getByRole("slider", { name: "Time" });
  const before = await track.boundingBox();
  const button = await bar(page).getByRole("button", { name: "Play" }).boundingBox();
  if (!before || !button) throw new Error("no bar");
  const y = before.y + before.height / 2;
  await page.mouse.move(before.x + before.width / 2, y);
  await expect(bar(page)).toHaveAttribute("data-open", "true");
  await expect(bar(page)).toHaveCSS("height", "76px");
  expect(await track.boundingBox()).toEqual(before);
  // The line above begins where Play begins, and its speeds end where the sound button ends.
  const back = await bar(page).getByRole("button", { name: "Previous Frame" }).boundingBox();
  const slow = await bar(page).getByRole("button", { name: "Quarter Speed" }).boundingBox();
  const sound = await bar(page).getByRole("button", { name: "Sound" }).boundingBox();
  expect(back?.x).toBeCloseTo(button.x, 0);
  expect((slow?.x ?? 0) + (slow?.width ?? 0)).toBeCloseTo((sound?.x ?? 0) + (sound?.width ?? 0), 0);

  const grip = await end(page, "Start").boundingBox();
  if (!grip) throw new Error("no end");
  await page.mouse.move(grip.x + grip.width - 3, y);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 4, y, { steps: 6 });
  await expect(end(page, "Start")).toHaveAttribute("aria-valuetext", /^Frame 1\d of 48$/);
  const at = Number(await end(page, "Start").getAttribute("aria-valuenow")) - 1;
  await expect.poll(() => seen(page)).toBe(NUMBERS[at]);
  await page.mouse.up();
  // A frame at a time by the keys, and never past the other end.
  await end(page, "Start").focus();
  await page.keyboard.press("ArrowUp");
  await expect(end(page, "Start")).toHaveAttribute("aria-valuenow", String(at + 2));
  await page.keyboard.press("End");
  await expect(end(page, "Start")).toHaveAttribute("aria-valuenow", "47");
  // Back at the start there is no stretch.
  await page.keyboard.press("Home");
  await expect(page.locator(".sq-focus-end[data-set]")).toHaveCount(0);
});

for (const [story, size] of [
  ["numbered", [320, 180]],
  ["numbered-loop", [160, 120]],
] as const)
  test(`F keeps the frame that is seen, in its own size, with one Undo (${story})`, async ({
    page,
  }) => {
    await open(page, story);
    const items = () =>
      page.evaluate(() =>
        [...(window.__videoLibrary?.tables.item.values() ?? [])].map((i) => i.title ?? ""),
      );
    const before = (await items()).length;
    // The story makes its stills in the same way.
    await page.evaluate(() => window.__frames.kept.splice(0));
    // While it plays: it stops, and what is kept is what then stands there.
    await page.keyboard.press("f");
    await expect(page.locator(FRONT_TOAST)).toContainText(/Kept the frame at 0:0\d\.\d\d/);
    const kept = await page.evaluate(() => window.__frames.kept);
    expect(kept).toEqual([{ w: size[0], h: size[1], number: await seen(page) }]);
    expect((await items()).at(-1)).toMatch(/^(Numbered frames|A numbered loop), 0:0\d\.\d\d$/);
    expect(await items()).toHaveLength(before + 1);
    // The same one again is told, not kept twice.
    await page.keyboard.press("f");
    await expect(page.locator(FRONT_TOAST)).toContainText("This frame is already in your library");
    expect(await items()).toHaveLength(before + 1);
    await page.keyboard.press("Meta+z");
    await expect.poll(items).toHaveLength(before);
  });

test("a part is pointed at on the frame that is seen, and gone to on exactly that frame", async ({
  page,
}) => {
  const rows = page.locator(".sq-pointed-list li");
  const corners = page.locator(".sq-pointed-mark");
  const number = bar(page).locator(".sq-focus-number > span");
  const stored = () =>
    page.evaluate(() =>
      [...(window.__videoLibrary?.tables.item_detail.values() ?? [])].map((d) => d.place),
    );
  await open(page, "numbered");
  // The 32nd begins at 1.1666… s, which no written time is.
  await standOn(page, 31);
  await page.keyboard.press("d");
  await expect(page.locator(".sq-pointed-mark[data-hand]")).toHaveCount(1);
  // Nothing stands before the picture while a frame is on it, and the frame can still be looked for.
  await expect(bar(page)).toBeHidden();
  await page.keyboard.press(".");
  await expect(sign(page)).toHaveText("Frame 33");
  await page.keyboard.press("ArrowRight");
  // Playing on would take the picture from under it.
  await page.keyboard.press("p");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Words for the detail" }).fill("It lands here");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator(".sq-pointed-crop")).toHaveText("0:01.23");
  // Up to the next millisecond: any player that goes there is on this frame, not the one before.
  expect((await stored())[0]?.at).toBe(1.234);
  expect(await seen(page)).toBe(NUMBERS[32]);

  // Its corners are there while that frame is, and go with it also when nothing else came between.
  await page.mouse.move(400, 300);
  await expect(corners).toHaveCount(1);
  await page.keyboard.press("p");
  // At once: the controls that recede after two seconds would draw all of it again.
  await expect(corners).toHaveCount(0, { timeout: 1000 });
  await standOn(page, 32);
  await expect(corners).toHaveCount(1);
  await expect(number).toHaveText("33");
  await step(page, ".", 33);
  await expect(corners).toHaveCount(0);
  await step(page, ",", 32);
  await expect(corners).toHaveCount(1);
  await page.keyboard.press("p");
  await expect(corners).toHaveCount(0);

  // Gone to while it plays, it stands on that frame.
  await rows.locator(".sq-pointed-crop").click();
  await expect(corners).toHaveCount(1);
  await expect.poll(() => seen(page)).toBe(NUMBERS[32]);
  await expect(number).toHaveText("33");
  await expect(announced(page)).toHaveText("It lands here");

  // Its frame is moved, and stays of its moment.
  const [before] = await stored();
  await rows.first().hover();
  await rows.first().getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Adjust Frame" }).click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press(".");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored())[0]?.x).not.toBe(before?.x);
  expect((await stored())[0]?.at).toBe(1.234);
  expect(await seen(page)).toBe(NUMBERS[32]);
});

test("a frame asked for while a video plays stops it, and one dropped leaves it standing", async ({
  page,
}) => {
  await open(page, "numbered");
  await expect
    .poll(() => page.locator(".sq-focus-media").evaluate((v: HTMLVideoElement) => v.paused))
    .toBe(false);
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await expect(page.locator(".sq-focus-media")).toHaveJSProperty("paused", true);
  await expect(announced(page)).toHaveText("Drag over a part of the picture");
  // Played on to look for another, it stops under the press that begins the frame.
  await page.keyboard.press("p");
  await expect(page.locator(".sq-focus-media")).toHaveJSProperty("paused", false);
  const r = await page.locator(".sq-focus-media").boundingBox();
  if (!r) throw new Error("no video");
  await page.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.4);
  await page.mouse.down();
  await expect(page.locator(".sq-focus-media")).toHaveJSProperty("paused", true);
  const at = await settled(page);
  // Down to the foot, where the bar was.
  await page.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.97, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("textbox", { name: "Words for the detail" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-pointed-mark")).toHaveCount(0);
  await expect(bar(page)).toBeVisible();
  expect(await seen(page)).toBe(at);
  await expect(page.locator(".sq-pointed-list li")).toHaveCount(0);
});

test("a video taken elsewhere while a step is under way stays there, and steps on from there", async ({
  page,
}) => {
  await open(page, "numbered");
  // In one go, so that the step cannot have ended: on, and to the end; then to the start, and on.
  const both = (keys: string[]) =>
    page.evaluate((keys) => {
      const track = document.querySelector<HTMLElement>(".sq-focus-track");
      track?.focus();
      for (const key of keys)
        track?.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
    }, keys);
  await page.keyboard.press("p");
  await expect(page.locator(".sq-focus-media")).toHaveJSProperty("paused", true);
  const number = bar(page).locator(".sq-focus-number > span");
  await both([".", "End"]);
  await expect.poll(() => seen(page)).toBe(NUMBERS.at(-1));
  expect(await settled(page)).toBe(NUMBERS.at(-1));
  await both([",", "Home"]);
  await expect.poll(() => seen(page)).toBe(NUMBERS[0]);
  expect(await settled(page)).toBe(NUMBERS[0]);
  await both([",", "Home", "."]);
  await expect(number).toHaveText("2");
  expect(await settled(page)).toBe(NUMBERS[1]);
});

// The Mac's player has read a little of the film by then and rests, and can miss that it needs more.
for (const [how, wait] of [
  ["along its track", 100],
  ["along its track", 600],
  ["by a key while it is paused", 100],
] as const) {
  test(`taken to its end just after it began to play, a video shows it: ${how}, ${wait} ms`, async ({
    page,
  }) => {
    await page.addInitScript(
      ([how, wait]) => {
        const press = (key: string, shiftKey = false) =>
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
          );
        const go = () => {
          const track = document.querySelector(".sq-focus-track");
          if (!track) return setTimeout(go, 5);
          if (how === "along its track") {
            const { right, y, height } = track.getBoundingClientRect();
            const at = { clientX: right, clientY: y + height / 2, pointerId: 1, bubbles: true };
            track.dispatchEvent(new PointerEvent("pointerdown", at));
          } else {
            press("p");
            press("ArrowRight", true);
          }
        };
        addEventListener("playing", () => setTimeout(go, wait), { capture: true, once: true });
      },
      [how, wait] as const,
    );
    await open(page, "numbered");
    await expect.poll(() => seen(page)).toBe(NUMBERS.at(-1));
    const video = page.locator("video.sq-focus-media");
    expect(await video.evaluate((v: HTMLVideoElement) => [v.paused, v.seeking])).toEqual([
      true,
      false,
    ]);
  });
}

test("a pause at full speed says the frame that is then seen", async ({ page }) => {
  await open(page, "numbered");
  await standOn(page, 3);
  // Under the pointer the bar stays open also while it plays.
  await bar(page).hover();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("p");
    await page.waitForTimeout(250 + i * 37);
    await page.keyboard.press("p");
    // Guard: the picture can go one on after the pause, and it is that one which is asked for.
    await page.waitForTimeout(250);
    const at = NUMBERS.indexOf(await seen(page));
    await expect(bar(page).locator(".sq-focus-number > span")).toHaveText(String(at + 1));
  }
});

test("a toast stands clear of the bar, follows it, and stays under a pointer that is on it", async ({
  page,
}) => {
  const toast = page.locator(FRONT_TOAST);
  const box = async (of: typeof toast) => {
    const b = await of.boundingBox();
    if (!b) throw new Error("not there");
    return { top: b.y, foot: b.y + b.height };
  };
  /** The room between the two; the toast is above the bar. */
  const between = async () => (await box(bar(page))).top - (await box(toast)).foot;
  const fromFoot = async () => (page.viewportSize()?.height ?? 0) - (await box(toast)).foot;
  // A large video in so low a window has its bar at the window's foot, where a toast is.
  await page.setViewportSize({ width: 1280, height: 560 });
  await openStory(page, "app-focused-view-video--playground");
  await expect(bar(page)).toBeVisible();
  await page.mouse.move(400, 200);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.keyboard.press("f");
  await expect(toast).toContainText("Kept the frame at");
  // It stands now, and so the bar is open.
  await expect(bar(page)).toHaveAttribute("data-open");
  await expect.poll(between).toBeCloseTo(8, 0);
  // Under a pointer on it, neither it nor the bar goes, however long that is.
  await toast.hover();
  // Guard: longer than the controls stay; only that nothing goes can be checked.
  await page.waitForTimeout(2600);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  expect(await between()).toBeCloseTo(8, 0);
  // Beside it the controls recede, and it is down where a toast always is.
  await page.mouse.move(400, 200);
  await expect(controls(page)).toHaveAttribute("data-idle", { timeout: 4000 });
  await expect.poll(fromFoot).toBeCloseTo(24, 0);
});

test("a toast stays on the ground below a video whose bar is higher up", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await open(page, "numbered");
  await page.mouse.move(400, 400);
  await page.keyboard.press("f");
  const toast = page.locator(FRONT_TOAST);
  await expect(toast).toContainText("Kept the frame at");
  await expect(bar(page)).toHaveAttribute("data-open");
  await expect
    .poll(async () => {
      const b = await toast.boundingBox();
      return b ? 900 - b.y - b.height : null;
    })
    .toBeCloseTo(24, 0);
  const above = await bar(page).boundingBox();
  const below = await toast.boundingBox();
  expect((below?.y ?? 0) - ((above?.y ?? 0) + (above?.height ?? 0))).toBeGreaterThan(8);
});
