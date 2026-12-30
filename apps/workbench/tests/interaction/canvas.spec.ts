import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A board (packages/canvas) worked on with real pointer, wheel and key events. The stories put the
// engine, the view and a core in memory on window.__canvas, so tests read what the core was sent.
const MARKS = "canvas-board--playground";
const INDIGO = "canvas-board--workbench";

interface Thing {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  frameId?: string;
  item?: { itemId?: string; crop?: { x: number; y: number; w: number; h: number } };
  text?: { text: string; size: string; bold: boolean };
  arrow?: { start: string; bend: number };
  frame?: { title: string };
  color?: { color: string };
}
interface Hooks {
  engine: { settled(): Promise<void>; selection: Set<string>; unanswered: number };
  view: {
    viewport: { x: number; y: number; zoom: number };
    state: { tool: string; editing: string | null; cropping: string | null };
    setViewport(v: { x: number; y: number; zoom: number }): void;
    mounted: number;
  };
  core: {
    doc: { nodes: Map<string, Thing>; paint: string[] };
    applyOps(ops: unknown[], by?: string): unknown;
  };
  sent: { kind: string; ops: unknown[] }[];
  opened: string[];
}
declare global {
  interface Window {
    __canvas?: unknown;
  }
}
const hooks = (page: Page) => page.evaluateHandle(() => window.__canvas as unknown as Hooks);

/** What the core has, once everything on its way there has arrived. */
async function board(page: Page): Promise<Record<string, Thing>> {
  const h = await hooks(page);
  return h.evaluate(async (c) => {
    await c.engine.settled();
    return Object.fromEntries(c.core.doc.nodes);
  });
}
const thing = async (page: Page, id: string) => (await board(page))[id] as Thing;
const paint = async (page: Page) => {
  await board(page);
  return (await hooks(page)).evaluate((c) => c.core.doc.paint);
};
const sent = async (page: Page) => (await hooks(page)).evaluate((c) => c.sent.map((s) => s.kind));
const chosen = async (page: Page) => (await hooks(page)).evaluate((c) => [...c.engine.selection]);
const viewport = async (page: Page) => (await hooks(page)).evaluate((c) => c.view.viewport);
const elsewhere = async (page: Page, ops: unknown[], by = "Claude") =>
  (await hooks(page)).evaluate((c, [o, who]) => void c.core.applyOps(o, who), [ops, by] as const);

const root = (page: Page) => page.locator(".sq-board");
const node = (page: Page, id: string) => page.locator(`.sq-node[data-node-id="${id}"]`);
const handle = (page: Page, h: string) => page.locator(`[data-handle="${h}"]`);
const frame = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Playwright's WebKit floors coordinates: aim at whole px. */
async function center(l: Locator): Promise<{ x: number; y: number }> {
  await expect(l).toBeVisible();
  const b = (await l.boundingBox()) as { x: number; y: number; width: number; height: number };
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}
type At = { x: number; y: number };
/** Drags in steps, the way a hand does. */
async function drag(page: Page, from: At, by: At, release = true): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
  await frame(page);
  if (release) await page.mouse.up();
}
/** The same with Command held: exactly where the hand puts it. */
async function dragFree(page: Page, from: At, by: At): Promise<void> {
  await page.keyboard.down("Meta");
  await drag(page, from, by);
  await page.keyboard.up("Meta");
}

test.describe("A board", () => {
  test.beforeEach(({ page }) => openStory(page, MARKS));

  test("says what is on it, what each thing is and what is chosen", async ({ page }) => {
    await expect(page.getByRole("listbox", { name: "Marks" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Settle" })).toHaveAttribute(
      "aria-roledescription",
      "text",
    );
    await expect(page.getByRole("option", { name: "Dark blue, 1B3C6E" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Empty place" })).toBeVisible();
    await expect(page.getByRole("option", { name: "newer version" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Note, in Cover" })).toBeVisible();
    await node(page, "c0").click();
    await expect(node(page, "c0")).toHaveAttribute("aria-selected", "true");
    await expect(node(page, "c1")).toHaveAttribute("aria-selected", "false");
  });

  test("chooses by click, Shift click, a box and Select All", async ({ page }) => {
    await node(page, "c0").click();
    await node(page, "c2").click({ modifiers: ["Shift"] });
    expect(await chosen(page)).toEqual(["c0", "c2"]);
    await node(page, "c0").click({ modifiers: ["Shift"] });
    expect(await chosen(page)).toEqual(["c2"]);
    await page.mouse.click(600, 700);
    expect(await chosen(page)).toEqual([]);
    const c0 = await center(node(page, "c0"));
    await drag(page, { x: c0.x - 50, y: c0.y + 80 }, { x: 160, y: -100 });
    expect((await chosen(page)).sort()).toEqual(["c0", "c1"]);
    // Over the body of a frame, a box chooses what is in it.
    const empty = await center(node(page, "empty"));
    await drag(page, { x: empty.x - 128, y: empty.y }, { x: 60, y: 10 });
    expect(await chosen(page)).toEqual(["empty"]);
    await page.keyboard.press("Meta+a");
    expect(await chosen(page)).toHaveLength(Object.keys(await board(page)).length);
  });

  test("a drag is one command; Escape sends nothing; the core takes it back", async ({ page }) => {
    const [a, b] = [await thing(page, "c0"), await thing(page, "c1")];
    await node(page, "c0").click();
    await node(page, "c1").click({ modifiers: ["Shift"] });
    await dragFree(page, await center(node(page, "c1")), { x: -20, y: 70 });
    expect(await thing(page, "c0")).toMatchObject({ x: a.x - 20, y: a.y + 70 });
    expect(await thing(page, "c1")).toMatchObject({ x: b.x - 20, y: b.y + 70 });
    expect(await sent(page)).toEqual(["move"]);

    await drag(page, await center(node(page, "c0")), { x: 100, y: 60 }, false);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await sent(page)).toEqual(["move"]);

    await page.keyboard.press("Meta+z");
    await expect.poll(async () => (await thing(page, "c0")).y).toBe(a.y);
    await expect.poll(async () => (await center(node(page, "c0"))).y).toBeLessThan(600);
    await page.keyboard.press("Meta+Shift+z");
    await expect.poll(async () => (await thing(page, "c0")).y).toBe(a.y + 70);
  });

  test("stops in line with others and at equal spaces, and says where", async ({ page }) => {
    const [c3, c4] = [await thing(page, "c3"), await thing(page, "c4")];
    const at = await center(node(page, "c4"));
    // Away, then back to 3 px from where the row's spacing puts it, and 2 px too high.
    await drag(page, at, { x: 40, y: -60 }, false);
    await page.mouse.move(at.x + 3, at.y - 2, { steps: 4 });
    await frame(page);
    await expect(page.locator(".sq-board__gap")).toHaveAttribute("d", /M/);
    await expect(page.locator(".sq-board__guide")).toHaveAttribute("d", /M/);
    await expect(root(page)).toHaveAttribute("data-moves", "");
    await page.mouse.move(at.x + 30, at.y - 2, { steps: 4 });
    await page.mouse.up();
    const now = await thing(page, "c4");
    expect(now.y).toBe(c3.y);
    expect(now.x).toBe(c4.x + 30);
    await expect(root(page)).not.toHaveAttribute("data-moves");
    await expect(page.locator(".sq-board__guide")).toHaveAttribute("d", "");
  });

  test("Option drags a copy, Shift holds a drag to one direction", async ({ page }) => {
    const c4 = await thing(page, "c4");
    const count = Object.keys(await board(page)).length;
    await page.keyboard.down("Alt");
    await drag(page, await center(node(page, "c4")), { x: 10, y: 160 });
    await page.keyboard.up("Alt");
    expect(Object.keys(await board(page))).toHaveLength(count + 1);
    expect(await thing(page, "c4")).toEqual(c4);
    expect(await sent(page)).toEqual(["duplicate"]);
    const [copy] = await chosen(page);
    await page.keyboard.down("Shift");
    await drag(page, await center(node(page, copy as string)), { x: 90, y: 30 });
    await page.keyboard.up("Shift");
    const from = await thing(page, copy as string);
    expect(from.y).toBeGreaterThan(c4.y + 100);
  });

  test("frames take things in, let them go and carry what they hold", async ({ page }) => {
    const c4 = await center(node(page, "c4"));
    await drag(page, c4, { x: 480, y: -10 }, false);
    await expect(page.locator(".sq-board__into")).toHaveAttribute("d", /M/);
    await page.mouse.up();
    expect((await thing(page, "c4")).frameId).toBe("frame");
    expect((await paint(page)).at(-1)).toBe("c4");
    // By its title, from anywhere on the board.
    const [f, held] = [await thing(page, "frame"), await thing(page, "note")];
    const title = page.locator('[data-title][data-node-id="frame"]');
    await dragFree(page, await center(title), { x: -30, y: 25 });
    expect(await thing(page, "frame")).toMatchObject({ x: f.x - 30, y: f.y + 25 });
    expect(await thing(page, "note")).toMatchObject({ x: held.x - 30, y: held.y + 25 });
    await drag(page, await center(node(page, "c4")), { x: -480, y: 90 });
    expect(await thing(page, "c4")).not.toHaveProperty("frameId");
    // Removing the frame leaves what it held.
    await title.click();
    await page.keyboard.press("Backspace");
    const left = await board(page);
    expect(left.frame).toBeUndefined();
    expect(left.note).not.toHaveProperty("frameId");
  });

  test("several resize together from a corner of them all", async ({ page }) => {
    const before = await board(page);
    await node(page, "c0").click();
    await node(page, "c1").click({ modifiers: ["Shift"] });
    // The handles go from around one to around both with the next frame.
    await frame(page);
    await dragFree(page, await center(handle(page, "se")), { x: 164, y: 0 });
    const after = await board(page);
    const [a, b] = [before.c0 as Thing, after.c0 as Thing];
    expect(b).toMatchObject({ x: a.x, y: a.y });
    expect(b.w / a.w).toBeCloseTo(2, 1);
    expect(b.h / b.w).toBeCloseTo(a.h / a.w, 2);
    expect(((after.c1 as Thing).x - b.x) / ((before.c1 as Thing).x - a.x)).toBeCloseTo(2, 1);
    expect(await sent(page)).toEqual(["resize"]);
  });

  test("words run to the width they are given, and are as tall as they come out", async ({
    page,
  }) => {
    const m = await thing(page, "m");
    await node(page, "m").click();
    await expect(handle(page, "se")).toBeHidden();
    await dragFree(page, await center(handle(page, "e")), { x: -160, y: 0 });
    const now = await thing(page, "m");
    expect(now.w).toBe(m.w - 160);
    expect(now.h).toBe(33 * 4);
  });

  test("an arrow is drawn, bent, straightened and turned by its ends", async ({ page }) => {
    await page.keyboard.press("Tab");
    await page.keyboard.press("l");
    await expect(root(page)).toHaveAttribute("data-tool", "arrow");
    await drag(page, { x: 480, y: 660 }, { x: 120, y: -40 });
    const [id] = (await chosen(page)) as [string];
    const drawn = await thing(page, id);
    expect(drawn).toMatchObject({ w: 120, h: 40, arrow: { start: "bottom_left" } });
    expect(drawn.arrow?.bend).not.toBe(0);
    await expect(root(page)).toHaveAttribute("data-tool", "select");
    await drag(page, await center(handle(page, "bend")), { x: 0, y: 40 });
    expect((await thing(page, id)).arrow?.bend).toBeGreaterThan(0.2);
    await page.mouse.dblclick(
      ...(Object.values(await center(handle(page, "bend"))) as [number, number]),
    );
    expect((await thing(page, id)).arrow?.bend).toBe(0);
    // Past its other end, the box is the same kind of box and the head is where the hand is.
    await drag(page, await center(handle(page, "to")), { x: -200, y: 0 });
    expect(await thing(page, id)).toMatchObject({ w: 80, arrow: { start: "bottom_right" } });
  });

  test("frames and colors are drawn, or put down with one press", async ({ page }) => {
    await root(page).focus();
    await page.keyboard.press("f");
    await dragFree(page, { x: 45, y: 520 }, { x: 200, y: 140 });
    const editor = page.getByRole("textbox", { name: "Frame title" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Inks");
    await page.keyboard.press("Enter");
    const all = await board(page);
    const [id, made] = Object.entries(all).find(([, n]) => n.frame?.title === "Inks") as [
      string,
      Thing,
    ];
    // It holds what lies wholly inside it.
    expect(all.c0?.frameId).toBe(id);
    expect(all.c2?.frameId).toBeUndefined();
    expect(made.w).toBe(200);
    await page.keyboard.press("c");
    await page.mouse.click(620, 700);
    const [color] = (await chosen(page)) as [string];
    expect(await thing(page, color)).toMatchObject({ w: 74, h: 102, color: { color: "#407396" } });
  });

  test("words are typed where the hand presses, as wide as they come out", async ({ page }) => {
    await root(page).focus();
    await page.keyboard.press("t");
    await page.mouse.click(480, 690);
    const editor = page.getByRole("textbox", { name: "Text" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Wayfinding");
    await page.keyboard.press("Meta+b");
    await page.keyboard.press("Enter");
    await page.keyboard.type("only");
    await page.keyboard.press("Escape");
    const [id] = (await chosen(page)) as [string];
    const made = await thing(page, id);
    expect(made.text).toMatchObject({ text: "Wayfinding\nonly", bold: true });
    expect(made.h).toBe(66);
    expect(made.w).toBeGreaterThan(100);
    expect(made.w).toBeLessThan(160);
    // More words make it wider, not taller; nothing at all takes it away.
    await page.keyboard.press("Enter");
    await page.keyboard.type("Wayfinding first");
    await page.keyboard.press("Escape");
    const wider = await thing(page, id);
    expect(wider.w).toBeGreaterThan(made.w + 30);
    expect(wider.h).toBe(33);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    expect(await thing(page, id)).toBeUndefined();
    // And typing nothing leaves nothing.
    const count = (await sent(page)).length;
    await page.mouse.dblclick(480, 690);
    await expect(editor).toBeFocused();
    await page.keyboard.press("Escape");
    expect(await sent(page)).toHaveLength(count);
  });

  // What this holds: the width follows every letter, whatever came before it. What it cannot: in the
  // app's own web view a box measured while a letter is typed has the width from before it, and no
  // browser here does that. The smoke check types into a board there (ShellSmoke+Boards.swift).
  test("the box is as wide as its words after every letter", async ({ page }) => {
    const words = page.getByRole("textbox", { name: "Text" });
    /** Types, and tells after which letters the words were not as wide as they run by themselves. */
    const type = async (text: string) => {
      const wrong: string[] = [];
      for (const letter of text) {
        if (letter === "\n") await page.keyboard.press("Enter");
        else await page.keyboard.type(letter);
        const [is, runs] = await words.evaluate((el) => {
          const copy = el.cloneNode(true) as HTMLElement;
          for (const name of ["contenteditable", "role"]) copy.removeAttribute(name);
          copy.style.cssText += "position: absolute; width: max-content; max-width: 360px";
          el.parentElement?.parentElement?.append(copy);
          const wide = copy.getBoundingClientRect().width;
          copy.remove();
          return [el.getBoundingClientRect().width, wide] as const;
        });
        if (is < runs || is > runs + 3) wrong.push(`${letter}: ${is} for ${runs}`);
      }
      return wrong;
    };
    await page.mouse.dblclick(480, 690);
    await expect(words).toBeFocused();
    expect(await type("Living room")).toEqual([]);
    await page.keyboard.press("Meta+b");
    expect(await type("s\nand a kitchen")).toEqual([]);
    await page.keyboard.press("Escape");
    const [id] = (await chosen(page)) as [string];
    // Words that were there, with more typed after them.
    await page.keyboard.press("Enter");
    await expect(words).toBeFocused();
    await page.keyboard.press("ArrowRight");
    expect(await type(" and hall")).toEqual([]);
    await page.keyboard.press("Escape");
    expect((await thing(page, id)).text?.text).toBe("Living rooms\nand a kitchen and hall");
    expect((await thing(page, id)).h).toBe(66);
  });

  test("words typed into a text that someone removes are kept", async ({ page }) => {
    await node(page, "l").dblclick();
    const editor = page.getByRole("textbox", { name: "Text" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Mine");
    await elsewhere(page, [{ op: "remove", id: "l" }]);
    await expect.poll(async () => (await board(page)).l).toBeUndefined();
    await expect(editor).toHaveText("Mine");
    await page.keyboard.press("Escape");
    const all = Object.values(await board(page));
    expect(all.filter((n) => n.text?.text === "Mine")).toHaveLength(1);
  });

  test("an input method's Return and Escape are its own", async ({ page }) => {
    await page.locator('[data-title][data-node-id="frame"]').dblclick();
    const editor = page.getByRole("textbox", { name: "Frame title" });
    await expect(editor).toBeFocused();
    for (const key of ["Enter", "Escape"]) {
      await editor.evaluate(
        (el, k) =>
          el.dispatchEvent(
            new KeyboardEvent("keydown", { key: k, isComposing: true, bubbles: true }),
          ),
        key,
      );
      await expect(editor).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(root(page)).toBeFocused();
  });

  test("everything can be done with the keyboard", async ({ page }) => {
    await root(page).focus();
    await page.keyboard.press("Tab");
    await expect(root(page)).toHaveAttribute("aria-activedescendant", /xl$/);
    const xl = await thing(page, "xl");
    // Held keys are one command, sent when they have been still.
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    expect(await sent(page)).toEqual([]);
    await expect(page.locator("[aria-live]")).toHaveText("Moved 5 right, 10 down");
    expect(await thing(page, "xl")).toMatchObject({ x: xl.x + 5, y: xl.y + 10 });
    expect(await sent(page)).toEqual(["move"]);

    // Space keeps what is chosen while Tab goes on; Space adds.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    expect(await chosen(page)).toHaveLength(2);
    // What a pointer finds by being near is shown and said: these can be resized together.
    await expect(page.locator("[aria-live]")).toHaveText(
      "2 things selected. Option and the arrow keys resize them together",
    );
    await expect(handle(page, "se")).toHaveCSS("opacity", "1");
    const small = await board(page);
    const both = await chosen(page);
    await page.keyboard.press("Alt+Shift+ArrowRight");
    const large = await board(page);
    for (const id of both) {
      expect((large[id] as Thing).w).toBeGreaterThan((small[id] as Thing).w);
    }
    await page.keyboard.press("Meta+d");
    expect(await chosen(page)).toHaveLength(2);
    await page.keyboard.press("Backspace");
    expect(await chosen(page)).toEqual([]);

    // Each tool puts its thing in the free place nearest the middle with Return.
    for (const [key, kind] of [
      ["l", "arrow"],
      ["c", "color"],
      ["f", "frame"],
    ] as const) {
      await page.keyboard.press("Escape");
      await page.keyboard.press(key);
      await page.keyboard.press("Enter");
      if (kind === "frame") await page.keyboard.press("Enter");
      const [id] = (await chosen(page)) as [string];
      expect(await thing(page, id)).toHaveProperty(kind);
      await page.keyboard.press("Alt+ArrowRight");
    }
    // Order, there and back.
    const before = await paint(page);
    await page.keyboard.press("Meta+[");
    expect(await paint(page)).not.toEqual(before);
    await page.keyboard.press("Meta+]");
    expect(await paint(page)).toEqual(before);
    await page.keyboard.press("t");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Middle");
    await page.keyboard.press("Escape");
    const [id] = (await chosen(page)) as [string];
    expect((await thing(page, id)).text?.text).toBe("Middle");
    // With nothing chosen the arrows move the view, and Tab past the last leaves the board.
    await page.keyboard.press("Escape");
    const v = await viewport(page);
    await page.keyboard.press("ArrowDown");
    expect((await viewport(page)).y).toBe(v.y - 48);
  });

  test("what others change while a hand holds something is kept, and so is the hand's", async ({
    page,
  }) => {
    const [c0, c1] = [await thing(page, "c0"), await thing(page, "c1")];
    await node(page, "c0").click();
    await node(page, "c1").click({ modifiers: ["Shift"] });
    await page.keyboard.down("Meta");
    const at = await center(node(page, "c0"));
    await drag(page, at, { x: 0, y: 60 }, false);
    // One made wider, one removed, one elsewhere moved.
    await elsewhere(page, [
      { op: "set", id: "c0", set: { w: 90 } },
      { op: "remove", id: "c1" },
      { op: "set", id: "s", set: { x: 60 } },
    ]);
    await expect(node(page, "c1")).toHaveCount(0);
    await page.mouse.move(at.x, at.y + 80, { steps: 2 });
    await page.mouse.up();
    await page.keyboard.up("Meta");
    const all = await board(page);
    expect(all.c0).toMatchObject({ x: c0.x, y: c0.y + 80, w: 90 });
    expect(all.c1).toBeUndefined();
    expect(all.s?.x).toBe(60);
    expect(c1).toBeDefined();
    // What shows is what the core has.
    const shown = (await node(page, "c0").boundingBox()) as { width: number };
    expect(shown.width).toBeCloseTo(90, 0);
  });

  test("an agent's work is shown under its cursor, and never takes the focus", async ({ page }) => {
    await root(page).focus();
    await page.keyboard.press("Tab");
    const focused = await root(page).getAttribute("aria-activedescendant");
    await elsewhere(page, [
      { op: "set", id: "c0", set: { y: 480 } },
      { op: "add", node: { id: "made", x: 40, y: 600, w: 80, h: 60, color: { color: "#aa3311" } } },
    ]);
    const hand = page.locator(".sq-board__hand");
    await expect(hand).toHaveAttribute("data-shown", "");
    await expect(hand).toHaveText("Claude");
    await expect(node(page, "made")).toBeVisible();
    await expect(page.locator("[aria-live]")).toHaveText("Claude changed 2 things");
    await expect(root(page)).toHaveAttribute("aria-activedescendant", focused as string);
    await expect(hand).not.toHaveAttribute("data-shown", { timeout: 10_000 });
    // Focus goes to the next thing when what had it is removed.
    await elsewhere(page, [{ op: "remove", id: "xl" }]);
    await expect(root(page)).toHaveAttribute("aria-activedescendant", /-frame$/);
  });

  test("a hand takes a thing where it is seen, though someone has just moved it", async ({
    page,
  }) => {
    const at = await center(node(page, "c0"));
    const c0 = await thing(page, "c0");
    await page.mouse.move(at.x, at.y);
    // Its turn comes after four others, so it still stands where it was.
    await elsewhere(
      page,
      ["xl", "l", "m", "s", "c0"].map((id) => ({ op: "set", id, set: { x: 80 } })),
    );
    await expect(page.locator(".sq-board__hand")).toHaveAttribute("data-shown", "");
    await page.mouse.down();
    await page.keyboard.down("Meta");
    await page.mouse.move(at.x, at.y + 70, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Meta");
    expect(await thing(page, "c0")).toMatchObject({ y: c0.y + 70 });
    expect((await thing(page, "c0")).x).toBeLessThan(60);
  });

  test("another's words and titles are words, never markup", async ({ page }) => {
    const hostile = '<img src="x" onerror="window.__pwned=1"><b>bold</b>';
    await elsewhere(page, [
      { op: "set", id: "m", set: { text: { text: hostile } } },
      { op: "set", id: "frame", set: { frame: { title: hostile } } },
    ]);
    await expect(node(page, "m")).toContainText(hostile);
    await expect(page.locator('[data-title][data-node-id="frame"]')).toHaveText(hostile);
    await expect(node(page, "m").locator("img, b")).toHaveCount(0);
    await expect(page.locator("[data-title] b")).toHaveCount(0);
    expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  });

  test("a thing of a kind it does not know is moved, ordered and removed, never copied", async ({
    page,
  }) => {
    const later = await thing(page, "later");
    await dragFree(page, await center(node(page, "later")), { x: -30, y: 12 });
    expect(await thing(page, "later")).toMatchObject({ x: later.x - 30, y: later.y + 12 });
    await page.keyboard.press("Meta+d");
    expect(await sent(page)).toEqual(["move"]);
    await page.keyboard.press("Delete");
    expect(await thing(page, "later")).toBeUndefined();
  });

  test("the wheel pans, a pinch zooms about the pointer, and the board is never lost", async ({
    page,
  }) => {
    await page.mouse.move(400, 300);
    const v = await viewport(page);
    await page.mouse.wheel(30, 120);
    await expect.poll(() => viewport(page)).toMatchObject({ x: v.x - 30, y: v.y - 120 });
    const a = await viewport(page);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -20);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(1);
    const b = await viewport(page);
    expect((400 - b.x) / b.zoom).toBeCloseTo((400 - a.x) / a.zoom, 4);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(1500, 1500);
    await expect
      .poll(async () => Number(await root(page).getAttribute("data-mounted")))
      .toBeGreaterThan(0);
    await root(page).focus();
    await page.keyboard.press("Shift+1");
    await expect(node(page, "xl")).toBeInViewport({ ratio: 1 });
  });

  test("held at the edge, a drag scrolls the board and stays in the hand", async ({ page }) => {
    const c0 = await thing(page, "c0");
    const size = page.viewportSize() as { width: number; height: number };
    const at = await center(node(page, "c0"));
    const v = await viewport(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 100, size.height - 6, { steps: 5 });
    await page.waitForFunction(
      (y) => (window.__canvas as unknown as Hooks).view.viewport.y < y - 60,
      v.y,
    );
    const under = await center(node(page, "c0"));
    expect(Math.abs(under.y - (size.height - 6))).toBeLessThan(12);
    await page.mouse.up();
    expect((await thing(page, "c0")).y).toBeGreaterThan(c0.y + 100);
  });

  test("with less motion nothing glides: things are where they belong", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openStory(page, MARKS);
    await elsewhere(page, [{ op: "set", id: "c0", set: { x: 300, y: 600 } }], "app");
    await expect
      .poll(() => node(page, "c0").evaluate((el) => (el as HTMLElement).style.transform))
      .toBe("translate(300px, 600px)");
    expect(await node(page, "c0").evaluate((el) => el.getAnimations().length)).toBe(0);
  });
});

test.describe("A board of pictures", () => {
  test.use({ viewport: { width: 1200, height: 780 } });
  test.beforeEach(({ page }) => openStory(page, INDIGO));

  test("corners keep a picture's shape, edges crop it and give it back", async ({ page }) => {
    const vase = await thing(page, "vase");
    await node(page, "vase").click();
    await dragFree(page, await center(handle(page, "sw")), { x: -30, y: 0 });
    const large = await thing(page, "vase");
    expect(large.w / large.h).toBeCloseTo(vase.w / vase.h, 2);
    expect(large.x + large.w).toBeCloseTo(vase.x + vase.w, 1);

    await dragFree(page, await center(handle(page, "n")), { x: 0, y: 60 });
    const cut = await thing(page, "vase");
    expect(cut.y + cut.h).toBeCloseTo(large.y + large.h, 1);
    expect(cut.item?.crop?.y).toBeCloseTo((cut.y - large.y) / large.h, 3);
    // The picture under the box has not moved.
    const crop = cut.item?.crop as { y: number; h: number };
    expect(cut.h / crop.h).toBeCloseTo(large.h, 0);
    // Pulled far past the picture's edge, the crop is gone.
    await dragFree(page, await center(handle(page, "n")), { x: 0, y: -100 });
    const whole = await thing(page, "vase");
    expect(whole.item?.crop).toBeUndefined();
    expect(whole.h).toBeCloseTo(large.h, 1);
    expect(await sent(page)).toEqual(["resize", "crop", "crop"]);
  });

  test("crop mode moves the picture under its box, with the hand and the keys", async ({
    page,
  }) => {
    await node(page, "crane").click();
    await page.getByRole("button", { name: "Crop" }).click();
    const cropping = async () => (await hooks(page)).evaluate((c) => c.view.state.cropping);
    expect(await cropping()).toBe("crane");
    await dragFree(page, await center(handle(page, "s")), { x: 0, y: -120 });
    await drag(page, await center(node(page, "crane")), { x: 0, y: -50 });
    await page.keyboard.press("Shift+ArrowUp");
    // One command for all of it, once it is done.
    expect(await sent(page)).toEqual([]);
    await page.keyboard.press("Enter");
    expect(await cropping()).toBeNull();
    expect(await sent(page)).toEqual(["crop"]);
    const crop = (await thing(page, "crane")).item?.crop;
    expect(crop?.y).toBeGreaterThan(0.05);
    expect(crop?.h).toBeLessThan(0.9);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Escape");
    expect(await sent(page)).toEqual(["crop"]);
  });

  test("the type bar changes words while they are typed, and the typing goes on", async ({
    page,
  }) => {
    await node(page, "lead").dblclick();
    const editor = page.getByRole("textbox", { name: "Text" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Dyed");
    await page.getByRole("button", { name: "L", exact: true }).click();
    await page.getByRole("button", { name: "Bold" }).click();
    await expect(editor).toBeFocused();
    await page.keyboard.type(", not printed");
    await page.keyboard.press("Escape");
    expect(await thing(page, "lead")).toMatchObject({
      text: { text: "Dyed, not printed", size: "l", bold: true },
      h: 50,
    });
    expect(await sent(page)).toEqual(["style", "style", "words"]);
  });

  test("Return and a double click open an item", async ({ page }) => {
    await node(page, "vase").dblclick();
    await page.keyboard.press("Enter");
    expect(await (await hooks(page)).evaluate((c) => c.opened)).toEqual(["vase", "vase"]);
  });

  test("only what is near the view is in the page, as sharp as it needs to be", async ({
    page,
  }) => {
    const src = () => node(page, "leaf").locator("img").getAttribute("src");
    await (await hooks(page)).evaluate((c) => c.view.setViewport({ x: 100, y: 100, zoom: 0.2 }));
    await expect.poll(src).toContain("/grid/");
    await (await hooks(page)).evaluate((c) => c.view.setViewport({ x: -700, y: 0, zoom: 2 }));
    await expect.poll(src).toContain("/full/");
    await expect(node(page, "algae")).toHaveCount(0);
  });
});

test.describe("A very large board", () => {
  test.use({ viewport: { width: 1200, height: 780 } });

  test("is worked on from far as from near", async ({ page }) => {
    await openStory(page, "canvas-board--very-large");
    await expect(root(page)).toHaveAttribute("data-far", "");
    // The board draws the pictures itself: none of the thousand is an element.
    await expect(root(page)).toHaveAttribute("data-mounted", "0");
    const all = await board(page);
    const v = await viewport(page);
    const [id, n] = Object.entries(all).filter(([, t]) => t.item)[40] as [string, Thing];
    const at = {
      x: Math.round((n.x + n.w / 2) * v.zoom + v.x),
      y: Math.round((n.y + n.h / 2) * v.zoom + v.y),
    };
    await page.mouse.click(at.x, at.y);
    expect(await chosen(page)).toEqual([id]);
    await expect(page.getByRole("option")).toHaveCount(1);
    await dragFree(page, at, { x: 30, y: 0 });
    expect((await thing(page, id)).x).toBeGreaterThan(n.x + 25 / v.zoom);
    // Closer up, what is in view becomes elements again.
    await page.keyboard.press("Shift+2");
    await expect(root(page)).not.toHaveAttribute("data-far");
    await expect(node(page, id).locator("img[data-loaded]")).toBeVisible();
  });

  test("takes words along with everything else that is moved", async ({ page }) => {
    await openStory(page, "canvas-board--very-large");
    const pictures = Object.values(await board(page)).filter((t) => t.item);
    const { x, y } = pictures[0] as Thing;
    const from = await viewport(page);
    await elsewhere(page, [
      {
        op: "add",
        node: { id: "words", x, y: y - 900, w: 900, h: 100, text: { text: "Up here" } },
      },
    ]);
    // Come to rest: it is brought in under the cursor of whoever adds it, and a moment later the
    // board, which showed everything, moves its view to do so again. Words this small are gone from
    // under a pointer that aims at them on the way.
    const comes = () => node(page, "words").evaluate((el) => el.getAnimations().length);
    await expect(node(page, "words")).toBeVisible();
    await expect.poll(comes).toBe(0);
    await expect.poll(async () => (await viewport(page)).y).not.toBe(from.y);
    await expect(root(page)).not.toHaveAttribute("data-moving");
    await root(page).focus();
    await page.keyboard.press("Meta+a");
    const before = await center(node(page, "words"));
    await page.keyboard.down("Meta");
    await drag(page, before, { x: 30, y: 12 }, false);
    // Again once it is in the hand: it is in every frame that it has to follow.
    await page.mouse.move(before.x + 60, before.y + 24);
    await frame(page);
    // Still in the hand: seen from far they are the one thing that is an element, and moves as one.
    await expect(root(page)).toHaveAttribute("data-far", "");
    const held = await center(node(page, "words"));
    expect(Math.abs(held.x - before.x - 60)).toBeLessThanOrEqual(2);
    expect(Math.abs(held.y - before.y - 24)).toBeLessThanOrEqual(2);
    await page.mouse.up();
    await page.keyboard.up("Meta");
  });

  test("draws what is chosen once, however small and many the things are", async ({ page }) => {
    await openStory(page, "canvas-board--very-large");
    await root(page).focus();
    await page.keyboard.press("Meta+a");
    await expect(root(page)).toHaveAttribute("data-selected", "1204");
    const { draws, strokes } = await page.evaluate(async () => {
      const g = CanvasRenderingContext2D.prototype;
      const { clearRect, stroke } = g;
      const count = { draws: 0, strokes: 0 };
      g.clearRect = function (...at) {
        count.draws++;
        clearRect.apply(this, at);
      };
      g.stroke = function (...at: unknown[]) {
        count.strokes++;
        Reflect.apply(stroke, this, at);
      };
      const at = { bubbles: true, cancelable: true, deltaX: 4, deltaY: 4 };
      document.querySelector(".sq-board")?.dispatchEvent(new WheelEvent("wheel", at));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      Object.assign(g, { clearRect, stroke });
      return count;
    });
    // One path for all the rings. A stroke left over for each frame drew that path again for each.
    expect(draws).toBeGreaterThan(0);
    expect(strokes).toBe(draws);
  });
});

test.describe("What WebKit works out again whenever the board changes", () => {
  test("is one area to press, under everything", async ({ page }) => {
    await openStory(page, INDIGO);
    const bare = await page.evaluate(() => {
      const r = (document.querySelector(".sq-board") as HTMLElement).getBoundingClientRect();
      const at = [r.left + 3, r.top + r.height / 2] as const;
      return document.elementFromPoint(...at)?.className;
    });
    expect(bare).toBe("sq-board__ground");
  });

  // A board opens out of its cover, from where all of it is a speck in the view. A ground as large as
  // that view made WebKit draw a board of a hundred notes again and again while it was first panned
  // (`just bench-boards notes-100`).
  test("is as large as its things need, however far away the board was seen from", async ({
    page,
  }) => {
    await openStory(page, MARKS);
    const h = await hooks(page);
    await h.evaluate((c) => c.view.setViewport({ x: 600, y: 350, zoom: 0.03 }));
    await frame(page);
    const { ground, things } = await h.evaluate((c) => {
      const g = (document.querySelector(".sq-board__ground") as HTMLElement).style;
      const [x = 0, y = 0] = [...g.transform.matchAll(/-?[\d.]+(?=px)/g)].map(Number);
      const all = [...c.core.doc.nodes.values()];
      const left = Math.min(...all.map((n) => n.x));
      const top = Math.min(...all.map((n) => n.y));
      return {
        ground: { x, y, w: Number.parseFloat(g.width), h: Number.parseFloat(g.height) },
        things: {
          x: left,
          y: top,
          w: Math.max(...all.map((n) => n.x + n.w)) - left,
          h: Math.max(...all.map((n) => n.y + n.h)) - top,
        },
      };
    });
    expect(ground.x).toBeLessThan(things.x);
    expect(ground.y).toBeLessThan(things.y);
    expect(ground.x + ground.w).toBeGreaterThan(things.x + things.w);
    expect(ground.y + ground.h).toBeGreaterThan(things.y + things.h);
    expect(ground.w).toBeLessThan(things.w * 1.2 + 1000);
    expect(ground.h).toBeLessThan(things.h * 1.2 + 1000);
  });

  test("leaves the pointer its shape over the bare board, the things and the handles", async ({
    page,
  }) => {
    await openStory(page, MARKS);
    const thing = await center(node(page, "c0"));
    const box = (await root(page).boundingBox()) as { x: number; y: number; height: number };
    const bare = { x: Math.round(box.x + 3), y: Math.round(box.y + box.height / 2) };
    const shapes = async (points: readonly At[]) => {
      const out: string[] = [];
      for (const { x, y } of points) {
        await page.mouse.move(x, y);
        await frame(page);
        out.push(
          await page.evaluate(
            (at) => getComputedStyle(document.elementFromPoint(at.x, at.y) as Element).cursor,
            { x, y },
          ),
        );
      }
      return out;
    };
    expect(await shapes([bare, thing])).toEqual(["default", "default"]);
    await page.mouse.click(thing.x, thing.y);
    const corner = await center(handle(page, "se"));
    expect(await shapes([corner])).toEqual(["nwse-resize"]);
    for (const [key, shape] of [
      ["t", "text"],
      ["l", "crosshair"],
      ["f", "crosshair"],
      ["c", "crosshair"],
      ["v", "default"],
    ] as const) {
      await page.keyboard.press(key);
      expect(await shapes([bare, thing]), key).toEqual([shape, shape]);
    }
    await page.keyboard.down("Space");
    expect(await shapes([bare, thing])).toEqual(["grab", "grab"]);
    await page.mouse.down();
    await page.mouse.move(thing.x + 40, thing.y + 20, { steps: 3 });
    await frame(page);
    expect(await shapes([{ x: thing.x + 42, y: thing.y + 20 }])).toEqual(["grabbing"]);
    await page.mouse.up();
    await page.keyboard.up("Space");
  });

  test("is left alone while the view moves: what goes out of sight goes once it rests", async ({
    page,
  }) => {
    await openStory(page, MARKS);
    const mounted = async () => (await hooks(page)).evaluate((c) => c.view.mounted);
    const all = await mounted();
    const moving = await page.evaluate(async () => {
      const el = document.querySelector(".sq-board") as HTMLElement;
      const at = { bubbles: true, cancelable: true, deltaX: 9000, deltaY: 0 };
      el.dispatchEvent(new WheelEvent("wheel", at));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { on: "moving" in el.dataset, mounted: Number(el.dataset.mounted) };
    });
    expect(moving).toEqual({ on: true, mounted: all });
    await expect(root(page)).not.toHaveAttribute("data-moving");
    await expect.poll(mounted).toBeLessThan(all);
  });
});

test.describe("From the library", () => {
  test.use({ viewport: { width: 1200, height: 780 } });

  test("a picture takes its place in a column, as wide as it is", async ({ page }) => {
    await openStory(page, "canvas-board--from-the-library");
    const crane = await thing(page, "crane");
    await page.evaluate(() =>
      window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 })),
    );
    const [id] = (await chosen(page)) as [string];
    const made = await thing(page, id);
    expect(made).toMatchObject({ x: crane.x, w: crane.w, item: { itemId: "cma-680110" } });
    expect(made.y).toBeCloseTo(crane.y + crane.h + 16, 1);
    expect(await sent(page)).toEqual(["add"]);
  });
});

test.describe("A shadow", () => {
  test.use({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });

  test("only gets lighter going outward, at any scale", async ({ page }) => {
    await openStory(page, "canvas-board--left-alone");
    await page.addStyleTag({
      content: `.sq-node:not([data-node-id="crane"]), .sq-board__overlay, .sq-board__labels,
        .sq-board__dots { display: none !important }`,
    });
    for (const zoom of [0.3, 0.45, 0.52, 0.67, 0.81]) {
      await (await hooks(page)).evaluate((c, zoom) => {
        const n = c.core.doc.nodes.get("crane") as Thing;
        const x = 450.3 - (n.x + n.w / 2) * zoom;
        c.view.setViewport({ x, y: 350.7 - (n.y + n.h / 2) * zoom, zoom });
      }, zoom);
      await expect(root(page)).not.toHaveAttribute("data-moving");
      await expect(root(page)).not.toHaveAttribute("data-mounting");
      await frame(page);
      const box = await node(page, "crane").boundingBox();
      const png = (await page.screenshot()).toString("base64");
      const worst = await page.evaluate(
        async ([png, box]) => {
          const picture = new Image();
          picture.src = `data:image/png;base64,${png}`;
          await picture.decode();
          const { width, height } = picture;
          const ctx = new OffscreenCanvas(width, height).getContext("2d");
          if (!ctx || !box) throw new Error("nothing to look at");
          ctx.drawImage(picture, 0, 0);
          const { data } = ctx.getImageData(0, 0, width, height);
          const at = (x: number, y: number) => data[(y * width + x) * 4] as number;
          const left = Math.floor(box.x) - 2;
          const top = Math.floor(box.y) - 2;
          const right = Math.ceil(box.x + box.width) + 2;
          const bottom = Math.ceil(box.y + box.height) + 2;
          // The deepest dip on the way out from each side, over the reach of any shadow here.
          let worst = 0;
          const out = (px: (i: number) => number) => {
            let lightest = 0;
            for (let i = 0; i < 40; i++) {
              worst = Math.max(worst, lightest - px(i));
              lightest = Math.max(lightest, px(i));
            }
          };
          for (let y = top; y <= bottom; y++) {
            out((i) => at(right + i, y));
            out((i) => at(left - i, y));
          }
          for (let x = left; x <= right; x++) {
            out((i) => at(x, bottom + i));
            out((i) => at(x, top - i));
          }
          return worst;
        },
        [png, box] as const,
      );
      // One level in 255 is rounding.
      expect(worst, `at ${zoom * 100}%`).toBeLessThanOrEqual(1);
    }
  });
});

test("another screen draws the board as sharp as it draws one opened there", async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium can be given another screen while it runs");
  const size = { width: 1100, height: 720 };
  /** What the board is drawn from: its pictures, by their size, and how large its canvases are. */
  const drawn = (page: Page) =>
    root(page).evaluate((board) => [
      ...[...board.querySelectorAll("img")].map((i) => i.currentSrc),
      ...[...board.querySelectorAll("canvas")].map((c) => `${c.width} by ${c.height}`),
    ]);
  for (const id of ["canvas-board--left-alone", "canvas-board--very-large"]) {
    const [there, moved] = await Promise.all(
      [2, 1].map((deviceScaleFactor) =>
        browser.newPage({ viewport: size, deviceScaleFactor, reducedMotion: "reduce" }),
      ),
    );
    if (!there || !moved) throw new Error("no pages");
    for (const page of [there, moved]) {
      // Its own size stays: another would have it drawn anew by itself.
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = ".sq-board { width: 1000px !important }";
          document.head.append(style);
        });
      });
      await openStory(page, id);
    }
    const sharp = await drawn(there);
    expect(await drawn(moved)).not.toEqual(sharp);
    const screen = await moved.context().newCDPSession(moved);
    // Chromium tells the page of the other screen only as the window's size changes with it.
    await screen.send("Emulation.setDeviceMetricsOverride", {
      width: size.width + 1,
      height: size.height,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await expect.poll(() => drawn(moved), id).toEqual(sharp);
    await Promise.all([there.close(), moved.close()]);
  }
});
