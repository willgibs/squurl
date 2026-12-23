import { expect, type Locator, type Page, test } from "@playwright/test";
import type { BoardID, BoardNode } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// An agent at work on the board a person has open: seen as it happens, stopped and taken back there.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const capsule = (page: Page) => board(page).locator(".sq-agent-capsule");
const hand = (page: Page) => board(page).locator(".sq-board__hand");
const controls = (page: Page) => board(page).locator(".sq-board-controls");

const nodes = (page: Page): Promise<BoardNode[]> =>
  page.evaluate(async () => {
    const m = window.__boards;
    if (!m) throw new Error("no story");
    const { boards } = await m.client.call("boards.list", {});
    const id = boards.find((b) => b.name === "Poster wall")?.id as BoardID;
    return (await m.client.call("boards.get", { id })).nodes;
  });
/** One call, as `edit_board` sends it. */
const arrange = (page: Page, layout: "grid" | "columns" | "rows") =>
  page.evaluate(async (layout) => {
    const m = window.__boards;
    if (!m) throw new Error("no story");
    const { boards } = await m.client.call("boards.list", {});
    const id = boards.find((b) => b.name === "Poster wall")?.id as BoardID;
    await m.agent.call("boards.arrange", { id, layout });
  }, layout);
const places = (all: BoardNode[]) => all.map((n) => [n.id, n.x, n.y, n.w, n.h]);

async function open(page: Page): Promise<void> {
  await openStory(page, "app-boards--open");
  await expect(surface(page)).toBeFocused();
  await still(page);
}
/** Until the view has stopped traveling. */
async function still(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("one call is played under the agent's hand while the capsule says who arranges", async ({
  page,
}) => {
  await open(page);
  await expect(capsule(page)).toHaveCount(0);
  const before = await nodes(page);
  await arrange(page, "grid");
  await expect(capsule(page)).toContainText("Claude Desktop");
  await expect(capsule(page)).toContainText("is arranging");
  await expect(hand(page)).toHaveAttribute("data-shown", "");
  await expect(hand(page)).toContainText("Claude Desktop");
  expect(places(await nodes(page))).not.toEqual(places(before));
  // The person has gone still, so the controls leave; who is at work stays in sight.
  await expect(controls(page)).toHaveAttribute("data-idle", "true");
  await expect(board(page).locator(".sq-board-zoom")).toHaveCSS("opacity", "0");
  await expect(board(page).locator(".sq-board-agents")).toHaveCSS("opacity", "1");
  // The hand goes when the work is done, and so does the capsule.
  await expect(hand(page)).not.toHaveAttribute("data-shown", "", { timeout: 8000 });
  await expect(capsule(page)).toHaveCount(0, { timeout: 15_000 });
});

test("the controls leave together, and only the capsule stays", async ({ page }) => {
  await open(page);
  // Their fade is held as it begins and gone through step by step: a machine too busy to draw more
  // than one frame of it is asked the same.
  const fade = controls(page).evaluate(
    (el) =>
      new Promise<number[][]>((done) => {
        const parts = [".sq-board-name", ".sq-board-zoom", ".sq-board-add"].map(
          (s) => el.querySelector(s) as Element,
        );
        const watch = new MutationObserver(() => {
          if (!el.hasAttribute("data-idle") || !el.querySelector(".sq-agent-capsule")) return;
          watch.disconnect();
          const fades = parts.flatMap((part) => part.getAnimations());
          for (const f of fades) f.pause();
          const end = Math.max(...fades.map((f) => Number(f.effect?.getComputedTiming().endTime)));
          const seen: number[][] = [];
          for (let step = 0; step <= 10; step += 1) {
            for (const f of fades) f.currentTime = (end * step) / 10;
            seen.push(parts.map((part) => Number(getComputedStyle(part).opacity)));
          }
          for (const f of fades) f.finish();
          done(seen);
        });
        watch.observe(el, { attributes: true, attributeFilter: ["data-idle"] });
      }),
  );
  await page.mouse.move(640, 500);
  await arrange(page, "grid");
  const seen = await fade;
  expect(seen[0]).toEqual([1, 1, 1]);
  expect(seen.at(-1)).toEqual([0, 0, 0]);
  for (const f of seen) expect(Math.max(...f) - Math.min(...f)).toBeLessThan(0.05);
  await expect(controls(page)).toHaveAttribute("data-idle", "true");
  await expect(board(page).locator(".sq-board-agents")).toHaveCSS("opacity", "1");
});

test("the capsule opens what the agent just did, and one Undo there takes the call back", async ({
  page,
}) => {
  await open(page);
  const before = places(await nodes(page));
  await arrange(page, "columns");
  await capsule(page)
    .getByRole("button", { name: /is arranging/ })
    .click();
  const pop = page.getByRole("dialog", { name: "Agents" });
  await expect(pop).toContainText("Arranged board Poster wall");
  // One popover: the toolbar under the board opens none of its own.
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await pop.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => places(await nodes(page))).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await expect(board(page)).toBeVisible();
});

test("Pause stops the agent, and the board stays as it is", async ({ page }) => {
  await open(page);
  await arrange(page, "grid");
  await capsule(page).getByRole("button", { name: "Pause" }).click();
  await expect(capsule(page)).toHaveCount(0);
  const paused = places(await nodes(page));
  await expect(arrange(page, "rows")).rejects.toThrow();
  expect(places(await nodes(page))).toEqual(paused);
});

test("the person goes on while the agent works", async ({ page }) => {
  await open(page);
  const id = (await nodes(page)).find((n) => n.item)?.id as string;
  await arrange(page, "columns");
  await expect(hand(page)).toHaveAttribute("data-shown", "");
  // It has found its place while others are still on their way.
  const thing = board(page).locator(`[data-node-id="${id}"]`);
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await thing.boundingBox());
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  const b = await box(thing);
  const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(thing).toHaveAttribute("aria-selected", "true");
  const sent = await page.evaluate(
    () => (window.__boards?.sent ?? []).filter((s) => s.command === "boards.applyOps").length,
  );
  expect(sent).toBe(1);
});

/**
 * What each frame draws from now on, one entry for each change. Asked for once a frame's own
 * callbacks have run, just before it is drawn (when a size that changed is reported): between two
 * frames the page can hold what nobody is shown.
 */
const drawn = (page: Page) =>
  board(page).evaluateHandle((el) => {
    const states: string[] = [];
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.cssText = "position: fixed; height: 0; visibility: hidden";
    new ResizeObserver(() => {
      const now = JSON.stringify(
        [...el.querySelectorAll("[data-node-id]")].map((thing) => {
          const { x, y, width } = thing.getBoundingClientRect();
          const { opacity } = getComputedStyle(thing);
          return [thing.getAttribute("data-node-id"), x, y, width, opacity];
        }),
      );
      if (now !== states.at(-1)) states.push(now);
    }).observe(probe);
    let wide = false;
    const next = () => {
      wide = !wide;
      probe.style.width = wide ? "2px" : "1px";
      requestAnimationFrame(next);
    };
    next();
    return states;
  });

test("with Reduce Motion only the result is seen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const states = await drawn(page);
  await expect.poll(() => states.evaluate((s) => s.length)).toBe(1);
  await arrange(page, "grid");
  await expect(capsule(page)).toContainText("is arranging");
  // The view is fitted to the new places in the frame that first shows them.
  await still(page);
  // Every thing is in its place from the first moment, and none is on its way there. A picture may
  // still fade in within its thing as its file arrives.
  const underWay = await board(page)
    .locator("[data-node-id]")
    .evaluateAll(
      (all) => all.filter((el) => el.getAnimations().some((a) => a.playState === "running")).length,
    );
  expect(underWay).toBe(0);
  await page.waitForTimeout(700);
  // The board before, and the result: nothing between them, and nothing after.
  expect(await states.evaluate((s) => s.length)).toBe(2);
});

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("not on screen");
  return b;
};

/** The view: how large things are shown, and from where. */
const view = (page: Page) =>
  board(page)
    .locator(".sq-board__world")
    .evaluate((el) => (el as HTMLElement).style.transform);
/** Everything on the board is within the window, clear of its edges. */
const allInView = async (page: Page) => {
  const all = await surface(page).boundingBox();
  if (!all) throw new Error("no board");
  const boxes = await board(page)
    .locator("[data-node-id]")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  return boxes.every(
    (b) =>
      b.left >= all.x &&
      b.right <= all.x + all.width &&
      b.top >= all.y &&
      b.bottom <= all.y + all.height,
  );
};
const played = (page: Page) => expect(board(page).locator("[data-in-hand]")).toHaveCount(0);

test("the outline of what the agent has in hand is the thing's own", async ({ page }) => {
  await open(page);
  await arrange(page, "grid");
  const inHand = board(page).locator("[data-node-id][data-in-hand]");
  await expect(inHand).toHaveCount(1);
  await expect(inHand).toHaveCSS("outline-style", "solid");
  // None is drawn beside it.
  await expect(board(page).locator(".sq-board__held")).not.toHaveAttribute("d", /./);
  // Nothing whose turn has not come lies over it.
  const above = await board(page)
    .locator("[data-node-id]")
    .evaluateAll((all) => {
      const z = (el: Element) => Number((el as HTMLElement).style.zIndex);
      const mine = all.find((el) => el.hasAttribute("data-in-hand"));
      const still = all.filter((el) => el.getAnimations().every((a) => Number(a.currentTime) < 0));
      return mine ? still.filter((el) => el !== mine && z(el) > z(mine)).length : -1;
    });
  expect(above).toBe(0);
  await played(page);
});

test("a board that showed everything shows everything again when the call has played", async ({
  page,
}) => {
  await open(page);
  expect(await allInView(page)).toBe(true);
  const before = await view(page);
  await arrange(page, "grid");
  // The view stands still while the things are on their way.
  await expect(board(page).locator("[data-in-hand]")).toHaveCount(1);
  expect(await view(page)).toBe(before);
  await expect.poll(() => view(page)).not.toBe(before);
  await still(page);
  expect(await allInView(page)).toBe(true);
  // And again when the call is taken back.
  await capsule(page)
    .getByRole("button", { name: /is arranging/ })
    .click();
  await page.getByRole("dialog", { name: "Agents" }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => view(page)).toBe(before);
});

test("the view waits for a person in the middle of something, and leaves one they chose", async ({
  page,
}) => {
  await open(page);
  const before = await view(page);
  const id = (await nodes(page)).find((n) => n.item)?.id as string;
  const thing = await box(board(page).locator(`[data-node-id="${id}"]`));
  await page.mouse.move(thing.x + thing.width / 2, thing.y + thing.height / 2);
  await page.mouse.down();
  await page.mouse.move(thing.x + thing.width / 2 + 30, thing.y + thing.height / 2 + 30, {
    steps: 3,
  });
  await arrange(page, "grid");
  await expect(board(page).locator("[data-in-hand]")).toHaveCount(1);
  await played(page);
  // Longer than the hand stays: nothing else would draw the board again.
  await page.waitForTimeout(3000);
  expect(await view(page)).toBe(before);
  await page.mouse.up();
  await expect.poll(() => view(page)).not.toBe(before);
  await still(page);
  expect(await allInView(page)).toBe(true);

  await page.mouse.wheel(0, 260);
  await still(page);
  const chosen = await view(page);
  expect(await allInView(page)).toBe(false);
  await arrange(page, "columns");
  await expect(board(page).locator("[data-in-hand]")).toHaveCount(1);
  await played(page);
  await page.waitForTimeout(600);
  expect(await view(page)).toBe(chosen);
});

for (const width of [1600, 1280, 1060, 900, 720]) {
  test(`at ${width} px the capsule stands clear of the other controls`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await open(page);
    await page.mouse.move(width / 2, 400);
    for (const library of [false, true]) {
      if (library) await board(page).getByRole("button", { name: "Add", exact: true }).click();
      await arrange(page, library ? "columns" : "grid");
      await expect(capsule(page)).toBeVisible();
      await page.mouse.move(width / 3, library ? 420 : 410);
      const mine = await box(capsule(page));
      expect(mine.x).toBeGreaterThanOrEqual(0);
      expect(mine.x + mine.width).toBeLessThanOrEqual(width);
      for (const other of [
        ".sq-board-name",
        ".sq-board-zoom",
        ".sq-board-add",
        ".sq-board-library",
      ]) {
        const el = board(page).locator(other);
        if ((await el.count()) === 0 || !(await el.isVisible())) continue;
        const b = await box(el);
        const clear =
          b.x >= mine.x + mine.width ||
          mine.x >= b.x + b.width ||
          b.y >= mine.y + mine.height ||
          mine.y >= b.y + b.height;
        expect(clear, `${other} ${library ? "with" : "without"} the library`).toBe(true);
      }
    }
  });
}
