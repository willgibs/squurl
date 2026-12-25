import { expect, type Page, test } from "@playwright/test";
import { tabStaysInside } from "../helpers/focus.ts";
import { openStory } from "../helpers/story.ts";

// Rediscover on the museum samples (src/shell/Rediscover.stories.tsx): a few old saves a day, one
// at a time over whatever was there, and the day's saves together at the end.

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 1200, height: 780 } });

const story = (name: string) => `app-rediscover--${name}`;
const count = (page: Page) => page.locator(".sq-focus-count");
const why = (page: Page) => page.locator(".sq-rediscover-line .sq-rediscover-why");
const small = (page: Page) => page.locator(".sq-rediscover-line .sq-rediscover-from");
const stage = (page: Page) => page.locator(".sq-morph[role='dialog']");
/** The stage in either: a dialog over the window, a group beside the rail in Sort. */
const stageOf = (page: Page) => page.locator(".sq-morph[data-open]");
const page_ = (page: Page) => page.locator(".sq-rediscover");
const tiles = (page: Page) => page.locator(".sq-rediscover-tile");
const picture = (page: Page) => page.locator(".sq-morph-image");
const rail = (page: Page) => page.getByRole("link", { name: "Rediscover" });
const done = (page: Page) => page.getByRole("button", { name: "Done" });

/** Goes on, and waits for the next save. */
async function on(page: Page, to: string, key = "j"): Promise<void> {
  await page.keyboard.press(key);
  await expect(count(page)).toHaveText(to);
}
async function toEnd(page: Page): Promise<void> {
  for (let i = 2; i <= 7; i++) await on(page, `${i} of 7`);
  await page.keyboard.press("j");
  await expect(page.getByRole("heading", { name: "Seven from your library" })).toBeVisible();
  await expect(stage(page)).toHaveCount(0);
}
/** The file a picture is drawn from, whatever its size: the grid's and the stage's differ. */
const fileOf = (src: string | null) => src?.split("/").at(-1);

test("opens by the rail, the key and the palette, and leaves everything as it was", async ({
  page,
}) => {
  await openStory(page, story("closed"));
  const card = page.locator(".sq-grid [role='option'][data-idx='14']");
  await card.scrollIntoViewIfNeeded();
  await card.click();
  const top = () => page.evaluate(() => document.querySelector(".sq-grid")?.scrollTop);
  const before = await top();
  const back = async () => {
    await expect(page_(page)).toHaveCount(0);
    await expect(card).toHaveAttribute("aria-selected", "true");
    expect(await top()).toBe(before);
  };

  await page.keyboard.press("Shift+ControlOrMeta+r");
  await expect(count(page)).toHaveText("1 of 7");
  await page.keyboard.press("Escape");
  await back();
  await expect(card).toBeFocused();

  await rail(page).click();
  await expect(count(page)).toHaveText("1 of 7");
  await done(page).click();
  await back();

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("redisc");
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText("1 of 7");
  await page.keyboard.press("Space");
  await back();
});

test("leaving gives the grid the focus without a word from React in the console", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // Nothing had the focus before, so the grid itself takes it, and draws at once as it does.
  await openStory(page, story("first"));
  await expect(stage(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-grid [role='option']:focus")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the last one becomes the small picture beside the next one's line", async ({ page }) => {
  await openStory(page, story("first"));
  await expect(why(page)).toHaveText("From May 2025, like Large Turquoise Jar, added yesterday");
  const first = fileOf(await picture(page).getAttribute("src"));
  await on(page, "2 of 7");
  await expect(why(page)).toHaveText(/^From \w+ 20\d\d, like the last one$/);
  await expect.poll(async () => fileOf(await small(page).getAttribute("src"))).toBe(first);
  // It has landed: the copy that travelled is gone, and the small one is there.
  await expect(page.locator(".sq-rediscover-travel > *")).toHaveCount(0);
  await expect(small(page)).toBeVisible();

  await on(page, "1 of 7", "ArrowLeft");
  await expect.poll(async () => fileOf(await picture(page).getAttribute("src"))).toBe(first);
  // Nothing before the first.
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("1 of 7");
});

test("a line that does not fit shortens only the other picture's name", async ({ page }) => {
  await openStory(page, story("long-name"));
  // Wide, and at the window's least width: the dates are whole, and nothing is cut a second time.
  for (const width of [1200, 720]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(why(page)).toHaveText(
      /^From May 2025, like Capriccio: A Palace with a \w[\w ]+\w…, added yesterday$/,
    );
    expect(await why(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  // With no room for a name that says anything, the line does without it.
  await page.addStyleTag({ content: ".sq-rediscover-said { max-width: 280px !important }" });
  await page.setViewportSize({ width: 740, height: 780 });
  await expect(why(page)).toHaveText("From May 2025, like a picture added yesterday");
  // A screen reader hears it whole.
  await expect(stage(page)).toHaveAccessibleName(/Boats and a Distant View of the/);
});

test("a held key goes one on, and quick presses each count", async ({ page }) => {
  await openStory(page, story("first"));
  await page.keyboard.down("j");
  for (let i = 0; i < 5; i++) await page.keyboard.down("j");
  await page.keyboard.up("j");
  await expect(count(page)).toHaveText("2 of 7");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(count(page)).toHaveText("5 of 7");
  await expect(page.locator(".sq-rediscover-travel > *")).toHaveCount(0);
  await expect(small(page)).toBeVisible();
});

test("left half way, it is where it was the same day, and new the next", async ({ page }) => {
  await openStory(page, story("first"));
  await on(page, "2 of 7");
  await on(page, "3 of 7");
  const name = await page.locator(".sq-rediscover-line .sq-rediscover-name").textContent();
  await page.keyboard.press("Escape");
  await rail(page).click();
  await expect(count(page)).toHaveText("3 of 7");
  await expect(page.locator(".sq-rediscover-line .sq-rediscover-name")).toHaveText(name ?? "");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const story = window.__rediscover;
    if (story) story.now = new Date(story.now.getTime() + 86_400_000);
  });
  await rail(page).click();
  await expect(count(page)).toHaveText("1 of 7");
  await expect(page.locator(".sq-rediscover-line .sq-rediscover-name")).not.toHaveText(name ?? "");
});

test("the buttons leave when nobody moves, and the line stays", async ({ page }) => {
  await openStory(page, story("first"));
  await page.mouse.move(600, 400);
  await expect(done(page)).toHaveCSS("opacity", "1");
  const corner = page.locator(".sq-morph .sq-rediscover-corner");
  await expect(corner).toHaveCSS("opacity", "0", { timeout: 6000 });
  await expect(page.locator(".sq-focus-counter")).toHaveCSS("opacity", "0");
  await expect(why(page)).toBeVisible();
  await expect(page.locator(".sq-rediscover-line")).toHaveCSS("opacity", "1");
  await page.mouse.move(640, 420);
  await expect(corner).toHaveCSS("opacity", "1");
  // A pointer that rests on one keeps it.
  await done(page).hover();
  await page.waitForTimeout(2600);
  await expect(corner).toHaveCSS("opacity", "1");
});

test("Delete moves it to the Trash and goes on; Undo brings it back to the stage", async ({
  page,
}) => {
  await openStory(page, story("first"));
  await on(page, "2 of 7");
  const name = (await page.locator(".sq-rediscover-line .sq-rediscover-name").textContent()) ?? "";
  await page.keyboard.press("Backspace");
  await expect(count(page)).toHaveText("2 of 6");
  await expect(page.locator(".sq-rediscover-line .sq-rediscover-name")).not.toHaveText(name);
  await expect(page.getByText("Moved 1 item to Trash")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(count(page)).toHaveText("2 of 7");
  await expect(page.locator(".sq-rediscover-line .sq-rediscover-name")).toHaveText(name);
});

test("the seven together: each opens, closes onto its place, and goes back", async ({ page }) => {
  await openStory(page, story("first"));
  await toEnd(page);
  await expect(tiles(page)).toHaveCount(7);
  await expect(page.getByText("Tomorrow there are seven others.")).toBeVisible();
  // Every one is whole on screen, the last one landed among them.
  for (const tile of await tiles(page).all()) await expect(tile).toBeInViewport({ ratio: 1 });

  const second = tiles(page).nth(1);
  const name = (await second.getAttribute("aria-label")) ?? "";
  await second.click();
  await expect(stage(page)).toHaveAccessibleName(name);
  await expect(count(page)).toHaveText("2 of 7");
  await on(page, "3 of 7");
  await page.keyboard.press("Escape");
  await expect(stage(page)).toHaveCount(0);
  // The one shown last has the focus, for a person at the keyboard.
  await expect(tiles(page).nth(2)).toBeFocused();
  for (const tile of await tiles(page).all()) await expect(tile).toBeVisible();

  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("7 of 7");
  await page.keyboard.press("j");
  await expect(stage(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Another Seven" }).click();
  await expect(count(page)).toHaveText("1 of 7");
  await page.keyboard.press("Escape");
  await expect(page_(page)).toHaveCount(0);
});

test("the seven become a board in one press, which opens with its name to type, and one Undo takes it away", async ({
  page,
}) => {
  await openStory(page, story("first"));
  await toEnd(page);
  const boards = () =>
    page.evaluate(async () => {
      const list = (await window.__rediscover?.client.call("boards.list", {}))?.boards ?? [];
      return list.map((b) => b.name);
    });
  const were = await boards();
  await page.getByRole("button", { name: "Make a Board" }).click();
  await expect(page_(page)).toHaveCount(0);
  const board = page.locator(".sq-board-page:not([data-leaving])");
  await expect(board).toBeVisible();
  // All seven are in view, and the name waits to be typed.
  await expect(board.locator("[data-node-id]")).toHaveCount(7);
  await expect(board.locator(".sq-board-name input")).toBeFocused();
  await expect.poll(boards).toHaveLength(were.length + 1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(boards).toEqual(were);
  await expect(board).toHaveCount(0);
});

test("Command-Z at the end puts a save back in it, and moves nothing", async ({ page }) => {
  await openStory(page, story("first"));
  for (let i = 2; i <= 7; i++) await on(page, `${i} of 7`);
  await page.keyboard.press("Backspace");
  await expect(page.getByRole("heading", { name: "Six from your library" })).toBeVisible();
  await expect(tiles(page)).toHaveCount(6);
  // It was the last one on the stage: there it comes back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(count(page)).toHaveText("7 of 7");
});

test("a set that others change under it holds together", async ({ page }) => {
  await openStory(page, story("first"));
  await on(page, "2 of 7");
  const trash = (which: string) =>
    page.evaluate(async (at) => {
      const story = window.__rediscover;
      const kept = Object.entries(window.__storyPreferencesKept?.initial ?? {}).find(([key]) =>
        key.startsWith("rediscover.day:"),
      )?.[1];
      const set = (JSON.parse(kept ?? "{}") as { set: { id: string }[] }).set;
      const id = set[at === "next" ? 2 : 1]?.id;
      await story?.client.call("items.trash", { ids: [id as never] });
      return id;
    }, which);
  // The next one goes before it was seen: another takes its place, and the day is as long.
  const next = await trash("next");
  await on(page, "3 of 7");
  expect(await page.evaluate(() => window.__storyPreferencesKept?.initial)).not.toEqual({});
  const shown = await page.evaluate(() => {
    const kept = Object.values(window.__storyPreferencesKept?.initial ?? {}).join();
    return kept;
  });
  expect(shown).not.toContain(next);
  // The one before it goes: the line no longer speaks of it once the person has come back to it.
  await page.keyboard.press("Escape");
  await trash("last");
  await rail(page).click();
  await expect(count(page)).toHaveText("2 of 6");
  await expect(why(page)).toHaveText(/^From \w+ 20\d\d$/);
  await expect(small(page)).toHaveCount(0);
});

test("one deleted while it stands there keeps its picture and the way out", async ({ page }) => {
  await openStory(page, story("first"));
  await page.evaluate(async () => {
    const story = window.__rediscover;
    const kept = Object.entries(window.__storyPreferencesKept?.initial ?? {}).find(([key]) =>
      key.startsWith("rediscover.day:"),
    )?.[1];
    const id = (JSON.parse(kept ?? "{}") as { set: { id: string }[] }).set[0]?.id as never;
    await story?.client.call("items.trash", { ids: [id] });
    await story?.client.call("items.deleteForever", { ids: [id] });
  });
  await expect(why(page)).toHaveText("");
  await expect(picture(page)).toBeVisible();
  await expect(done(page)).toBeVisible();
  await page.keyboard.press("j");
  await expect(count(page)).toHaveText("1 of 6");
});

test("a note, a link and a file stand as pages, their line saying what they are", async ({
  page,
}) => {
  for (const [name, kind] of [
    ["a-note", "Note"],
    ["a-link", "Link"],
    ["a-file", "File"],
  ] as const) {
    await openStory(page, story(name));
    await expect(count(page)).toHaveText("3 of 7");
    await expect(page.locator(".sq-rediscover-line .sq-rediscover-name")).toHaveText(kind);
    await expect(why(page)).toHaveText(/^From \w+ 20\d\d, the same week as the last one$/);
    await expect(page.locator(".sq-focus-page")).toBeVisible();
    // No picture to look for others like it.
    await expect(page.getByRole("button", { name: "More Like This" })).toHaveCount(0);
    await on(page, "4 of 7");
    await expect(why(page)).toHaveText(
      new RegExp(`^From \\w+ 20\\d\\d, like the one before the ${kind.toLowerCase()}$`),
    );
  }
});

test("a zoomed picture has the window to itself, and Escape brings the line back first", async ({
  page,
}) => {
  await openStory(page, story("first"));
  const line = page.locator(".sq-rediscover-line");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(line).toHaveCSS("opacity", "0");
  await page.keyboard.press("Escape");
  await expect(line).toHaveCSS("opacity", "1");
  await expect(count(page)).toHaveText("1 of 7");
  await page.keyboard.press("Escape");
  await expect(page_(page)).toHaveCount(0);
});

test("Command-I sets the whole label beside the save, and the day goes on with it", async ({
  page,
}) => {
  await openStory(page, story("first"));
  const label = page.locator(".sq-shell-inspector");
  const line = page.locator(".sq-rediscover-line");
  await expect(label).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+i");
  await expect(label.getByRole("link", { name: "Cleveland Museum of Art" })).toBeVisible();
  await expect(line).toHaveCount(0);
  await on(page, "2 of 7");
  await expect(label).toBeVisible();
  // Escape goes back to the line, and only then out.
  await page.keyboard.press("Escape");
  await expect(line).toBeVisible();
  await expect(label).toHaveCount(0);
  await expect(count(page)).toHaveText("2 of 7");
  await page.keyboard.press("Escape");
  await expect(page_(page)).toHaveCount(0);
  // The next visit begins with the line.
  await rail(page).click();
  await expect(line).toBeVisible();
});

test("More Like This leaves for the whole library's pictures like it", async ({ page }) => {
  await openStory(page, story("first"));
  await page.getByRole("button", { name: "More Like This" }).click();
  await expect(page_(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-search")).toContainText("Like");
});

test("a library too young says when to one who asks by the key, beside a rail in use", async ({
  page,
}) => {
  await openStory(page, story("young"));
  await expect(page.getByRole("heading", { name: "Nothing to rediscover yet" })).toBeVisible();
  await expect(page.getByText("The first are ready on December 2.")).toBeVisible();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(page_(page)).toHaveCount(0);
  await expect(page.locator(".sq-grid [role='option']").first()).toBeVisible();
  await page.keyboard.press("Shift+ControlOrMeta+r");
  await expect(page_(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page_(page)).toHaveCount(0);
});

const rowKept = (page: Page) =>
  page.evaluate(
    () =>
      Object.entries(window.__storyPreferencesKept?.initial ?? {}).find(([key]) =>
        key.startsWith("rediscover.row:"),
      )?.[1],
  );

test("its row comes once something is old enough, and is there from then on", async ({ page }) => {
  await openStory(page, story("young"));
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Days pass with the window open, and it is come back to.
  await page.evaluate(() => {
    if (window.__rediscover) window.__rediscover.now = new Date("2026-12-05T09:00:00Z");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(rail(page)).toBeVisible();
  await expect.poll(() => rowKept(page)).toBe("true");
  // What was old is taken away: the row does not go under a person's eyes.
  await page.evaluate(async () => {
    const story = window.__rediscover;
    const ids = [...(story?.library.tables.item.keys() ?? [])];
    await story?.client.call("items.trash", { ids: ids as never[] });
  });
  await expect(page.locator(".sq-grid [role='option']")).toHaveCount(0);
  await expect(rail(page)).toBeVisible();
});

test("a row there was the last time stands from the first frame, until the next start", async ({
  page,
}) => {
  await openStory(page, story("young"));
  const kept = await page.evaluate(
    () =>
      Object.keys(window.__storyPreferencesKept?.initial ?? {}).find((key) =>
        key.startsWith("rediscover.day:"),
      ) ?? "",
  );
  const key = kept.replace("rediscover.day:", "rediscover.row:");
  await page.addInitScript((k) => {
    window.__storyPreferences = { [k]: "true" };
  }, key);
  await openStory(page, story("young"));
  await expect(rail(page)).toBeVisible();
  // The core says there is nothing: that is for the next start.
  await expect.poll(() => rowKept(page)).toBe("false");
  await expect(rail(page)).toBeVisible();
});

test("going elsewhere leaves it: the search, and a page of the rail's", async ({ page }) => {
  await openStory(page, story("first"));
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page_(page)).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("a screen reader hears the save and its line, each step, and the end", async ({ page }) => {
  await openStory(page, story("first"));
  const name = (await page.locator(".sq-rediscover-line .sq-rediscover-name").textContent()) ?? "";
  await expect(stage(page)).toHaveAccessibleName(
    `${name}. From May 2025, like Large Turquoise Jar, added yesterday`,
  );
  await expect(stage(page)).toBeFocused();
  await tabStaysInside(page, stage(page));
  await on(page, "2 of 7");
  const line = (await why(page).textContent()) ?? "";
  await expect(page.locator("[aria-live='polite']").filter({ hasText: line })).not.toHaveCount(0);
  for (let i = 3; i <= 7; i++) await on(page, `${i} of 7`);
  await page.keyboard.press("j");
  const end = page_(page);
  await expect(end).toHaveAccessibleName("Seven from your library");
  await expect(end).toHaveAccessibleDescription("Tomorrow there are seven others.");
  await expect(end).toBeFocused();
  await tabStaysInside(page, end);
});

test.describe("with Reduce Motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("one crossfades into the next, and nothing travels", async ({ page }) => {
    await openStory(page, story("first"));
    const moved = await page.evaluate(async () => {
      const seen: string[] = [];
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }),
      );
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        for (const a of document.getAnimations())
          for (const k of (a.effect as KeyframeEffect).getKeyframes())
            seen.push(...["transform", "clipPath", "translate", "scale"].filter((p) => p in k));
      }
      return [...new Set(seen)];
    });
    expect(moved).toEqual([]);
    await expect(count(page)).toHaveText("2 of 7");
  });
});

test("an emptied Inbox offers it", async ({ page }) => {
  await openStory(page, story("empty-inbox"));
  await expect(page.getByRole("heading", { name: "The Inbox is empty" })).toBeVisible();
  await page.getByRole("button", { name: "Rediscover" }).click();
  await expect(count(page)).toHaveText("1 of 7");
});

test("Sort and Rediscover make way for each other", async ({ page }) => {
  await openStory(page, "app-sort--playground");
  const sort = page.getByRole("region", { name: "Sort Into Collections" });
  const sorted = await stageOf(page).getAttribute("aria-label");
  await page.keyboard.press("Shift+ControlOrMeta+r");
  await expect(count(page)).toHaveText(/^1 of \d$/);
  await expect(sort).toHaveCount(0);

  await page.keyboard.press("Shift+Meta+i");
  await expect(sort).toBeVisible();
  await expect(page_(page)).toHaveCount(0);
  await expect(stageOf(page)).toHaveAttribute("aria-label", sorted ?? "");
  // The keyboard is Sort's: a number files the save.
  await page.keyboard.press("1");
  await expect(page.locator(".sq-sort-last-words")).toHaveText("Added to Posters");

  await rail(page).click();
  await expect(count(page)).toHaveText(/^1 of \d$/);
  await page.keyboard.press("Escape");
  await expect(stageOf(page)).toHaveCount(0);
  await expect(sort).toHaveCount(0);
  await expect(page.locator(".sq-shell-grid-area")).not.toHaveAttribute("inert");
});

test("an Inbox sorted to its end offers Rediscover, and leaving it gives back the Inbox", async ({
  page,
}) => {
  await openStory(page, "app-sort--emptied");
  await page.locator(".sq-sort-end").getByRole("button", { name: "Rediscover" }).click();
  await expect(count(page)).toHaveText(/^1 of \d$/);
  await page.keyboard.press("Escape");
  await expect(stageOf(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");
});

test("a similar one, from the label, opens in the focused view and not among the day's", async ({
  page,
}) => {
  await openStory(page, story("first"));
  await page.keyboard.press("ControlOrMeta+i");
  await page.locator(".sq-inspector-near").first().click();
  await expect(page_(page)).toHaveCount(0);
  await expect(stage(page)).toBeVisible();
  await expect(count(page)).not.toHaveText(/ of 7$/);
});
