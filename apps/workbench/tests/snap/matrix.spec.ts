import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { still } from "../helpers/still.ts";
import { listStories, openStory, type Scheme, type StoryEntry } from "../helpers/story.ts";

// Every story x scheme, each drawn with full motion and again with reduced motion. Baselines:
// baselines/<story-id>--<scheme>--full.png always; baselines/<story-id>--<scheme>--reduced.png
// only where reduced motion draws differently. Without a reduced baseline, the reduced picture
// must match the full one, so a change that makes reduced motion draw differently still fails;
// `just ui-snap update` then records the reduced picture, and drops one that has come to match.
const schemes: Scheme[] = ["light", "dark"];
const shot = { animations: "disabled" } as const;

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

async function open(page: Page, story: StoryEntry, scheme: Scheme): Promise<void> {
  await openStory(page, story.id, scheme);
  if (!story.tags.includes("snap-controls-receded")) await keepControls(page);
}

// A story that takes long to open (`snap-slow`) runs first, so that it does not end the run alone.
const slow = (s: StoryEntry) => (s.tags.includes("snap-slow") ? 0 : 1);
const stories = listStories()
  .filter((s) => !s.tags.includes("no-snap"))
  .sort((a, b) => slow(a) - slow(b));

for (const story of stories) {
  // A narrower window for a `snap-wide` story: tag it `snap-width-<px>` as well.
  const width = Number(story.tags.find((t) => t.startsWith("snap-width-"))?.slice(11)) || 1280;
  // A shorter one (the window at its smallest): `snap-height-<px>`.
  const height = Number(story.tags.find((t) => t.startsWith("snap-height-"))?.slice(12)) || 800;
  for (const scheme of schemes) {
    test.describe(`${story.id} ${scheme}`, () => {
      test.use({
        colorScheme: scheme,
        reducedMotion: "no-preference",
        // Compositions (toolbar, rail) need a window-sized frame; tag them `snap-wide`.
        ...(story.tags.includes("snap-wide") ? { viewport: { width, height } } : {}),
      });
      test("matches baseline", async ({ page }, testInfo) => {
        const full = `${story.id}--${scheme}--full.png`;
        const reduced = `${story.id}--${scheme}--reduced.png`;
        const reducedPath = testInfo.snapshotPath(reduced, { kind: "screenshot" });
        const updating = ["all", "changed"].includes(testInfo.config.updateSnapshots);

        await open(page, story, scheme);
        await expect(page).toHaveScreenshot(full, shot);
        const fullBytes = updating ? await still(page, `${story.id} ${scheme}`) : undefined;

        // Opened again, so what reads the preference once on mount reads it too.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, story, scheme);
        if (updating) {
          // Byte for byte: a picture that differs only below the threshold keeps its own baseline.
          if (!(await still(page, `${story.id} ${scheme} reduced`)).equals(fullBytes as Buffer)) {
            await expect(page).toHaveScreenshot(reduced, shot);
            // A story whose two captures differed only in passing (the search palette's, on
            // 21 December) can record a reduced picture that is the full one: it is not kept.
            const fullPath = testInfo.snapshotPath(full, { kind: "screenshot" });
            if (readFileSync(reducedPath).equals(readFileSync(fullPath))) unlinkSync(reducedPath);
          } else if (existsSync(reducedPath)) unlinkSync(reducedPath);
        } else if (existsSync(reducedPath)) {
          await expect(page).toHaveScreenshot(reduced, shot);
        } else {
          await expect(
            page,
            `reduced motion draws ${story.id} differently from full motion: if that is meant, record ${reduced} with \`just ui-snap update\``,
          ).toHaveScreenshot(full, shot);
        }
      });
    });
  }
}
