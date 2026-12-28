import { expect, type Page, test } from "@playwright/test";
import type { BoardNode } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// What a picture is on a board for: said in a few presses, drawn under the picture, and one undo.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const button = (page: Page, name: string) =>
  board(page).locator(".sq-board-bar").getByRole("button", { name, exact: true });
const panel = (page: Page) => page.locator(".sq-take-panel");
const pick = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });
/** The things of the story, by the number it gives them. */
const id = (n: number) => `nod_${String(n).padStart(26, "0")}`;
const captions = (page: Page) => board(page).locator(".sq-take__line");
const caption = (page: Page, text: string) => captions(page).filter({ hasText: text });

const nodes = (page: Page): Promise<BoardNode[]> =>
  page.evaluate(async () => {
    const m = window.__boards;
    const open = m && (await m.client.call("boards.list", {})).boards.find((b) => b.name === "A");
    if (!open) throw new Error("no board A");
    return (await m.client.call("boards.get", { id: open.id })).nodes;
  });
const take = async (page: Page, n: number) =>
  (await nodes(page)).find((node) => node.id === id(n))?.item?.take;

async function open(page: Page): Promise<void> {
  await openStory(page, "app-boards--open-takes");
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
async function press(page: Page, n: number): Promise<void> {
  const box = await board(page)
    .locator(`[data-node-id="${id(n)}"]`)
    .boundingBox();
  if (!box) throw new Error("not on screen");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`not on screen: ${selector}`);
  return box;
};

test("one key, a letter and a few words say what a picture is for, and one undo takes all back", async ({
  page,
}) => {
  await open(page);
  const before = await captions(page).count();
  await press(page, 4);
  await page.keyboard.press("w");
  await expect(pick(page, "Color")).toBeFocused();
  await page.keyboard.press("t");
  await expect(pick(page, "Type")).toHaveAttribute("aria-pressed", "true");
  // It stands under the picture at once, not when the panel closes.
  await expect(captions(page)).toHaveCount(before + 1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("the wide margins ");
  await expect(caption(page, "Type · the wide margins")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  await expect.poll(() => take(page, 4)).toEqual({ kinds: ["type"], words: "the wide margins" });
  // The letters went into the panel: no tool of the board was taken up by them.
  await expect(button(page, "Take…")).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => take(page, 4)).toBeUndefined();
  await expect(captions(page)).toHaveCount(before);
});

test("all of it works without a pointer, and Escape closes it with what was said", async ({
  page,
}) => {
  await open(page);
  await press(page, 1);
  await button(page, "Take…").click();
  // What is said already is where it starts.
  await expect(pick(page, "Type")).toBeFocused();
  await expect(pick(page, "Type")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(pick(page, "Not This")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(caption(page, "Not This: Type · how the numerals sit")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  await expect(panel(page).getByRole("textbox")).toHaveAttribute(
    "placeholder",
    "Why not, in a few words",
  );
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect
    .poll(() => take(page, 1))
    .toEqual({ kinds: ["type", "not_this"], words: "how the numerals sit" });
});

test("a letter pressed right after W is not lost, however late the next frame comes", async ({
  page,
}) => {
  await open(page);
  await press(page, 4);
  await expect(button(page, "Take…")).toBeVisible();
  await expect(surface(page)).toBeFocused();
  await page.evaluate(() => {
    const later: FrameRequestCallback[] = [];
    const frame = window.requestAnimationFrame;
    window.requestAnimationFrame = (fn) => later.push(fn);
    Object.assign(window, {
      __frames: () => {
        window.requestAnimationFrame = frame;
        for (const fn of later) frame(fn);
      },
    });
  });
  await page.keyboard.press("w");
  await page.keyboard.press("n");
  await page.evaluate(() => (window as unknown as { __frames(): void }).__frames());
  await expect(pick(page, "Not This")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect.poll(() => take(page, 4)).toEqual({ kinds: ["not_this"] });
});

test("with the last of it taken away nothing is left under the picture", async ({ page }) => {
  await open(page);
  const before = await captions(page).count();
  await press(page, 2);
  await page.keyboard.press("w");
  await pick(page, "Color").click();
  await pick(page, "Mood").click();
  await expect(captions(page)).toHaveCount(before - 1);
  await page.keyboard.press("Enter");
  await expect.poll(() => take(page, 2)).toBeUndefined();
});

test("only a picture has something to take, and W does nothing for the rest", async ({ page }) => {
  await open(page);
  const words = board(page).getByText("Nothing that shouts.");
  await words.click();
  await expect(button(page, "Take…")).toHaveCount(0);
  await page.keyboard.press("w");
  await expect(panel(page)).toHaveCount(0);
});

test("the panel leaves the picture and its caption in sight, at the foot of the window too", async ({
  page,
}) => {
  await open(page);
  const covered = async () => {
    const over = await boxOf(page, ".sq-take-panel");
    const of = `[data-node-id="${id(6)}"]`;
    const picture = await boxOf(page, `.sq-board-page:not([data-leaving]) ${of}`);
    const line = await caption(page, "Not This: Type").boundingBox();
    if (!line) throw new Error("no caption on screen");
    return [picture, line].some(
      (b) =>
        b.x < over.x + over.width &&
        over.x < b.x + b.width &&
        b.y < over.y + over.height &&
        over.y < b.y + b.height,
    );
  };
  await press(page, 6);
  const before = await caption(page, "Not This: Type").boundingBox();
  await page.keyboard.press("w");
  await expect(panel(page)).toBeVisible();
  await expect.poll(covered).toBe(false);
  // It lay where the panel opened, so the board moved.
  const after = await caption(page, "Not This: Type").boundingBox();
  expect(after && before && after.y).toBeLessThan(before?.y ?? 0);
});

test("a copy is for the same, and tidying keeps every caption clear", async ({ page }) => {
  await open(page);
  await press(page, 1);
  const known = new Set((await nodes(page)).map((n) => n.id));
  await page.keyboard.press("ControlOrMeta+d");
  await expect
    .poll(async () => (await nodes(page)).find((n) => !known.has(n.id))?.item?.take)
    .toEqual({ kinds: ["type"], words: "how the numerals sit" });
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const m = window.__boards;
    const found = m && (await m.client.call("boards.list", {})).boards.find((b) => b.name === "A");
    if (found) await m.client.call("boards.arrange", { id: found.id, layout: "rows" });
  });
  await expect(async () => {
    const lines = await captions(page).evaluateAll((all) =>
      all.map((el) => ({
        line: el.getBoundingClientRect(),
        own: el.closest("[data-take-of]")?.getAttribute("data-take-of") ?? "",
      })),
    );
    const pictures = await board(page)
      .locator('[data-kind="item"], [data-node-id]')
      .evaluateAll((all) =>
        all.filter((el) => el.querySelector("img")).map((el) => el.getBoundingClientRect()),
      );
    expect(Math.min(lines.length, pictures.length)).toBeGreaterThan(5);
    for (const { line } of lines) {
      for (const p of pictures) {
        const over =
          Math.min(line.right, p.right) - Math.max(line.left, p.left) > 1 &&
          Math.min(line.bottom, p.bottom) - Math.max(line.top, p.top) > 1;
        expect(over).toBe(false);
      }
    }
  }).toPass();
});

test("it is read out with its picture, and shows while the board is presented", async ({
  page,
}) => {
  await open(page);
  await expect(
    surface(page).getByRole("option", { name: /Type · how the numerals sit/ }),
  ).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(
    page.locator(".sq-board-page[data-presenting], [data-presenting]").first(),
  ).toBeVisible();
  await expect(caption(page, "Mood · quiet, late in the day")).toBeVisible();
});
