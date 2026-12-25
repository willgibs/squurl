// Which pages of a search are asked for, and when (controller.ts, `wanted`).
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GridController } from "./controller.ts";
import type { LayoutRow } from "./layout.ts";
import type { GridSource } from "./source.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => setTimeout(() => fn(0), 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const PAGE = 500;
const PAGES = 4;

/** A list of four pages, and which of them were asked for. */
function list(search?: string) {
  const asked: number[] = [];
  const source: GridSource<string, unknown> = {
    ...(search !== undefined && { search }),
    page: async (cursor) => {
      const page = Number(cursor ?? 0);
      asked.push(page);
      const rows = Array.from(
        { length: PAGE },
        (_, i): LayoutRow<string> => [`${search}-${page * PAGE + i}`, 300, 240, null],
      );
      const next = page + 1 < PAGES ? String(page + 1) : null;
      return { rows, total: PAGE * PAGES, nextCursor: next };
    },
    records: async () => new Map(),
  };
  return { source, asked };
}

function grid() {
  const ctl = new GridController<string, unknown>({ columns: 4, gap: 16, reducedMotion: true });
  ctl.setViewport(1200, 800);
  return ctl;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

test("a search that another letter replaces asks for its first page alone", async () => {
  const ctl = grid();
  const searches = ["p", "po", "pos", "post", "poste", "poster"].map((s) => list(s));
  for (const { source } of searches) {
    ctl.setSource(source);
    await vi.advanceTimersByTimeAsync(200);
  }
  expect(searches.map((s) => s.asked)).toEqual([[0], [0], [0], [0], [0], [0]]);
  // How many it found is said at once, and the page is as high as all of them.
  expect([ctl.rows.count, ctl.total]).toEqual([PAGE, PAGE * PAGES]);
  await vi.advanceTimersByTimeAsync(399);
  expect(searches[5]?.asked).toEqual([0]);
  await vi.advanceTimersByTimeAsync(1);
  expect(searches[5]?.asked).toEqual([0, 1, 2, 3]);
  expect(ctl.rows.count).toBe(PAGE * PAGES);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(searches.map((s) => s.asked.length)).toEqual([1, 1, 1, 1, 1, 4]);
});

test("a view that is not searched has all its pages at once", async () => {
  for (const search of [undefined, ""]) {
    const ctl = grid();
    const { source, asked } = list(search);
    ctl.setSource(source);
    await settle();
    expect(asked).toEqual([0, 1, 2, 3]);
  }
});

test("the end coming near, and Select All, want them at once", async () => {
  const wants: ((ctl: GridController<string, unknown>) => void)[] = [
    (ctl) => ctl.handleScroll(ctl.docHeight() / 2),
    (ctl) => ctl.selectAll(),
  ];
  for (const want of wants) {
    const ctl = grid();
    const { source, asked } = list("chair");
    ctl.setSource(source);
    await settle();
    // A little way down nobody is near the end yet.
    ctl.handleScroll(800);
    await settle();
    expect(asked).toEqual([0]);
    want(ctl);
    await settle();
    expect(asked).toEqual([0, 1, 2, 3]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toEqual([0, 1, 2, 3]);
  }
});

test("a first page that hardly fills the window does not wait", async () => {
  const ctl = grid();
  ctl.setViewport(1200, 60_000);
  const { source, asked } = list("chair");
  ctl.setSource(source);
  await settle();
  expect(asked).toEqual([0, 1, 2, 3]);
});
