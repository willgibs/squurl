import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { samePicture, whereDifferent } from "../helpers/same-picture.ts";
import { listStories, openStory, type Scheme, type StoryEntry } from "../helpers/story.ts";

// Every story in Light, and in Dark the components, the board and the window itself: what is dark comes
// from the tokens alone, so those show it for the rest. A story that is about Dark is tagged `snap-dark`.
// Each is drawn with full motion, and in Light again with reduced motion. Baselines:
// baselines/<story-id>--<scheme>--full.png always; baselines/<story-id>--<scheme>--reduced.png
// only where reduced motion draws differently. Without a reduced baseline, the reduced picture
// must match the full one, so a change that makes reduced motion draw differently still fails;
// `just ui-snap update` then records the reduced picture, and drops one that has come to match.
// Motion knows nothing of the scheme, so in dark only a story that has a reduced baseline is drawn twice.
const schemesOf = (s: StoryEntry): Scheme[] =>
  /^(ui|canvas|app-shell)-/.test(s.id) || s.tags.includes("snap-dark")
    ? ["light", "dark"]
    : ["light"];
const shot = { animations: "disabled" } as const;

/**
 * The controls of the focused view and of an open board recede two seconds after the last pointer
 * or key (FocusStage's IDLE_MS, the board's STILL_MS), so a picture taken late on a loaded machine
 * would lack them. While they are there a lone Shift keeps coming, which wakes them and does
 * nothing else; a board's come after the page itself, so they are looked for each time. A story
 * about the controls at rest is tagged `snap-controls-receded`.
 */
async function keepControls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const wake = () => {
      if (!document.querySelector(".sq-focus-controls, .sq-board-controls")) return;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    };
    wake();
    setInterval(wake, 500);
  });
}

/**
 * The shell settles on its data; its pictures come after, and a picture of the story taken before
 * they are in waits five seconds for them, which is too little on a loaded machine. One that never
 * comes (some stories are about that) is left to the comparison.
 */
async function picturesIn(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () =>
        [...document.images].every((img) => {
          const at = img.getBoundingClientRect();
          const inView =
            at.bottom > 0 && at.right > 0 && at.top < innerHeight && at.left < innerWidth;
          return img.complete || !inView;
        }),
      undefined,
      { timeout: 8_000 },
    )
    .catch(() => {});
}

/**
 * A card of a video or an animated picture gets its small sign a moment after its still, once the
 * still's corner has been read (packages/app/src/alive.ts). A page without the app brings none, and
 * a sign that never comes is left to the comparison as well.
 */
async function signsIn(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll("[data-plays]")].every((card) => {
          const still = card.querySelector<HTMLImageElement>(":scope > img");
          const drawn = still?.complete && still.naturalWidth > 0 && card.clientWidth > 0;
          return !drawn || card.querySelector(":scope > .sq-plays") !== null;
        }),
      undefined,
      { timeout: 8_000 },
    )
    .catch(() => {});
}

async function open(page: Page, story: StoryEntry, scheme: Scheme): Promise<void> {
  await openStory(page, story.id, scheme);
  // Whether a Mac shows its scroll bars all the time is its own choice (@squurl/ui bars.ts).
  await page.addStyleTag({
    content: "::-webkit-scrollbar-thumb { background: none !important; }",
  });
  await picturesIn(page);
  await signsIn(page);
  if (!story.tags.includes("snap-controls-receded")) await keepControls(page);
}

/** The check against a baseline, which also says in words where the two differ. */
async function matches(page: Page, info: TestInfo, name: string, says?: string): Promise<void> {
  const had = info.attachments.length;
  try {
    await expect(page, says).toHaveScreenshot(name, shot);
  } catch (error) {
    const file = (kind: string) =>
      info.attachments.slice(had).find((a) => a.name.endsWith(`-${kind}.png`))?.path;
    const [actual, expected] = [file("actual"), file("expected")];
    const where =
      actual && expected && whereDifferent(readFileSync(actual), readFileSync(expected));
    if (where && error instanceof Error) {
      const { message, stack = "" } = error;
      error.message = `${message}\n\n${where}`;
      error.stack = stack.replace(message, () => error.message);
    }
    throw error;
  }
}

// A story that takes long to open (`snap-slow`) runs first, so that it does not end the run alone.
const slow = (s: StoryEntry) => (s.tags.includes("snap-slow") ? 0 : 1);
const stories = listStories()
  .filter((s) => !s.tags.includes("no-snap"))
  .sort((a, b) => slow(a) - slow(b));

test("every baseline belongs to a story", () => {
  const drawn = new Set(stories.flatMap((s) => schemesOf(s).map((scheme) => `${s.id}--${scheme}`)));
  const left = readdirSync(test.info().project.snapshotDir).filter(
    (file) => file.endsWith(".png") && !drawn.has(file.replace(/--\w+\.png$/, "")),
  );
  expect(left, "of a story no longer drawn (renamed, removed, no-snap): git rm them").toEqual([]);
});

for (const story of stories) {
  // A narrower window for a `snap-wide` story: tag it `snap-width-<px>` as well.
  const width = Number(story.tags.find((t) => t.startsWith("snap-width-"))?.slice(11)) || 1280;
  // A shorter one (the window at its smallest): `snap-height-<px>`.
  const height = Number(story.tags.find((t) => t.startsWith("snap-height-"))?.slice(12)) || 800;
  // Words that go by today's date need the same day every time: `snap-day-<YYYY-MM-DD>`.
  const day = story.tags.find((t) => t.startsWith("snap-day-"))?.slice(9);
  for (const scheme of schemesOf(story)) {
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
        if (day) await page.clock.setFixedTime(`${day}T15:00:00Z`);

        await open(page, story, scheme);
        await matches(page, testInfo, full);

        if (scheme === "dark" && !updating && !existsSync(reducedPath)) return;
        // Opened again, so what reads the preference once on mount reads it too.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, story, scheme);
        if (updating) {
          // Decided as the check decides: Playwright records the reduced picture as it takes one
          // to compare (until two in a row agree), and it is kept only when it is not the full
          // picture by the check's own comparison. Bytes, and a picture caught in passing (the
          // search palette's, on 21 December), decide nothing. Playwright's log says it writes
          // every reduced picture; one that is the full picture is removed at once.
          await expect(page).toHaveScreenshot(reduced, shot);
          const fullPath = testInfo.snapshotPath(full, { kind: "screenshot" });
          if (samePicture(readFileSync(reducedPath), readFileSync(fullPath)))
            unlinkSync(reducedPath);
        } else if (existsSync(reducedPath)) {
          await matches(page, testInfo, reduced);
        } else {
          await matches(
            page,
            testInfo,
            full,
            `reduced motion draws ${story.id} differently from full motion: if that is meant, record ${reduced} with \`just ui-snap update\``,
          );
        }
      });
    });
  }
}
