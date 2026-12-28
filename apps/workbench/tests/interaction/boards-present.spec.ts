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
  // The board hears of it a frame later, and stands still until then.
  await expect.poll(async () => (await where(page, frame(1))).width).toBeCloseTo(900, 0);
  await landed(page);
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

test("the host hears of a show from its start to its end, once each", async ({ page }) => {
  await open(page);
  const heard = () => page.evaluate(() => window.__boards?.presenting);
  expect(await heard()).toEqual([]);
  await present(page);
  expect(await heard()).toEqual([true]);
  // Not at each stop, nor as the pointer comes and goes.
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await page.mouse.move(540, 320);
  await page.mouse.move(560, 330);
  await expect(bar(page)).toHaveCSS("opacity", "1");
  expect(await heard()).toEqual([true]);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  expect(await heard()).toEqual([true, false]);
  await present(page);
  // The bar takes a press once the pointer has brought it back.
  await page.mouse.move(540, 320);
  await page.mouse.move(560, 330);
  await bar(page).getByRole("button", { name: "Stop Presenting" }).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await heard()).toEqual([true, false, true, false]);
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
  expect(await page.evaluate(() => window.__boards?.presenting)).toEqual([true, false]);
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
  // Each place with the time of the frame it was drawn for, which is the clock the camera goes by.
  // When a script gets to run says nothing of that on a busy machine.
  const steps = await page.evaluate(async () => {
    const world = document.querySelector<HTMLElement>(".sq-board-host .sq-board__world");
    const at = () => new DOMMatrixReadOnly(world?.style.transform ?? "").e;
    const press = (key: string) =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const out: { t: number; x: number }[] = [];
    const { port1, port2 } = new MessageChannel();
    let [frame, first, back] = [0, 0, false];
    // After all that a frame runs: the camera's own part is among it, before this one's or after.
    port1.onmessage = () => {
      if (out.at(-1)?.t !== frame) out.push({ t: frame, x: at() });
    };
    press("ArrowRight");
    await new Promise<void>((done) => {
      const each = (now: number) => {
        frame = now;
        first ||= now;
        port2.postMessage(0);
        if (!back && now - first > 300) {
          back = true;
          press("ArrowLeft");
        }
        if (now - first < 1600) requestAnimationFrame(each);
        else done();
      };
      requestAnimationFrame(each);
    });
    return out;
  });
  const speeds = steps.slice(1).map((s, i) => {
    const was = steps[i] ?? s;
    return Math.abs(s.x - was.x) / (s.t - was.t);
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

/** What is seen of what stands in a frame now, and whether all of it is in the window. */
const inSight = (page: Page, of: string) =>
  surface(page).evaluate((root, id) => {
    const boxOf = (el: Element) => el.getBoundingClientRect();
    const f = root.querySelector(`.sq-board__world [data-node-id="${id}"]`);
    if (!f) return [];
    const held = boxOf(f);
    const all = [
      ...root.querySelectorAll<HTMLElement>(".sq-board__world .sq-node:not(.sq-node--frame)"),
    ];
    return all.flatMap((el) => {
      const b = boxOf(el);
      const [x, y] = [b.left + b.width / 2, b.top + b.height / 2];
      if (x < held.left || x > held.right || y < held.top || y > held.bottom) return [];
      if (getComputedStyle(el).opacity === "0") return [];
      if (b.right <= 0 || b.bottom <= 0 || b.left >= innerWidth || b.top >= innerHeight) return [];
      const whole = b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight;
      return [{ id: el.dataset.nodeId, picture: el.matches(".sq-node--item"), whole, w: b.width }];
    });
  }, of);

for (const { title, at, pictures, name, size } of [
  { title: "The strip", at: 2, pictures: 12, name: "wide", size: { width: 1280, height: 800 } },
  { title: "The strip", at: 2, pictures: 12, name: "narrow", size: { width: 760, height: 720 } },
  { title: "The column", at: 3, pictures: 7, name: "wide", size: { width: 1280, height: 800 } },
])
  test(`a very long frame is seen whole, then by whole pictures along it, and back: ${title}, ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page, "present-long");
    // It begins at the frame that is chosen.
    await page.locator(".sq-board__title", { hasText: title }).click();
    await present(page);
    // Whole at first, so that one knows what it is.
    await expect(said(page)).toHaveText(`${title}, ${at} of 4`);
    const whole = await inSight(page, frame(at));
    expect(whole.filter((t) => t.picture)).toHaveLength(pictures);
    expect(whole.every((t) => t.whole)).toBe(true);
    const cameras = [await camera(page)];

    // Then its pictures, each at one step, none of them cut and all of them larger.
    const seen: unknown[] = [];
    await page.keyboard.press("ArrowRight");
    await expect(said(page)).toHaveText(new RegExp(`^${title}, ${at} of 4, part 1 of \\d+$`));
    const of = Number((await said(page).textContent())?.match(/part 1 of (\d+)/)?.[1]);
    expect(of).toBeGreaterThan(2);
    // In a narrow window there are many, each a travel: some of them, and along.test.ts has them all.
    const gone = Math.min(of, 7);
    for (let step = 1; step <= gone; step++) {
      if (step > 1) await page.keyboard.press(step % 2 ? "Space" : "PageDown");
      await expect(said(page)).toHaveText(`${title}, ${at} of 4, part ${step} of ${of}`);
      await landed(page);
      const pictured = async () => (await inSight(page, frame(at))).filter((t) => t.picture);
      // What belongs to the other steps has faded.
      await expect.poll(async () => (await pictured()).filter((t) => !t.whole)).toEqual([]);
      const now = await pictured();
      expect(now.length).toBeGreaterThan(0);
      for (const t of now) {
        expect(t.w).toBeGreaterThan(2 * (whole.find((o) => o.id === t.id)?.w ?? 0));
        seen.push(t.id);
      }
      // The count is of the frames.
      await expect(bar(page)).toContainText(`${at} of 4`);
      cameras.push(await camera(page));
    }
    expect(new Set(seen).size).toBe(seen.length);
    if (gone === of) {
      expect(seen).toHaveLength(pictures);
      // On to the next frame, and back to the last step.
      await page.keyboard.press("ArrowRight");
      await expect(said(page)).toHaveText(`${at === 2 ? "The column" : "After"}, ${at + 1} of 4`);
      await page.keyboard.press("ArrowLeft");
      await landed(page);
      expect(await camera(page)).toBe(cameras[of]);
    }
    // Back by the same places.
    for (const step of [gone - 1, gone - 2]) {
      await page.keyboard.press("ArrowLeft");
      await expect(said(page)).toHaveText(`${title}, ${at} of 4, part ${step} of ${of}`);
      await landed(page);
      expect(await camera(page)).toBe(cameras[step]);
    }
  });

test("a heading over the first pictures counts into what is centered", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 760 });
  await open(page, "present-long");
  await page.locator(".sq-board__title", { hasText: "The strip" }).click();
  await present(page);
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await expect(said(page)).toHaveText(/part 1 of/);
  const sides = await surface(page).evaluate((root) => {
    // Words where they are drawn: their boxes are wider.
    const drawn = (el: HTMLElement) => {
      const words = el.querySelector(".sq-node__words");
      if (!words) return [el.getBoundingClientRect()];
      const range = document.createRange();
      range.selectNodeContents(words);
      return [...range.getClientRects()];
    };
    const seen = [
      ...root.querySelectorAll<HTMLElement>(
        ".sq-board__world .sq-node:not(.sq-node--frame, [data-beside])",
      ),
    ]
      .flatMap(drawn)
      .filter((b) => b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight);
    return [
      Math.min(...seen.map((b) => b.left)),
      innerWidth - Math.max(...seen.map((b) => b.right)),
    ];
  });
  const [left = 0, right = 0] = sides;
  expect(left).toBeGreaterThan(20);
  expect(Math.abs(left - right)).toBeLessThan(3);
});

test("along a long frame the way is level, with nothing around the frame in sight", async ({
  page,
}) => {
  await open(page, "present-long");
  await present(page);
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
  await landed(page);
  await expect(said(page)).toHaveText(/part 1 of/);
  const way = await page.evaluate(async () => {
    const world = document.querySelector<HTMLElement>(".sq-board-host .sq-board__world");
    const ground = document.querySelector<HTMLElement>(".sq-board-host .sq-board__mat-ground");
    const out: { zoom: number; y: number; mat: number }[] = [];
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const until = performance.now() + 1200;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const { a, f } = new DOMMatrixReadOnly(world?.style.transform ?? "");
      out.push({ zoom: a, y: f, mat: Number(ground?.style.opacity) });
    }
    return out;
  });
  const [first] = way;
  for (const at of way) {
    expect(at.zoom).toBeCloseTo(first?.zoom ?? 0, 3);
    expect(at.y).toBeCloseTo(first?.y ?? 0, 0);
    expect(at.mat).toBe(1);
  }
});

test("a step along a long frame stays where it is while an agent or the window changes it", async ({
  page,
}) => {
  await open(page, "present-long");
  await present(page);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowRight");
    await landed(page);
  }
  await expect(said(page)).toHaveText(/^The strip, 2 of 4, part 3 of/);
  const middle = async () => {
    const seen = (await inSight(page, frame(2))).filter((t) => t.picture);
    return seen.map((t) => t.id);
  };
  const before = await middle();
  // Far off at its end something comes: the pictures here stay.
  await byAgent(page, [
    {
      op: "add",
      node: { x: 5900, y: 1030, w: 120, h: 380, color: { color: "#336699" }, frameId: frame(2) },
    },
  ]);
  await landed(page);
  await expect.poll(middle).toEqual(before);
  // A closer look is one at this step, and ends at it.
  await page.keyboard.press("ControlOrMeta+=");
  await landed(page);
  await page.keyboard.press("ControlOrMeta+0");
  await landed(page);
  await expect.poll(middle).toEqual(before);
  // In a window with less room one of them is still what is seen.
  await page.setViewportSize({ width: 560, height: 700 });
  await landed(page);
  await expect.poll(async () => (await middle()).some((id) => before.includes(id))).toBe(true);
  // Shown whole again where it is no longer a long one.
  await byAgent(page, [{ op: "set", id: frame(2) as NodeID, set: { h: 6000 } }]);
  await expect(said(page)).toHaveText("The strip, 2 of 4");
});

test("with Reduce Motion the steps along a long frame fade too", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "present-long");
  await present(page);
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(surface(page).locator(".sq-board__mat")).not.toHaveAttribute("data-cut");
  }
  await expect(said(page)).toHaveText(/part 1 of/);
  const views = await page.evaluate(async () => {
    const world = document.querySelector<HTMLElement>(".sq-board-host .sq-board__world");
    const curtain = document.querySelector<HTMLElement>(".sq-board-host .sq-board__curtain");
    const seen = new Map([[world?.style.transform, 1]]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const until = performance.now() + 600;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const at = world?.style.transform;
      if (!seen.has(at)) seen.set(at, Number(curtain?.style.opacity));
    }
    return [...seen.values()];
  });
  expect(views).toHaveLength(2);
  expect(views[1]).toBeGreaterThan(0.9);
});

test("a video runs on over the edge of its frame as a picture does, and plays there", async ({
  page,
}) => {
  await open(page, "present-moving");
  // The video of the second page and the picture beside it hang over the frame's lower edge.
  const [video, picture] = await page.evaluate(async (held) => {
    const m = window.__boards;
    const id = (await m?.client.call("boards.list", {}))?.boards.find((b) => b.name === "A")?.id;
    if (!m || !id) throw new Error("no board");
    const { nodes, items } = await m.client.call("boards.get", { id });
    const own = nodes.filter((n) => n.frameId === held && n.item);
    const plays = (n: (typeof own)[number]) =>
      items.find((i) => i.id === n.item?.itemId)?.kind === "video";
    const [v, p] = [own.find(plays), own.find((n) => !plays(n))];
    if (!v || !p) throw new Error("no video there");
    await m.agent.call("boards.applyOps", {
      id,
      ops: [
        { op: "set", id: v.id, set: { x: 1400, y: 640, w: 380, h: 300 } },
        { op: "set", id: p.id, set: { x: 1900, y: 640, w: 380, h: 300 } },
      ],
    });
    return [v.id, p.id];
  }, frame(2));
  await present(page);
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await expect(page.locator("video.sq-board-moving[data-loaded]")).toHaveCount(1);
  // The still fades out under it.
  await page.waitForTimeout(400);
  const edge = await where(page, frame(2));
  const bottom = edge.y + edge.height;
  for (const id of [video, picture]) {
    const b = await where(page, id as string);
    expect(b.y + b.height).toBeGreaterThan(bottom + 40);
    // Just inside the edge, just outside of it, and out there beside the picture.
    const [inside, outside, beside] = await colorsAt(page, [
      { x: b.x + 40, y: bottom - 4, w: b.width - 80 },
      { x: b.x + 40, y: bottom + 3, w: b.width - 80 },
      { x: b.x + b.width + 50, y: bottom + 3, w: 20 },
    ]);
    expect(off(inside, outside)).toBeLessThan(12);
    expect(off(outside, beside)).toBeGreaterThan(60);
  }
  // It is the video itself that is seen there, no still of it over it.
  const laid = page.locator(".sq-board__mat-things .sq-node--item");
  await expect(laid.locator("img")).not.toHaveCount(0);
  expect(await laid.evaluateAll((all) => all.filter((el) => !el.firstElementChild).length)).toBe(4);
});

type Color = readonly [number, number, number];
const off = (a: Color | undefined, b: Color | undefined) =>
  a && b ? Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0)))) : Number.NaN;
/** The color on screen along each of these lines, on the whole. */
async function colorsAt(
  page: Page,
  lines: readonly { x: number; y: number; w: number }[],
): Promise<Color[]> {
  const shot = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ({ png, at }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const [width, height] = [img.width, img.height];
      const g = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d");
      if (!g) throw new Error("no canvas");
      g.drawImage(img, 0, 0);
      const k = width / innerWidth;
      return at.map(({ x, y, w }) => {
        const all = g.getImageData(Math.round(x * k), Math.round(y * k), Math.round(w * k), 1).data;
        const mean = (c: number) =>
          all.filter((_, i) => i % 4 === c).reduce((a, v) => a + v, 0) / (all.length / 4);
        return [mean(0), mean(1), mean(2)] as const;
      });
    },
    { png: shot, at: lines },
  );
}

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

test("a picture in the corner of a frame has a square corner there while it is shown", async ({
  page,
}) => {
  await open(page);
  const { box, itemId } = await page.evaluate(async (id) => {
    const { client } = window.__boards ?? {};
    const { boards } = (await client?.call("boards.list", {})) ?? { boards: [] };
    const board = boards.find((b) => b.name === "A");
    if (!client || !board) throw new Error("no board");
    const { nodes } = await client.call("boards.get", { id: board.id });
    const at = nodes.find((n) => n.id === id);
    return {
      box: { x: at?.x ?? 0, y: at?.y ?? 0, w: at?.w ?? 0, h: at?.h ?? 0 },
      itemId: nodes.flatMap((n) => n.item?.itemId ?? [])[0],
    };
  }, frame(1));
  const corner = `nod_7${"9".repeat(25)}`;
  const [w, h] = [box.w / 4, box.h / 3];
  const place = { x: box.x + box.w - w, y: box.y + box.h - h, w, h };
  await byAgent(page, [
    { op: "add", node: { id: corner, frameId: frame(1), z: 9000, ...place, item: { itemId } } },
  ]);
  const corners = () =>
    thing(page, corner).evaluate((el) => {
      const s = getComputedStyle(el);
      return [
        s.borderTopLeftRadius,
        s.borderTopRightRadius,
        s.borderBottomRightRadius,
        s.borderBottomLeftRadius,
      ].map((r) => Number.parseFloat(r) > 0);
    });
  await expect(thing(page, corner)).toBeVisible();
  expect(await corners()).toEqual([true, true, true, true]);
  await present(page);
  await expect.poll(corners).toEqual([true, true, false, true]);
  // On the board it is a card again.
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect.poll(corners).toEqual([true, true, true, true]);
});

test("what lies on no frame is not seen while the board is presented, and is back after", async ({
  page,
}) => {
  await open(page);
  const note = board(page)
    .locator(".sq-node")
    .filter({ hasText: "Ask about the paper before showing this!" })
    .first();
  const shown = () => note.evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect(note).toBeVisible();
  expect(await shown()).toBe(1);
  await present(page);
  /** The most that was seen of it in any frame until the camera is down again. */
  const seenOnTheWay = async (key: string) => {
    const most = page.evaluate(async () => {
      const root = document.querySelector(".sq-board-host > .sq-board") as HTMLElement;
      const all = () =>
        [...document.querySelectorAll<HTMLElement>(".sq-board-host .sq-node")].filter((el) =>
          el.textContent?.includes("Ask about the paper"),
        );
      const next = () => new Promise((done) => requestAnimationFrame(done));
      while (root.dataset.moving === undefined) await next();
      let seen = 0;
      while (root.dataset.moving !== undefined) {
        for (const el of all()) seen = Math.max(seen, Number(getComputedStyle(el).opacity));
        await next();
      }
      return seen;
    });
    await page.keyboard.press(key);
    return most;
  };
  expect(await seenOnTheWay("ArrowRight")).toBe(0);
  // Another that comes meanwhile is not for them either.
  await byAgent(page, [
    {
      op: "add",
      node: {
        ...{ x: 60, y: 760, w: 300, h: 40 },
        text: { text: "Not yet", face: "sans", size: "m", bold: false, align: "left" },
      },
    },
  ]);
  const late = board(page).locator(".sq-node").filter({ hasText: "Not yet" });
  expect(await seenOnTheWay("ArrowLeft")).toBe(0);
  for (const el of await late.all()) await expect(el).toHaveCSS("opacity", "0");
  // It ends in the middle of a flight, and everything is on the board again.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect.poll(shown).toBe(1);
  await expect(late.first()).toHaveCSS("opacity", "1");
});
