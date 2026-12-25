// What comes in by itself above a view that is scrolled waits there (controller.ts, `letIn`): it
// moves nothing a person looks at, and nothing acts on it before it can be seen.
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { GridController } from "./controller.ts";
import type { LayoutRow } from "./layout.ts";
import type { GridSource } from "./source.ts";

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => setTimeout(() => fn(0), 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
});
afterAll(() => void vi.unstubAllGlobals());

type Row = LayoutRow<string>;
const row = (id: string, i: number): Row => [id, 300, 200 + ((i * 137) % 260), null];
const OLD = Array.from({ length: 120 }, (_, i) => row(`old${i}`, i));
const news = (n: number, name = "new") =>
  Array.from({ length: n }, (_, i) => row(`${name}${i}`, i * 3 + 1));

async function scrolled(top: number) {
  const ctl = new GridController<string, unknown>({ columns: 4, gap: 16, reducedMotion: true });
  ctl.setViewport(1200, 800);
  const source: GridSource<string, unknown> = {
    page: async () => ({ rows: OLD, total: OLD.length, nextCursor: null }),
    records: async () => new Map(),
  };
  ctl.setSource(source);
  // Its first load has ended once it takes other rows.
  await expect.poll(() => ctl.replaceRows(OLD)).toBe(true);
  ctl.handleScroll(top);
  const places = () =>
    ctl.visible.map((i) => {
      const { x, y } = ctl.visualRect(i);
      return [ctl.rows.idAt(i), x, y];
    });
  const come = (rows: readonly Row[], mine: readonly string[] = []) =>
    ctl.replaceRows(rows, rows.length, false, (id) => !mine.includes(id));
  return { ctl, places, come };
}

test("one save that comes by itself moves no card in view, nor do many", async () => {
  for (const n of [1, 7, 500]) {
    const { ctl, places, come } = await scrolled(1500);
    const before = places();
    expect(come([...news(n), ...OLD])).toBe(true);
    expect(places(), `${n} came`).toEqual(before);
    expect(ctl.rows.count).toBe(OLD.length);
    ctl.handleScroll(0);
    expect(ctl.rows.count).toBe(OLD.length + n);
    expect(ctl.rows.idAt(0)).toBe("new0");
  }
});

test("what the person adds shows at once, and what waited goes on waiting", async () => {
  const { ctl, come } = await scrolled(1500);
  come([...news(3), ...OLD]);
  come([row("mine", 1), ...news(3), ...OLD], ["mine"]);
  expect(ctl.rows.idAt(0)).toBe("mine");
  expect(ctl.rows.indexOf("new0")).toBe(-1);
  ctl.letIn();
  expect(ctl.rows.count).toBe(OLD.length + 4);
});

test("what comes in below, and what goes, is not held up", async () => {
  const { ctl, come } = await scrolled(1500);
  come([...news(2), ...OLD.slice(0, -1), ...news(5, "below")]);
  expect(ctl.rows.indexOf("below4")).toBe(OLD.length + 3);
  expect(ctl.rows.indexOf("old119")).toBe(-1);
  expect(ctl.rows.indexOf("new0")).toBe(-1);
});

test("a row judged wrong and put right by the next read of every page moves no card in view", async () => {
  const { ctl, places, come } = await scrolled(1500);
  // Out of the rows above the view, at the start of it and in the middle of one.
  const without = OLD.filter(([id]) => id !== "old5" && id !== "old9");
  come(without);
  const before = places();
  expect(before.length).toBeGreaterThan(8);
  come(OLD);
  expect(places()).toEqual(before);
  ctl.handleScroll(0);
  expect(ctl.rows.rows.map((row) => row[0])).toEqual(OLD.map((row) => row[0]));
});

test("at the top nothing waits", async () => {
  const { ctl, come } = await scrolled(0);
  come([...news(5), ...OLD]);
  expect(ctl.rows.count).toBe(OLD.length + 5);
});

test("Select All lets them in first: what is selected is what one sees", async () => {
  const { ctl, come } = await scrolled(1500);
  come([...news(9), ...OLD]);
  ctl.selectAll();
  expect(ctl.rows.count).toBe(OLD.length + 9);
  expect(ctl.selection.has("new0")).toBe(true);
  // What comes after it is not selected, now or once it is let in.
  come([...news(2, "later"), ...news(9), ...OLD]);
  ctl.letIn();
  expect(ctl.selection.has("later0")).toBe(false);
});

test("Home goes to the first of them, and a range drawn there holds them", async () => {
  const { ctl, come } = await scrolled(1500);
  const at = ctl.firstOnScreen();
  ctl.click(at, { toggle: false, shift: false });
  const began = ctl.rows.idAt(at);
  come([...news(9), ...OLD]);
  ctl.exec({ type: "move", move: "home", extend: true, focusOnly: false });
  expect(ctl.rows.idAt(ctl.focusIdx)).toBe("new0");
  expect(ctl.selection.has("new4")).toBe(true);
  expect(ctl.selection.has(began)).toBe(true);
});

test("the arrow keys upwards meet them on the way", async () => {
  const { ctl, come } = await scrolled(1500);
  ctl.click(ctl.firstOnScreen(), { toggle: false, shift: false });
  come([...news(40), ...OLD]);
  for (let i = 0; i < 60 && ctl.focusIdx > 3; i++)
    ctl.exec({ type: "move", move: "up", extend: false, focusOnly: false });
  expect(ctl.rows.idAt(ctl.focusIdx)).toMatch(/^new/);
});

test("another query or another order starts with all there is", async () => {
  const { ctl, come } = await scrolled(1500);
  come([...news(9), ...OLD]);
  ctl.replaceRows([...OLD, ...news(9)], OLD.length + 9, true, () => true);
  expect(ctl.rows.count).toBe(OLD.length + 9);
});
