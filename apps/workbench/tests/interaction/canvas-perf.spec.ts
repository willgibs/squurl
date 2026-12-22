import { loadavg } from "node:os";
import { type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Measures boards of 300 and 5,000 things while a hand works on them. It asserts nothing about
// speed (a gate must not depend on the clock) and runs only with CANVAS_PERF=1:
//   CANVAS_PERF=1 pnpm --filter @squurl/workbench exec playwright test canvas-perf --project=interaction-webkit
// For each thing done it prints the time between frames, the board's own work in each frame (the
// view's onFrame), how many things were in the page, and how busy the machine was.

test.skip(!process.env.CANVAS_PERF, "set CANVAS_PERF=1 to measure");
test.setTimeout(400_000);
test.use({ viewport: { width: 1440, height: 900 } });

interface Hooks {
  frames: number[];
  view: { mounted: number; setViewport(v: object): void; fit(animate: boolean): void };
}
declare global {
  interface Window {
    __times?: number[];
    __timing?: boolean;
  }
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => +(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0).toFixed(1);
  return { median: q(0.5), p95: q(0.95), worst: +(s.at(-1) ?? 0).toFixed(1) };
};

async function measure(page: Page, name: string, run: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    (window.__canvas as Hooks).frames.length = 0;
    const times: number[] = [];
    window.__times = times;
    window.__timing = true;
    const tick = (t: number) => {
      times.push(t);
      if (window.__timing) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await run();
  const { times, work, mounted } = await page.evaluate(() => {
    window.__timing = false;
    const c = window.__canvas as Hooks;
    return { times: window.__times ?? [], work: [...c.frames], mounted: c.view.mounted };
  });
  const between = times.slice(1).map((t, i) => t - (times[i] as number));
  const load = loadavg()[0]?.toFixed(0);
  console.log(JSON.stringify({ name, frames: stats(between), work: stats(work), mounted, load }));
}

/** Runs `step` once a frame, inside the page, so that nothing waits on the test's own messages. */
const everyFrame = (page: Page, count: number, what: string) =>
  page.evaluate(
    async ([n, kind]) => {
      const root = document.querySelector(".sq-board") as HTMLElement;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const at = { clientX: 700, clientY: 450, bubbles: true, cancelable: true };
      const mouse = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 };
      if (kind === "drag") {
        const el = document.elementFromPoint(700, 450) as Element;
        el.dispatchEvent(new PointerEvent("pointerdown", { ...mouse, buttons: 1 }));
      }
      for (let i = 0; i < n; i++) {
        // Far enough each way for things to come and go at the edges.
        const back = i % 120 < 60 ? 1 : -1;
        if (kind === "pan") {
          root.dispatchEvent(
            new WheelEvent("wheel", { ...at, deltaX: 22 * back, deltaY: 9 * back }),
          );
        } else if (kind === "zoom") {
          root.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY: -4 * back, ctrlKey: true }));
        } else {
          const x = 700 + Math.sin(i / 14) * 160;
          root.dispatchEvent(
            new PointerEvent("pointermove", {
              ...mouse,
              buttons: 1,
              clientX: x,
              clientY: 450 + i / 2,
            }),
          );
        }
        await frame();
      }
      if (kind === "drag") root.dispatchEvent(new PointerEvent("pointerup", mouse));
    },
    [count, what] as const,
  );

for (const [story, count] of [
  ["large", 300],
  ["huge", 5000],
] as const) {
  test(`a board of ${count}`, async ({ page, browserName }) => {
    const t0 = Date.now();
    await openStory(page, `canvas-board--${story}`);
    console.log(`${browserName}, ${count} things, open and drawn in ${Date.now() - t0} ms`);
    for (const [where, v] of [
      ["all of it in view", null],
      ["at 60%", { x: -400, y: -300, zoom: 0.6 }],
    ] as const) {
      await page.evaluate(async (to) => {
        const c = window.__canvas as Hooks;
        if (to) c.view.setViewport(to);
        else c.view.fit(false);
      }, v);
      await page.waitForFunction(() => !document.querySelector("[data-mounting], [data-moving]"));
      await measure(page, `${count}, ${where}: at rest`, () => page.waitForTimeout(1000));
      for (const what of ["pan", "zoom", "drag"]) {
        await measure(page, `${count}, ${where}: ${what}`, () => everyFrame(page, 180, what));
      }
    }
    await page.evaluate(() => (window.__canvas as Hooks).view.fit(false));
    await page.locator(".sq-board").focus();
    await page.keyboard.press("Meta+a");
    await measure(page, `${count}: drag all of them`, () => everyFrame(page, 120, "drag"));
  });
}
