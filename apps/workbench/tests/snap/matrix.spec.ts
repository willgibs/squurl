import { expect, test } from "@playwright/test";
import { listStories, openStory, type Scheme } from "../helpers/story.ts";

// Every story x scheme x reduced motion. Baseline: baselines/<story-id>--<scheme>--<motion>.png
// where motion is `full` (no preference) or `reduced` (prefers-reduced-motion: reduce).
const schemes: Scheme[] = ["light", "dark"];
const motions = [
  { name: "full", reducedMotion: "no-preference" },
  { name: "reduced", reducedMotion: "reduce" },
] as const;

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
          await expect(page).toHaveScreenshot(`${story.id}--${scheme}--${motion.name}.png`, {
            animations: "disabled",
          });
        });
      });
    }
  }
}
