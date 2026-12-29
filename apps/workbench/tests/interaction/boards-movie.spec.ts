import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A board on its way out as a movie: the panel plays the way through it, says how long it is, and
// what it asks of the host, which here makes nothing (Boards.stories.tsx). The file itself is held by
// the smoke check and the shell's tests.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const button = (page: Page) => board(page).getByRole("button", { name: "Export", exact: true });
const panel = (page: Page) => page.locator(".sq-board-export");
const picture = (page: Page) => panel(page).locator(".sq-board-export-picture");
const facts = (page: Page) => panel(page).locator(".sq-board-export-facts");
const press = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true }).click();
const asked = (page: Page, what?: string) =>
  page.evaluate((what) => (window.__boards?.movies ?? []).filter((m) => m.what === what), what);
const toast = (page: Page) => page.locator(".sq-toast");
/** From here on a movie is made only once `made` is called. */
const hold = (page: Page) =>
  page.evaluate(() => {
    if (!window.__boards) return;
    window.__boards.drawing = new Promise((done) => {
      Object.assign(window, { __made: () => done(true) });
    });
  });
const made = (page: Page) => page.evaluate(() => (window as { __made?: () => void }).__made?.());
/** Which stop the small movie is at, or on its way to. */
const stop = (page: Page) =>
  panel(page)
    .locator("[data-stop]")
    .getAttribute("data-stop")
    .then((at) => Number(at));
/** The view the small movie has of the board now. */
const views = (page: Page) =>
  picture(page)
    .locator(".sq-board__world")
    .evaluateAll((all) => all.map((el) => (el as HTMLElement).style.transform).join(" "));

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  await button(page).click();
  await press(page, "Movie");
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("it says how long and about how large it is, and plays the way there", async ({ page }) => {
  await open(page, "present");
  await expect(facts(page).locator("span").first()).toHaveText(
    /^MP4, \d+ (seconds|min.*), about \d+ MB$/,
  );
  await expect(facts(page)).toContainText("3 things outside the frames are not in the movie.");
  // On lines as long as there is room for: the next word would not have fitted.
  const [first, next, room] = await facts(page)
    .getByText("outside the frames")
    .evaluate((el) => {
      const text = el.firstChild as Text;
      const words = [...text.data.matchAll(/[^ ]+/g)].map((m) => {
        const range = document.createRange();
        range.setStart(text, m.index);
        range.setEnd(text, m.index + m[0].length);
        return range.getBoundingClientRect();
      });
      const at = words.findIndex((w) => w.top > (words[0]?.top ?? 0) + 4);
      const box = (el.parentElement as HTMLElement).getBoundingClientRect();
      return [words[at - 1]?.right ?? 0, words[at]?.width ?? 0, box.right];
    });
  expect(next).toBeGreaterThan(0);
  expect(first + next).toBeGreaterThan(room);
  await expect(picture(page)).toHaveAttribute("aria-label", "Movie of A");
  await expect.poll(() => stop(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  // It stands when it is told to, and goes on from there.
  await picture(page).hover();
  await press(page, "Pause");
  const at = await views(page);
  await page.waitForTimeout(300);
  expect(await views(page)).toBe(at);
  await press(page, "Play");
  await expect.poll(() => views(page), { timeout: 15_000 }).not.toBe(at);
});

test("a choice of shape or pace is seen at once, where it was made", async ({ page }) => {
  await open(page, "present");
  const long = await facts(page).textContent();
  const wide = await picture(page).boundingBox();
  expect((wide?.width ?? 0) / (wide?.height ?? 1)).toBeCloseTo(16 / 9, 1);
  await expect.poll(() => stop(page), { timeout: 15_000 }).toBe(1);
  await press(page, "Quick");
  await expect(facts(page)).not.toHaveText(long ?? "");
  expect(await stop(page)).toBeGreaterThanOrEqual(1);
  const tallButton = panel(page).getByRole("button", { name: "Tall", exact: true });
  const under = await tallButton.boundingBox();
  await press(page, "Tall");
  // It stays under the pointer.
  expect(await tallButton.boundingBox()).toEqual(under);
  const tall = await picture(page).boundingBox();
  expect((tall?.height ?? 0) / (tall?.width ?? 1)).toBeCloseTo(16 / 9, 1);
  await press(page, "Square");
  const square = await picture(page).boundingBox();
  expect((square?.height ?? 0) / (square?.width ?? 1)).toBeCloseTo(1, 1);
  await press(page, "Dark");
  await expect(picture(page).locator(".sq-still").first()).toHaveAttribute("data-scheme", "dark");
});

test("with less motion it stands until it is told to play", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "present");
  const play = panel(page).getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeVisible();
  const at = await views(page);
  await page.waitForTimeout(400);
  expect(await views(page)).toBe(at);
  await play.click();
  await expect.poll(() => stop(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
});

test("nothing is made before Save is pressed, and then what was chosen", async ({ page }) => {
  await open(page, "present");
  await press(page, "Tall");
  await press(page, "Quick");
  await press(page, "Dark");
  await panel(page).getByRole("button", { name: "Save…" }).hover();
  await page.waitForTimeout(400);
  expect((await asked(page, "ready")).filter((m) => m.movie)).toHaveLength(0);
  await press(page, "Save…");
  await expect(toast(page)).toContainText("Saved the movie.");
  await expect(panel(page)).toHaveCount(0);
  // Above the board's tools, with nothing chosen.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const at = (part: string) => document.querySelector(part)?.getBoundingClientRect();
        const [toast, tools] = [at(".sq-toast"), at(".sq-board-bar-actions")];
        return toast && tools && Math.round(tools.top - toast.bottom);
      }),
    )
    .toBe(8);
  const [saved] = await asked(page, "save");
  expect(saved?.movie).toMatchObject({
    background: "dark",
    shape: "tall",
    pace: "quick",
    name: "A",
  });
});

test("while it is made it says how far it is, also after the panel closed", async ({ page }) => {
  await open(page, "present");
  await hold(page);
  await press(page, "Save…");
  await expect(facts(page)).toContainText("Making the movie…");
  await page.evaluate(() => window.__boards?.drawn?.({ done: 10, of: 40 }));
  await expect(facts(page)).toContainText("Making the movie, 25%");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  await button(page).click();
  await expect(facts(page)).toContainText("Making the movie, 25%");
  await made(page);
  await expect(toast(page)).toContainText("Saved the movie.");
});

test("it can be stopped, and nothing is said to have failed", async ({ page }) => {
  await open(page, "present");
  await hold(page);
  await press(page, "Save…");
  await press(page, "Stop");
  await expect(panel(page).getByRole("button", { name: "Save…" })).toBeVisible();
  await expect(facts(page)).toContainText("MP4, ");
  await expect(toast(page)).toHaveCount(0);
  expect(await asked(page, "stop")).toHaveLength(1);
});

test("one that would be too long says so and is not saved", async ({ page }) => {
  await open(page, "present-many");
  await expect(facts(page)).toContainText("A movie has 3 minutes at most, and this one would have");
  await expect(panel(page).getByRole("button", { name: "Save…" })).toBeDisabled();
});

/** Hides an item of the open board in the library: the first that lies on a frame. */
const hideOne = (page: Page) =>
  page.evaluate(async () => {
    const { client } = window.__boards ?? {};
    const { boards } = (await client?.call("boards.list", {})) ?? { boards: [] };
    const board = boards.find((b) => b.name === "A");
    if (!client || !board) throw new Error("no board");
    const { nodes } = await client.call("boards.get", { id: board.id });
    const item = nodes.find((n) => n.frameId && n.item?.itemId)?.item?.itemId;
    if (item) await client.call("items.hide", { ids: [item] });
  });

test("what is hidden in the library is in it as on the board, and each panel says so", async ({
  page,
}) => {
  await open(page, "present");
  const pictures = await picture(page).locator("[data-node-id]").count();
  for (const format of ["Movie", "Picture", "PDF"]) {
    await press(page, format);
    await expect(facts(page)).not.toContainText("hidden");
  }
  await press(page, "Movie");
  await hideOne(page);
  for (const format of ["Movie", "Picture", "PDF"]) {
    await press(page, format);
    await expect(facts(page)).toContainText("Includes 1 hidden item");
  }
  await press(page, "Movie");
  await expect(picture(page).locator("[data-node-id]")).toHaveCount(pictures);
});

test("what lies on no frame is not in it", async ({ page }) => {
  await open(page, "present");
  // Every scene that is laid out for it, the board on the way among them.
  const loose = picture(page).getByText("Ask about the paper before showing this!");
  await expect.poll(() => stop(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await expect(loose).toHaveCount(0);
  await expect(picture(page).getByText("Autumn catalogue, first round").first()).toBeAttached();
});
