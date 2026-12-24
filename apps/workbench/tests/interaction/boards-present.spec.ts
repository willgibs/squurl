import { expect, type Page, test } from "@playwright/test";
import type { NodeID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// A board shown to someone: its frames one after another with nothing of Squurl's own around them.
// Where the camera is, is read off the frames themselves.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => page.locator(".sq-board-host > .sq-board");
const sheet = (page: Page) => page.getByRole("dialog", { name: /^Presenting / });
const said = (page: Page) => sheet(page).getByRole("status");
const bar = (page: Page) => sheet(page).getByRole("group", { name: "Presenting" });
const thing = (page: Page, id: string) => board(page).locator(`[data-node-id="${id}"]`).first();
const frame = (n: number) => `nod_${String(n).padStart(26, "0")}`;
const PRESENT = "Alt+Meta+KeyP";

/** The six pages of the story in the order they lie, by what is said of each. */
const PAGES = ["Cover", "Water", "Vessels", "Untitled frame", "Pattern", "What comes next"];

async function open(page: Page, story = "present"): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
/** The camera has come down, and stays. */
async function landed(page: Page): Promise<void> {
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
async function present(page: Page): Promise<void> {
  await page.keyboard.press(PRESENT);
  await expect(sheet(page)).toBeFocused();
  await landed(page);
}
const where = async (page: Page, id: string) => {
  const b = await thing(page, id).boundingBox();
  if (!b) throw new Error("not on screen");
  return b;
};
/** Where the board is looked at from, as it is written on its layer. */
const camera = (page: Page) =>
  surface(page)
    .locator(".sq-board__world")
    .evaluate((el) => (el as HTMLElement).style.transform);
/** Changes the open board as an agent does. */
const byAgent = (page: Page, ops: unknown[]) =>
  page.evaluate(async (change) => {
    const m = window.__boards;
    if (!m) throw new Error("no boards");
    const { boards } = await m.client.call("boards.list", {});
    const id = boards.find((b) => b.name === "A")?.id;
    if (!id) throw new Error("no board");
    await m.agent.call("boards.applyOps", { id, ops: change as never });
  }, ops);

test("goes through the frames as they lie, by keys and by a click", async ({ page }) => {
  await open(page);
  await present(page);
  await expect(said(page)).toHaveText(`${PAGES[0]}, 1 of 6`);
  // The frame fills the window: as large as it can be, in the middle.
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const first = await where(page, frame(1));
  expect(Math.max(first.width / size.width, first.height / size.height)).toBeCloseTo(1, 2);
  expect(first.x + first.width / 2).toBeCloseTo(size.width / 2, 0);

  const go = async (press: () => Promise<void>, to: number) => {
    await press();
    await expect(said(page)).toHaveText(`${PAGES[to - 1]}, ${to} of 6`);
  };
  const key = (name: string) => () => page.keyboard.press(name);
  await go(key("ArrowRight"), 2);
  await go(key("Space"), 3);
  await go(key("Enter"), 4);
  await go(() => page.mouse.click(300, 300), 5);
  await go(key("PageDown"), 6);
  await go(key("ArrowLeft"), 5);
  await go(key("Shift+Space"), 4);
  await go(key("PageUp"), 3);
  await go(key("End"), 6);
  await go(key("Home"), 1);
  await landed(page);
  expect(await where(page, frame(1))).toEqual(first);
});

test("does not go round at the end: it says so and stays", async ({ page }) => {
  await open(page);
  await present(page);
  await page.keyboard.press("End");
  await landed(page);
  await expect(bar(page)).toHaveCSS("opacity", "0");
  const last = await camera(page);
  await page.keyboard.press("ArrowRight");
  await expect(said(page)).toHaveText("What comes next, 6 of 6. This is the last one.");
  await expect(bar(page)).toHaveCSS("opacity", "1");
  await expect(bar(page)).toContainText("6 of 6");
  await landed(page);
  expect(await camera(page)).toBe(last);
});

test("Escape leaves everything as it was: the view, what is chosen, the keys", async ({ page }) => {
  await open(page);
  // Looking at one corner, with a frame chosen by its title.
  await page.locator(".sq-board__title", { hasText: "Vessels" }).click();
  await page.mouse.move(700, 400);
  await page.mouse.wheel(260, 90);
  await landed(page);
  const before = await camera(page);
  await present(page);
  // It begins at the frame that is chosen.
  await expect(said(page)).toHaveText("Vessels, 3 of 6");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  await landed(page);
  expect(await camera(page)).toBe(before);
  await expect(surface(page)).toHaveAttribute("data-selected", "1");
  await expect(board(page).locator(".sq-board-name")).toHaveCSS("opacity", "1");
  // A second Escape is the board's again.
  await page.keyboard.press("Escape");
  await expect(surface(page)).toHaveAttribute("data-selected", "0");
});

test("a board that showed all of itself does so again, in a window of another size", async ({
  page,
}) => {
  await open(page);
  await present(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await landed(page);
  const b = await where(page, frame(1));
  expect(b.width).toBeCloseTo(900, 0);
  await page.keyboard.press("Escape");
  await landed(page);
  for (const n of [1, 6]) {
    const f = await where(page, frame(n));
    expect(f.x).toBeGreaterThan(0);
    expect(f.x + f.width).toBeLessThan(900);
  }
});

test("nothing of Squurl's own is seen, and nothing can be changed", async ({ page }) => {
  await open(page);
  // With everything chosen it begins at the first stop, not at what was made first.
  await page.keyboard.press("ControlOrMeta+a");
  await page.evaluate(() => window.__boards?.sent.splice(0));
  await present(page);
  for (const part of [".sq-board__labels", ".sq-board__overlay"])
    await expect(surface(page).locator(part)).toHaveCSS("opacity", "0");
  for (const part of [".sq-board-name", ".sq-board-zoom", ".sq-board-add"])
    await expect(board(page).locator(part)).toBeHidden();
  for (const key of [
    "Delete",
    "Backspace",
    "t",
    "ControlOrMeta+d",
    "ControlOrMeta+z",
    "ControlOrMeta+a",
    "ControlOrMeta+k",
    "ControlOrMeta+n",
    "Control+t",
  ])
    await page.keyboard.press(key);
  await page.mouse.click(400, 300, { button: "right" });
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(600, 420, { steps: 4 });
  await page.mouse.up();
  await expect(said(page)).toHaveText("Cover, 1 of 6");
  await expect(page.getByRole("menu")).toHaveCount(0);
  const changes = await page.evaluate(() =>
    (window.__boards?.sent ?? [])
      .map((s) => s.command)
      .filter((c) => /applyOps|arrange|undo|redo|create|trash|update/i.test(c)),
  );
  expect(changes).toEqual([]);
});

test("what only reaches into a frame is not shown with it, and what runs out of it runs on", async ({
  page,
}) => {
  await open(page);
  await present(page);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await landed(page);
  await expect(said(page)).toHaveText("Pattern, 5 of 6");
  // The picture of the page before hangs over into this one.
  await expect(page.locator(".sq-node[data-beside]")).toHaveCount(1);
  await expect(page.locator(".sq-node[data-beside]")).toHaveCSS("opacity", "0");
  await page.keyboard.press("ArrowLeft");
  await landed(page);
  // Now it is shown, and lies over the mat where it leaves its own frame.
  await expect(page.locator(".sq-board__world .sq-node[data-beside]")).toHaveCount(0);
  await expect(page.locator(".sq-board__mat-things .sq-node--item")).toHaveCount(4);
});

test("the pointer goes after a moment, and the bar and the window's buttons come with it", async ({
  page,
}) => {
  await open(page);
  const hidden = () => page.evaluate(() => window.__boards?.buttonsHidden.at(-1));
  await page.mouse.move(500, 300);
  await present(page);
  await expect(sheet(page)).toHaveCSS("cursor", "none");
  await expect(bar(page)).toHaveCSS("opacity", "0");
  await expect.poll(hidden).toBe(true);
  await page.mouse.move(540, 320);
  await page.mouse.move(560, 330);
  await expect(bar(page)).toHaveCSS("opacity", "1");
  await expect(sheet(page)).toHaveCSS("cursor", "default");
  expect(await hidden()).toBe(false);
  // Resting on the bar, or on the window's buttons, keeps both.
  for (const at of [[40, 32], null] as const) {
    if (at) await page.mouse.move(...at);
    else await bar(page).getByRole("button", { name: "Next" }).hover();
    await page.waitForTimeout(2300);
    expect(await hidden()).toBe(false);
  }
  await bar(page).getByRole("button", { name: "Next" }).click();
  await expect(said(page)).toHaveText("Water, 2 of 6");
  await bar(page).getByRole("button", { name: "Stop Presenting" }).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await hidden()).toBe(false);
});

test("the show goes on while an agent changes the board", async ({ page }) => {
  await open(page);
  await present(page);
  await page.keyboard.press("ArrowRight");
  await landed(page);
  // Something new on the frame that is shown: the camera stays.
  const before = await camera(page);
  const { x, y } = { x: 1400, y: 560 };
  await byAgent(page, [
    { op: "add", node: { x, y, w: 200, h: 60, text: { text: "New here" }, frameId: frame(2) } },
  ]);
  await expect(board(page).getByText("New here").first()).toBeVisible();
  expect(await camera(page)).toBe(before);
  await expect(page.locator(".sq-toast-viewport")).toBeHidden();
  // The one after it is gone: it is passed over.
  await byAgent(page, [{ op: "remove", id: frame(3) }]);
  await expect(said(page)).toHaveText("Water, 2 of 5");
  await page.keyboard.press("ArrowRight");
  await expect(said(page)).toHaveText("Untitled frame, 3 of 5");
  await landed(page);
  // The one that is shown is gone: on to the next.
  await byAgent(page, [{ op: "remove", id: frame(4) }]);
  await expect(said(page)).toHaveText("Pattern, 3 of 4");
  await landed(page);
  // It moves, and the camera with it.
  await byAgent(page, [{ op: "set", id: frame(5) as NodeID, set: { x: 1500, w: 800 } }]);
  await expect.poll(async () => (await where(page, frame(5))).x).toBeGreaterThan(0);
  await landed(page);
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const f = await where(page, frame(5));
  expect(f.x + f.width / 2).toBeCloseTo(size.width / 2, 0);
  expect(f.height).toBeCloseTo(size.height, 0);
});

test("a board that is deleted while it is shown ends the show, window's buttons and all", async ({
  page,
}) => {
  await open(page);
  await present(page);
  await expect.poll(() => page.evaluate(() => window.__boards?.buttonsHidden.at(-1))).toBe(true);
  await page.evaluate(async () => {
    const m = window.__boards;
    const board = (await m?.client.call("boards.list", {}))?.boards.find((b) => b.name === "A");
    if (board) await m?.agent.call("boards.trash", { ids: [board.id] });
  });
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  expect(await page.evaluate(() => window.__boards?.buttonsHidden.at(-1))).toBe(false);
});

test("with Reduce Motion a stop fades into the next, and nothing travels", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await present(page);
  await expect(surface(page).locator(".sq-board__mat")).not.toHaveAttribute("data-cut");
  const seen = await page.evaluate(async () => {
    const world = document.querySelector<HTMLElement>(".sq-board-host .sq-board__world");
    const curtain = document.querySelector<HTMLElement>(".sq-board-host .sq-board__curtain");
    const cameras = new Set([world?.style.transform]);
    let most = 0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const until = performance.now() + 600;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const at = world?.style.transform;
      // It is another view only behind the curtain.
      if (!cameras.has(at)) most = Number(curtain?.style.opacity);
      cameras.add(at);
    }
    return { views: cameras.size, most };
  });
  expect(seen.views).toBe(2);
  expect(seen.most).toBeGreaterThan(0.9);
  await expect(said(page)).toHaveText("Water, 2 of 6");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
});

test("sent on while it is on its way it turns, without a jump", async ({ page }) => {
  await open(page);
  await present(page);
  const steps = await page.evaluate(async () => {
    const world = document.querySelector<HTMLElement>(".sq-board-host .sq-board__world");
    const at = () => new DOMMatrixReadOnly(world?.style.transform ?? "").e;
    const press = (key: string) =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const out: { t: number; x: number }[] = [];
    press("ArrowRight");
    const t0 = performance.now();
    let back = false;
    while (performance.now() - t0 < 1600) {
      await new Promise(requestAnimationFrame);
      const t = performance.now() - t0;
      out.push({ t, x: at() });
      if (!back && t > 300) {
        back = true;
        press("ArrowLeft");
      }
    }
    return out;
  });
  const speeds = steps.slice(1).map((s, i) => {
    const was = steps[i] ?? s;
    return Math.abs(s.x - was.x) / Math.max(4, s.t - was.t);
  });
  // The whole way is some 1,400 px: a jump would be hundreds of them in one frame.
  expect(Math.max(...speeds)).toBeLessThan(8);
  await expect(said(page)).toHaveText("Cover, 1 of 6");
});

test("a closer look stays inside the frame, and the next step leaves it", async ({ page }) => {
  await open(page);
  await present(page);
  const whole = await where(page, frame(1));
  await page.keyboard.press("ControlOrMeta+=");
  await landed(page);
  const closer = await where(page, frame(1));
  expect(closer.width).toBeCloseTo(whole.width * 1.5, 0);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(-4000, 0);
  await landed(page);
  expect((await where(page, frame(1))).x).toBeCloseTo(0, 0);
  await page.keyboard.press("ControlOrMeta+-");
  await page.keyboard.press("ControlOrMeta+-");
  await landed(page);
  expect((await where(page, frame(1))).width).toBeCloseTo(whole.width, 0);
  await page.keyboard.press("ControlOrMeta+=");
  await page.keyboard.press("ArrowRight");
  await expect(said(page)).toHaveText("Water, 2 of 6");
});

test("videos and animated pictures of the frame that is shown play, the others rest", async ({
  page,
}) => {
  await open(page, "present-moving");
  const moving = page.locator(".sq-board__world .sq-board-moving");
  await expect(moving).toHaveCount(0);
  await present(page);
  await expect(moving).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  const video = page.locator("video.sq-board-moving[data-loaded]");
  await expect(video).toHaveCount(1);
  expect(await video.evaluate((v: HTMLVideoElement) => [v.muted, v.paused])).toEqual([true, false]);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("img.sq-board-moving[data-loaded]")).toHaveCount(1);
  await expect(video).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(moving).toHaveCount(0);
});

test("without frames it shows the whole board, then its pictures", async ({ page }) => {
  await open(page, "present-pictures");
  await present(page);
  await expect(said(page)).toHaveText("Whole board, 1 of 8");
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await expect(said(page)).toHaveText(/, 2 of 8$/);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
});

test("is offered where there is something to show: bar, menu, palette", async ({ page }) => {
  await open(page);
  await board(page).getByRole("button", { name: "Present", exact: true }).click();
  await expect(said(page)).toHaveText("Cover, 1 of 6");
  await page.keyboard.press("Escape");
  await landed(page);
  // From the menu of a frame, at that frame.
  await page.locator(".sq-board__title", { hasText: "Pattern" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Present/ }).click();
  await expect(said(page)).toHaveText("Pattern, 5 of 6");
  await expect(sheet(page)).toBeFocused();
  await page.keyboard.press(PRESENT);
  await expect(sheet(page)).toHaveCount(0);
  await landed(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: /^Present/ }).click();
  await expect(said(page)).toHaveText("Cover, 1 of 6");
  await page.keyboard.press("Escape");

  await openStory(page, "app-boards--open-empty");
  await expect(surface(page)).toBeVisible();
  await page.keyboard.press(PRESENT);
  await page.mouse.click(300, 500, { button: "right" });
  await expect(page.getByRole("menuitem", { name: "Fit Board" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^Present/ })).toHaveCount(0);
  await expect(sheet(page)).toHaveCount(0);
});
