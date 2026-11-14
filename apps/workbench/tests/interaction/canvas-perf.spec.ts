import { loadavg } from "node:os";
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Measures the 300-image board while it pans, zooms and drags. It asserts nothing about speed
// (a gate must not depend on wall-clock time) and runs only with CANVAS_PERF=1:
//   CANVAS_PERF=1 pnpm --filter @squurl/workbench exec playwright test canvas-perf
// It prints rAF intervals (what the page got), the view's own work per frame (from the story's
// onFrame probe) and the machine's load average, per scenario and engine.

declare global {
  interface Window {
    __perf?: { stop: () => number[] };
  }
}

test.skip(!process.env.CANVAS_PERF, "set CANVAS_PERF=1 to measure");
test.setTimeout(240_000);

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  const median = q(0.5);
  return {
    n: s.length,
    p50: +median.toFixed(2),
    p95: +q(0.95).toFixed(2),
    max: +(s.at(-1) ?? 0).toFixed(2),
    over1_5x: s.filter((x) => x > median * 1.5).length,
  };
};

async function measure(page: Page, name: string, run: () => Promise<void>) {
  await page.evaluate(() => {
    const c = window.__canvas as unknown as { frames: number[] };
    c.frames.length = 0;
    const times: number[] = [];
    let on = true;
    const tick = (t: number) => {
      times.push(t);
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__perf = {
      stop: () => {
        on = false;
        return times.slice(1).map((t, i) => t - (times[i] as number));
      },
    };
  });
  await run();
  const result = await page.evaluate(() => ({
    raf: window.__perf?.stop() ?? [],
    work: [...(window.__canvas as unknown as { frames: number[] }).frames],
    mounted: Number(document.querySelector(".sq-board")?.getAttribute("data-mounted")),
  }));
  console.log(
    JSON.stringify({
      scenario: name,
      raf: stats(result.raf),
      work: stats(result.work),
      mounted: result.mounted,
      load: loadavg().map((l) => +l.toFixed(1)),
    }),
  );
}

const frame = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));

test("300-image board: pan, zoom, drag", async ({ page, browserName }) => {
  await openStory(page, "canvas-board--large");
  const board = page.locator(".sq-board");
  await expect(board).toHaveAttribute("data-mounted", "304");
  console.log(`engine ${browserName}`);
  const b = (await board.boundingBox()) as { x: number; y: number; width: number; height: number };
  const mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(mid.x, mid.y);

  await measure(page, "pan (180 trackpad wheel events)", async () => {
    for (let i = 0; i < 180; i++) {
      await page.mouse.wheel(i % 60 < 30 ? 14 : -14, i < 90 ? 10 : -10);
      await frame(page);
    }
  });

  await measure(page, "pinch zoom in and out (180 ctrl+wheel events)", async () => {
    await page.keyboard.down("Control");
    for (let i = 0; i < 180; i++) {
      await page.mouse.wheel(0, i < 90 ? -6 : 6);
      await frame(page);
    }
    await page.keyboard.up("Control");
  });

  const img = page.locator('[data-node-id="img-150"]');
  const at = (await img.boundingBox()) as { x: number; y: number; width: number; height: number };
  const start = { x: at.x + at.width / 2, y: at.y + at.height / 2 };

  await measure(page, "drag one image (180 moves)", async () => {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 180; i++) {
      await page.mouse.move(start.x + Math.sin(i / 20) * 200, start.y + i);
      await frame(page);
    }
    await page.mouse.up();
  });

  await board.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await measure(page, "drag all 304 nodes (180 moves)", async () => {
    await page.mouse.move(start.x, start.y + 180);
    await page.mouse.down();
    for (let i = 1; i <= 180; i++) {
      await page.mouse.move(start.x + Math.sin(i / 20) * 200, start.y + 180 - i);
      await frame(page);
    }
    await page.mouse.up();
  });
});
