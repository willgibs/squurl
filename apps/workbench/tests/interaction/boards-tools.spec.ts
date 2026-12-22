import { expect, type Page, test } from "@playwright/test";
import type { BoardNode, NodeID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// What a person makes and tidies on a board: the one bar at its foot, its menus, its tools and
// their keys. Measured by what the core was sent and by what is on the board in the core
// afterwards; what is on screen only where that is the point.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const bar = (page: Page) => board(page).locator(".sq-board-bar");
const group = (page: Page, name: string) => bar(page).getByRole("toolbar", { name });
const button = (page: Page, name: string | RegExp) =>
  bar(page).getByRole("button", { name, exact: typeof name === "string" });
const thing = (page: Page, id: string) => board(page).locator(`[data-node-id="${id}"]`);
const words = (page: Page) => board(page).getByRole("textbox", { name: "Text" });
const toast = (page: Page, said: string | RegExp) =>
  page.locator(".sq-toast").getByText(said).first();

/** What is on the open board, as the core has it. */
const nodes = async (page: Page): Promise<BoardNode[]> => {
  const name = await surface(page).getAttribute("aria-label");
  return page.evaluate(async (wanted) => {
    const m = window.__boards;
    const found =
      m && (await m.client.call("boards.list", {})).boards.find((b) => b.name === wanted);
    if (!found) throw new Error(`no board ${wanted}`);
    return (await m.client.call("boards.get", { id: found.id })).nodes;
  }, name);
};
const node = async (page: Page, id: string) => (await nodes(page)).find((n) => n.id === id);
const added = async (page: Page, before: readonly BoardNode[]) =>
  (await nodes(page)).filter((n) => !before.some((b) => b.id === n.id));
/** What the window sent that changes something, since the last `forget`. */
const sent = (page: Page) =>
  page.evaluate(() =>
    (window.__boards?.sent ?? [])
      .map((s) => s.command)
      .filter(
        (c) =>
          /^(boards|history|items|collections)\./.test(c) &&
          !/\.(list|get|query|media|similar|imageText)$/.test(c),
      ),
  );
const forget = (page: Page) =>
  page.evaluate(() => {
    if (window.__boards) window.__boards.sent.length = 0;
  });
async function still(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
async function open(page: Page, story: string): Promise<BoardNode[]> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await still(page);
  await forget(page);
  return nodes(page);
}
async function press(page: Page, id: string, shift = false): Promise<void> {
  const box = await thing(page, id).boundingBox();
  if (!box) throw new Error("not on screen");
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  if (shift) await page.keyboard.up("Shift");
}
async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}
/** A paste as the page hears it: nothing reaches the system's clipboard. */
const paste = (page: Page, text: string, on?: string) =>
  page.evaluate(
    ([said, selector]) => {
      const data = new DataTransfer();
      data.setData("text/plain", said as string);
      const target = selector ? document.querySelector(selector) : document.activeElement;
      target?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    [text, on] as const,
  );
const places = (list: readonly BoardNode[]) =>
  Object.fromEntries(list.map((n) => [n.id, [n.x, n.y, n.w, n.h]]));
const overlap = (a: BoardNode, b: BoardNode) =>
  a.x < b.x + b.w - 0.1 && b.x < a.x + a.w - 0.1 && a.y < b.y + b.h - 0.1 && b.y < a.y + a.h - 0.1;

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("a tool is taken by its key or its button, makes one thing and is put down; Escape puts it down too", async ({
  page,
}) => {
  const before = await open(page, "open-bare");
  await page.getByRole("button", { name: "Close Library" }).click();
  await still(page);
  await surface(page).focus();
  for (const [key, name] of [
    ["t", "Text"],
    ["l", "Arrow"],
    ["f", "Frame"],
    ["v", "Select"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(button(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, name)).toHaveAttribute("aria-keyshortcuts", key.toUpperCase());
  }
  await page.keyboard.press("l");
  await page.keyboard.press("Escape");
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
  expect(await sent(page)).toEqual([]);

  await page.keyboard.press("l");
  await drag(page, [300, 300], [500, 400]);
  await expect.poll(async () => (await added(page, before))[0]?.arrow?.start).toBe("top_left");
  await expect(group(page, "Selection")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");

  await button(page, "Frame").click();
  await drag(page, [600, 200], [900, 500]);
  await expect(board(page).getByRole("textbox", { name: "Frame title" })).toBeFocused();
  await page.keyboard.type("Second round");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await nodes(page)).find((n) => n.frame)?.frame?.title)
    .toBe("Second round");
});

test("words are typed where the hand presses, and the bar gives them their look without taking the keys", async ({
  page,
}) => {
  const before = await open(page, "open");
  await page.keyboard.press("t");
  await page.mouse.click(1130, 400);
  await expect(words(page)).toBeFocused();
  await page.keyboard.type("Quiet");
  await expect(group(page, "Text")).toBeVisible();
  await button(page, "Large").click();
  await expect(words(page)).toBeFocused();
  await page.keyboard.press("Meta+b");
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Font: Sans").click();
  await page.getByRole("menuitemradio", { name: "Serif" }).click();
  await expect(words(page)).toBeFocused();
  await button(page, "Color").click();
  await page.getByRole("button", { name: "Always white" }).click();
  await expect(words(page)).toBeFocused();
  await page.keyboard.type(" type");
  expect(await sent(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await added(page, before))[0]?.text)
    .toMatchObject({ text: "Quiet type", size: "l", bold: true, face: "serif", color: "#ffffff" });
  // All of it was one change, and one Undo takes it back.
  expect(await sent(page)).toEqual(["boards.applyOps"]);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length);
});

test("ink follows the appearance, and beside it a black and a white that never change", async ({
  page,
}) => {
  const before = await open(page, "open-words");
  const [white] = before.filter((n) => n.text?.color === "#ffffff");
  await press(page, white?.id as string);
  await button(page, "Color").click();
  const inks = page.getByRole("region", { name: "Ink" });
  await expect(inks.getByRole("button")).toHaveCount(4);
  await expect(inks.getByRole("button", { name: "Always white" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // From the keyboard: the arrows go along the colors.
  await inks.getByRole("button", { name: "Always white" }).focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await node(page, white?.id as string))?.text?.color)
    .toBe(undefined);
  await inks.getByRole("button", { name: "Always black" }).click();
  await expect
    .poll(async () => (await node(page, white?.id as string))?.text?.color)
    .toBe("#000000");
});

test("a picture's colors go under it in one press and one Undo", async ({ page }) => {
  const before = await open(page, "open");
  const picture = before.find((n) => n.item) as BoardNode;
  await press(page, picture.id);
  await button(page, "Colors").click();
  await expect.poll(async () => (await added(page, before)).length).toBeGreaterThan(2);
  const colors = await added(page, before);
  for (const c of colors) {
    expect(c.color?.color).toMatch(/^#[0-9a-f]{6}$/);
    for (const other of before) expect(overlap(c, other)).toBe(false);
  }
  expect(await sent(page)).toEqual(["boards.applyOps"]);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await nodes(page)).length).toBe(before.length);
});

test("the color tool offers the board's colors and takes six digits", async ({ page }) => {
  const before = await open(page, "open");
  await page.keyboard.press("c");
  await expect(page.getByRole("region", { name: "On this board" })).toBeVisible();
  await expect(page.getByRole("region", { name: "In its pictures" })).toBeVisible();
  const digits = page.getByRole("textbox", { name: "Color, as six digits" });
  await digits.fill("12345");
  await digits.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Six digits from 0 to 9 and A to F");
  expect(await sent(page)).toEqual([]);
  await digits.fill("#FA0");
  await digits.press("Enter");
  await expect.poll(async () => (await added(page, before))[0]?.color?.color).toBe("#ffaa00");
  await expect(digits).toHaveCount(0);
  await expect(group(page, "Selection")).toBeVisible();
});

test("⌃T brings a heap into order, what is in a frame there too, and one Undo takes it back", async ({
  page,
}) => {
  const before = await open(page, "open-heap");
  await page.keyboard.press("Control+t");
  await expect.poll(async () => (await sent(page)).length).toBe(2);
  expect(await sent(page)).toEqual(["boards.arrange", "boards.arrange"]);
  const after = await nodes(page);
  for (const frameId of [undefined, before.find((n) => n.frame)?.id]) {
    const pictures = after.filter((n) => n.item && n.frameId === frameId);
    expect(pictures.length).toBeGreaterThan(3);
    for (const [i, a] of pictures.entries())
      for (const b of pictures.slice(i + 1)) expect(overlap(a, b)).toBe(false);
  }
  const stays = (list: readonly BoardNode[]) => places(list.filter((n) => n.text || n.arrow));
  expect(stays(after)).toEqual(stays(before));
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => places(await nodes(page))).toEqual(places(before));
});

test("several things: Tidy Up, Align and a frame whose title is ready to type, from the bar and its menu", async ({
  page,
}) => {
  const before = await open(page, "open");
  const [a, b, c] = before.filter((n) => n.item).map((n) => n.id) as [NodeID, NodeID, NodeID];
  await press(page, a);
  await press(page, b, true);
  await press(page, c, true);
  await button(page, "Align").click();
  await page.getByRole("menuitem", { name: "Top" }).click();
  await button(page, "Tidy Up").click();
  await page.getByRole("menuitem", { name: "Columns" }).click();
  await expect.poll(() => sent(page)).toContain("boards.arrange");
  await expect(surface(page)).toBeFocused();
  await button(page, "Frame").click();
  const title = board(page).getByRole("textbox", { name: "Frame title" });
  await expect(title).toBeFocused();
  await page.keyboard.type("Title pages");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await nodes(page)).find((n) => n.frame)?.frame?.title)
    .toBe("Title pages");
  const frame = (await nodes(page)).find((n) => n.frame)?.id;
  for (const id of [a, b, c]) expect((await node(page, id))?.frameId).toBe(frame);
  // The same by the board's menu, for whoever does not use the bar.
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Tidy Up" })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Rename/ }).click();
  await expect(title).toBeFocused();
});

test("a text too long is refused before anything is there, and says how much a text holds", async ({
  page,
}) => {
  const before = await open(page, "open");
  await paste(page, "word ".repeat(2001));
  await expect(
    toast(page, /holds at most 10,000 characters, and this would be 10,00/),
  ).toBeVisible();
  expect(await sent(page)).toEqual([]);
  expect(await nodes(page)).toHaveLength(before.length);
  await expect(words(page)).toHaveCount(0);
});

test("a paste while words are typed goes into them, not on the board", async ({ page }) => {
  const before = await open(page, "open");
  await page.keyboard.press("t");
  await page.mouse.click(1130, 400);
  await expect(words(page)).toBeFocused();
  await paste(page, "from elsewhere");
  await still(page);
  expect(await sent(page)).toEqual([]);
  expect(await nodes(page)).toHaveLength(before.length);
});

test("the bar fits beside the library in a small window, whatever it holds, and each button has a name", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 720 });
  const before = await open(page, "open");
  await page.keyboard.press("Meta+f");
  await still(page);
  await surface(page).focus();
  const fits = async () => {
    await expect(bar(page).locator("[data-morphing]")).toHaveCount(0);
    const [glass, room] = await Promise.all([
      bar(page).getByRole("toolbar").boundingBox(),
      bar(page).boundingBox(),
    ]);
    expect(glass?.width).toBeLessThanOrEqual(room?.width ?? 0);
    for (const b of await bar(page).getByRole("button").all()) {
      await expect(b).toHaveAccessibleName(/\S/);
      const box = await b.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual((glass?.x ?? 0) - 0.5);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        (glass?.x ?? 0) + (glass?.width ?? 0) + 0.5,
      );
    }
  };
  await fits();
  const [picture] = before.filter((n) => n.item);
  await press(page, picture?.id as string);
  await expect(group(page, "Selection")).toBeVisible();
  await fits();
  await page.keyboard.press("Meta+a");
  await fits();
  await page.keyboard.press("Escape");
  const [text] = before.filter((n) => n.text);
  await press(page, text?.id as string);
  await expect(group(page, "Text")).toBeVisible();
  await fits();
});

test("under Reduce Motion the bar changes where it stands", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const before = await open(page, "open");
  await page.mouse.move(640, 700);
  await press(page, before.find((n) => n.item)?.id as string);
  await expect(group(page, "Selection")).toBeVisible();
  await expect(bar(page).locator("[data-morphing]")).toHaveCount(0);
  await expect(bar(page).locator(".sq-board-bar-ghosts > *")).toHaveCount(0);
});
