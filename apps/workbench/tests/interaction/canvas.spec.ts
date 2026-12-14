import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Boards engine (packages/canvas), driven with real pointer, wheel and key events. The story
// exposes the engine on window.__canvas so tests can read the document they changed.
const STORY = "canvas-board--playground";

/** What the story puts on window (packages/canvas/src/stories/Board.stories.tsx). */
declare global {
  interface Window {
    __canvas?: {
      engine: { doc: unknown; canUndo: boolean; applyRemote(ops: unknown[]): unknown };
      view: {
        viewport: { x: number; y: number; zoom: number };
        setViewport(v: { x: number; y: number; zoom: number }): void;
      };
    };
  }
}

interface NodeBox {
  x: number;
  y: number;
  w: number;
  h: number;
  parent: string | null;
  kind: string;
  text?: string;
}

const readDoc = (page: Page) =>
  page.evaluate(() => {
    const c = window.__canvas;
    if (!c) throw new Error("no canvas");
    return JSON.parse(JSON.stringify(c.engine.doc)) as {
      nodes: Record<string, NodeBox>;
      order: string[];
    };
  });
const nodeOf = async (page: Page, id: string) => (await readDoc(page)).nodes[id] as NodeBox;
const viewport = (page: Page) =>
  page.evaluate(() => window.__canvas?.view.viewport as { x: number; y: number; zoom: number });

const board = (page: Page) => page.getByRole("listbox", { name: "Spring identity" });
const node = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

/**
 * The centre of an element on screen. The canvas draws its overlay afresh on every redraw, so a
 * handle seen a moment ago may have been replaced: read the box from one still in the document.
 */
async function center(l: Locator): Promise<{ x: number; y: number }> {
  let b: Awaited<ReturnType<Locator["boundingBox"]>> = null;
  await expect
    .poll(async () => {
      b = await l.boundingBox();
      return b !== null;
    })
    .toBe(true);
  if (!b) throw new Error("not visible");
  const { x, y, width, height } = b;
  return { x: x + width / 2, y: y + height / 2 };
}

/** Drags in steps, the way a hand does, so every move goes through a frame. */
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  opts: { release?: boolean } = {},
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  // Let the last move land in a frame before releasing.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  if (opts.release !== false) await page.mouse.up();
}

test.describe("Canvas", () => {
  test.beforeEach(async ({ page }) => {
    await openStory(page, STORY);
  });

  test("exposes the board, its nodes and the selection to assistive technology", async ({
    page,
  }) => {
    await expect(board(page)).toHaveAttribute("aria-multiselectable", "true");
    await expect(page.getByRole("option", { name: "Spring identity · v1" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Modules, not motifs" })).toBeVisible();
    await node(page, "sign").click();
    await expect(node(page, "sign")).toHaveAttribute("aria-selected", "true");
    await expect(node(page, "facade")).toHaveAttribute("aria-selected", "false");
  });

  test("click, shift-click, marquee and select all", async ({ page }) => {
    await node(page, "sign").click();
    await node(page, "facade").click({ modifiers: ["Shift"] });
    await expect(board(page)).toHaveAttribute("data-selected", "2");
    await node(page, "sign").click({ modifiers: ["Shift"] });
    await expect(node(page, "sign")).toHaveAttribute("aria-selected", "false");
    await expect(board(page)).toHaveAttribute("data-selected", "1");

    // Empty space clears; a marquee from empty space selects what it crosses.
    const b = (await board(page).boundingBox()) as { x: number; y: number };
    await page.mouse.click(b.x + 1250, b.y + 700);
    await expect(board(page)).toHaveAttribute("data-selected", "0");
    await drag(page, { x: b.x + 1250, y: b.y + 700 }, { x: b.x + 1000, y: b.y + 400 });
    await expect(node(page, "facade")).toHaveAttribute("aria-selected", "true");
    await expect(node(page, "tile")).toHaveAttribute("aria-selected", "true");
    await expect(node(page, "frame")).toHaveAttribute("aria-selected", "false");

    await board(page).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(board(page)).toHaveAttribute("data-selected", "11");
  });

  test("drag moves one or many, lands as one undo step, and Escape cancels", async ({ page }) => {
    const before = await nodeOf(page, "sign");
    const at = await center(node(page, "sign"));
    await page.keyboard.down("ControlOrMeta"); // no snapping: exact deltas
    await drag(page, at, { x: at.x + 60, y: at.y + 30 });
    await page.keyboard.up("ControlOrMeta");
    expect(await nodeOf(page, "sign")).toMatchObject({ x: before.x + 60, y: before.y + 30 });

    // Two selected: dragging one moves both.
    const facade = await nodeOf(page, "facade");
    await node(page, "facade").click({ modifiers: ["Shift"] });
    const at2 = await center(node(page, "facade"));
    await page.keyboard.down("ControlOrMeta");
    await drag(page, at2, { x: at2.x - 20, y: at2.y + 20 });
    await page.keyboard.up("ControlOrMeta");
    expect(await nodeOf(page, "facade")).toMatchObject({ x: facade.x - 20, y: facade.y + 20 });
    expect(await nodeOf(page, "sign")).toMatchObject({ x: before.x + 40, y: before.y + 50 });

    await page.keyboard.press("ControlOrMeta+z");
    expect(await nodeOf(page, "sign")).toMatchObject({ x: before.x + 60, y: before.y + 30 });
    await page.keyboard.press("ControlOrMeta+z");
    expect(await nodeOf(page, "sign")).toMatchObject({ x: before.x, y: before.y });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await nodeOf(page, "sign")).toMatchObject({ x: before.x + 60, y: before.y + 30 });

    // Escape mid-drag puts everything back and records nothing.
    const mid = await nodeOf(page, "tile");
    const at3 = await center(node(page, "tile"));
    await drag(page, at3, { x: at3.x - 200, y: at3.y + 100 }, { release: false });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await nodeOf(page, "tile")).toMatchObject({ x: mid.x, y: mid.y });
    await expect(node(page, "tile")).toHaveAttribute("style", /translate\(1104px, 360px\)/);
  });

  test("resizing an image keeps its ratio", async ({ page }) => {
    const before = await nodeOf(page, "facade");
    await node(page, "facade").click();
    const handle = page.locator('[data-handle="se"]');
    // The handle is drawn once the click has selected the image; a slow machine is not "not visible".
    await expect(handle).toBeVisible();
    const at = await center(handle);
    await page.keyboard.down("ControlOrMeta");
    await drag(page, at, { x: at.x + 50, y: at.y + 5 });
    await page.keyboard.up("ControlOrMeta");
    const after = await nodeOf(page, "facade");
    expect(after.x).toBe(before.x);
    expect(after.y).toBe(before.y);
    expect(after.w).toBeGreaterThan(before.w + 40);
    expect(after.w / after.h).toBeCloseTo(before.w / before.h, 6);
    await page.keyboard.press("ControlOrMeta+z");
    expect(await nodeOf(page, "facade")).toMatchObject({ w: before.w, h: before.h });
  });

  test("dragging near another node's edge snaps to it and shows a guide", async ({ page }) => {
    const facade = await nodeOf(page, "facade");
    const tile = await nodeOf(page, "tile");
    const at = await center(node(page, "tile"));
    // A couple of px off the facade's top edge: it lands on a stop (top, middle or bottom) of
    // some other node, within the 6 px snap distance, instead of where the pointer let go.
    const dy = facade.y - tile.y - 2;
    await drag(page, at, { x: at.x, y: at.y + dy }, { release: false });
    await expect(page.locator(".sq-board__guide").first()).toBeAttached();
    await page.mouse.up();
    const doc = await readDoc(page);
    const moved = doc.nodes.tile as NodeBox;
    expect(moved.x).toBe(tile.x);
    expect(Math.abs(moved.y - (tile.y + dy))).toBeLessThanOrEqual(6);
    const stops = (n: NodeBox) => [n.y, n.y + n.h / 2, n.y + n.h];
    const others = Object.entries(doc.nodes).filter(([id]) => id !== "tile");
    const aligned = others.some(([, n]) => stops(n).some((s) => stops(moved).includes(s)));
    expect(aligned).toBe(true);
    await expect(page.locator(".sq-board__guide")).toHaveCount(0);
  });

  test("frames carry their children, and nodes drop into and out of them", async ({ page }) => {
    const frame = await nodeOf(page, "frame");
    const poster = await nodeOf(page, "poster");
    const fb = (await node(page, "frame").boundingBox()) as { x: number; y: number };
    const width = frame.w;
    const height = frame.h;
    // Grab the frame by an empty corner of its body.
    const grab = { x: fb.x + width - 12, y: fb.y + height - 12 };
    await page.keyboard.down("ControlOrMeta");
    await drag(page, grab, { x: grab.x + 10, y: grab.y + 20 });
    await page.keyboard.up("ControlOrMeta");
    expect(await nodeOf(page, "poster")).toMatchObject({ x: poster.x + 10, y: poster.y + 20 });

    // The sign dropped into the frame joins it; the poster dragged out leaves it.
    const sign = await center(node(page, "sign"));
    await drag(page, sign, { x: fb.x + 560, y: fb.y + 400 });
    expect((await nodeOf(page, "sign")).parent).toBe("frame");
    const p = await center(node(page, "poster"));
    await drag(page, p, { x: p.x, y: p.y + 560 });
    expect((await nodeOf(page, "poster")).parent).toBeNull();
    await page.keyboard.press("ControlOrMeta+z");
    expect((await nodeOf(page, "poster")).parent).toBe("frame");
  });

  test("everything has a keyboard path", async ({ page }) => {
    await board(page).focus();
    // Tab moves focus through the nodes in reading order; selection follows.
    await page.keyboard.press("Tab");
    await expect(board(page)).toHaveAttribute("aria-activedescendant", /frame$/);
    await expect(node(page, "frame")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const id = (await board(page).getAttribute("aria-activedescendant"))?.split("-").pop();
    expect(id).toBeTruthy();
    const target = id as string;
    const start = await nodeOf(page, target);

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    expect(await nodeOf(page, target)).toMatchObject({ x: start.x + 1, y: start.y + 10 });
    await page.keyboard.press("Alt+ArrowRight");
    expect((await nodeOf(page, target)).w).toBe(start.w + 1);

    // Space keeps the focused node, so Tab no longer replaces the selection and Space adds the
    // next one; Delete removes both; undo restores them.
    await page.keyboard.press("Space");
    await expect(board(page)).toHaveAttribute("data-selected", "1");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(board(page)).toHaveAttribute("data-selected", "2");
    const count = (await readDoc(page)).order.length;
    await page.keyboard.press("Delete");
    expect((await readDoc(page)).order).toHaveLength(count - 2);
    await page.keyboard.press("ControlOrMeta+z");
    expect((await readDoc(page)).order).toHaveLength(count);

    // Duplicate, reorder, clear.
    await page.keyboard.press("Escape");
    await expect(board(page)).toHaveAttribute("data-selected", "0");
    await node(page, "sign").click();
    await page.keyboard.press("ControlOrMeta+d");
    expect((await readDoc(page)).order).toHaveLength(count + 1);
    await expect(board(page)).toHaveAttribute("data-selected", "1");
    const order = (await readDoc(page)).order;
    await page.keyboard.press("ControlOrMeta+[");
    const moved = (await readDoc(page)).order;
    expect(moved).not.toEqual(order);
    await page.keyboard.press("ControlOrMeta+]");
    expect((await readDoc(page)).order).toEqual(order);
  });

  test("text edits from the keyboard and lands as one undo step", async ({ page }) => {
    await node(page, "note").click();
    await page.keyboard.press("Enter");
    const editor = page.getByRole("textbox", { name: "Text" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Wayfinding only");
    await page.keyboard.press("Escape");
    await expect(board(page)).toBeFocused();
    expect((await nodeOf(page, "note")).text).toBe("Wayfinding only");
    await page.keyboard.press("ControlOrMeta+z");
    expect((await nodeOf(page, "note")).text).toBe("Loose references");
  });

  test("wheel pans, pinch and modifier-wheel zoom towards the pointer, keys zoom", async ({
    page,
  }) => {
    const b = (await board(page).boundingBox()) as { x: number; y: number };
    await page.mouse.move(b.x + 400, b.y + 300);
    const v0 = await viewport(page);
    await page.mouse.wheel(30, 120);
    await expect.poll(async () => (await viewport(page)).y).toBe(v0.y - 120);
    expect((await viewport(page)).x).toBe(v0.x - 30);

    const v1 = await viewport(page);
    const worldUnder = { x: (400 - v1.x) / v1.zoom, y: (300 - v1.y) / v1.zoom };
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -20);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(1);
    const v2 = await viewport(page);
    expect((400 - v2.x) / v2.zoom).toBeCloseTo(worldUnder.x, 6);
    expect((300 - v2.y) / v2.zoom).toBeCloseTo(worldUnder.y, 6);

    await board(page).focus();
    await page.keyboard.press("Shift+1");
    await expect
      .poll(async () => (await viewport(page)).zoom, { timeout: 5000 })
      .toBeLessThan(1.01);
    const fitted = (await viewport(page)).zoom;
    await page.keyboard.press("ControlOrMeta+=");
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(fitted);
  });

  test("only nodes in or near the view are in the DOM", async ({ page }) => {
    await expect(board(page)).toHaveAttribute("data-mounted", "11");
    await page.evaluate(() => window.__canvas?.view.setViewport({ x: 4000, y: 4000, zoom: 1 }));
    await expect(board(page)).toHaveAttribute("data-mounted", "0");
    await page.evaluate(() => window.__canvas?.view.setViewport({ x: -1000, y: -400, zoom: 4 }));
    await expect
      .poll(async () => Number(await board(page).getAttribute("data-mounted")))
      .toBeLessThan(10);
  });

  test("an agent's text and titles show as text, never as markup", async ({ page }) => {
    const hostile = '<img src="x" onerror="window.__pwned=1"><b>bold</b>';
    await page.evaluate(
      (t) =>
        window.__canvas?.engine.applyRemote([
          { op: "edit", id: "note", to: t },
          { op: "edit", id: "frame", to: t },
        ]),
      hostile,
    );
    for (const id of ["note", "frame"]) {
      await expect(node(page, id)).toContainText(hostile);
      await expect(node(page, id).locator("img, b")).toHaveCount(0);
      await expect(node(page, id)).toHaveAttribute("aria-label", hostile);
    }
    expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  });

  test("keyboard focus stays on the board when another client removes the focused node", async ({
    page,
  }) => {
    await board(page).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const active = () => board(page).getAttribute("aria-activedescendant");
    const before = (await active()) as string;
    const gone = before.slice(before.lastIndexOf("-") + 1);
    expect(gone).not.toBe("frame");
    await page.evaluate((id) => window.__canvas?.engine.applyRemote([{ op: "remove", id }]), gone);
    await expect(node(page, gone)).toHaveCount(0);
    await expect(board(page)).toBeFocused();
    // Focus moves to the next node in reading order instead of to nothing.
    await expect.poll(active).toMatch(/-[\w]+$/);
    expect(await active()).not.toBe(before);
    const now = (await active()) as string;
    await expect(page.locator(`#${now}`)).toHaveAttribute("role", "option");
  });

  test("double-click edits text and renames a frame", async ({ page }) => {
    await node(page, "note").dblclick();
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
    await page.keyboard.press("Escape");
    await page.locator('[data-node-id="frame"] .sq-node__title').dblclick();
    await expect(page.getByRole("textbox", { name: "Frame title" })).toBeFocused();
    await page.keyboard.press("Escape");
    // The frame's body is for dragging, not renaming.
    const fb = (await node(page, "frame").boundingBox()) as { x: number; y: number };
    await page.mouse.dblclick(fb.x + 700, fb.y + 460);
    await expect(page.getByRole("textbox")).toHaveCount(0);
  });

  test("Enter while an input method composes does not end a rename", async ({ page }) => {
    await page.locator('[data-node-id="frame"] .sq-node__title').dblclick();
    const editor = page.getByRole("textbox", { name: "Frame title" });
    await expect(editor).toBeFocused();
    await editor.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
      ),
    );
    await expect(editor).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(board(page)).toBeFocused();
  });

  test("pointercancel mid-drag puts everything back and records nothing", async ({ page }) => {
    const before = await nodeOf(page, "tile");
    await page.evaluate(() => {
      const w = window as { __pointer?: number };
      document.addEventListener("pointerdown", (e) => (w.__pointer = e.pointerId), true);
    });
    const at = await center(node(page, "tile"));
    await drag(page, at, { x: at.x - 150, y: at.y + 80 }, { release: false });
    await expect(node(page, "tile")).toHaveAttribute("data-lifted", "");
    await board(page).evaluate((el) => {
      const pointerId = (window as { __pointer?: number }).__pointer ?? 1;
      el.dispatchEvent(new PointerEvent("pointercancel", { pointerId, bubbles: true }));
    });
    await page.mouse.up();
    expect(await nodeOf(page, "tile")).toMatchObject({ x: before.x, y: before.y });
    await expect(node(page, "tile")).not.toHaveAttribute("data-lifted", "");
    expect(await page.evaluate(() => window.__canvas?.engine.canUndo)).toBe(false);
    const captured = await board(page).evaluate((el) =>
      el.hasPointerCapture((window as { __pointer?: number }).__pointer ?? 1),
    );
    expect(captured).toBe(false);
  });

  test("a long pan and zoom session leaves no extra nodes behind", async ({ page }) => {
    const count = () =>
      page.evaluate(() => ({
        world: document.querySelector(".sq-board__world")?.childElementCount,
        overlay: document.querySelector(".sq-board__overlay")?.childElementCount,
        all: document.querySelector(".sq-board")?.getElementsByTagName("*").length,
      }));
    await node(page, "sign").click();
    // Wait for the frame that draws the selection ring and handles before taking the baseline.
    await expect.poll(async () => (await count()).overlay).toBeGreaterThan(0);
    const start = await count();
    const v0 = await viewport(page);
    const b = (await board(page).boundingBox()) as { x: number; y: number };
    await page.mouse.move(b.x + 600, b.y + 400);
    for (let i = 0; i < 120; i++) {
      await page.mouse.wheel(i % 40 < 20 ? 300 : -300, i % 60 < 30 ? 200 : -200);
      if (i % 10 === 0) {
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, i % 20 === 0 ? -50 : 50);
        await page.keyboard.up("Control");
      }
    }
    await page.evaluate((v) => window.__canvas?.view.setViewport(v), v0);
    await expect.poll(async () => (await count()).world).toBe(start.world);
    expect(await count()).toEqual(start);
  });
});
