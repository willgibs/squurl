import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// With Reduce Motion on, nothing travels across the window: the focused view opens and the toasts
// come and go as crossfades. Every frame while they run is sampled; an element may change its
// opacity, never its place or its size.

/**
 * Starts sampling, every frame, the boxes of everything `selector` matches and the keyframes of
 * every animation and transition running in the document. `stop()` returns what moved.
 */
async function watch(page: Page, selector: string): Promise<() => Promise<string[]>> {
  await page.evaluate((sel) => {
    const w = window as unknown as { __moved: string[]; __watching: boolean };
    w.__moved = [];
    w.__watching = true;
    const first = new Map<Element, string>();
    const moving = /^(transform|translate|scale|rotate|left|top|right|bottom|inset|width|height)$/;
    // A loaded machine can draw no frame during a short flight, so what starts is kept as well.
    const started: Animation[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      started.push(a);
      return a;
    };
    document.addEventListener("transitionrun", () => started.push(...document.getAnimations()), {
      capture: true,
    });
    const frame = () => {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const box = [r.x, r.y, r.width, r.height].map((v) => Math.round(v)).join(",");
        const was = first.get(el);
        if (was === undefined) first.set(el, box);
        else if (was !== box) w.__moved.push(`${sel} box ${was} -> ${box}`);
      }
      for (const a of [...started.splice(0), ...document.getAnimations()]) {
        const effect = a.effect as KeyframeEffect | null;
        const target = effect?.target as Element | null;
        for (const k of effect?.getKeyframes() ?? []) {
          for (const [prop, value] of Object.entries(k)) {
            if (!moving.test(prop)) continue;
            if (value === "none" || value === "" || value === null) continue;
            // A transform that goes nowhere (Reduce Motion sets the distances to zero) is no move.
            const still = String(value)
              .replace(/translate(?:[XYZ]|3d)?\(\s*(?:0(?:px)?\s*,?\s*)+\)/g, "")
              .replace(/scale(?:[XYZ]|3d)?\(\s*(?:1\s*,?\s*)+\)/g, "")
              .replace(/^(?:0px(?: 0px)*|1(?: 1)*)$/, "")
              .trim();
            if (still === "") continue;
            w.__moved.push(`${target?.className ?? "?"} ${prop} ${String(value)}`);
          }
        }
      }
      if (w.__watching) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, selector);
  return async () => {
    // Long enough for the slowest full-motion transition (the focused view, 280 ms) to finish.
    await page.waitForTimeout(600);
    return page.evaluate(() => {
      const w = window as unknown as { __moved: string[]; __watching: boolean };
      w.__watching = false;
      return [...new Set(w.__moved)];
    });
  };
}

for (const motion of ["reduce", "no-preference"] as const) {
  test.describe(`prefers-reduced-motion: ${motion}`, () => {
    test.use({ reducedMotion: motion });

    test("the focused view's opening and a toast", async ({ page, browserName }) => {
      await openStory(page, "app-shell--playground");
      await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
      const first = page.locator(".sq-grid [aria-posinset='1']");
      for (let i = 0; i < 40 && !(await first.evaluate((el) => el === document.activeElement)); i++)
        await page.keyboard.press(tabKey(browserName));
      await expect(first).toBeFocused();

      let stop = await watch(page, ".sq-morph-image, .sq-morph [role='complementary']");
      await page.keyboard.press("Enter");
      await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
      const opened = await stop();
      await page.keyboard.press("Escape");
      await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);

      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      stop = await watch(page, ".sq-toast");
      await page.keyboard.press("Delete");
      await expect(page.locator(".sq-toast")).toBeVisible();
      const toast = await stop();

      if (motion === "reduce") {
        expect(opened, "the focused view moved under Reduce Motion").toEqual([]);
        expect(toast, "the toast moved under Reduce Motion").toEqual([]);
      } else {
        // Guard: the sampler sees the motion that full motion has, so its silence above counts.
        expect(opened.length, "full motion moves the focused view").toBeGreaterThan(0);
        expect(toast.length, "full motion moves the toast").toBeGreaterThan(0);
      }
    });

    test("the window that comes round the sample library", async ({ page }) => {
      await openStory(page, "app-first-launch--empty");
      const stop = await watch(page, ".sq-shell");
      const samples = page.getByRole("button", { name: /Sample Library/ });
      await samples.hover();
      await page.mouse.down();
      // Held down, a button gets a little smaller; with Reduce Motion it stays as it is.
      await expect(samples).toHaveCSS(
        "transform",
        motion === "reduce" ? "matrix(1, 0, 0, 1, 0, 0)" : "matrix(0.98, 0, 0, 0.98, 0, 0)",
      );
      await page.mouse.up();
      await expect(page.locator(".sq-shell-rail")).toBeVisible();
      const came = await stop();
      if (motion === "reduce") expect(came).toEqual([]);
      else expect(came.length, "full motion opens the toolbar").toBeGreaterThan(0);
    });
  });
}
