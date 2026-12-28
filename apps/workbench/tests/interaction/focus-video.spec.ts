import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// A video and a loop in the focused view (round 10, R10-2, option A), in WebKit and Chromium:
// P, M and Shift-arrows; play and pause by click; scrubbing by pointer and by keyboard; sound;
// the controls staying while paused and under focus; leaving stops playback; Space closes; and a
// menu opened by keyboard inside the view keeps its keys.

test.use({ viewport: { width: 1280, height: 800 } });

const video = (p: Page) => p.locator("video.sq-focus-media");
const capsule = (p: Page) => p.locator(".sq-focus-video");
const track = (p: Page) => p.getByRole("slider", { name: "Time" });
const controls = (p: Page) => p.locator(".sq-focus-controls");
const announced = (p: Page) => p.locator("[data-announcer]");
const count = (p: Page) => p.locator(".sq-focus-count");
const time = (p: Page) => video(p).evaluate((v: HTMLVideoElement) => v.currentTime);
const paused = (p: Page) => video(p).evaluate((v: HTMLVideoElement) => v.paused);

async function open(page: Page, story = "playground"): Promise<void> {
  await openStory(page, `app-focused-view-video--${story}`);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
}

/** Pauses at a time, so a test does not race the 4 s clip to its end. */
async function holdAt(page: Page, at: number): Promise<void> {
  await video(page).evaluate(async (v: HTMLVideoElement, t) => {
    v.pause();
    v.currentTime = t;
    await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
  }, at);
}

test("a video opens playing with sound off, and P and M act and are announced", async ({
  page,
}) => {
  await open(page);
  await expect.poll(() => paused(page)).toBe(false);
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await expect(capsule(page).getByRole("button", { name: "Pause" })).toBeVisible();
  await page.keyboard.press("p");
  await expect.poll(() => paused(page)).toBe(true);
  await expect(announced(page)).toHaveText("Paused");
  await expect(capsule(page).getByRole("button", { name: "Play" })).toBeVisible();
  await page.keyboard.press("p");
  await expect.poll(() => paused(page)).toBe(false);
  await expect(announced(page)).toHaveText("Playing");
  await page.keyboard.press("m");
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  await expect(announced(page)).toHaveText("Sound on");
  await expect(capsule(page).getByRole("button", { name: "Sound" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("m");
  await expect(announced(page)).toHaveText("Sound off");
});

test("play and pause by click; played to the end, play starts again", async ({ page }) => {
  await open(page);
  await capsule(page).getByRole("button", { name: "Pause" }).click();
  await expect.poll(() => paused(page)).toBe(true);
  await video(page).evaluate(async (v: HTMLVideoElement) => {
    // Only a longer clip ends; this one would begin again.
    const end = v.duration;
    Object.defineProperty(v, "duration", { configurable: true, get: () => 60 });
    v.currentTime = end - 0.05;
    await v.play();
    await new Promise((r) => v.addEventListener("ended", r, { once: true }));
  });
  await capsule(page).getByRole("button", { name: "Play" }).click();
  await expect.poll(() => paused(page)).toBe(false);
  expect(await time(page)).toBeLessThan(1);
});

test("a short clip repeats while it plays, and stays at its end when it is held there", async ({
  page,
}) => {
  await open(page);
  const loops = () => video(page).evaluate((v: HTMLVideoElement) => v.loop);
  await expect.poll(loops).toBe(true);
  await holdAt(page, 1);
  await expect.poll(loops).toBe(false);
  await track(page).focus();
  await page.keyboard.press("End");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await capsule(page).getByRole("button", { name: "Play" }).click();
  await expect.poll(() => paused(page)).toBe(false);
  await expect.poll(loops).toBe(true);
});

test("Shift-arrows move 5 seconds; the plain arrows still step items", async ({ page }) => {
  await open(page);
  await holdAt(page, 1);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await expect(announced(page)).toHaveText("0:04 of 0:04");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => time(page)).toBe(0);
  await expect(announced(page)).toHaveText("0:00 of 0:04");
  const before = await count(page).textContent();
  await page.keyboard.press(before?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count(page)).not.toHaveText(before ?? "");
});

test("scrubbing by pointer and by keyboard; on the track ← and → still step items", async ({
  page,
}) => {
  await open(page);
  await holdAt(page, 0);
  const b = await track(page).boundingBox();
  if (!b) throw new Error("no track");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator(".sq-focus-tip")).toHaveText("0:02.00");
  await page.mouse.down();
  await expect.poll(() => time(page)).toBeCloseTo(2, 0);
  await page.mouse.move(b.x + b.width / 4, b.y + b.height / 2, { steps: 4 });
  await expect.poll(() => time(page)).toBeCloseTo(1, 0);
  await page.mouse.up();
  expect(await paused(page)).toBe(true);
  const before = await count(page).textContent();
  await track(page).focus();
  await page.keyboard.press("End");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await expect(track(page)).toHaveAttribute("aria-valuetext", "0:04 of 0:04");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => time(page)).toBe(0);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await page.keyboard.press("Home");
  await expect.poll(() => time(page)).toBe(0);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await expect(count(page)).toHaveText(before ?? "");
  // The plain arrows step to another item; focus does not fall to the page behind.
  await page.keyboard.press(before?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count(page)).not.toHaveText(before ?? "");
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-morph")))
    .toBe(true);
});

test("a frame that is named late leaves the video at the moment it was taken to", async ({
  page,
}) => {
  // As on a busy Mac: the player hears of each frame long after the seek has ended.
  await page.addInitScript(() => {
    const own = HTMLVideoElement.prototype.requestVideoFrameCallback;
    const waiting = new WeakMap<HTMLVideoElement, VideoFrameRequestCallback[]>();
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (heard) {
      const those = waiting.get(this) ?? [];
      those.push(heard);
      if (waiting.has(this)) return 0;
      waiting.set(this, those);
      // Every frame is heard of, and told on so much later.
      const hear: VideoFrameRequestCallback = (now, meta) => {
        own.call(this, hear);
        setTimeout(() => {
          this.dataset.named = String(meta.mediaTime);
          for (const tell of those.splice(0)) tell(now, meta);
        }, 250);
      };
      own.call(this, hear);
      return 0;
    };
  });
  await open(page);
  await page.keyboard.press("p");
  await expect.poll(() => paused(page)).toBe(true);
  const named = () => video(page).evaluate((v) => Number(v.dataset.named));
  await track(page).focus();
  const ends = await video(page).evaluateHandle((v) => {
    const count = { seeks: 0 };
    v.addEventListener("seeked", () => count.seeks++);
    return count;
  });
  for (const [key, at, said] of [
    ["End", 4, "0:04 of 0:04"],
    ["Home", 0, "0:00 of 0:04"],
  ] as const) {
    const before = await ends.evaluate((c) => c.seeks);
    await page.keyboard.press(key);
    // The jump's own seek, and the player asking again since no frame was named.
    await expect.poll(() => ends.evaluate((c) => c.seeks)).toBeGreaterThan(before + 1);
    await expect.poll(() => time(page)).toBeCloseTo(at, 3);
    await expect(track(page)).toHaveAttribute("aria-valuetext", said);
    await expect.poll(named).toBeCloseTo(at, 0);
  }
});

test("a Shift-arrow jump announces the time the video went to, not one step further", async ({
  page,
}) => {
  await open(page);
  await holdAt(page, 1);
  // The clip is 4 s, so every 5 s jump would clamp. A stand-in length of 60 and a settable time
  // let a jump land inside the video.
  await video(page).evaluate((v: HTMLVideoElement) => {
    let now = 10;
    Object.defineProperty(v, "duration", { configurable: true, get: () => 60 });
    Object.defineProperty(v, "currentTime", {
      configurable: true,
      get: () => now,
      set: (t: number) => {
        now = t;
      },
    });
    v.dispatchEvent(new Event("durationchange"));
  });
  const from = (t: number) =>
    video(page).evaluate((v: HTMLVideoElement, n) => (v.currentTime = n), t);
  const cases: [number, string, string][] = [
    [10, "Shift+ArrowRight", "0:15 of 1:00"],
    [15, "Shift+ArrowLeft", "0:10 of 1:00"],
    [58, "Shift+ArrowRight", "1:00 of 1:00"],
    [2, "Shift+ArrowLeft", "0:00 of 1:00"],
  ];
  for (const [start, key, said] of cases) {
    await from(start);
    await page.keyboard.press(key);
    await expect(announced(page)).toHaveText(said);
  }
});

test("after a seek the slider says where the video is, without waiting for timeupdate", async ({
  page,
}) => {
  // A busy engine can send timeupdate late or not at all after a seek on a paused video.
  await page.addInitScript(() =>
    window.addEventListener("timeupdate", (e) => e.stopImmediatePropagation(), true),
  );
  await open(page);
  await holdAt(page, 0);
  await track(page).focus();
  await page.keyboard.press("End");
  await expect.poll(() => time(page)).toBeGreaterThan(3.9);
  await expect(track(page)).toHaveAttribute("aria-valuetext", "0:04 of 0:04");
  await expect(track(page)).toHaveAttribute("aria-valuenow", "4");
  const b = await track(page).boundingBox();
  if (!b) throw new Error("no track");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await expect(track(page)).toHaveAttribute("data-scrubbing", "");
  await page.mouse.up();
  await expect.poll(() => time(page)).toBeCloseTo(2, 0);
  await expect(track(page)).toHaveAttribute("aria-valuetext", "0:02 of 0:04");
  await expect(track(page)).not.toHaveAttribute("data-scrubbing");
});

test("the volume slider rises on focus and sets the sound", async ({ page }) => {
  await open(page);
  const volume = page.getByRole("slider", { name: "Volume" });
  await expect(volume).toBeHidden();
  await capsule(page).getByRole("button", { name: "Sound" }).focus();
  await expect(volume).toBeVisible();
  await volume.focus();
  await page.keyboard.press("ArrowUp");
  await expect(volume).toHaveAttribute("aria-valuenow", "10");
  expect(
    await video(page).evaluate((v: HTMLVideoElement) => [
      v.muted,
      Math.round(v.volume * 100) / 100,
    ]),
  ).toEqual([false, 0.1]);
});

test("the controls recede while playing, and stay while paused or with focus in them", async ({
  page,
}) => {
  // The controls' two seconds pass on the page's clock.
  await page.clock.install();
  await open(page);
  await video(page).evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 0.2;
  });
  await page.mouse.move(400, 300);
  await expect(controls(page)).toHaveAttribute("data-idle", "true", { timeout: 4000 });
  await page.mouse.move(410, 300);
  await track(page).focus();
  await page.clock.runFor(2600);
  await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
  await page.keyboard.press("p");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.clock.runFor(2600);
  await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
  await expect(capsule(page)).toBeVisible();
});

test("leaving stops playback: going to another item and closing free the video", async ({
  page,
}) => {
  await open(page);
  await expect.poll(() => paused(page)).toBe(false);
  // Keep the element the view played in, to see it freed once the view has gone on.
  await video(page).evaluate((v) => {
    (window as unknown as { __was: HTMLVideoElement }).__was = v as HTMLVideoElement;
  });
  const before = await count(page).textContent();
  await page.keyboard.press(before?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count(page)).not.toHaveText(before ?? "");
  // Paused, its source gone and nothing loading (empty, or no source, by engine).
  await expect
    .poll(() =>
      page.evaluate(() => {
        const v = (window as unknown as { __was: HTMLVideoElement }).__was;
        return [v.paused, v.hasAttribute("src"), v.networkState === 0 || v.networkState === 3];
      }),
    )
    .toEqual([true, false, true]);
  await expect
    .poll(() =>
      page.evaluate(
        () => [...document.querySelectorAll("video")].filter((v) => v.src && !v.paused).length,
      ),
    )
    .toBeLessThanOrEqual(1);
  await page.keyboard.press(" ");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);
});

test("Space closes the focused view from a video", async ({ page }) => {
  await open(page);
  await page.keyboard.press(" ");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("a loop: one button and P pause it on the frame it stopped on", async ({ page }) => {
  await open(page, "loop-playground");
  const button = page.locator(".sq-focus-loop").getByRole("button");
  await expect(button).toHaveAccessibleName("Pause");
  await page.keyboard.press("p");
  await expect(button).toHaveAccessibleName("Play");
  await expect(announced(page)).toHaveText("Paused");
  const pixels = () =>
    page
      .locator("canvas.sq-focus-media")
      .evaluate((c: HTMLCanvasElement) => c.toDataURL().length + c.toDataURL().slice(-64));
  const still = await pixels();
  // Guard: paused, no frame may be drawn; only its absence can be checked.
  await page.waitForTimeout(400);
  expect(await pixels()).toBe(still);
  await button.click();
  await expect(button).toHaveAccessibleName("Pause");
  await expect.poll(pixels).not.toBe(still);
});

test("with reduced motion a video and a loop open paused", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  // Guard: under Reduce Motion nothing may start playing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await paused(page)).toBe(true);
  await expect(capsule(page).getByRole("button", { name: "Play" })).toBeVisible();
  await open(page, "loop-playground");
  await expect(page.locator(".sq-focus-loop").getByRole("button")).toHaveAccessibleName("Play");
});

/** Holds what the view plays until `late.go()`: a file slower to load than the controls' 2 s. */
async function loadLate(page: Page): Promise<{ go(): Promise<void> }> {
  await page.addInitScript(() => {
    const waiting: (() => void)[] = [];
    let open = false;
    const held = (then: () => void) => (open ? then() : void waiting.push(then));
    Object.assign(window, {
      letLoad: () => {
        open = true;
        for (const then of waiting.splice(0)) then();
      },
    });
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      ...src,
      set(this: HTMLMediaElement, to: string) {
        if (this.matches(".sq-focus-media")) held(() => src?.set?.call(this, to));
        else src?.set?.call(this, to);
      },
    });
    const { fetch } = window;
    window.fetch = async (...asked) => {
      // The story fetches its samples too, before the view is open.
      if (document.querySelector(".sq-focus-media")) await new Promise<void>((r) => held(r));
      return fetch(...asked);
    };
  });
  return { go: () => page.evaluate(() => (window as unknown as { letLoad(): void }).letLoad()) };
}

for (const [what, story, capsuleOf] of [
  ["video", "playground", ".sq-focus-video"],
  ["loop", "loop-playground", ".sq-focus-loop"],
] as const) {
  test(`with reduced motion a ${what} that loads after the controls receded brings them back, and they stay`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const late = await loadLate(page);
    await openStory(page, `app-focused-view-video--${story}`);
    await expect(controls(page)).toHaveAttribute("data-idle", "true");
    await late.go();
    await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
    await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
    await expect(page.locator(capsuleOf).getByRole("button", { name: "Play" })).toBeVisible();
    // Guard: at rest they never recede; only its absence can be checked, past their 2 s.
    await page.waitForTimeout(2600);
    await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
  });
}

test("a video the browser will not start by itself brings the receded controls back", async ({
  page,
}) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () =>
      Promise.reject(new DOMException("asked by nobody", "NotAllowedError"));
  });
  const late = await loadLate(page);
  await openStory(page, "app-focused-view-video--playground");
  await expect(controls(page)).toHaveAttribute("data-idle", "true");
  await late.go();
  await expect(capsule(page).getByRole("button", { name: "Play" })).toBeVisible();
  await expect(controls(page)).not.toHaveAttribute("data-idle", "true");
});

test("a video that loads late and plays starts without its controls", async ({ page }) => {
  const late = await loadLate(page);
  await openStory(page, "app-focused-view-video--playground");
  await expect(controls(page)).toHaveAttribute("data-idle", "true");
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const el = document.querySelector(".sq-focus-controls");
    if (el)
      new MutationObserver(() => seen.push(el.getAttribute("data-idle") ?? "awake")).observe(el, {
        attributeFilter: ["data-idle"],
      });
  });
  await late.go();
  await expect.poll(() => time(page)).toBeGreaterThan(0.2);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});

test("a menu opened by keyboard in the view keeps its keys; Escape closes it first", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Meta+=");
  const readout = page.locator(".sq-focus-seg[data-on]");
  await expect(readout).toBeVisible();
  await readout.focus();
  await page.keyboard.press("Enter");
  const items = page.getByRole("menuitem");
  await expect(items.first()).toBeVisible();
  const before = await count(page).textContent();
  const focused = () =>
    page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 4) ?? "");
  // The arrows move through the menu (wrapping), never to another item behind it.
  const seen = new Set<string>();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowDown");
    seen.add(await focused());
  }
  expect(seen.size).toBeGreaterThan(1);
  await expect(count(page)).toHaveText(before ?? "");
  // P, M and Shift-arrows are the menu's too: playback does not change.
  await video(page).evaluate((v: HTMLVideoElement) => v.pause());
  for (const key of ["p", "m", "Shift+ArrowRight"]) await page.keyboard.press(key);
  // Guard: the menu's keys must not change playback; only its absence can be checked.
  await page.waitForTimeout(200);
  expect(await paused(page)).toBe(true);
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await readout.focus();
  await page.keyboard.press("Enter");
  await expect(items.first()).toBeVisible();
  for (let i = 0; i < 6 && !(await focused()).startsWith("100%"); i++)
    await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(items).toHaveCount(0);
  await expect(page.locator(".sq-focus-seg", { hasText: "100%" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The view's own keys work again.
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-focus-seg", { hasText: "Fit" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("a length of 0, unknown, endless or over 100 hours keeps the capsule's layout and the time's form", async ({
  page,
}) => {
  await open(page);
  await holdAt(page, 1);
  const times = capsule(page).locator(".sq-focus-time");
  const cases: [number, string][] = [
    [0, "0:00"],
    [Number.NaN, "0:00"],
    [Number.POSITIVE_INFINITY, "0:00"],
    [400_000, "111:06:40"],
  ];
  const box = await capsule(page).boundingBox();
  for (const [length, shown] of cases) {
    await video(page).evaluate((v: HTMLVideoElement, d) => {
      Object.defineProperty(v, "duration", { configurable: true, get: () => d });
      v.dispatchEvent(new Event("durationchange"));
    }, length);
    await expect(times.last()).toHaveText(shown);
    await expect(times.first()).toHaveText(/^\d+:\d\d$/);
    // Nothing spills out of the capsule or moves it.
    const spill = await capsule(page).evaluate((c) => {
      const o = c.getBoundingClientRect();
      return [...c.children].filter((k) => {
        const r = k.getBoundingClientRect();
        return r.width > 0 && (r.left < o.left - 0.5 || r.right > o.right + 0.5);
      }).length;
    });
    expect(spill).toBe(0);
    expect(await capsule(page).boundingBox()).toEqual(box);
    const t = await track(page).boundingBox();
    expect(t?.width ?? 0).toBeGreaterThanOrEqual(40);
  }
  // An endless length still moves forward by Shift-→ (never back to the start).
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => time(page)).toBeGreaterThan(0.9);
});

test("play or pause and sound act once on a double click and on a held Return", async ({
  page,
}) => {
  await open(page);
  await expect.poll(() => paused(page)).toBe(false);
  await capsule(page).getByRole("button", { name: "Pause" }).dblclick();
  // Guard: the second click must not play again; only its absence can be checked.
  await page.waitForTimeout(150);
  expect(await paused(page)).toBe(true);
  await capsule(page).getByRole("button", { name: "Play" }).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  // Guard: the held key's repeats must not pause again; only their absence can be checked.
  await page.waitForTimeout(150);
  expect(await paused(page)).toBe(false);
  const sound = capsule(page).getByRole("button", { name: "Sound" });
  await sound.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
});

test("the zoom capsule works on a video as on a picture: Fit and 100%", async ({ page }) => {
  await open(page);
  await holdAt(page, 1);
  const fit = await video(page).boundingBox();
  await page.locator(".sq-focus-seg", { hasText: "100%" }).click();
  // At 100% the video is drawn at the item's own size (1920 px wide), as a picture is.
  await expect
    .poll(async () => Math.round((await video(page).boundingBox())?.width ?? 0))
    .toBe(1920);
  await expect(capsule(page)).toBeVisible();
  await page.locator(".sq-focus-seg", { hasText: "Fit" }).click();
  await expect
    .poll(async () => (await video(page).boundingBox())?.width)
    .toBeCloseTo(fit?.width ?? 0, 0);
});

// ------------------------------------------------- a video that cannot be played (lane FV1)

const CANNOT = "This video cannot be played here.";
const panel = (p: Page) => p.locator(".sq-focus-failed");
const toast = (p: Page, text: string) => p.locator(FRONT_TOAST).filter({ hasText: text });

/** Opens a story whose video cannot be played, with the stand-in host set as given. */
async function openFailing(
  page: Page,
  story: string,
  standIn: { app?: string | null | "never"; browser?: boolean; refuse?: boolean } = {},
): Promise<void> {
  await page.addInitScript((s) => {
    window.__videoHost = s;
  }, standIn);
  await openStory(page, `app-focused-view-video--${story}`);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
}

/** The id of the item with this title, from the grid's own records. */
const idOf = (page: Page, title: string) =>
  page.evaluate((t) => {
    const c = window.__squurlShell?.grid?.controller;
    for (let i = 0; c && i < c.rows.count; i++)
      if (c.record(i)?.title === t) return c.record(i)?.id;
    return null;
  }, title);

for (const [story, title, path] of [
  ["cannot-play-playground", "A damaged reel", "its bytes fail"],
  ["refused-type-playground", "A reel in an odd format", "its type is refused"],
] as const) {
  test(`a video that cannot be played says so once and opens its file (${path})`, async ({
    page,
  }) => {
    await openFailing(page, story);
    await expect(panel(page)).toBeVisible();
    // One status, said once: the sentence is nowhere else, the announcer does not repeat it.
    await expect(page.getByRole("status").filter({ hasText: CANNOT })).toHaveCount(1);
    await expect(page.getByText(CANNOT, { exact: true })).toHaveCount(1);
    await expect(announced(page)).not.toHaveText(CANNOT);
    // No slider, no time, and the still frame stays (the video is never shown).
    await expect(capsule(page)).toHaveCount(0);
    await expect(track(page)).toHaveCount(0);
    await expect(page.locator(".sq-focus-media[data-shown]")).toHaveCount(0);
    const open = panel(page).getByRole("button", { name: "Open in QuickTime Player" });
    await expect(open).toBeVisible();
    // The button never takes focus by itself.
    await expect(open).not.toBeFocused();
    await open.click();
    expect(await page.evaluate(() => window.__openedFiles)).toEqual([await idOf(page, title)]);
    // P and the Shift-arrows stay inert; Space still closes.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("p");
    await expect(announced(page)).not.toHaveText("Playing");
    await page.keyboard.press(" ");
    await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  });
}

test("a refused open says Could not open the file", async ({ page }) => {
  await openFailing(page, "cannot-play-playground", { refuse: true });
  await panel(page).getByRole("button", { name: "Open in QuickTime Player" }).click();
  await expect(toast(page, "Could not open the file")).toBeVisible();
  expect(await page.evaluate(() => window.__openedFiles?.length)).toBe(1);
});

test("the button reads Open in default app until the host names one, or when it has none", async ({
  page,
}) => {
  await openFailing(page, "cannot-play-playground", { app: "never" });
  await expect(panel(page).getByRole("button")).toHaveText("Open in Default App");
  await openFailing(page, "cannot-play-playground", { app: null });
  await expect(panel(page).getByRole("button")).toHaveText("Open in Default App");
});

test("a long app name wraps inside the panel's width", async ({ page }) => {
  const name = "Long Name ".repeat(6).padEnd(60, "s"); // 60 characters
  await openFailing(page, "cannot-play-playground", { app: name });
  const button = panel(page).getByRole("button");
  await expect(button).toHaveText(`Open in ${name.trim()}`);
  const [p, b] = await Promise.all([panel(page).boundingBox(), button.boundingBox()]);
  expect(p?.width).toBe(360);
  expect(b && p && b.x + b.width).toBeLessThanOrEqual((p?.x ?? 0) + 360);
  expect(b?.height).toBeGreaterThan(28);
});

test("in a browser the panel has no button", async ({ page }) => {
  await openFailing(page, "cannot-play-playground", { browser: true });
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("button")).toHaveCount(0);
});

test("going to the next item clears the panel, and that video starts afresh", async ({ page }) => {
  await openFailing(page, "cannot-play-playground");
  await expect(panel(page)).toBeVisible();
  const from = await count(page).textContent();
  await page.keyboard.press(from?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count(page)).not.toHaveText(from ?? "");
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
});

test("an animated picture that cannot be opened keeps its still picture and shows no panel", async ({
  page,
}) => {
  await openFailing(page, "damaged-loop-playground");
  // Guard: a damaged loop shows no panel; only its absence can be checked.
  await page.waitForTimeout(500);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByText(CANNOT)).toHaveCount(0);
  await expect(page.locator(".sq-focus-loop")).toHaveCount(0);
  // Its still picture stays shown.
  await expect(page.locator(".sq-morph-image")).toBeVisible();
});

test("with reduced motion a video card stays its poster, and the view opens paused with its controls", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page, "app-focused-view-video--playground");
  // The grid never plays: no video element, and the video's card is its poster.
  await expect(page.locator(".sq-shell-grid video")).toHaveCount(0);
  const poster = page.locator(".sq-shell-grid [role='option'][aria-label*='Dusk'] img");
  await expect(poster).toHaveAttribute("src", /^data:image\/png/);
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
  // Guard: under Reduce Motion nothing may start playing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await paused(page)).toBe(true);
  await expect(capsule(page).getByRole("button", { name: "Play" })).toBeVisible();
  await open(page, "loop-playground");
  // Guard: under Reduce Motion the loop must not start; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(page.locator(".sq-focus-loop").getByRole("button")).toHaveAccessibleName("Play");
});

test("the panel's button acts once on a double click and on a held Return", async ({ page }) => {
  await openFailing(page, "cannot-play-playground");
  const open = panel(page).getByRole("button", { name: "Open in QuickTime Player" });
  await open.dblclick();
  expect(await page.evaluate(() => window.__openedFiles?.length)).toBe(1);
  await open.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await page.evaluate(() => window.__openedFiles?.length)).toBe(2);
});

test("Tab reaches the panel's button; Escape and the arrows keep the view's meanings", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName);
  await openFailing(page, "cannot-play-playground");
  const open = panel(page).getByRole("button", { name: "Open in QuickTime Player" });
  await expect(open).toBeVisible();
  for (let i = 0; i < 12 && !(await open.evaluate((b) => b === document.activeElement)); i++)
    await page.keyboard.press(tab);
  await expect(open).toBeFocused();
  const from = await count(page).textContent();
  await page.keyboard.press(from?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(count(page)).not.toHaveText(from ?? "");
  await expect(panel(page)).toHaveCount(0);
  // Focus is not lost with the panel: it stays in the focused view.
  expect(await page.evaluate(() => !!document.activeElement?.closest(".sq-morph"))).toBe(true);
  await page.keyboard.press(from?.startsWith("1 ") ? "ArrowLeft" : "ArrowRight");
  await expect(panel(page)).toBeVisible();
  for (let i = 0; i < 12 && !(await open.evaluate((b) => b === document.activeElement)); i++)
    await page.keyboard.press(tab);
  await expect(open).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  expect(await page.evaluate(() => window.__openedFiles?.length ?? 0)).toBe(0);
});
