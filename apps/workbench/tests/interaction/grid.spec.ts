// The grid's interaction tests, in WebKit and Chromium, against the grid mounted as the demo
// mounts it (src/grid/GridDemo.stories.tsx: the demo's source and hooks). Positions come
// from the grid's model through window.__grid, never from guessing the DOM. Moved from
// packages/app/demo/e2e; the cases a gated test already covers were left out.
import { expect, type Page, test } from "@playwright/test";
import type {} from "../../../../packages/app/demo/api.ts";
import { POOL, renderArt } from "../../../../packages/app/sample/art.ts";
import { encodePng } from "../../../../packages/app/sample/images.ts";
import { openStory } from "../helpers/story.ts";

// The demo's own window size.
test.use({ viewport: { width: 1280, height: 800 } });

// The demo's thumbnails at /img/<k>.png, drawn as the demo's own server draws them
// (packages/app/sample/images.ts); the Storybook server does not serve them. Each of the POOL
// pictures is drawn once per worker: they are drawn on the event loop that drives the browser,
// and drawing one per request (about 150 in the arrow key test) held every key press that
// mounted a row for as long, so that test outran its 30 s at a load near 150.
const IMG = /\/img\/(\d+)\.png/;
const thumbs = new Map<number, Buffer>();
const thumb = (k: number) => {
  let png = thumbs.get(k);
  if (!png) {
    const { w, h, rgb } = renderArt(k);
    png = encodePng(w, h, rgb);
    thumbs.set(k, png);
  }
  return png;
};
test.beforeEach(async ({ page }) => {
  await page.route(IMG, (route) => {
    const k = Number(IMG.exec(route.request().url())?.[1] ?? -1);
    if (!(k >= 0 && k < POOL)) return route.fallback();
    return route.fulfill({ contentType: "image/png", body: thumb(k) });
  });
});

const N = 50_000;

/** The demo's story: `default`, `capped` (cols=2, maxh=2000000), `reduced-prop` (reduced=1). */
async function load(page: Page, story = "default"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await openStory(page, `app-grid-demo--${story}`);
  await page.waitForFunction(() => window.__grid?.ctl !== undefined);
  await page.evaluate(() => window.__grid.ready());
  return errors;
}

/** Indices of cards fully on screen, in reading order, with their viewport rects. */
async function onScreen(page: Page) {
  return page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    const out: { idx: number; x: number; y: number; w: number; h: number }[] = [];
    for (const idx of c.visible) {
      const r = c.viewportRect(idx);
      if (!r) continue;
      if (r.y >= c.box.top && r.y + r.h <= c.box.top + c.viewportH) out.push({ idx, ...r });
    }
    return out.sort((a, b) => a.y - b.y || a.x - b.x);
  });
}

const center = (r: { x: number; y: number; w: number; h: number }) => ({
  x: r.x + r.w / 2,
  y: r.y + r.h / 2,
});

const selected = (page: Page) =>
  page.evaluate(() => {
    const c = window.__grid.ctl;
    return c ? c.selection.size(c.layout.count) : -1;
  });

/**
 * Scrolls the grid and waits until its controller has handled that scroll and placed the card
 * at the top of the new window: a scroll event lands a frame later, later still on a loaded
 * machine, so a test that reads at once reads the old window.
 */
async function scrollGrid(page: Page, top: number): Promise<void> {
  await page.evaluate((t) => {
    const el = document.querySelector<HTMLElement>(".sq-grid");
    if (el) el.scrollTop = t;
  }, top);
  await page.waitForFunction(() => {
    const el = document.querySelector<HTMLElement>(".sq-grid");
    const c = window.__grid.ctl;
    return !!el && !!c && c.scrollTop === el.scrollTop && !!c.elementAt(c.firstOnScreen());
  });
}

test("lays out 50,000 items and mounts only a window of them", async ({ page }) => {
  const errors = await load(page);
  const info = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".sq-grid");
    const c = window.__grid.ctl;
    if (!el || !c) throw new Error("missing");
    return {
      count: c.layout.count,
      cards: el.querySelectorAll('[role="option"]').length,
      scrollHeight: el.scrollHeight,
      spacer: c.mapping.spacer,
      role: el.getAttribute("role"),
      multi: el.getAttribute("aria-multiselectable"),
      rows: el.querySelectorAll('[role="row"]').length,
      tabStops: el.querySelectorAll('[role="option"][tabindex="0"]').length,
    };
  });
  expect(info.count).toBe(N);
  expect(info.cards).toBeGreaterThan(5);
  expect(info.cards).toBeLessThan(200);
  expect(info.scrollHeight).toBe(info.spacer);
  expect(info.role).toBe("listbox");
  expect(info.multi).toBe("true");
  expect(info.rows).toBe(0);
  expect(info.tabStops).toBe(1);
  await expect(page.locator(".sq-grid-card img[data-loaded]").first()).toBeAttached();
  expect(errors).toEqual([]);
});

test("a drag from empty space lassos and autoscrolls; a drag from a card drags the item", async ({
  page,
}) => {
  await load(page);
  const box = await page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    return { left: c.box.left, top: c.box.top, w: c.viewportW, h: c.viewportH };
  });
  // The top padding strip is empty space.
  await page.mouse.move(box.left + 40, box.top + 6);
  await page.mouse.down();
  await page.mouse.move(box.left + 500, box.top + 300, { steps: 5 });
  const lassoed = await selected(page);
  expect(lassoed).toBeGreaterThan(2);
  await expect(page.locator(".sq-grid-lasso")).toBeVisible();
  // Hold at the bottom edge: the grid autoscrolls and the lasso keeps growing.
  await page.mouse.move(box.left + 500, box.top + box.h - 2, { steps: 3 });
  // Autoscroll runs per frame, so how far it gets in a given time depends on the machine: wait
  // for the distance and the grown lasso, not for a length of time. Watched inside the page:
  // while the pointer holds the edge every frame scrolls and selects, and on a loaded machine
  // that leaves little room for round trips from the test.
  await page.waitForFunction((n) => {
    const c = window.__grid.ctl;
    return !!c && c.scrollTop > 200 && c.selection.size(c.layout.count) > n;
  }, lassoed);
  await page.mouse.up();
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);
  expect(await page.evaluate(() => window.__grid.drags())).toBe(0);

  // A drag starting on a selected card drags the whole selection, leaving it intact.
  const lassoSelection = await selected(page);
  const selIdx = await page.evaluate(() => {
    const c = window.__grid.ctl;
    return c ? c.visible.filter((i) => c.selection.has(c.rows.idAt(i))) : [];
  });
  const inSel = (await onScreen(page)).find((c) => selIdx.includes(c.idx));
  if (!inSel) throw new Error("no card");
  await page.mouse.move(center(inSel).x, center(inSel).y);
  await page.mouse.down();
  await page.mouse.move(center(inSel).x + 60, center(inSel).y + 40, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__grid.drags())).toBe(1);
  expect(await selected(page)).toBe(lassoSelection);

  // After clearing, a drag from a card drags just that card and selects nothing.
  await page.keyboard.press("Escape");
  const card = (await onScreen(page))[1];
  if (!card) throw new Error("no card");
  const p = center(card);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 40, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__grid.drags())).toBe(2);
  expect(await selected(page)).toBe(0);
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);
});

test("arrow keys move a roving focus spatially and keep it mounted", async ({ page }) => {
  await load(page);
  const card = (await onScreen(page))[0];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);

  for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"] as const) {
    await page.keyboard.press(key);
    const state = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return {
        focusIdx: window.__grid.ctl?.focusIdx,
        active: a?.dataset.idx === undefined ? -1 : Number(a.dataset.idx),
        tabindex: a?.getAttribute("tabindex"),
        selected: a?.getAttribute("aria-selected"),
      };
    });
    expect(state.active).toBe(state.focusIdx);
    expect(state.tabindex).toBe("0");
    expect(state.selected).toBe("true");
  }

  // Ten rows down: the grid follows focus, and focus stays on a mounted card once the window has
  // moved past every card it first held (the last of them leaves at the eighth press). Each press
  // is a round trip to a renderer that a loaded machine starves, so the walk is no longer than
  // that proof needs.
  const first = await page.evaluate(() => [...(window.__grid.ctl?.visible ?? [])]);
  for (let k = 0; k < 10; k++) await page.keyboard.press("ArrowDown");
  const deep = await page.evaluate((first) => {
    const c = window.__grid.ctl;
    const a = document.activeElement as HTMLElement | null;
    if (!c) throw new Error("no controller");
    const r = c.viewportRect(c.focusIdx);
    return {
      active: Number(a?.dataset.idx ?? -1),
      focusIdx: c.focusIdx,
      inView: !!r && r.y >= c.box.top - 1 && r.y + r.h <= c.box.top + c.viewportH + 1,
      scrollTop: c.scrollTop,
      stillMounted: first.filter((i) => c.visible.includes(i)),
    };
  }, first);
  expect(deep.stillMounted).toEqual([]);
  expect(deep.active).toBe(deep.focusIdx);
  expect(deep.inView).toBe(true);
  expect(deep.scrollTop).toBeGreaterThan(1000);

  await page.keyboard.press("End");
  const end = await page.evaluate(() => {
    const c = window.__grid.ctl;
    const a = document.activeElement as HTMLElement | null;
    return { idx: Number(a?.dataset.idx ?? -1), last: (c?.layout.count ?? 0) - 1 };
  });
  expect(end.idx).toBe(end.last);
});

test("column changes keep the first card in view in place and the focus ring rides its card", async ({
  page,
}) => {
  await load(page);
  await scrollGrid(page, 40_000);
  const card = (await onScreen(page))[4];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  await page.keyboard.press("ArrowDown"); // keyboard focus, so :focus-visible draws the ring
  const focused = await page.evaluate(() => window.__grid.ctl?.focusIdx ?? -1);

  for (const cols of [2, 8, 3]) {
    // The card first in view (the lowest index on screen) keeps its place.
    const anchor = await page.evaluate(() => {
      const c = window.__grid.ctl;
      if (!c) throw new Error("no controller");
      let idx = -1;
      for (const i of c.visible) {
        const r = c.viewportRect(i);
        if (!r || r.y + r.h <= c.box.top || r.y >= c.box.top + c.viewportH) continue;
        if (idx < 0 || i < idx) idx = i;
      }
      return { idx, y: c.viewportRect(idx)?.y ?? 0 };
    });
    // Mid-flight: the focused card itself is animating, so its ring is too.
    // Sampled in the same task as the commit, so a slow round trip cannot miss the flight.
    const mid = await page.evaluate(async (n) => {
      const isSeen = (atRest: boolean) => {
        const c = window.__grid.ctl;
        const r = c?.viewportRect(c.focusIdx, atRest);
        return !!c && !!r && r.y + r.h > c.box.top && r.y < c.box.top + c.viewportH;
      };
      const was = isSeen(false);
      window.__grid.setColumns(n);
      while (window.__grid.ctl?.layout.cols !== n) await new Promise((r) => setTimeout(r, 0));
      const a = document.activeElement as HTMLElement | null;
      const c = window.__grid.ctl;
      return {
        seen: was || isSeen(true),
        animating: a?.getAnimations().length ?? 0,
        focusVisible: a?.matches(":focus-visible") ?? false,
        flights: c?.animating,
      };
    }, cols);
    expect(mid.focusVisible).toBe(true);
    // The flight lands when its animation finishes, which a loaded machine can take seconds to
    // reach: wait for it inside the page, as openStory waits for a render.
    await page.waitForFunction(() => window.__grid.ctl?.animating === false);
    const after = await page.evaluate((at) => {
      const c = window.__grid.ctl;
      if (!c) throw new Error("no controller");
      const a = document.activeElement as HTMLElement | null;
      return {
        idx: c.focusIdx,
        y: c.viewportRect(at)?.y ?? 0,
        cols: c.layout.cols,
        active: Number(a?.dataset.idx ?? -1),
        flights: c.animating,
      };
    }, anchor.idx);
    expect(after.cols).toBe(cols);
    expect(after.idx).toBe(focused);
    expect(after.active).toBe(focused);
    expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(2);
    expect(after.flights).toBe(false);
    // The focused card changes width and place, so it (and its ring) was in flight, where it is seen.
    if (cols === 2) expect(mid.seen).toBe(true);
    expect(mid.animating > 0).toBe(mid.seen);
    expect(mid.flights).toBe(true);
  }
});

test("a library taller than the browser's element cap still scrolls to its end", async ({
  page,
}) => {
  // Cap the spacer at 2 M px so 50k items at 2 columns (about 20 M px) run in scaled mode.
  await load(page, "capped");
  const m = await page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    return { spacer: c.mapping.spacer, ratio: c.mapping.ratio, doc: c.docHeight() };
  });
  expect(m.spacer).toBe(2_000_000);
  expect(m.ratio).toBeGreaterThan(5);
  expect(m.doc).toBeGreaterThan(10_000_000);

  await scrollGrid(
    page,
    await page.evaluate(() => document.querySelector(".sq-grid")?.scrollHeight ?? 0),
  );
  const bottom = await page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    const last = c.layout.count - 1;
    const el = c.elementAt(last);
    const r = el?.getBoundingClientRect();
    return {
      mounted: !!el,
      lastBottom: r ? r.bottom : -1,
      viewportBottom: c.box.top + c.viewportH,
      modelBottom: (c.viewportRect(last)?.y ?? 0) + (c.viewportRect(last)?.h ?? 0),
    };
  });
  expect(bottom.mounted).toBe(true);
  expect(bottom.lastBottom).toBeLessThanOrEqual(bottom.viewportBottom + 1);
  expect(bottom.lastBottom).toBeGreaterThan(bottom.viewportBottom - 400);
  // The DOM agrees with the model.
  expect(Math.abs(bottom.lastBottom - bottom.modelBottom)).toBeLessThanOrEqual(1);

  // Middle of the library: what the model says is on screen is what the DOM shows.
  await scrollGrid(page, 1_234_567);
  const mid = await page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    const i = c.firstOnScreen();
    const r = c.viewportRect(i);
    const d = c.elementAt(i)?.getBoundingClientRect();
    return { model: r?.y ?? 0, dom: d?.y ?? -1e9 };
  });
  expect(Math.abs(mid.model - mid.dom)).toBeLessThanOrEqual(1);
});

test("the morph pins its source, survives scrolling, reverses and settles", async ({ page }) => {
  await load(page);
  const card = (await onScreen(page))[1];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph")).toHaveAttribute("data-open", "true");
  const during = await page.evaluate(() => {
    const c = window.__grid.ctl;
    return { hidden: c?.hiddenId, pins: c?.pinCount };
  });
  expect(during.hidden).not.toBeNull();
  expect(during.pins).toBe(1);

  // Scroll far away underneath: the pinned source card stays mounted.
  await scrollGrid(page, 60_000);
  const stillMounted = await page.evaluate((idx) => !!window.__grid.ctl?.elementAt(idx), card.idx);
  expect(stillMounted).toBe(true);

  await page.keyboard.press("Escape");
  // The closing flight takes as many frames as it takes: wait for the settled state.
  await expect
    .poll(() =>
      page.evaluate((idx) => {
        const c = window.__grid.ctl;
        if (!c) throw new Error("no controller");
        const r = c.viewportRect(idx);
        return {
          hidden: c.hiddenId,
          pins: c.pinCount,
          open: window.__grid.morph?.openId ?? null,
          inView: !!r && r.y >= c.box.top - 1 && r.y + r.h <= c.box.top + c.viewportH + 1,
        };
      }, card.idx),
    )
    .toEqual({ hidden: null, pins: 0, open: null, inView: true });
  await expect(page.locator(".sq-morph")).not.toHaveAttribute("data-open", "true");

  await page.evaluate(() => window.__grid.morphScenario());
  // Polled rather than sampled at a fixed time, which flakes under load.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = window.__grid.ctl;
        return c?.pinCount === 0 && c.hiddenId === null && !window.__grid.morph?.busy;
      }),
    )
    .toBe(true);
});

test("reduced motion: cards are in their new places at once and fade in there, and a crossfade morph", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load(page);
  // Looked at in the task of the commit: the fade is short.
  const change = await page.evaluate(async () => {
    window.__grid.setColumns(3);
    while (window.__grid.ctl?.layout.cols !== 3) await new Promise((r) => setTimeout(r, 0));
    const frames = [...document.querySelectorAll<HTMLElement>(".sq-grid-card")]
      .flatMap((el) => el.getAnimations())
      .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes());
    return {
      moving: window.__grid.ctl?.animating,
      fades: frames.some((k) => "opacity" in k),
      goes: frames.some((k) => "transform" in k),
    };
  });
  expect(change).toEqual({ moving: false, fades: true, goes: false });

  const card = (await onScreen(page))[0];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  await page.keyboard.press("Enter");
  const morph = await page.evaluate(() => {
    const img = document.querySelector<HTMLElement>(".sq-morph-image");
    const kf = img?.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes());
    return {
      opacity: kf?.some((k) => "opacity" in k) ?? false,
      transform: kf?.some((k) => "transform" in k && k.transform !== "none") ?? false,
      hidden: window.__grid.ctl?.hiddenId ?? null,
    };
  });
  expect(morph).toEqual({ opacity: true, transform: false, hidden: null });
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => window.__grid.ctl?.pinCount)).toBe(0);
});

test("stays responsive while pages arrive at 300 ms latency", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // Not openStory: the pages must still be arriving when the test first looks.
  await page.goto("/iframe.html?id=app-grid-demo--latency-300&viewMode=story");
  await page.waitForFunction(() => (window.__grid?.ctl?.layout.count ?? 0) > 0);
  const early = await page.evaluate(() => ({
    loading: window.__grid.ctl?.loading,
    count: window.__grid.ctl?.layout.count,
  }));
  expect(early.loading).toBe(true);
  expect(early.count).toBeLessThan(N);
  const stats = await page.evaluate(() => window.__grid.scroll(3000, 2000));
  expect(stats.frames).toBeGreaterThan(20);
  // Pages keep arriving in order underneath the scroll.
  const later = await page.evaluate(() => window.__grid.ctl?.layout.count ?? 0);
  expect(later).toBeGreaterThan(early.count ?? 0);
  // Earlier items never move when later pages land.
  const before = await page.evaluate(() =>
    Array.from(window.__grid.ctl?.layout.rects.slice(0, 400) ?? []),
  );
  // Wait for a later page to land, the event the check is about, rather than for a time.
  await expect
    .poll(() => page.evaluate(() => window.__grid.ctl?.layout.count ?? 0))
    .toBeGreaterThan(later);
  const afterRects = await page.evaluate(() =>
    Array.from(window.__grid.ctl?.layout.rects.slice(0, 400) ?? []),
  );
  expect(afterRects).toEqual(before);
  expect(errors).toEqual([]);
});

test("a pinned card far from the window never stretches a capped scroller", async ({ page }) => {
  await load(page, "capped");
  const card = (await onScreen(page))[0];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  await page.keyboard.press("End"); // focus (and pin) the last card, at the bottom
  await scrollGrid(page, 0);
  const m = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".sq-grid");
    const c = window.__grid.ctl;
    if (!el || !c) throw new Error("missing");
    return {
      scrollHeight: el.scrollHeight,
      spacer: c.mapping.spacer,
      mounted: !!c.elementAt(c.layout.count - 1),
    };
  });
  expect(m.mounted).toBe(true);
  expect(m.scrollHeight).toBe(m.spacer);
});

test("a card focused with Tab stays focused while the grid scrolls", async ({ page }) => {
  await load(page);
  await page.locator('.sq-grid-card[tabindex="0"]').focus();
  const idx = await page.evaluate(() =>
    Number((document.activeElement as HTMLElement).dataset.idx),
  );
  await scrollGrid(page, 80_000);
  const after = await page.evaluate(() => ({
    active: Number((document.activeElement as HTMLElement | null)?.dataset.idx ?? -1),
    focusIdx: window.__grid.ctl?.focusIdx,
  }));
  expect(after).toEqual({ active: idx, focusIdx: idx });
});

test("re-querying returns keyboard focus to the same item", async ({ page }) => {
  await load(page);
  const card = (await onScreen(page))[0];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  // reload() swaps the source on the next render: wait for that render before ready(), which
  // would otherwise answer for the old source while the new query has not begun.
  await page.evaluate(async () => {
    const old = window.__grid.source;
    window.__grid.reload();
    while (window.__grid.source === old) await new Promise((r) => setTimeout(r, 20));
    await window.__grid.ready();
  });
  // The same items come back, so focus returns to the same card.
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.idx))
    .toBe(String(card.idx));
  await page.keyboard.press("ArrowRight");
  expect(await page.evaluate(() => window.__grid.ctl?.focusIdx ?? -1)).toBeGreaterThanOrEqual(0);
});

test("moving to another item mid-flight still settles the morph", async ({ page }) => {
  await load(page);
  const card = (await onScreen(page))[1];
  if (!card) throw new Error("no card");
  await page.mouse.click(center(card).x, center(card).y);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown"); // the opening flight is still running
  await expect.poll(() => page.evaluate(() => window.__grid.morph?.busy)).toBe(false);
  expect(await page.evaluate(() => window.__grid.morph?.openId)).not.toBeNull();
});

test("the reducedMotion prop also stops the image fade-in", async ({ page }) => {
  await load(page, "reduced-prop"); // the prop, without the media query
  const t = await page
    .locator(".sq-grid-card img")
    .first()
    .evaluate((img) => getComputedStyle(img).transitionDuration);
  expect(t.split(",").every((d) => Number.parseFloat(d) === 0)).toBe(true);
});

test("options carry their position in the whole query as the window moves", async ({ page }) => {
  await load(page);
  const check = () =>
    page.evaluate(() => {
      const c = window.__grid.ctl;
      if (!c) throw new Error("no controller");
      const options = [...document.querySelectorAll<HTMLElement>('.sq-grid [role="option"]')];
      return (
        options.length > 5 &&
        options.every(
          (el) =>
            el.getAttribute("aria-posinset") === String(Number(el.dataset.idx) + 1) &&
            el.getAttribute("aria-setsize") === String(c.total),
        )
      );
    });
  expect(await check()).toBe(true);
  await scrollGrid(page, 500_000);
  expect(await check()).toBe(true);
  expect(await page.locator('.sq-grid [aria-posinset="1"]').count()).toBe(0);
});

test("selection changes are announced politely, once they settle", async ({ page }) => {
  await load(page);
  const live = page.locator('[aria-live="polite"]');
  await expect(live).toHaveCount(1);
  await expect(live).toHaveText("");
  const cards = await onScreen(page);
  const [a, b] = [cards[0], cards[2]];
  if (!a || !b) throw new Error("not enough cards on screen");
  await page.mouse.click(center(a).x, center(a).y);
  await page.keyboard.down("Meta");
  await page.mouse.click(center(b).x, center(b).y);
  await page.keyboard.up("Meta");
  // Debounced: the burst of changes is announced once, with the final count.
  await expect(live).toHaveText("2 selected");
  await page.keyboard.press("Meta+a");
  await expect(live).toHaveText("50,000 selected");
});

// Assistive technology presses a card with a click that has no pointer events before it. Real
// input must never be handled twice: once on pointerdown/up and again on its click.
const isSel = (page: Page, idx: number) =>
  page.evaluate((i) => {
    const c = window.__grid.ctl;
    return c ? c.selection.has(c.rows.idAt(i)) : false;
  }, idx);
/**
 * Waits until the grid's quiet time (1 s after the last pointer input, measured on event
 * timestamps) has passed, read on the same clock the grid reads: a click after it belongs to
 * nobody's pointer. Event timestamps are the engine's, so `page.clock` cannot move them.
 */
async function pointerQuiet(page: Page): Promise<void> {
  await page.waitForFunction(() => performance.now() - window.__lastPointer > 1000);
}
/** Records the last pointer input as the grid does (pointerdown, pointerup, pointercancel). */
async function watchPointer(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__lastPointer = Number.NEGATIVE_INFINITY;
    for (const type of ["pointerdown", "pointerup", "pointercancel"])
      window.addEventListener(
        type,
        (e) => {
          window.__lastPointer = Math.max(window.__lastPointer, e.timeStamp);
        },
        { capture: true },
      );
  });
}
declare global {
  interface Window {
    __lastPointer: number;
    __clicks: number;
  }
}

test("an assistive press toggles a card; mouse clicks are never handled twice", async ({
  page,
}) => {
  await load(page);
  await watchPointer(page);
  const cards = await onScreen(page);
  const [a, b, c, d] = [cards[0], cards[3], cards[7], cards[9]];
  if (!a || !b || !c || !d) throw new Error("not enough cards on screen");
  const card = (i: number) => page.locator(`[data-idx="${i}"]`);

  await card(a.idx).dispatchEvent("click");
  expect(await selected(page)).toBe(1);
  await expect(card(a.idx)).toBeFocused();
  await card(b.idx).dispatchEvent("click");
  expect(await selected(page)).toBe(2);
  await card(b.idx).dispatchEvent("click");
  expect(await selected(page)).toBe(1);
  expect(await isSel(page, a.idx)).toBe(true);

  // Plain click, twice on the same card: it stays the one selected card.
  await page.mouse.click(center(b).x, center(b).y);
  await page.mouse.click(center(b).x, center(b).y);
  expect(await selected(page)).toBe(1);
  expect(await isSel(page, b.idx)).toBe(true);

  // Cmd-click toggles exactly once each time.
  await page.keyboard.down("Meta");
  await page.mouse.click(center(c).x, center(c).y);
  expect(await selected(page)).toBe(2);
  await page.mouse.click(center(c).x, center(c).y);
  expect(await selected(page)).toBe(1);
  await page.keyboard.up("Meta");

  // Shift-click selects the range from the last card pressed (c), once.
  await page.keyboard.down("Shift");
  await page.mouse.click(center(d).x, center(d).y);
  await page.keyboard.up("Shift");
  expect(await selected(page)).toBe(Math.abs(d.idx - c.idx) + 1);

  // Right and middle clicks leave the selection alone.
  const before = await selected(page);
  await page.mouse.click(center(a).x, center(a).y, { button: "right" });
  await page.mouse.click(center(a).x, center(a).y, { button: "middle" });
  expect(await selected(page)).toBe(before);

  // Pressed on one card, released on another: a drag of the first, no press on either, and the
  // selection stays as it was.
  await page.keyboard.press("Escape");
  const drags = await page.evaluate(() => window.__grid.drags());
  await page.mouse.move(center(a).x, center(a).y);
  await page.mouse.down();
  await page.mouse.move(center(c).x, center(c).y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__grid.drags())).toBe(drags + 1);
  expect(await selected(page)).toBe(0);
  expect(await isSel(page, a.idx)).toBe(false);
  expect(await isSel(page, c.idx)).toBe(false);

  // Double-click opens the card and leaves it the one selected card.
  await page.mouse.dblclick(center(b).x, center(b).y);
  await expect(page.locator(".sq-morph")).toHaveAttribute("data-open", "true");
  expect(await selected(page)).toBe(1);
  expect(await isSel(page, b.idx)).toBe(true);
  await page.evaluate(() => window.__grid.morph?.close());
  await expect(page.locator(".sq-morph")).not.toHaveAttribute("data-open");

  // Once the pointer has been still a while, an assistive press works again.
  await pointerQuiet(page);
  await card(c.idx).dispatchEvent("click");
  expect(await selected(page)).toBe(2);
});

test("a lasso that ends over a card, or a release outside the grid, leaves nothing behind", async ({
  page,
}) => {
  await load(page);
  await watchPointer(page);
  const box = await page.evaluate(() => {
    const c = window.__grid.ctl;
    if (!c) throw new Error("no controller");
    return { left: c.box.left, top: c.box.top };
  });
  const cards = await onScreen(page);
  const end = cards[5];
  if (!end) throw new Error("no card");
  await page.mouse.move(box.left + 40, box.top + 6);
  await page.mouse.down();
  await page.mouse.move(center(end).x, center(end).y, { steps: 5 });
  // The lasso has reached the card it ends over once that card is selected: wait for that, so
  // the count read is the whole lasso's and not one from a pointer move still on its way.
  await page.waitForFunction((i) => {
    const c = window.__grid.ctl;
    return !!c && c.selection.has(c.rows.idAt(i));
  }, end.idx);
  const lassoed = await selected(page);
  expect(lassoed).toBeGreaterThan(1);
  await page.mouse.up();
  expect(await selected(page)).toBe(lassoed);
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);

  // Pressed in the grid's top padding, released just above it (outside the grid), unmoved.
  await page.keyboard.press("Escape");
  await page.mouse.move(box.left + 40, box.top + 2);
  await page.mouse.down();
  await page.mouse.move(box.left + 40, box.top - 1);
  await page.mouse.up();
  // The press is over: moving across the grid afterwards draws no lasso.
  await page.mouse.move(box.left + 300, box.top + 300, { steps: 5 });
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);
  expect(await selected(page)).toBe(0);
  // And no stale state stops a later assistive press.
  await pointerQuiet(page);
  const first = cards[0];
  if (!first) throw new Error("no card");
  await page.locator(`[data-idx="${first.idx}"]`).dispatchEvent("click");
  expect(await selected(page)).toBe(1);
});

test.describe("touch", () => {
  test.use({ hasTouch: true });

  test("a tap selects once; a second tap on the same card keeps it selected", async ({ page }) => {
    await load(page);
    // A tap's click can arrive in a later task than its pointerup: count clicks once the page
    // has handled them (a bubbling listener on the window runs after the grid's own), and check
    // the selection only after each tap's click has landed.
    await page.evaluate(() => {
      window.__clicks = 0;
      window.addEventListener("click", () => {
        window.__clicks++;
      });
    });
    const clicked = (n: number) => page.waitForFunction((k) => window.__clicks >= k, n);
    const cards = await onScreen(page);
    const [a, b] = [cards[1], cards[4]];
    if (!a || !b) throw new Error("not enough cards on screen");
    await page.touchscreen.tap(center(a).x, center(a).y);
    await clicked(1);
    await expect.poll(() => selected(page)).toBe(1);
    expect(await isSel(page, a.idx)).toBe(true);
    // The second tap lands away from the first: Chromium makes two taps on one point within its
    // double-tap time a double tap (a click of detail 2 and a dblclick), which opens the card.
    await page.touchscreen.tap(center(a).x + 0.3 * a.w, center(a).y + 0.3 * a.h);
    await clicked(2);
    expect(await selected(page)).toBe(1);
    expect(await isSel(page, a.idx)).toBe(true);
    await page.touchscreen.tap(center(b).x, center(b).y);
    await clicked(3);
    expect(await selected(page)).toBe(1);
    expect(await isSel(page, b.idx)).toBe(true);
  });
});
