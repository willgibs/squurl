import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Looking closer in the focused view (round 10, R10-1 and R10-4) in WebKit and Chromium: the keys,
// double-click, Cmd-scroll and pinch, moving and its limits, the overview, Escape's two steps,
// J/K from a zoomed item, the receding controls, and the app's Cmd+1 not acting behind the view.

const W = 1280;
const H = 800;
const LABEL = 304; // the room the Inspector takes
const STAGE_R = W - LABEL;
/** The margins at a picture's sides and its foot (zoom.ts). */
const SIDE = 24;
const MARGIN = 48;
/** The stage's top margin, clear of the view's controls (zoom.ts, lane CD1). */
const MARGIN_TOP = 64;

test.use({ viewport: { width: W, height: H } });

const img = (p: Page) => p.locator(".sq-morph-image");
const seg = (p: Page, name: string) => p.locator(".sq-focus-zoom .sq-focus-seg", { hasText: name });
const readout = (p: Page) => p.locator(".sq-focus-seg[data-on]");
const count = (p: Page) => p.locator(".sq-focus-count");
const overview = (p: Page) => p.locator(".sq-focus-overview");
const controls = (p: Page) => p.locator(".sq-focus-controls");
const announced = (p: Page) => p.locator("[data-announcer]");

async function box(p: Page) {
  const b = await img(p).boundingBox();
  if (!b) throw new Error("no picture");
  return b;
}

async function open(page: Page, story = "playground"): Promise<void> {
  await openStory(page, `app-focused-view--${story}`);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
}

async function pauseAhead(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const t0 = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(t0 + 1000);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("fast-forward to the past")) throw error;
    }
  }
}

/** Dispatches a wheel on the stage, as Cmd-scroll or Chromium's pinch (Ctrl) sends it. */
async function wheel(page: Page, x: number, y: number, deltaY: number, mod: "meta" | "ctrl") {
  await page.evaluate(
    ({ x, y, deltaY, mod }) => {
      document.querySelector(".sq-focus-stage")?.dispatchEvent(
        new WheelEvent("wheel", {
          clientX: x,
          clientY: y,
          deltaY,
          metaKey: mod === "meta",
          ctrlKey: mod === "ctrl",
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { x, y, deltaY, mod },
  );
}

/** The file pixel under a window point, from the picture's box and the item's width. */
async function filePoint(page: Page, x: number, y: number, fileW: number) {
  const b = await box(page);
  const k = b.width / fileW;
  return { x: (x - b.x) / k, y: (y - b.y) / k };
}

test("Cmd+1, Cmd+0, Cmd+= and Cmd+- zoom; the readout and the announcer follow", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  await expect(seg(page, "100%")).toHaveAttribute("aria-pressed", "true");
  await expect(announced(page)).toHaveText("Zoom 100%");
  expect(Math.round((await box(page)).width)).toBe(1600);
  await expect(overview(page)).toBeVisible();
  await page.keyboard.press("Meta+0");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await expect(overview(page)).toHaveCount(0);
  await page.keyboard.press("Meta+Equal");
  await expect(readout(page)).toHaveText("50%");
  await expect(announced(page)).toHaveText("Zoom 50%");
  await page.keyboard.press("Meta+Equal");
  await page.keyboard.press("Meta+Equal");
  await page.keyboard.press("Meta+Equal");
  await expect(readout(page)).toHaveText("150%");
  // After 100% the readout sits after the 100% segment.
  const order = await page
    .locator(".sq-focus-zoom .sq-focus-seg")
    .evaluateAll((els) => els.map((e) => e.textContent));
  expect(order).toEqual(["Fit", "100%", "150%"]);
  await page.keyboard.press("Meta+Minus");
  await expect(seg(page, "100%")).toHaveAttribute("aria-pressed", "true");
});

test("the readout opens the zoom menu, and its items act", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+Equal");
  await readout(page).click();
  const fit = page.getByRole("menuitem", { name: /^Fit/ });
  await expect(fit).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Fit⌘0",
    "100%⌘1",
    "Zoom In⌘+",
    "Zoom Out⌘−",
  ]);
  await fit.click();
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  // Focus did not fall to the body when the readout went away.
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Fit");
});

test("Escape returns to Fit first, then closes", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  await page.keyboard.press("Escape");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("the app's Cmd+1, Cmd+2 and Cmd+3 do not act behind the focused view", async ({ page }) => {
  await open(page);
  const library = page.locator(".sq-mode-link[aria-current='page']");
  await expect(library).toHaveText("Library");
  await page.keyboard.press("Meta+2");
  await page.keyboard.press("Meta+3");
  await page.keyboard.press("Meta+1");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(library).toHaveText("Library");
});

test("K from a zoomed item opens the one before at Fit; the arrows step only at Fit", async ({
  page,
}) => {
  await open(page);
  await expect(count(page)).toHaveText("5 of 5");
  await page.keyboard.press("Meta+1");
  const before = await box(page);
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("5 of 5");
  await expect.poll(async () => Math.round((await box(page)).x)).toBe(Math.round(before.x + 80));
  await page.keyboard.press("k");
  await expect(count(page)).toHaveText("4 of 5");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("3 of 5");
});

test("double-click toggles Fit and 100% at the point", async ({ page }) => {
  await open(page);
  const b = await box(page);
  const at = { x: b.x + b.width * 0.3, y: b.y + b.height * 0.4 };
  const before = await filePoint(page, at.x, at.y, 1600);
  await page.mouse.dblclick(at.x, at.y);
  await expect(seg(page, "100%")).toHaveAttribute("aria-pressed", "true");
  const after = await filePoint(page, at.x, at.y, 1600);
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  await page.mouse.dblclick(at.x, at.y);
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
});

for (const mod of ["meta", "ctrl"] as const) {
  test(`${mod === "meta" ? "Cmd-scroll" : "a Chromium pinch (Ctrl and wheel)"} zooms about the pointer`, async ({
    page,
  }) => {
    await open(page);
    const b = await box(page);
    // About the middle of its width: off centre, the limits of moving take over at once.
    const at = { x: b.x + b.width * 0.5, y: b.y + b.height * 0.25 };
    const before = await filePoint(page, at.x, at.y, 1600);
    for (let i = 0; i < 4; i++) await wheel(page, at.x, at.y, -40, mod);
    await expect.poll(async () => (await box(page)).width).toBeGreaterThan(b.width * 1.5);
    const after = await filePoint(page, at.x, at.y, 1600);
    // Within a few file pixels: the position is drawn on whole CSS pixels at every step.
    expect(Math.abs(after.x - before.x)).toBeLessThan(4);
    expect(Math.abs(after.y - before.y)).toBeLessThan(4);
    await expect(readout(page)).toBeVisible();
  });
}

test("a WebKit pinch (gesture events) zooms about its point", async ({ page }) => {
  await open(page);
  const b = await box(page);
  await page.evaluate(
    ({ x, y }) => {
      const root = document.querySelector(".sq-morph");
      const send = (type: string, scale: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(e, { scale, clientX: x, clientY: y });
        root?.dispatchEvent(e);
      };
      send("gesturestart", 1);
      send("gesturechange", 1.5);
      send("gesturechange", 2);
      send("gestureend", 2);
    },
    { x: b.x + b.width / 2, y: b.y + b.height / 2 },
  );
  // Twice as wide, to the pixel (the fit width is not a whole number of pixels).
  await expect.poll(async () => Math.abs((await box(page)).width - b.width * 2)).toBeLessThan(1);
});

test("a drag moves a zoomed picture, within the limits of moving", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  const b = await box(page);
  await page.mouse.move(400, 400);
  await page.mouse.down();
  await page.mouse.move(350, 380, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page)).x).toBe(b.x - 50);
  expect((await box(page)).y).toBe(b.y - 20);
  // As far as it goes: the edge stops the margin inside the stage, left of the Inspector.
  await page.mouse.move(400, 400);
  await page.mouse.down();
  await page.mouse.move(-2000, -3000, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box(page)).x + 1600)).toBe(STAGE_R - SIDE);
  expect(Math.round((await box(page)).y + 2000)).toBe(H - MARGIN);
  // Still open: a drag is not a click on the ground.
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("the overview's frame follows the picture, and dragging it moves the picture", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  const frame = page.locator(".sq-focus-overview-frame");
  const f0 = await frame.boundingBox();
  await page.keyboard.press("ArrowUp"); // the picture moves down: the frame moves up
  await expect.poll(async () => (await frame.boundingBox())?.y).toBeLessThan(f0?.y ?? 0);
  const f1 = await frame.boundingBox();
  const b1 = await box(page);
  if (!f1) throw new Error("no frame");
  await page.mouse.move(f1.x + f1.width / 2, f1.y + f1.height / 2);
  await page.mouse.down();
  await page.mouse.move(f1.x + f1.width / 2 + 6, f1.y + f1.height / 2 + 3, { steps: 3 });
  await page.mouse.up();
  // 6 and 3 overview px are 100 and 50 file px at 100% (the overview is 96 px for 1600).
  await expect.poll(async () => Math.round((await box(page)).x)).toBe(Math.round(b1.x - 100));
  expect(Math.round((await box(page)).y)).toBe(Math.round(b1.y - 50));
});

test("the controls recede two seconds after the pointer stops, and come back", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await pauseAhead(page);
  await page.mouse.move(300, 300);
  await page.clock.runFor(1900);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.clock.runFor(200);
  await expect(controls(page)).toHaveAttribute("data-idle");
  await page.mouse.move(320, 300);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.clock.runFor(2100);
  await expect(controls(page)).toHaveAttribute("data-idle");
  await page.keyboard.press("Meta+1");
  await expect(controls(page)).not.toHaveAttribute("data-idle");
});

test("the controls never recede while focus is in one or the pointer is over one", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  await pauseAhead(page);
  // A loaded machine can take the controls' two seconds to open the story, so they may have
  // receded before the clock paused: wake them on the paused clock, away from every control.
  await page.mouse.move(400, 500);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.getByRole("button", { name: "Zoom In" }).focus();
  await page.clock.runFor(6000);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.locator(".sq-morph").focus();
  const fit = await seg(page, "Fit").boundingBox();
  if (!fit) throw new Error("no Fit");
  await page.mouse.move(fit.x + 4, fit.y + 4);
  await page.clock.runFor(6000);
  await expect(controls(page)).not.toHaveAttribute("data-idle");
  await page.mouse.move(400, 500);
  await page.clock.runFor(2100);
  await expect(controls(page)).toHaveAttribute("data-idle");
});

test("an edge arrow shows near the stage's left edge and steps back", async ({ page }) => {
  await open(page);
  const arrow = page.locator(".sq-focus-edge[data-side='previous']");
  await page.mouse.move(400, 400);
  await expect(arrow).not.toHaveAttribute("data-shown");
  await page.mouse.move(40, 400);
  await expect(arrow).toHaveAttribute("data-shown");
  await expect(page.locator(".sq-focus-edge[data-side='next']")).toHaveCount(0);
  await arrow.click();
  await expect(count(page)).toHaveText("4 of 5");
});

test("a tall page opens at Fit width from its top; Page Down moves it; Fit shows it whole", async ({
  page,
}) => {
  await openStory(page, "app-focused-view--tall");
  await expect(readout(page)).toHaveText("Fit Width");
  const b = await box(page);
  expect(Math.round(b.y)).toBe(MARGIN_TOP);
  expect(Math.round(b.width)).toBe(STAGE_R - 2 * SIDE);
  await expect(overview(page)).toBeVisible();
  await page.locator(".sq-morph").focus();
  await page.keyboard.press("PageDown");
  await expect
    .poll(async () => Math.round((await box(page)).y))
    .toBe(MARGIN_TOP - (H - MARGIN_TOP - MARGIN));
  await page.keyboard.press("Meta+0");
  await expect.poll(async () => Math.round((await box(page)).height)).toBe(H - MARGIN_TOP - MARGIN);
});

test("a 32 px icon opens at 800%, sharp, and Escape goes to Fit before closing", async ({
  page,
}) => {
  await openStory(page, "app-focused-view--tiny");
  await expect(readout(page)).toHaveText("800%");
  expect(Math.round((await box(page)).width)).toBe(256);
  await expect(img(page)).toHaveCSS("image-rendering", "pixelated");
  await page.locator(".sq-morph").focus();
  await page.keyboard.press("Escape");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  expect(Math.round((await box(page)).width)).toBe(32);
});

// Review (lane CA): next and previous, focus when a control goes, a double click, odd sizes.

const titleField = (p: Page) =>
  p.getByRole("complementary", { name: "Inspector" }).getByLabel("Title");
const focusedText = (p: Page) =>
  p.evaluate(() =>
    document.activeElement === document.body
      ? "(body)"
      : (document.activeElement?.textContent ?? ""),
  );

test("next and previous keep the Inspector open, on the new item", async ({ page }) => {
  await open(page);
  await expect(titleField(page)).toHaveValue("Harbor poster");
  await page.keyboard.press("k");
  await expect(count(page)).toHaveText("4 of 5");
  await expect(titleField(page)).toBeVisible();
  await expect(titleField(page)).not.toHaveValue("Harbor poster");
  await page.locator(".sq-focus-counter").getByRole("button", { name: "Next" }).click();
  await expect(count(page)).toHaveText("5 of 5");
  await expect(titleField(page)).toHaveValue("Harbor poster");
});

test("focus moves on, not to the page, when the readout goes", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+Equal");
  await page.keyboard.press("Meta+Equal");
  await expect(readout(page)).toHaveText("67%");
  await readout(page).focus();
  await page.keyboard.press("Meta+Equal");
  await expect(seg(page, "100%")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => focusedText(page)).toBe("100%");
  await page.keyboard.press("Meta+Equal");
  await expect(readout(page)).toHaveText("150%");
  await readout(page).focus();
  await page.keyboard.press("Meta+0");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => focusedText(page)).toBe("Fit");
});

test("an edge arrow that goes away at the first item hands focus to the counter", async ({
  page,
}) => {
  await open(page);
  for (const n of [4, 3, 2]) {
    await page.keyboard.press("k");
    await expect(count(page)).toHaveText(`${n} of 5`);
  }
  await page.mouse.move(40, 400);
  const arrow = page.locator(".sq-focus-edge[data-side='previous']");
  await expect(arrow).toHaveAttribute("data-shown");
  await arrow.focus();
  await arrow.click();
  await expect(count(page)).toHaveText("1 of 5");
  await expect(arrow).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "(none)"))
    .toBe("Previous");
});

test("a double click on Fit acts once: the view stays at Fit and open", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  await seg(page, "Fit").dblclick();
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("an item with no stated size fills the stage at Fit rather than opening as a dot", async ({
  page,
}) => {
  await openStory(page, "app-focused-view--unsized");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => Math.round((await box(page)).height)).toBe(H - MARGIN_TOP - MARGIN);
  await page.keyboard.press("Meta+1");
  await expect(seg(page, "100%")).toHaveAttribute("aria-pressed", "true");
  await expect(overview(page)).toBeVisible();
});

test("a resized window keeps the zoomed picture and its overview in step", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Meta+1");
  await page.setViewportSize({ width: 1000, height: 700 });
  // At 100% the poster is 1600 wide; centered on an x-axis it cannot fit, it is held within its
  // limits of moving for the new stage: its right edge no further left than its margin inside it.
  await expect
    .poll(async () => {
      const b = await box(page);
      return b.x + b.width >= 1000 - LABEL - SIDE - 1 && b.x <= SIDE + 1;
    })
    .toBe(true);
  await page.keyboard.press("Meta+0");
  await expect
    .poll(async () => Math.round((await box(page)).height))
    .toBe(700 - MARGIN_TOP - MARGIN);
});

/** The counter capsule's box, in the window's pixels. */
const counterBox = (page: Page) =>
  page.locator(".sq-focus-counter").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, center: r.top + r.height / 2 };
  });

test("in the Mac app the counter starts after the window buttons, and they sit on its line while it is open", async ({
  page,
}) => {
  await open(page, "focused-with-window-controls");
  await expect(page.locator(".sq-shell")).toHaveAttribute("data-window-controls", "");
  const c = await counterBox(page);
  // Where the hidden rail's toggle starts: the first control after the buttons.
  const toggle = await page.locator(".sq-shell").evaluate((el) => {
    const there = el.appendChild(document.createElement("i"));
    there.style.cssText = "position: absolute; left: var(--sq-window-controls-end)";
    const { left } = getComputedStyle(there);
    there.remove();
    return left;
  });
  expect(toggle).toBe("92px");
  expect(c.left).toBe(92);
  const asked = () => page.evaluate(() => window.__windowButtons ?? []);
  expect((await asked()).at(-1)).toBe(c.center);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  // Back to what was asked before it opened: the system's place, with the rail shown.
  await expect.poll(async () => (await asked()).at(-1)).toBeNull();
});

test("without the window's own buttons the counter stands on the picture's margin", async ({
  page,
}) => {
  await open(page, "at-fit");
  expect((await counterBox(page)).left).toBe(SIDE);
});

const layer = (p: Page) => p.locator(".sq-morph[data-open]");
// The story opens the last of five: Previous is the one that moves.
const previous = (p: Page) =>
  p.getByRole("group", { name: "Items" }).getByRole("button", { name: "Previous" });

test("Space presses the button reached by keyboard, and closes the view from anywhere else", async ({
  page,
  browserName,
}) => {
  await open(page);
  const start = await count(page).textContent();
  for (let i = 0; i < 12; i++) {
    if (await previous(page).evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press(tabKey(browserName));
  }
  await expect(previous(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(count(page)).not.toHaveText(start ?? "");
  const second = await count(page).textContent();
  await expect(layer(page)).toBeAttached();
  // The focus stays on it, so the next Space moves on again.
  await page.keyboard.press("Space");
  await expect(count(page)).not.toHaveText(second ?? "");
  await expect(layer(page)).toBeAttached();
  // Off the button, Space is the view's own again.
  await previous(page).evaluate((el: HTMLElement) => el.blur());
  await page.keyboard.press("Space");
  await expect(layer(page)).toHaveCount(0);
});

test("Space closes the view after a click on one of its buttons, or in a menu that gives focus back", async ({
  page,
}) => {
  await open(page);
  const start = await count(page).textContent();
  await previous(page).click();
  await expect(count(page)).not.toHaveText(start ?? "");
  await page.keyboard.press("Space");
  await expect(layer(page)).toHaveCount(0);

  await open(page);
  await page.keyboard.press("Meta+Equal");
  await readout(page).click();
  await page.getByRole("menuitem", { name: /^Zoom In/ }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  // The menu hands the focus back to the button that opened it.
  await expect(readout(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(layer(page)).toHaveCount(0);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("a picture too large for 100% stops before it, and says so with a way to see it", async ({
  page,
}) => {
  await openStory(page, "app-focused-view--too-large-for-full");
  const why = page.getByText("This picture is too large to show at 100% here.");
  await expect(why).toBeVisible();
  // Escape leaves the words, not the picture.
  await page.keyboard.press("Escape");
  await expect(why).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await page.keyboard.press("Meta+0");
  await expect(seg(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  const fitted = await box(page);
  // Half the size of 14,000 by 10,000 on the screen's own pixels is as close as it comes, by the keys and
  // by a double-click.
  const end = 50 / (await page.evaluate(() => window.devicePixelRatio));
  const closer = page.getByRole("button", { name: "Zoom In" });
  for (let i = 0; i < 4; i++) await page.keyboard.press("Meta+=");
  await expect(closer).toHaveAttribute("aria-disabled", "true");
  await expect(readout(page)).toHaveText(`${end}%`);
  expect((await box(page)).width).toBeCloseTo(140 * end, 0);
  await page.keyboard.press("Meta+0");
  await expect.poll(() => box(page)).toEqual(fitted);
  await page.mouse.dblclick(fitted.x + fitted.width / 2, fitted.y + fitted.height / 2);
  await expect(readout(page)).toHaveText(`${end}%`);
  await page.keyboard.press("Meta+1");
  await expect(why).toBeVisible();
  await page.getByRole("button", { name: "Open in Preview" }).click();
  await expect(why).toBeHidden();
  await expect(page.locator("body")).toHaveAttribute("data-opened-elsewhere", "");
  // Its segment says it to a hand as well.
  await seg(page, "100%").click();
  await expect(why).toBeVisible();
});
