import { expect, type Page, test } from "@playwright/test";
import type { BoardID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// A board's picture on its way out of the app: the panel shows the picture that comes out, and what
// it asks of the host. The host here draws nothing (Boards.stories.tsx); the Mac app's own drawing is
// held by the smoke check and the shell's tests.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const button = (page: Page) => board(page).getByRole("button", { name: "Export" });
const panel = (page: Page) => page.locator(".sq-board-export");
const picture = (page: Page) => panel(page).locator(".sq-board-export-picture");
const facts = (page: Page) => panel(page).locator(".sq-board-export-facts");
const choose = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true }).click();
const asked = (page: Page, what?: string) =>
  page.evaluate(
    (what) => (window.__boards?.pictures ?? []).filter((p) => !what || p.what === what),
    what,
  );
const toast = (page: Page) => page.locator(".sq-toast");

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  await button(page).click();
  await expect(panel(page)).toBeVisible();
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("each choice is seen in the picture, and is what is asked for", async ({ page }) => {
  await open(page, "open-heap");
  await expect(facts(page)).toHaveText("PNG, 4,918 × 2,593");
  const page0 = picture(page).locator(".sq-still");
  await expect(page0).toHaveAttribute("data-scheme", "light");
  await expect(page0).toHaveAttribute("data-ground", "board");
  // Everything on the board is in it, in its own shape.
  const box = await picture(page).boundingBox();
  expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(4918 / 2593, 1);
  await expect(picture(page).locator(".sq-node")).toHaveCount(23);

  await choose(page, "Dark");
  await expect(page0).toHaveAttribute("data-scheme", "dark");
  await choose(page, "3×");
  await expect(facts(page)).toHaveText("PNG, 7,378 × 3,889");
  await choose(page, "Cover");
  await expect(page0).toHaveAttribute("data-ground", "frame");
  await expect(picture(page).locator(".sq-node")).toHaveCount(5);
  await expect(facts(page)).toHaveText("PNG, 1,560 × 1,920");
  await choose(page, "Copy");
  await expect(panel(page).getByRole("button", { name: "Copied" })).toBeVisible();
  const [copied] = await asked(page, "copy");
  expect(copied?.picture).toMatchObject({
    frameId: "nod_00000000000000000000000001",
    scale: 3,
    background: "dark",
    name: "Cover",
  });
  // The panel remembers it while the board is open.
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  await button(page).click();
  await expect(facts(page)).toHaveText("PNG, 1,560 × 1,920");
  // Whoever closed it needs no picture any more.
  expect((await asked(page, "ready")).at(-1)?.picture).toBeNull();
});

test("others get the picture as it is, whatever its maker's display is set to", async ({
  page,
}) => {
  await open(page, "open-mac");
  const looks = (inside: string) =>
    page.locator(`${inside} .sq-node *, ${inside} .sq-node`).evaluateAll((all) =>
      all.map((el) => {
        const { color, backgroundColor, boxShadow } = getComputedStyle(el);
        return [color, backgroundColor, boxShadow].join(" | ");
      }),
    );
  const [picture, board] = [".sq-board-export-picture", ".sq-board-host"];
  const before = { picture: await looks(picture), board: await looks(board) };
  expect(before.picture.length).toBeGreaterThan(10);
  await page.emulateMedia({ contrast: "more" });
  await expect.poll(async () => (await looks(board)).join()).not.toBe(before.board.join());
  expect(await looks(picture)).toEqual(before.picture);
  // Laid out anew it is the same.
  for (const ground of ["Dark", "Light"]) await choose(page, ground);
  await expect.poll(() => looks(picture)).toEqual(before.picture);
});

test("a frame that is chosen is what the panel begins with", async ({ page }) => {
  await openStory(page, "app-boards--open-heap");
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  const title = board(page).locator(".sq-board-host .sq-board__title", { hasText: "Cover" });
  await title.click();
  await button(page).click();
  await expect(panel(page).getByRole("button", { name: "Cover" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("saving closes the panel, and a save given up leaves it open", async ({ page }) => {
  await open(page, "open-heap");
  await page.evaluate(() => {
    if (window.__boards) window.__boards.drawing = Promise.resolve(false);
  });
  await choose(page, "Save…");
  await expect.poll(async () => (await asked(page, "save")).length).toBe(1);
  await expect(facts(page)).toHaveText(/^PNG/);
  await expect(panel(page)).toBeVisible();
  await page.evaluate(() => {
    if (window.__boards) delete window.__boards.drawing;
  });
  await choose(page, "Save…");
  await expect(panel(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("Saved the picture");
});

test("with the Mac's save panel open it says that the picture is made only while it is", async ({
  page,
}) => {
  await open(page, "open-heap");
  await page.evaluate(() => {
    const m = window.__boards;
    if (!m) return;
    const w = window as unknown as { made(on: boolean): void; answer(where: boolean): void };
    m.drawing = new Promise((done) => {
      w.made = done;
    });
    m.askingWhere = new Promise((done) => {
      w.answer = done;
    });
  });
  await choose(page, "Save…");
  await expect(facts(page)).toHaveText("Making the picture…");
  await page.evaluate(() => (window as unknown as { made(on: boolean): void }).made(true));
  // The person is still deciding where: nothing is being made, and nothing is asked for twice.
  await expect(facts(page)).toHaveText(/^PNG/);
  await expect(panel(page).getByRole("button", { name: "Save…" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.evaluate(() => (window as unknown as { answer(on: boolean): void }).answer(true));
  await expect(toast(page)).toContainText("Saved the picture");
  // Drawn once, for the pointer that came near and for the save.
  expect((await asked(page, "ready")).filter((a) => a.picture !== null)).toHaveLength(1);
});

test("while it is made the panel says so and asks for nothing twice; what went wrong is said", async ({
  page,
}) => {
  await open(page, "open-heap");
  await page.evaluate(() => {
    if (!window.__boards) return;
    window.__boards.drawing = new Promise((_, fail) => {
      (window as unknown as { fail(e: Error): void }).fail = fail;
    });
  });
  await choose(page, "Copy");
  await expect(facts(page)).toHaveText("Making the picture…");
  // Both say that they are not to be pressed, and a press all the same does nothing.
  for (const name of ["Copy", "Save…"]) {
    const again = panel(page).getByRole("button", { name, exact: true });
    await expect(again).toHaveAttribute("aria-disabled", "true");
    await again.click({ force: true });
  }
  await page.evaluate(() =>
    (window as unknown as { fail(e: Error): void }).fail(new Error("the board took too long")),
  );
  await expect(facts(page)).toHaveText(/^PNG/);
  await expect(toast(page)).toContainText("Could not copy the picture: the board took too long");
  expect((await asked(page)).filter((a) => a.what === "copy" || a.what === "save")).toHaveLength(1);
});

test("dragged out over its own board, the picture is offered no place there", async ({ page }) => {
  await open(page, "open-heap");
  // A file from outside, as the window hears of it: the shell's drag comes in like any other.
  const over = () =>
    surface(page).evaluate((el) => {
      const data = new DataTransfer();
      data.items.add(new File(["x"], "Poster wall.png", { type: "image/png" }));
      const at = { clientX: 300, clientY: 300, bubbles: true, cancelable: true };
      for (const type of ["dragenter", "dragover"])
        el.dispatchEvent(new DragEvent(type, { dataTransfer: data, ...at }));
      return data.dropEffect;
    });
  const leave = () =>
    surface(page).evaluate((el) =>
      el.dispatchEvent(
        new DragEvent("dragleave", { dataTransfer: new DataTransfer(), bubbles: true }),
      ),
    );
  const places = surface(page).locator(".sq-node[data-kept], .sq-node--empty");
  await page.evaluate(() => {
    if (!window.__boards) return;
    window.__boards.drawing = new Promise((done) => {
      (window as unknown as { letGo(): void }).letGo = () => done(true);
    });
  });
  const box = await picture(page).boundingBox();
  if (!box) throw new Error("no picture");
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 52, { steps: 3 });
  await expect.poll(async () => (await asked(page, "dragOut")).length).toBe(1);
  await over();
  // Guard: a place would come with the next frame; only its absence can be checked.
  await page.waitForTimeout(150);
  await expect(places).toHaveCount(0);
  await leave();
  await page.evaluate(() => (window as unknown as { letGo(): void }).letGo());
  await page.mouse.up();
  // Someone else's file has a place there as before.
  await expect
    .poll(async () => {
      await over();
      return places.count();
    })
    .toBe(1);
});

test("the picture is made ahead under the pointer, once for each board as it is", async ({
  page,
}) => {
  await open(page, "open-heap");
  const box = await picture(page).boundingBox();
  if (!box) throw new Error("no picture");
  await page.mouse.move(box.x + 40, box.y + 40);
  await expect.poll(async () => (await asked(page, "ready")).length).toBe(1);
  await page.mouse.down();
  await page.mouse.move(box.x + 42, box.y + 40);
  expect(await asked(page, "dragOut")).toHaveLength(0);
  await page.mouse.move(box.x + 60, box.y + 52, { steps: 3 });
  await expect.poll(async () => (await asked(page, "dragOut")).length).toBe(1);
  await page.mouse.up();
  const [ready, dragged] = [await asked(page, "ready"), await asked(page, "dragOut")];
  expect(dragged[0]?.picture).toEqual(ready[0]?.picture);

  // Someone else moves a thing: the picture that was made is of another board.
  const height = await facts(page).innerText();
  await page.evaluate(async () => {
    const m = window.__boards;
    if (!m) return;
    const { boards } = await m.client.call("boards.list", {});
    const id = boards.find((b) => b.name === "A")?.id as BoardID;
    await m.agent.call("boards.applyOps", {
      id,
      ops: [{ op: "add", node: { x: 0, y: 1500, w: 60, h: 60, color: { color: "#407396" } } }],
    });
  });
  await expect(facts(page)).not.toHaveText(height);
  await expect(picture(page).locator(".sq-node")).toHaveCount(24);
  await expect.poll(async () => (await asked(page, "ready")).length).toBe(2);
  expect((await asked(page, "ready"))[1]?.picture?.version).not.toBe(ready[0]?.picture?.version);
});

test("a missing file is said once, and only where it is in the picture", async ({ page }) => {
  await open(page, "open-lost");
  await expect(facts(page)).toContainText("1 file is missing");
});

test("many frames are chosen from a menu, those without a title by a number", async ({ page }) => {
  await open(page, "open-frames");
  const of = panel(page).getByRole("button", { name: "Picture of Whole Board" });
  await of.click();
  const menu = page.getByRole("menu", { name: "Picture of" });
  await expect(menu.getByRole("menuitemradio")).toHaveCount(7);
  await expect(menu.getByRole("menuitemradio", { name: "Whole Board" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await menu.getByRole("menuitemradio", { name: "Frame 5" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Picture of Frame 5" })).toBeVisible();
  await choose(page, "Copy");
  expect((await asked(page, "copy"))[0]?.picture?.name).toBe("A Frame 5");
});

test("a very wide board and a very tall one keep the panel's shape", async ({ page }) => {
  for (const story of ["open-wide", "open-tall"]) {
    await open(page, story);
    const [shown, all] = [await picture(page).boundingBox(), await panel(page).boundingBox()];
    expect(shown?.width ?? 0).toBeLessThanOrEqual(320);
    expect(shown?.height ?? 0).toBeLessThanOrEqual(240);
    expect((all?.y ?? 0) + (all?.height ?? 0)).toBeLessThan(800);
    // Past the longest side there is nothing larger to ask for.
    await expect(panel(page).getByRole("button", { name: "3×" })).toBeDisabled();
  }
});

test("a crowded board is one drawing in the panel, on the ground that is chosen", async ({
  page,
}) => {
  await open(page, "open-crowded");
  const drawing = picture(page).locator(".sq-board__far");
  await expect(drawing).toBeVisible();
  await expect(picture(page).locator(".sq-node:not(.sq-node--text)")).toHaveCount(0);
  // How much of it is drawn: again after another ground, which draws it anew.
  const look = () =>
    drawing.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data ?? [];
      let drawn = 0;
      for (let i = 3; i < d.length; i += 4) if ((d[i] ?? 0) > 0) drawn += 1;
      return drawn / (c.width * c.height);
    });
  await expect.poll(look).toBeGreaterThan(0.3);
  await choose(page, "Dark");
  await expect(picture(page).locator(".sq-still")).toHaveAttribute("data-scheme", "dark");
  await expect.poll(look).toBeGreaterThan(0.3);
});

test("the panel is worked with the keyboard alone", async ({ page }) => {
  await openStory(page, "app-boards--open-heap");
  await expect(surface(page)).toBeFocused();
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  const dark = panel(page).getByRole("button", { name: "Dark" });
  await dark.focus();
  await page.keyboard.press("Enter");
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  const copy = panel(page).getByRole("button", { name: "Copy" });
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await asked(page, "copy")).length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(board(page)).toBeVisible();
});

test("nothing in the top row lies on anything else, with the longest name and an app at work", {
  tag: "@mac",
}, async ({ page }) => {
  await openStory(page, "app-boards--open-long-name-mac");
  await expect(surface(page)).toBeFocused();
  await page.evaluate(async () => {
    const m = window.__boards;
    if (!m) return;
    const { boards } = await m.client.call("boards.list", {});
    const id = boards.find((b) => b.name.startsWith("Everything for"))?.id as BoardID;
    await m.agent.call("boards.arrange", { id, layout: "grid" });
  });
  await expect(board(page).locator(".sq-agent-capsule")).toBeVisible();
  for (const width of [1600, 1280, 1101, 1100, 900, 720]) {
    await page.setViewportSize({ width, height: 800 });
    const overlaps = () =>
      board(page).evaluate((el) => {
        const names = [".sq-board-name", ".sq-board-agents", ".sq-board-zoom", ".sq-board-add"];
        const boxes = names.map((n) => el.querySelector(n)?.getBoundingClientRect());
        const found: string[] = [];
        boxes.forEach((a, i) => {
          boxes.slice(i + 1).forEach((b, j) => {
            if (!a || !b) found.push(`${names[i]} or ${names[i + 1 + j]} is not there`);
            else if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top)
              found.push(`${names[i]} on ${names[i + 1 + j]}`);
          });
        });
        return found;
      });
    await expect.poll(overlaps, { message: `at ${width}` }).toEqual([]);
  }
});

test("where nothing can be handed out there is no button for it", async ({ page }) => {
  await openStory(page, "app-boards--open");
  await expect(surface(page)).toBeFocused();
  await expect(button(page)).toHaveCount(0);
});

test("every card is in the picture by the time the board is said to be laid out", async ({
  page,
}) => {
  // The shell takes the picture at once. Cards that were drawn in turns of their own came out white.
  await openStory(page, "app-saved-pages--many-in-picture");
  await expect(page.locator("[data-drawn]")).toHaveAttribute("data-drawn", "600");
});
