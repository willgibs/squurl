import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Words without a color of their own on what lies under them (packages/canvas/src/ink.ts): read from
// what is drawn, with real pointer and key events, on a board with a core in memory.
const STORY = "canvas-board--on-pictures";

interface Hooks {
  engine: { settled(): Promise<void>; selection: Set<string> };
  core: {
    doc: { nodes: Map<string, { x: number; y: number; w: number; text?: { text: string } }> };
    applyOps(ops: unknown[], by?: string): unknown;
  };
}
const hooks = (page: Page) => page.evaluateHandle(() => window.__canvas as unknown as Hooks);
const node = (page: Page, id: string) => page.locator(`.sq-node[data-node-id="${id}"]`);
const words = (page: Page, id: string) => node(page, id).locator(".sq-node__words");
const typed = (page: Page) => page.getByRole("textbox", { name: "Text" });
const elsewhere = async (page: Page, ops: unknown[]) =>
  (await hooks(page)).evaluate((c, o) => void c.core.applyOps(o, "Claude"), ops);
const settled = async (page: Page) => (await hooks(page)).evaluate((c) => c.engine.settled());

/** "light", "dark", or "edge" where the ink changes in the middle, and whether there is a shade. */
const inkOf = (page: Page, id: string) =>
  node(page, id).evaluate((el) => {
    const inner = el.querySelector(".sq-node__words") as HTMLElement;
    const { color } = getComputedStyle(inner);
    const shade = getComputedStyle(el, "::before").content.includes(inner.textContent ?? "");
    const [r = 0, , , a = 1] = color.match(/[\d.]+/g)?.map(Number) ?? [];
    const ink =
      a === 0 ? "edge" : (color.startsWith("color(") ? r * 255 : r) > 128 ? "light" : "dark";
    return shade ? `${ink}, shaded` : ink;
  });
const reads = (page: Page, id: string, ink: string) =>
  expect.poll(() => inkOf(page, id), { message: id }).toBe(ink);

async function drag(page: Page, id: string, by: { x: number; y: number }): Promise<void> {
  const b = await node(page, id).boundingBox();
  if (!b) throw new Error(`no ${id}`);
  const from = { x: Math.round(b.x + 30), y: Math.round(b.y + b.height / 2) };
  await page.keyboard.down("Meta");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
}
async function letGo(page: Page): Promise<void> {
  await page.mouse.up();
  await page.keyboard.up("Meta");
  await settled(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`words read on what is under them, in ${scheme}`, async ({ page }) => {
    await openStory(page, STORY, scheme);
    const own = scheme === "light" ? "dark" : "light";
    await reads(page, "on-light", "dark");
    await reads(page, "on-dark", "light");
    await reads(page, "on-busy", "light, shaded");
    await reads(page, "small", "light, shaded");
    await reads(page, "over-edge", "edge");
    await reads(page, "on-blue", "light");
    await reads(page, "gray", "light");
    // A color a person chose stays, and the bare board is as it was.
    await expect(words(page, "own")).toHaveCSS("color", "rgb(255, 255, 255)");
    await reads(page, "bare", own);
  });
}

test("the ink settles when words are let go, and goes back with Undo", async ({ page }) => {
  await openStory(page, STORY, "dark");
  await reads(page, "on-light", "dark");
  await drag(page, "on-light", { x: 420, y: 630 });
  expect(await inkOf(page, "on-light")).toBe("dark");
  await letGo(page);
  await reads(page, "on-light", "light");
  await page.keyboard.press("Meta+z");
  await reads(page, "on-light", "dark");
});

test("it follows what is under words: moved away, another color, gone", async ({ page }) => {
  await openStory(page, STORY, "dark");
  await reads(page, "on-light", "dark");
  await elsewhere(page, [{ op: "set", id: "blue", set: { color: { color: "#f4ecd8" } } }]);
  await reads(page, "on-blue", "dark");
  await elsewhere(page, [{ op: "remove", id: "blue" }]);
  await reads(page, "on-blue", "light");
  await elsewhere(page, [{ op: "set", id: "light", set: { y: -1200 } }]);
  await reads(page, "on-light", "light");
  await elsewhere(page, [{ op: "set", id: "light", set: { y: 0 } }]);
  await reads(page, "on-light", "dark");
});

test("typed over an edge, words keep their caret and width, and one ink on each side", {
  tag: "@mac",
}, async ({ page }) => {
  await openStory(page, STORY, "dark");
  await reads(page, "over-edge", "edge");
  // On the bare board, left of the snow.
  await page.mouse.dblclick(130, 600);
  await expect(typed(page)).toBeFocused();
  const wrong: string[] = [];
  const inks: string[] = [];
  for (const letter of "Snow in the hills") {
    await page.keyboard.type(letter);
    const [is, runs, ink] = await typed(page).evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      for (const name of ["contenteditable", "role", "data-split"]) copy.removeAttribute(name);
      copy.style.cssText += "position: absolute; width: max-content; max-width: 360px";
      el.parentElement?.parentElement?.append(copy);
      const wide = copy.getBoundingClientRect().width;
      copy.remove();
      const box = (el.parentElement as HTMLElement).getBoundingClientRect().width;
      return [box, wide, getComputedStyle(el).color] as const;
    });
    if (is < runs || is > runs + 3) wrong.push(`${letter}: ${is} for ${runs}`);
    if (ink !== inks.at(-1)) inks.push(ink);
  }
  expect(wrong).toEqual([]);
  // The board's ink, then one that changes at the edge: never back and forth.
  expect(inks).toHaveLength(2);
  await expect(typed(page)).toHaveCSS("caret-color", /rgb/);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  await page.keyboard.press("Escape");
  await settled(page);
  const [id = ""] = await (await hooks(page)).evaluate((c) => [...c.engine.selection]);
  const text = await (await hooks(page)).evaluate(
    (c, i) => c.core.doc.nodes.get(i)?.text?.text,
    id,
  );
  expect(text).toBe("Snow in the hill!s");
  await reads(page, id, "edge");
});

test("the shade follows what is typed, and is not a second text", async ({ page, browserName }) => {
  await openStory(page, STORY);
  await reads(page, "on-busy", "light, shaded");
  await page.mouse.dblclick(...(await middle(page, "on-busy")));
  await expect(typed(page)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("s");
  await expect(node(page, "on-busy")).toHaveAttribute("data-shade", "Wallpapers");
  // Fully transparent, it would have no shadow in the Mac's own WebKit (docs/notes).
  const alpha = await node(page, "on-busy").evaluate((el) =>
    Number(getComputedStyle(el, "::before").color.split(",")[3]?.replace(")", "") ?? 1),
  );
  expect(alpha).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await reads(page, "on-busy", "light, shaded");
  // Read aloud once, and there once for find and copy.
  const tree = await page.locator(".sq-board").ariaSnapshot();
  expect(tree.match(/Wallpapers/g)).toHaveLength(1);
  expect(
    await page.locator(".sq-board").evaluate((el) => el.textContent?.split("Wallpapers").length),
  ).toBe(2);
  // Only WebKit, the app's engine, answers `find` here without a hand.
  if (browserName !== "webkit") return;
  const found = await page.evaluate(() => {
    const find = (window as unknown as { find(t: string): boolean }).find;
    getSelection()?.removeAllRanges();
    let n = 0;
    while (n < 5 && find.call(window, "Wallpapers")) n++;
    return n;
  });
  expect(found).toBeLessThanOrEqual(1);
});

test("where a picture cannot be read, its recorded color decides", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/samples/**", (r) => r.abort());
  await openStory(page, STORY, "dark");
  await reads(page, "on-light", "dark");
  await reads(page, "on-dark", "light");
  expect(errors).toEqual([]);
});

async function middle(page: Page, id: string): Promise<[number, number]> {
  const b = await node(page, id).boundingBox();
  if (!b) throw new Error(`no ${id}`);
  return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)];
}

// --- the titles of frames, which lie over everything ---

const FRAMES = "canvas-board--frames-on-pictures";
const title = (page: Page, id: string) =>
  page.locator(`.sq-board__title[data-node-id="${id}"] .sq-board__title-words`);
const titleInk = (page: Page, id: string) =>
  title(page, id).evaluate((el) => {
    const { color } = getComputedStyle(el);
    const [r = 0, , , a = 1] = color.match(/[\d.]+/g)?.map(Number) ?? [];
    const light = (color.startsWith("color(") ? r * 255 : r) > 128;
    const ink = el.hasAttribute("data-split") && a === 0 ? "edge" : light ? "light" : "dark";
    return (el.parentElement as HTMLElement).dataset.shade ? `${ink}, shaded` : ink;
  });
const titleReads = (page: Page, id: string, ink: string) =>
  expect.poll(() => titleInk(page, id), { message: id }).toBe(ink);

for (const scheme of ["light", "dark"] as const) {
  test(`a frame's title reads on what it lies on, in ${scheme}`, async ({ page }) => {
    await openStory(page, FRAMES, scheme);
    await titleReads(page, "on-light", "dark");
    await titleReads(page, "on-dark", "light");
    await titleReads(page, "on-busy", "light, shaded");
    await titleReads(page, "over-edge", "edge");
    await titleReads(page, "on-blue", "light");
    await titleReads(page, "bare", scheme === "light" ? "dark" : "light");
    // On the bare board it is styled as ever, by nothing of its own.
    await expect(title(page, "bare")).toHaveJSProperty("style.color", "");
  });
}

test("a title follows its frame to other ground, and what is under it", async ({ page }) => {
  await openStory(page, FRAMES, "dark");
  await titleReads(page, "on-light", "dark");
  await elsewhere(page, [{ op: "set", id: "on-light", set: { x: 440, y: 120 } }]);
  await titleReads(page, "on-light", "light");
  await elsewhere(page, [{ op: "set", id: "on-light", set: { x: 20, y: 60 } }]);
  await titleReads(page, "on-light", "dark");
  await elsewhere(page, [{ op: "remove", id: "light" }]);
  await titleReads(page, "on-light", "light");
  await expect(title(page, "on-light")).toHaveJSProperty("style.color", "");
});

test("a title that is typed reads as well, and is typed as before", async ({ page }) => {
  await openStory(page, FRAMES, "dark");
  await titleReads(page, "on-light", "dark");
  await title(page, "on-light").dblclick();
  const field = page.getByRole("textbox", { name: "Frame title" });
  await expect(field).toBeFocused();
  await titleReads(page, "on-light", "dark");
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("Hall");
  await titleReads(page, "on-light", "dark");
  await page.keyboard.press("Enter");
  await expect(title(page, "on-light")).toHaveText("Hall");
  await titleReads(page, "on-light", "dark");
});

test("on a chosen color its hex and words take one ink, and Increase Contrast another", async ({
  page,
}) => {
  await openStory(page, STORY, "light");
  const hex = () =>
    node(page, "blue")
      .locator(".sq-node__face")
      .evaluate((el) => getComputedStyle(el).color);
  // Black has a little more contrast on it, and white reads as well.
  await elsewhere(page, [{ op: "set", id: "blue", set: { color: { color: "#c8562f" } } }]);
  await expect.poll(hex).toBe("rgb(255, 255, 255)");
  await reads(page, "on-blue", "light");
  await page.emulateMedia({ contrast: "more" });
  await expect.poll(hex).toBe("rgb(0, 0, 0)");
  await reads(page, "on-blue", "dark");
  await page.emulateMedia({ contrast: "no-preference" });
  await expect.poll(hex).toBe("rgb(255, 255, 255)");
  await reads(page, "on-blue", "light");
});
