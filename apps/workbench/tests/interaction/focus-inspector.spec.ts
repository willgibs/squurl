import { expect, type Page, test } from "@playwright/test";
import { atRest, openStory, remountStory } from "../helpers/story.ts";

// The Inspector shown and hidden in the focused view, in WebKit and Chromium: there on its own from
// 832, hidden under it; Command-I and its button at every width; what is remembered; Close always
// there; the picture's room and its glide; the glass; stepping, a video, and the smallest window.

const H = 800;
/** The label's column and its inset; the room it takes from the picture. */
const LABEL = 264;
const INSET = 24;
const ROOM = 304;

const img = (p: Page) => p.locator(".sq-morph-image");
const inspector = (p: Page) => p.locator(".sq-shell-inspector");
const button = (p: Page) => p.locator(".sq-focus-corner [aria-controls]");
const close = (p: Page) =>
  p.locator(".sq-focus-corner").getByRole("button", { name: "Close", exact: true });
const caption = (p: Page) => p.locator(".sq-focus-caption");
const title = (p: Page) => p.locator(".sq-shell-inspector-title");
const count = (p: Page) => p.locator(".sq-focus-count");
const glass = (p: Page) => p.locator(".sq-inspector-glass");

async function box(p: Page, l = img(p)) {
  const b = await l.boundingBox();
  if (!b) throw new Error("no box");
  return b;
}
/** The picture's middle, across. */
const middle = async (p: Page) => {
  const b = await box(p);
  return b.x + b.width / 2;
};
/** Waits until the picture stands in the middle of `width`, its glide over. */
const centeredIn = (p: Page, width: number) =>
  expect.poll(async () => Math.abs((await middle(p)) - width / 2)).toBeLessThanOrEqual(1);

/** Closes the view, and waits for the grid to have the keys again. */
async function shut(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator(".sq-grid [role='option']:focus")).toHaveCount(1);
}

async function open(page: Page, width: number, story = "app-focused-view--playground") {
  await page.setViewportSize({ width, height: H });
  await openStory(page, story);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
}

for (const width of [1680, 1280, 832]) {
  test(`at ${width} the label stands beside the picture on the bare ground`, async ({ page }) => {
    await open(page, width);
    await expect(inspector(page)).toBeVisible();
    await expect(glass(page)).toBeHidden();
    await expect(caption(page)).toHaveCount(0);
    await expect(button(page)).toHaveAccessibleName("Hide Inspector");
    await expect(button(page)).toHaveAttribute("aria-expanded", "true");
    await centeredIn(page, width - ROOM);
    // Its text is a column of its own, clear of the picture.
    const t = await box(page, page.locator(".sq-inspector-offers"));
    expect([t.x, t.width]).toEqual([width - INSET - LABEL, LABEL]);
    expect((await box(page)).x + (await box(page)).width).toBeLessThanOrEqual(t.x - 40);
  });
}

for (const width of [831, 720]) {
  test(`at ${width} the label is hidden, and the picture takes the view with its name under it`, async ({
    page,
  }) => {
    await open(page, width);
    await expect(inspector(page)).toBeHidden();
    await expect(button(page)).toHaveAccessibleName("Show Inspector");
    await expect(button(page)).toHaveAttribute("aria-expanded", "false");
    const id = await inspector(page).getAttribute("id");
    expect(id).toBeTruthy();
    await expect(button(page)).toHaveAttribute("aria-controls", id ?? "");
    await centeredIn(page, width);
    await expect(caption(page)).toHaveText("Harbor poster");
    const c = await box(page, caption(page));
    const b = await box(page);
    expect(Math.round(c.y - (b.y + b.height))).toBe(14);
    expect(c.y + c.height).toBeLessThanOrEqual(H);
    // The zoom capsule stands before the corner's, clear of it and of the counter.
    const zoom = await box(page, page.locator(".sq-focus-zoom"));
    const corner = await box(page, page.locator(".sq-focus-corner"));
    expect(Math.round(corner.x + corner.width)).toBe(width - INSET);
    expect(Math.round(corner.x - (zoom.x + zoom.width))).toBe(12);
    const counter = await box(page, page.locator(".sq-focus-counter"));
    expect(counter.x + counter.width).toBeLessThan(zoom.x);
  });
}

for (const width of [1280, 720]) {
  test(`at ${width} Close is there with the Inspector shown and hidden, and never recedes`, async ({
    page,
  }) => {
    await page.clock.install();
    await open(page, width);
    for (const turn of [0, 1]) {
      await expect(close(page)).toBeVisible();
      const b = await box(page, close(page));
      expect(Math.round(b.x + b.width)).toBe(width - INSET - 4);
      if (turn === 0) await page.keyboard.press("Meta+i");
    }
    await page.clock.runFor(5000);
    await expect(page.locator(".sq-focus-controls")).toHaveAttribute("data-idle");
    await expect(page.locator(".sq-focus-counter")).toHaveCSS("opacity", "0");
    await expect(page.locator(".sq-focus-corner")).toHaveCSS("opacity", "1");
    await close(page).click();
    await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  });

  test(`at ${width} Command-I and the button turn the Inspector, and the picture takes its room`, async ({
    page,
  }) => {
    await open(page, width);
    const shown = async (on: boolean) => {
      await expect(button(page)).toHaveAttribute("aria-expanded", String(on));
      if (on) await expect(inspector(page)).toBeVisible();
      else await expect(inspector(page)).toBeHidden();
      await expect(caption(page)).toHaveCount(on ? 0 : 1);
      await centeredIn(page, on ? width - ROOM : width);
    };
    const first = width >= 832;
    await shown(first);
    await page.keyboard.press("Meta+i");
    await shown(!first);
    await button(page).click();
    await shown(first);
    // A double click and a held Return are each one press.
    await button(page).dblclick();
    await shown(!first);
    await button(page).focus();
    for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await shown(first);
  });
}

test("the choice is remembered: across steps, closing, another width and a restart", async ({
  page,
}) => {
  await open(page, 1280);
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeHidden();
  await page.keyboard.press("k");
  await expect(inspector(page)).toBeHidden();
  await shut(page);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(inspector(page)).toBeHidden();
  // The picture flew straight to the room it has.
  await centeredIn(page, 1280);
  await page.setViewportSize({ width: 720, height: H });
  await expect(inspector(page)).toBeHidden();
  await page.setViewportSize({ width: 1280, height: H });
  await expect(inspector(page)).toBeHidden();
  // Shown again in a wide window it is as if never asked: a narrow one still hides it.
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await page.setViewportSize({ width: 720, height: H });
  await expect(inspector(page)).toBeHidden();
  // Asked for there, it stays, there and in a wide one.
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: H });
  await expect(inspector(page)).toBeVisible();
  await page.setViewportSize({ width: 720, height: H });
  await expect(inspector(page)).toBeVisible();
  // Until the view closes: the next picture has the narrow window's width again.
  await shut(page);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(inspector(page)).toBeHidden();
  await centeredIn(page, 720);
});

test("a hidden Inspector stays hidden after the app starts again", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: H });
  await openStory(page, "app-inspector--edit");
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeHidden();
  expect(
    await page.evaluate(() => window.__inspectorMock?.preferences?.initial["focus.inspector"]),
  ).toBe('"hidden"');
  await remountStory(page, page.locator(".sq-grid").first(), () => window.__remountShell?.());
  const card = page.locator(".sq-grid [role='option']").first();
  await expect(card).toHaveAccessibleName("Harbor Festival poster");
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(inspector(page)).toBeHidden();
});

test("Rename… shows a hidden Inspector for its title, without changing the choice", async ({
  page,
}) => {
  await open(page, 1280);
  await page.keyboard.press("Meta+i");
  await shut(page);
  const rename = async () => {
    await page.locator(".sq-grid [role='option']:focus").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename…" }).click();
  };
  await rename();
  await expect(title(page)).toBeFocused();
  await expect(inspector(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await shut(page);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(inspector(page)).toBeHidden();
});

test("Escape closes the view at once, in a narrow window with the Inspector shown too", async ({
  page,
}) => {
  await open(page, 720);
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Command-I from the title field hides the Inspector, saves the title and hands focus on", async ({
  page,
}) => {
  await open(page, 1280);
  await title(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("A poster renamed by hand");
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await expect(caption(page)).toHaveText("A poster renamed by hand");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(
    page.locator(".sq-grid [role='option'][aria-label*='A poster renamed by hand']"),
  ).toHaveCount(1);
});

test("hidden, nothing in the Inspector is reached by Tab or read", async ({ page }) => {
  await open(page, 1280);
  await page.keyboard.press("Meta+i");
  await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveCount(0);
  await button(page).focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => !!document.activeElement?.closest(".sq-shell-inspector")),
    ).toBe(false);
  }
});

test("J and the arrows step between items with the Inspector as it was", async ({ page }) => {
  await open(page, 720);
  await page.keyboard.press("Meta+i");
  const at = await count(page).textContent();
  await page.keyboard.press("k");
  await expect(count(page)).not.toHaveText(at ?? "");
  await expect(inspector(page)).toBeVisible();
  await page.keyboard.press("j");
  await expect(count(page)).toHaveText(at ?? "");
  await page.keyboard.press("Meta+i");
  await page.keyboard.press("ArrowLeft");
  await expect(inspector(page)).toBeHidden();
  await expect(caption(page)).not.toHaveText("Harbor poster");
});

test("glass comes only while a zoomed picture passes under the label, whose text stays put", async ({
  page,
}) => {
  await open(page, 1280);
  const at = await box(page, title(page));
  await expect(glass(page)).toBeHidden();
  await page.keyboard.press("Meta+1");
  await expect(glass(page)).toBeVisible();
  await expect(glass(page)).toHaveAttribute("data-material", "overlay");
  expect(await box(page, title(page))).toEqual(at);
  // Around the text, under the controls.
  const g = await box(page, glass(page));
  const corner = await box(page, page.locator(".sq-focus-corner"));
  expect(g.y).toBeGreaterThan(corner.y + corner.height);
  expect([at.x - g.x > 0, g.x + g.width]).toEqual([true, 1280 - 8]);
  // Moved as far left as it goes, the picture's edge is clear of the label: the glass goes.
  await page.locator(".sq-morph").focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
  await expect(glass(page)).toBeHidden();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await expect(glass(page)).toBeVisible();
  await page.keyboard.press("Meta+0");
  await expect(glass(page)).toBeHidden();
});

for (const motion of ["allowed", "reduce"] as const) {
  test(`the picture glides to its new room, and at once under Reduce Motion (motion ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion === "reduce" ? "reduce" : "no-preference" });
    await open(page, 1280);
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))),
    );
    // In the press's own frame: what runs on the picture and on the capsule that stands with it.
    const moves = await page.evaluate(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "i", metaKey: true, bubbles: true, cancelable: true }),
      );
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const running = (s: string) =>
        (document.querySelector(s)?.getAnimations() ?? []).filter(
          (a) =>
            a.playState === "running" &&
            !(a instanceof CSSAnimation) &&
            !(a instanceof CSSTransition),
        ).length;
      return [running(".sq-morph-image"), running(".sq-focus-zoom")];
    });
    expect(moves).toEqual(motion === "allowed" ? [1, 1] : [0, 0]);
    await centeredIn(page, 1280);
  });

  test(`the label sets itself line by line as the view opens (motion ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion === "reduce" ? "reduce" : "no-preference" });
    await open(page, 1280);
    await shut(page);
    await page.evaluate(() => {
      const w = window as unknown as { __lines?: { delay: number; from: string }[] };
      w.__lines = [];
      document.addEventListener(
        "animationstart",
        (e) => {
          const el = e.target as HTMLElement;
          if (e.animationName !== "sq-label-line" || !el.matches(".sq-shell-inspector-body > *"))
            return;
          const a = el.getAnimations().find((x) => (x as CSSAnimation).animationName);
          if (!a) return;
          a.pause();
          a.currentTime = Number(a.effect?.getTiming().delay ?? 0);
          w.__lines?.push({
            delay: Number(a.effect?.getTiming().delay ?? 0),
            from: getComputedStyle(el).transform,
          });
        },
        { capture: true },
      );
    });
    await page.keyboard.press("Enter");
    const lines = await (
      await page.waitForFunction(() => {
        const l = (window as unknown as { __lines?: { delay: number; from: string }[] }).__lines;
        return l && l.length >= 3 ? l : null;
      })
    ).jsonValue();
    const delays = lines?.map((l) => l.delay) ?? [];
    expect([...delays].sort((a, b) => a - b)).toEqual(delays);
    // Each rises into its place; under Reduce Motion it only appears there.
    for (const l of lines ?? [])
      expect(l.from === "none" || l.from === "matrix(1, 0, 0, 1, 0, 0)").toBe(motion === "reduce");
  });
}

test("a video keeps its capsule inside it, with the Inspector shown at 720", async ({ page }) => {
  await open(page, 720, "app-focused-view-video--playground");
  await expect(page.locator(".sq-focus-media[data-shown]")).toBeAttached();
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  await centeredIn(page, 720 - ROOM);
  const video = page.locator(".sq-focus-media");
  const capsule = page.locator(".sq-focus-video");
  // The video stands where its poster does, its controls inside it.
  await expect.poll(async () => (await box(page, video)).x).toBe((await box(page)).x);
  // They glide on their own: on a busy machine the capsule can still be on its way.
  await atRest(capsule);
  const v = await box(page, video);
  const c = await box(page, capsule);
  expect(c.x).toBeGreaterThanOrEqual(v.x + 12);
  expect(Math.round(c.x + c.width)).toBeLessThanOrEqual(Math.round(v.x + v.width) - 12);
  expect(c.width).toBeGreaterThanOrEqual(280);
});

test("the panel of a video that cannot be played stands clear of the Inspector", async ({
  page,
}) => {
  await open(page, 720, "app-focused-view-video--cannot-play-playground");
  const panel = page.locator(".sq-focus-failed");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Meta+i");
  await expect(inspector(page)).toBeVisible();
  // Once it has glided there with the rest of the stage.
  await expect
    .poll(async () => {
      const p = await box(page, panel);
      return Math.round(p.x + p.width);
    })
    .toBeLessThanOrEqual(720 - ROOM);
  expect((await box(page, panel)).x).toBeGreaterThanOrEqual(12);
});

test("hostile words and twelve tags in the smallest window scroll in the label alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await openStory(page, "app-focused-view--narrow-shown-long");
  await expect(inspector(page)).toBeVisible();
  const places = async () => ({
    corner: await box(page, page.locator(".sq-focus-corner")),
    counter: await box(page, page.locator(".sq-focus-counter")),
  });
  const before = await places();
  const hostile = `\u0007bell\u202Eright to left\u2067isolate\u061Cmark\u200B\u2060\uFEFFinvisible раураl ${"W".repeat(1000)}`;
  await title(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(hostile);
  const body = page.locator(".sq-shell-inspector-body");
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await places()).toEqual(before);
  await page.keyboard.press("Escape");
  // Scrolled to its end, the pictures like it and the facts are reached.
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.locator(".sq-shell-similar")).toBeInViewport();
  await expect(page.locator(".sq-shell-details")).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]),
  ).toEqual([720, 500]);
});
