import { expect, type Page, test } from "@playwright/test";
import { listStories, openStory, type Scheme } from "../helpers/story.ts";

// Every story x scheme x reduced motion. Baseline: baselines/<story-id>--<scheme>--<motion>.png
// where motion is `full` (no preference) or `reduced` (prefers-reduced-motion: reduce).
const schemes: Scheme[] = ["light", "dark"];
const motions = [
  { name: "full", reducedMotion: "no-preference" },
  { name: "reduced", reducedMotion: "reduce" },
] as const;

/**
 * The focused view's controls recede two seconds after the last pointer or key (FocusStage's
 * IDLE_MS), so a picture taken late on a loaded machine would lack them. While one is open a lone
 * Shift keeps coming, which wakes them and does nothing else. A story about the controls at rest
 * is tagged `snap-controls-receded`.
 */
async function keepControls(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (!document.querySelector(".sq-focus-controls")) return;
    const wake = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    wake();
    setInterval(wake, 500);
  });
}

for (const story of listStories().filter((s) => !s.tags.includes("no-snap"))) {
  // A narrower window for a `snap-wide` story: tag it `snap-width-<px>` as well.
  const width = Number(story.tags.find((t) => t.startsWith("snap-width-"))?.slice(11)) || 1280;
  // A shorter one (the window at its smallest): `snap-height-<px>`.
  const height = Number(story.tags.find((t) => t.startsWith("snap-height-"))?.slice(12)) || 800;
  for (const scheme of schemes) {
    for (const motion of motions) {
      test.describe(`${story.id} ${scheme} ${motion.name}`, () => {
        test.use({
          colorScheme: scheme,
          reducedMotion: motion.reducedMotion,
          // Compositions (toolbar, rail) need a window-sized frame; tag them `snap-wide`.
          ...(story.tags.includes("snap-wide") ? { viewport: { width, height } } : {}),
        });
        test("matches baseline", async ({ page }) => {
          await openStory(page, story.id, scheme);
          if (!story.tags.includes("snap-controls-receded")) await keepControls(page);
          await expect(page).toHaveScreenshot(`${story.id}--${scheme}--${motion.name}.png`, {
            animations: "disabled",
          });
        });
      });
    }
  }
}
