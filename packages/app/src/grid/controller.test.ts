import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GridController, IMAGE_MEMORY } from "./controller.ts";
import { contentHeight, type LayoutRow } from "./layout.ts";
import { Selection } from "./selection.ts";
import type { GridSource, LayoutPage } from "./source.ts";

// The controller runs without a DOM here: no scroller, frames are timers.
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => setTimeout(() => fn(0), 16));
  vi.stubGlobal("cancelAnimationFrame", (h: number) => clearTimeout(h));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rowsFor = (start: number, n: number, h = 100): LayoutRow<number>[] =>
  Array.from({ length: n }, (_, i) => [start + i, 100, h, 0]);

/** A source whose pages resolve only when the test says so. */
function manualSource(total: number) {
  const pending: ((p: LayoutPage<number>) => void)[] = [];
  const recordCalls: number[][] = [];
  let failRecords = 0;
  const source: GridSource<number, { id: number }> = {
    page: () => new Promise((resolve) => pending.push(resolve)),
    async records(ids) {
      recordCalls.push([...ids]);
      if (failRecords > 0) {
        failRecords--;
        throw new Error("bridge down");
      }
      return new Map(ids.map((id) => [id, { id }]));
    },
  };
  const deliver = async (rows: LayoutRow<number>[], next: string | null) => {
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
    pending.shift()?.({ total, rows, nextCursor: next });
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    source,
    deliver,
    recordCalls,
    failNextRecords: (n: number) => {
      failRecords = n;
    },
  };
}

describe("GridController", () => {
  it("a change of colors alone keeps the layout and says the rows are drawn", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 10 });
    ctl.setViewport(210, 400);
    const a = manualSource(3);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 3), null);
    const layout = ctl.layout;
    const loaded = vi.fn();
    ctl.callbacks = { onLoaded: loaded };
    const read = rowsFor(0, 3).map(([id, w, h]): LayoutRow<number> => [id, w, h, 0x123456]);
    expect(ctl.replaceRows(read)).toBe(true);
    expect(ctl.layout).toBe(layout);
    expect(ctl.rows.colorAt(1)).toBe(0x123456);
    expect(loaded).toHaveBeenCalledTimes(1);
    // A size that came with it is a new layout.
    expect(ctl.replaceRows([[0, 100, 50, 0], ...read.slice(1)])).toBe(true);
    expect(ctl.layout).not.toBe(layout);
  });

  it("lays a note out again when only how much text it holds has changed", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 10 });
    ctl.setViewport(210, 400);
    ctl.setPlain(40, null, (amount) => amount);
    const a = manualSource(2);
    ctl.setSource(a.source);
    const note = (amount: number): LayoutRow<number> => [0, 0, 0, null, amount];
    await a.deliver([note(60), [1, 100, 100, 0]], null);
    expect(ctl.visualRect(0).h).toBe(60);
    ctl.replaceRows([note(90), [1, 100, 100, 0]]);
    expect(ctl.visualRect(0).h).toBe(90);
  });

  /** A grid on a scroller at 100, 50 in the window, its two cards' elements recording their moves. */
  async function drawnGrid(reducedMotion = false) {
    const ctl = new GridController<number, { id: number }>({
      columns: 2,
      padding: 0,
      gap: 10,
      reducedMotion,
    });
    const scroller = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 100, top: 50 }),
      contains: () => false,
      ...{ clientLeft: 0, clientTop: 0, offsetWidth: 210, clientWidth: 194, clientHeight: 400 },
      ...{ scrollTop: 0, style: {} as Record<string, string>, dataset: {} as DOMStringMap },
    });
    ctl.attach(scroller as unknown as HTMLElement, { style: {} } as HTMLElement);
    ctl.measure();
    const a = manualSource(2);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 2), null);
    const moves: { frames: Keyframe[]; timing: KeyframeAnimationOptions; cancel: () => void }[] =
      [];
    for (const i of [0, 1]) {
      ctl.register(i, {
        animate: (frames: Keyframe[], timing: KeyframeAnimationOptions) => {
          const move = { frames, timing, cancel: vi.fn(), currentTime: 0 };
          moves.push(move);
          return { ...move, finished: new Promise(() => {}) };
        },
      } as unknown as HTMLElement);
    }
    ctl.subscribe(() => ctl.afterCommit());
    return { ctl, scroller, moves };
  }

  it("a scroll bar that takes room of the grid moves no card: it lies in the margin", async () => {
    const { ctl, scroller, moves } = await drawnGrid();
    const layout = ctl.layout;
    expect(layout.width).toBe(210);
    Object.assign(scroller, { clientWidth: 210 });
    ctl.measure();
    expect(ctl.layout).toBe(layout);
    expect(moves).toHaveLength(0);
    ctl.dispose();
  });

  it("cards come in from places in the window, and are at once in their own when it is cut short", async () => {
    const { ctl, scroller, moves } = await drawnGrid();
    const spring = { stiffness: 200, damping: 28 };
    ctl.enter(new Map([[0, { x: 300, y: 250, w: 200, h: 200 }]]), { spring, delay: 400 });
    // The card named travels from there, twice its size; the other fades in where it is.
    const [travel, fade] = moves;
    // Its wait is a part of its way: a delay would end only once the page has time.
    const from = "translate(200px, 200px) scale(2, 2)";
    expect(travel?.frames.slice(0, 2).map((f) => f.transform)).toEqual([from, from]);
    expect(travel?.frames[1]?.offset).toBeCloseTo(400 / Number(travel?.timing.duration));
    expect(travel?.timing.delay).toBeUndefined();
    expect(fade?.frames.map((f) => f.opacity)).toEqual([0, 1]);
    // It waits where it started, and nothing cuts it at the grid's edge.
    expect(ctl.visualRect(0)).toEqual({ x: 200, y: 200, w: 200, h: 200 });
    expect(scroller.dataset.entering).toBe("");
    ctl.endEntrance();
    expect(ctl.visualRect(0)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(moves.every((m) => vi.mocked(m.cancel).mock.calls.length === 1)).toBe(true);
    expect(scroller.dataset.entering).toBeUndefined();
    ctl.dispose();
  });

  it("focus on a card that is coming in neither scrolls to where it is drawn nor ends that", async () => {
    const { ctl, scroller } = await drawnGrid();
    const spring = { stiffness: 200, damping: 28 };
    ctl.enter(new Map([[0, { x: 100, y: 5000, w: 100, h: 100 }]]), { spring });
    ctl.setFocus(0, { scroll: true });
    expect(ctl.scrollTop).toBe(0);
    expect(scroller.dataset.entering).toBe("");
    ctl.dispose();
  });

  it("another row ends the entrance; a change of colors does not", async () => {
    const { ctl, scroller } = await drawnGrid();
    const spring = { stiffness: 200, damping: 28 };
    ctl.enter(new Map([[0, { x: 300, y: 250, w: 200, h: 200 }]]), { spring, delay: 400 });
    ctl.replaceRows(rowsFor(0, 2).map(([id, w, h]): LayoutRow<number> => [id, w, h, 0x123456]));
    expect(ctl.visualRect(0).x).toBe(200);
    ctl.replaceRows(rowsFor(0, 3));
    expect(ctl.visualRect(0).x).toBe(0);
    expect(scroller.dataset.entering).toBeUndefined();
    ctl.dispose();
  });

  it("a new width with another count is one layout, and each card goes straight from its place", async () => {
    const { ctl, scroller, moves } = await drawnGrid();
    ctl.opts.columnsNow = () => (scroller.offsetWidth > 300 ? 3 : 2);
    // The page begins 60 px further to the left: the cards stood still meanwhile.
    Object.assign(scroller, {
      getBoundingClientRect: () => ({ left: 40, top: 50 }),
      offsetWidth: 320,
    });
    ctl.measure();
    expect(ctl.layout.cols).toBe(3);
    expect(moves.map((m) => m.frames[0]?.transform)).toEqual([
      "translate(60px, 0px)",
      "translate(170px, 0px)",
    ]);
    // The host's own count comes after it, and is the one that is there.
    ctl.setColumns(3);
    expect(moves).toHaveLength(2);
    ctl.dispose();
  });

  it("the same count at a new width jumps, but glides as part of a movement", async () => {
    const { ctl, scroller, moves } = await drawnGrid();
    const wider = (offsetWidth: number) => {
      Object.assign(scroller, { offsetWidth });
      ctl.measure();
    };
    wider(230);
    expect(moves).toHaveLength(0);
    ctl.glideNext();
    wider(250);
    expect(moves.map((m) => m.frames[0]?.transform)).toEqual([
      expect.stringMatching(/^translate\(0px, 0px\) scale\(0\.91/),
      expect.stringMatching(/^translate\(120px, 0px\) scale\(0\.91/),
    ]);
    // Two frames on, it is a window that is pulled again.
    await vi.advanceTimersByTimeAsync(40);
    wider(270);
    expect(moves).toHaveLength(2);
    ctl.dispose();
  });

  it("cards from further to the left are not cut on their way, and no measure counts that room", async () => {
    const { ctl, scroller, moves } = await drawnGrid();
    const at = (left: number, offsetWidth: number) => {
      Object.assign(scroller, { getBoundingClientRect: () => ({ left, top: 50 }), offsetWidth });
      ctl.measure();
    };
    ctl.glideNext();
    at(304, 190);
    expect(moves[0]?.frames[0]?.transform).toMatch(/^translate\(-204px, 0px\)/);
    expect(scroller.style).toMatchObject({ left: "-204px", paddingLeft: "204px" });
    // Its own box now begins where the cards did, and is that much wider; the grid's does not.
    const layout = ctl.layout;
    at(100, 394);
    expect(ctl.layout).toBe(layout);
    expect(ctl.box.left).toBe(304);
    expect(moves).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(scroller.style).toMatchObject({ left: "", paddingLeft: "" });
    ctl.dispose();
  });

  it("with reduced motion every card fades in where it is", async () => {
    const { ctl, moves } = await drawnGrid(true);
    ctl.enter(new Map([[0, { x: 300, y: 250, w: 200, h: 200 }]]), {
      spring: { stiffness: 200, damping: 28 },
    });
    expect(moves.map((m) => m.frames.map((f) => [f.transform, f.opacity]))).toEqual([
      [
        [undefined, 0],
        [undefined, 1],
      ],
      [
        [undefined, 0],
        [undefined, 1],
      ],
    ]);
    expect(moves[0]?.timing.duration).toBe(120);
    ctl.dispose();
  });

  it("lays an unsized item and, once named, a missing file out plain (lane CD1)", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 10 });
    ctl.setViewport(210, 400);
    const a = manualSource(4);
    ctl.setSource(a.source);
    expect(ctl.setPlain(40, null)).toBe(true);
    expect(ctl.setPlain(40, null)).toBe(false);
    await a.deliver(
      [
        [0, 0, 0, 0],
        [1, 100, 100, 0],
        [2, 100, 50, 0],
        [3, 100, 100, 0],
      ],
      null,
    );
    const heights = () => [0, 1, 2, 3].map((i) => ctl.layout.rects[i * 4 + 3]);
    expect(heights()).toEqual([40, 100, 50, 100]);
    const missing = (id: number) => id === 1;
    expect(ctl.setPlain(40, missing)).toBe(true);
    ctl.setColumns(2, true);
    expect(heights()).toEqual([40, 40, 50, 100]);
    // Card 3 now goes under card 0, the shorter column: nothing is left with a gap.
    expect(ctl.layout.rects[3 * 4 + 1]).toBe(50);
    // Another way to size text is another rule; the same one is not.
    const text = () => 60;
    expect(ctl.setPlain(40, missing, text)).toBe(true);
    expect(ctl.setPlain(40, missing, text)).toBe(false);
    expect(ctl.setPlain(0, missing)).toBe(true);
    expect(ctl.setPlain(0, null)).toBe(false);
    ctl.setColumns(2, true);
    expect(heights()).toEqual([75, 100, 50, 100]);
  });

  it("moves the cards with the room over a grid at its top, and holds them in a scrolled one", async () => {
    const ctl = new GridController<number, { id: number }>({
      columns: 2,
      padding: 0,
      gap: 0,
      paddingTop: 64,
    });
    ctl.setViewport(200, 300);
    const a = manualSource(40);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 40), null);
    const top = (i: number) => ctl.viewportRect(i)?.y;
    expect(top(0)).toBe(64);
    ctl.setPaddingTop(156);
    expect(top(0)).toBe(156);
    ctl.handleScroll(500);
    const was = top(8);
    ctl.setPaddingTop(206);
    expect(ctl.scrollTop).toBe(550);
    expect(top(8)).toBe(was);
    ctl.setPaddingTop(undefined);
    expect(top(8)).toBe(was);
  });

  it("opened at an item, takes focus there and scrolls only to one out of view", async () => {
    for (const [at, scrolls] of [
      [3, false],
      [35, true],
    ] as const) {
      const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
      ctl.setViewport(200, 300);
      const a = manualSource(40);
      ctl.setSource(a.source);
      ctl.startAt(at);
      expect(ctl.focusIdx).toBe(-1);
      await a.deliver(rowsFor(0, 20), "next");
      await a.deliver(rowsFor(20, 20), null);
      expect(ctl.focusIdx).toBe(at);
      expect(ctl.scrollTop > 0).toBe(scrolls);
      const y = ctl.viewportRect(at)?.y ?? -1;
      expect(y >= 0 && y + 100 <= 300).toBe(true);
    }
  });

  it("tells the host when a new query clears the selection and focus", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    const selections: Selection<number>[] = [];
    const focus: (number | null)[] = [];
    ctl.callbacks = {
      onSelectionChange: (s) => selections.push(s),
      onFocusChange: (id) => focus.push(id),
    };
    ctl.setViewport(200, 400);
    const a = manualSource(10);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 10), null);
    ctl.click(3, { toggle: false, shift: false });
    expect(selections.at(-1)?.has(3)).toBe(true);
    expect(focus.at(-1)).toBe(3);

    const b = manualSource(10);
    ctl.setSource(b.source);
    expect(selections.at(-1)?.isEmpty(10)).toBe(true);
    // Focus is dropped once the new results are in without the focused item.
    await b.deliver(rowsFor(100, 10), null);
    expect(focus.at(-1)).toBeNull();
  });

  it("keeps the content still when pages arriving change the scaled scroll ratio", async () => {
    const ctl = new GridController<number, { id: number }>({
      columns: 2,
      padding: 0,
      gap: 0,
      maxScrollHeight: 20_000,
    });
    ctl.setViewport(200, 500);
    const s = manualSource(4000);
    ctl.setSource(s.source);
    await s.deliver(rowsFor(0, 1000, 100), "1000");
    expect(ctl.mapping.ratio).toBeGreaterThan(1);
    ctl.handleScroll(5000);
    const top = ctl.viewTop;
    // Taller items in the next page raise the estimate, and with it the ratio.
    await s.deliver(rowsFor(1000, 1000, 300), "2000");
    // Within one scroll pixel's worth of content (scrollTop is a whole number).
    expect(Math.abs(ctl.viewTop - top)).toBeLessThanOrEqual(ctl.mapping.ratio);
  });

  it("retries records for visible cards after a failed batch", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 400);
    const s = manualSource(10);
    s.failNextRecords(1);
    ctl.setSource(s.source);
    await s.deliver(rowsFor(0, 10), null);
    await vi.advanceTimersByTimeAsync(20);
    expect(s.recordCalls).toHaveLength(1);
    expect(ctl.record(0)).toBeUndefined();
    // Nothing scrolls or changes: the grid must still try again on its own.
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctl.record(0)).toEqual({ id: 0 });
  });

  it("knows nothing of a card that still stands there as another query begins", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 400);
    const first = manualSource(10);
    ctl.setSource(first.source);
    await first.deliver(rowsFor(0, 10), null);
    await vi.advanceTimersByTimeAsync(20);
    expect(ctl.record(3)).toEqual({ id: 3 });
    ctl.setSource(manualSource(10).source);
    expect(ctl.record(3)).toBeUndefined();
  });

  it("selection survives a relayout", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 400);
    const s = manualSource(10);
    ctl.setSource(s.source);
    await s.deliver(rowsFor(0, 10), null);
    ctl.setSelection(Selection.of([2, 5]));
    ctl.setColumns(4);
    expect(ctl.selection.has(2) && ctl.selection.has(5)).toBe(true);
  });
});

/** Pages of 100 rows; page k fails while `failing(k)` says so. */
function flakySource(total: number, failing: (k: number) => boolean) {
  const calls: (string | null)[] = [];
  const source: GridSource<number, { id: number }> = {
    async page(cursor) {
      calls.push(cursor);
      const start = cursor === null ? 0 : Number(cursor);
      if (failing(start / 100)) throw new Error("bridge down");
      const end = Math.min(total, start + 100);
      return {
        total,
        rows: rowsFor(start, end - start),
        nextCursor: end < total ? String(end) : null,
      };
    },
    records: async (ids) => new Map(ids.map((id) => [id, { id }])),
  };
  return { source, calls };
}

describe("GridController page failures", () => {
  const make = () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    const errors: unknown[] = [];
    ctl.callbacks = { onError: (e) => errors.push(e) };
    ctl.setViewport(200, 400);
    return { ctl, errors };
  };

  it("retries a failed page with backoff and resumes where it stopped", async () => {
    const { ctl, errors } = make();
    let failures = 2;
    const s = flakySource(300, (k) => k === 1 && failures-- > 0);
    ctl.setSource(s.source);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.layout.count).toBe(100);
    expect(ctl.loading).toBe(true); // still loading: a retry is scheduled
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ctl.layout.count).toBe(300);
    expect(ctl.loading).toBe(false);
    expect(errors).toEqual([]);
    // Page 0 was never fetched twice: the retries resumed from the failed cursor.
    expect(s.calls.filter((c) => c === null)).toHaveLength(1);
  });

  it("gives up after capped retries with an honest total and height, and retry() resumes", async () => {
    const { ctl, errors } = make();
    let down = true;
    const s = flakySource(300, (k) => k === 1 && down);
    ctl.setSource(s.source);
    await vi.advanceTimersByTimeAsync(120_000);
    const attempts = s.calls.filter((c) => c === "100").length;
    expect(attempts).toBeGreaterThan(1);
    expect(attempts).toBeLessThan(10);
    expect(ctl.loading).toBe(false);
    expect(errors).toHaveLength(1);
    // Only what arrived is counted and scrollable.
    expect(ctl.total).toBe(100);
    expect(ctl.docHeight()).toBe(contentHeight(ctl.layout));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.calls.filter((c) => c === "100").length).toBe(attempts); // capped: no more tries

    down = false;
    ctl.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.layout.count).toBe(300);
    expect(ctl.total).toBe(300);
  });

  it("a new query cancels a pending page retry", async () => {
    const { ctl } = make();
    const s = flakySource(300, (k) => k === 1);
    ctl.setSource(s.source);
    await vi.advanceTimersByTimeAsync(0);
    const before = s.calls.length;
    ctl.setSource(flakySource(10, () => false).source);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.calls.length).toBe(before);
  });
});

describe("GridController re-query focus", () => {
  const setup = async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    const focus: (number | null)[] = [];
    ctl.callbacks = { onFocusChange: (id) => focus.push(id) };
    ctl.setViewport(200, 400);
    const a = manualSource(300);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 300), null);
    return { ctl, focus };
  };
  /** Same ids in reverse order, delivered in two pages. */
  const reversed = async (ctl: GridController<number, { id: number }>, ids = 300) => {
    const b = manualSource(ids);
    ctl.setSource(b.source);
    const rows = rowsFor(0, ids).reverse();
    await b.deliver(rows.slice(0, ids / 2), "next");
    await b.deliver(rows.slice(ids / 2), null);
  };

  it("keeps focus on the item when it is still in the results, scrolling to it if it was visible", async () => {
    const { ctl, focus } = await setup();
    ctl.setFocus(4);
    await reversed(ctl);
    expect(ctl.focusIdx).toBe(ctl.rows.indexOf(4));
    expect(focus).not.toContain(null);
    const r = ctl.viewportRect(ctl.focusIdx);
    expect(r && r.y >= 0 && r.y + r.h <= ctl.viewportH).toBe(true);
  });

  it("does not scroll to a refocused item that was off screen", async () => {
    const { ctl } = await setup();
    ctl.setFocus(250, { scroll: false }); // focused, but far below the viewport
    const top = ctl.scrollTop;
    await reversed(ctl);
    expect(ctl.focusIdx).toBe(ctl.rows.indexOf(250));
    expect(ctl.scrollTop).toBe(top);
  });

  it("drops focus once the results are in and the item is not among them", async () => {
    const { ctl, focus } = await setup();
    ctl.setFocus(299, { scroll: false });
    await reversed(ctl, 100); // ids 0..99 only
    expect(ctl.focusIdx).toBe(-1);
    expect(focus.at(-1)).toBeNull();
  });
});

describe("GridController under a search", () => {
  const TALL = 7;
  /** Two columns, the window 400 px high; one card is taller than that. */
  const setup = async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 400);
    const row = (id: number): LayoutRow<number> => [id, 100, id === TALL ? 480 : 100, 0];
    const show = async (ids: number[], search?: string, emptied = false) => {
      const s = manualSource(ids.length);
      ctl.setSource({ ...s.source, ...(search === undefined ? {} : { search }) });
      // The browser draws the empty grid before the rows are here, and has nothing to scroll.
      if (emptied) ctl.handleScroll(0);
      await s.deliver(ids.map(row), null);
    };
    const all = Array.from({ length: 300 }, (_, i) => i);
    await show(all);
    ctl.handleScroll(300);
    ctl.click(TALL, { toggle: false, shift: false });
    /** The focused card shows, all of it or as much as there is room for. */
    const inView = () => {
      const r = ctl.viewportRect(ctl.focusIdx);
      return !!r && r.y < ctl.viewportH && r.y + r.h > 0;
    };
    return { ctl, show, all, inView };
  };

  it("shows another search from its first row, with the focused card among the results", async () => {
    const { ctl, show } = await setup();
    await show([1, TALL, 2, 3, 4, 5], "book", true);
    expect(ctl.scrollTop).toBe(0);
    expect(ctl.rows.idAt(ctl.focusIdx)).toBe(TALL);
    // Far down among them, and with the next word typed.
    await show([...Array.from({ length: 100 }, (_, i) => 100 + i), TALL], "book c");
    expect(ctl.scrollTop).toBe(0);
    expect(ctl.rows.idAt(ctl.focusIdx)).toBe(TALL);
  });

  it("starts at the top with nothing focused, however many results there are", async () => {
    const { ctl, show, all } = await setup();
    ctl.setFocus(-1);
    ctl.handleScroll(5000);
    await show(all, "b");
    expect(ctl.scrollTop).toBe(0);
  });

  it("brings the focused card back into view once the search is cleared", async () => {
    const { ctl, show, all, inView } = await setup();
    // Out of view among the results.
    await show([...Array.from({ length: 100 }, (_, i) => 100 + i), TALL], "book");
    expect(inView()).toBe(false);
    await show([...all].reverse());
    expect(ctl.rows.idAt(ctl.focusIdx)).toBe(TALL);
    expect(ctl.scrollTop).toBeGreaterThan(0);
    expect(inView()).toBe(true);
  });

  it("keeps the focused card in view when only the view or the kinds change under the same words", async () => {
    const { ctl, show, inView } = await setup();
    await show([1, TALL, 2, 3], "book");
    await show([...Array.from({ length: 100 }, (_, i) => 100 + i), TALL], "book");
    expect(ctl.scrollTop).toBeGreaterThan(0);
    expect(inView()).toBe(true);
  });
});

describe("under something that covers it", () => {
  it("brings a card's middle to a height of the window, as near as the ends let it", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 10 });
    ctl.setViewport(210, 400);
    const a = manualSource(100);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 100), null);
    const middle = (i: number) => {
      const r = ctl.visualRect(i);
      return r.y + r.h / 2 - ctl.viewTop;
    };
    ctl.bringTo(50, 300);
    expect(middle(50)).toBe(300);
    ctl.bringTo(50, 90);
    expect(middle(50)).toBe(90);
    ctl.bringTo(0, 300);
    expect(ctl.scrollTop).toBe(0);
    ctl.bringTo(99, 0);
    expect(middle(99)).toBe(350);
  });
});

describe("replaceRows", () => {
  it("keeps selection, focus and the top item by id when rows change in place", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    const selections: Selection<number>[] = [];
    ctl.callbacks = { onSelectionChange: (s) => selections.push(s) };
    ctl.setViewport(200, 300);
    const a = manualSource(100);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 100), null);
    ctl.handleScroll(1000); // rows 20.. at the top
    ctl.click(24, { toggle: false, shift: false });
    ctl.click(30, { toggle: true, shift: false });
    const topId = ctl.rows.idAt(ctl.firstOnScreen());

    // Item 30 leaves and two earlier items leave: everything after shifts.
    const rows = rowsFor(0, 100).filter(([id]) => id !== 30 && id !== 2 && id !== 3);
    expect(ctl.replaceRows(rows)).toBe(true);
    expect(ctl.total).toBe(97);
    expect(ctl.selection.has(24)).toBe(true);
    expect(ctl.selection.size(ctl.total)).toBe(1);
    expect(selections.at(-1)?.has(30)).toBe(false);
    // The item that was at the top is still at the top.
    expect(ctl.rows.idAt(ctl.firstOnScreen())).toBe(topId);
    // Focus was on 30 (the last click); it moves to the item now in its place.
    expect(ctl.focusIdx).toBeGreaterThanOrEqual(0);
  });

  // The grid keeps its place when the card size changes and when new saves arrive.
  async function keptGrid() {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 300);
    const a = manualSource(100);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 100), null);
    return ctl;
  }
  const yOf = (ctl: GridController<number, { id: number }>, id: number) =>
    (ctl.layout.rects[ctl.rows.indexOf(id) * 4 + 1] as number) - ctl.viewTop;

  it("a column change at the top of the grid stays at the top, wherever the focus is", async () => {
    const ctl = await keptGrid();
    ctl.click(3, { toggle: false, shift: false }); // second row, on screen
    ctl.setColumns(1);
    expect(ctl.scrollTop).toBe(0);
    ctl.setColumns(4);
    expect(ctl.scrollTop).toBe(0);
  });

  it("a column change keeps the first card in view where it was, not the focused one", async () => {
    const ctl = await keptGrid();
    ctl.handleScroll(1050); // rows 20 and 21 at the top, 50 px of them above the edge
    ctl.click(25, { toggle: false, shift: false });
    expect(yOf(ctl, 20)).toBe(-50);
    ctl.setColumns(1);
    expect(yOf(ctl, 20)).toBe(-50);
    expect(ctl.scrollTop).toBe(4050); // one column: cards 200 tall, card 20 at 4000
    ctl.setColumns(4);
    expect(yOf(ctl, 20)).toBe(-50);
  });

  it("new rows at the top show when the grid is at its top", async () => {
    const ctl = await keptGrid();
    const added = rowsFor(1000, 3);
    expect(ctl.replaceRows([...added, ...rowsFor(0, 100)])).toBe(true);
    expect(ctl.scrollTop).toBe(0);
    expect(ctl.rows.idAt(ctl.firstOnScreen())).toBe(1000);
  });

  it("new rows at the top wait above when the grid is scrolled down", async () => {
    const ctl = await keptGrid();
    ctl.handleScroll(1000);
    expect(ctl.replaceRows([...rowsFor(1000, 3), ...rowsFor(0, 100)])).toBe(true);
    // Card 20 was first in view and still is where it was (card 19 now shares its row).
    expect(yOf(ctl, 20)).toBe(0);
    expect(ctl.scrollTop).toBeGreaterThan(1000);
  });

  it("cards that a change sends elsewhere in the order do not take the view along", async () => {
    for (const to of [0, 90]) {
      const ctl = await keptGrid();
      ctl.handleScroll(1000); // cards 20 to 25 in view
      const before = yOf(ctl, 22);
      const rest = rowsFor(0, 100).filter(([id]) => id !== 20 && id !== 21);
      ctl.replaceRows(rest.toSpliced(to, 0, ...rowsFor(20, 2)));
      expect(yOf(ctl, 22), `to ${to}`).toBe(before);
    }
  });

  it("a range goes on from the card that began it, wherever that is in the order now", async () => {
    const ctl = await keptGrid();
    ctl.click(4, { toggle: false, shift: false });
    const rest = rowsFor(0, 100).filter(([id]) => id !== 90);
    ctl.replaceRows([...rowsFor(90, 1), ...rest]);
    ctl.click(ctl.rows.indexOf(6), { toggle: false, shift: true });
    expect([3, 4, 5, 6, 7].filter((id) => ctl.selection.has(id))).toEqual([4, 5, 6]);
  });

  it("the focused card keeps its place on screen, also where it goes elsewhere in the order", async () => {
    const ctl = await keptGrid();
    ctl.handleScroll(1000);
    ctl.click(24, { toggle: false, shift: false });
    const before = yOf(ctl, 24);
    const rest = rowsFor(0, 100).filter(([id]) => id !== 24);
    ctl.replaceRows(rest.toSpliced(60, 0, ...rowsFor(24, 1)));
    expect(yOf(ctl, 24)).toBe(before);
  });

  /** The cards on screen, by index. */
  const inView = (ctl: GridController<number, { id: number }>) =>
    ctl.visible.filter((i) => {
      const y = (ctl.layout.rects[i * 4 + 1] as number) - ctl.viewTop;
      return y + (ctl.layout.rects[i * 4 + 3] as number) > 0 && y < ctl.viewportH;
    });

  /** Cards of many shapes in four columns, scrolled to `top`; `first` is the first in view. */
  async function shapedGrid(top: number) {
    const heights = [120, 71, 120, 120, 75, 100, 133, 67, 120, 100, 71, 120, 75];
    const rows = Array.from(
      { length: 48 },
      (_, i): LayoutRow<number> => [i, 100, heights[(i * 5) % heights.length] as number, 0],
    );
    const ctl = new GridController<number, { id: number }>({ columns: 4, padding: 0, gap: 0 });
    ctl.setViewport(1000, 700);
    const a = manualSource(rows.length);
    ctl.setSource(a.source);
    await a.deliver(rows, null);
    ctl.handleScroll(top);
    const first = ctl.rows.idAt(Math.min(...inView(ctl)));
    /** Another client saves something, once for each shape. */
    const arrive = (...shapes: number[]) => {
      for (const h of shapes) {
        rows.unshift([1000 + rows.length, 100, h, 0]);
        ctl.replaceRows(rows);
      }
    };
    return { ctl, first, arrive };
  }
  const ARRIVALS = [75, 33, 75, 129, 75, 133, 113, 38, 22];

  it("a run of new saves moves the card first in view nowhere, from any place", async () => {
    for (let top = 200; top <= 1400; top += 50) {
      const { ctl, first, arrive } = await shapedGrid(top);
      const before = yOf(ctl, first);
      arrive(...ARRIVALS);
      expect(Math.abs(yOf(ctl, first) - before), `from ${top}`).toBeLessThan(1);
    }
  });

  it("scrolled between new saves, it holds the card first in view then", async () => {
    const { ctl, first, arrive } = await shapedGrid(600);
    arrive(...ARRIVALS);
    ctl.handleScroll(ctl.scrollTop + 400);
    const next = ctl.rows.idAt(Math.min(...inView(ctl)));
    expect(next).not.toBe(first);
    const before = yOf(ctl, next);
    arrive(...ARRIVALS);
    expect(Math.abs(yOf(ctl, next) - before)).toBeLessThan(1);
  });

  it("a card size change between new saves holds what is first in view then", async () => {
    const { ctl, arrive } = await shapedGrid(600);
    arrive(...ARRIVALS);
    for (const columns of [3, 5, 4]) {
      const first = ctl.rows.idAt(Math.min(...inView(ctl)));
      const before = yOf(ctl, first);
      ctl.setColumns(columns);
      expect(Math.abs(yOf(ctl, first) - before), `${columns} columns`).toBeLessThan(1);
    }
    const first = ctl.rows.idAt(Math.min(...inView(ctl)));
    const before = yOf(ctl, first);
    arrive(...ARRIVALS);
    expect(Math.abs(yOf(ctl, first) - before)).toBeLessThan(1);
  });

  it("lays an unsized item out at 4 by 3, then again at its own", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 300);
    const a = manualSource(4);
    ctl.setSource(a.source);
    // Item 1 was added before its header probe answered: 0 by 0 until `media.ready`.
    const rows: LayoutRow<number>[] = [
      [0, 100, 100, 0],
      [1, 0, 0, 0],
      [2, 100, 100, 0],
      [3, 100, 100, 0],
    ];
    await a.deliver(rows, null);
    const h = () => ctl.layout.rects[1 * 4 + 3] as number;
    expect(h()).toBe(75);
    expect(Number.isFinite(contentHeight(ctl.layout))).toBe(true);
    // Ingest measures it (a tall poster) and the core's rows change in place.
    expect(ctl.replaceRows(rows.map((r) => (r[0] === 1 ? [1, 100, 300, 0] : r)))).toBe(true);
    expect(h()).toBe(300);
  });

  it("does nothing while pages are still loading", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 300);
    const a = manualSource(100);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 50), "50");
    expect(ctl.replaceRows(rowsFor(0, 10))).toBe(false);
    expect(ctl.rows.count).toBe(50);
  });

  it("honors a larger top inset for the floating toolbar", async () => {
    const ctl = new GridController<number, { id: number }>({
      columns: 2,
      padding: 16,
      paddingTop: 64,
      gap: 0,
    });
    ctl.setViewport(232, 300);
    const a = manualSource(10);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 10), null);
    expect(ctl.domY(0)).toBe(64);
    expect(ctl.docHeight()).toBe(contentHeight(ctl.layout) + 64 + 16);
  });
});

describe("a row shown once loading is over", () => {
  /** A grid on a page that, as a browser does, holds a scroll to the height of the last commit. */
  function onPage() {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    let height = 0;
    let top = 0;
    const scroller = {
      get scrollTop() {
        return top;
      },
      set scrollTop(v: number) {
        top = Math.max(0, Math.min(v, height - 400));
      },
      contains: () => false,
      focus() {},
      dataset: {},
    };
    ctl.attach(scroller as unknown as HTMLElement, { style: {} } as HTMLElement);
    ctl.sync = (fn) => {
      fn();
      height = ctl.mapping.spacer;
      ctl.afterCommit();
    };
    ctl.opts.reducedMotion = true;
    ctl.setViewport(200, 400);
    /** Whether the row is whole in the window at the page's own scroll position. */
    const inView = (id: number) => {
      const i = ctl.rows.indexOf(id) * 4;
      const y = ctl.layout.rects[i + 1] as number;
      return y >= top && y + (ctl.layout.rects[i + 3] as number) <= top + 400;
    };
    const show = (id: number) => {
      ctl.callbacks.onLoaded = () => {
        ctl.callbacks.onLoaded = () => {};
        ctl.setFocus(ctl.rows.indexOf(id), { scroll: true });
      };
    };
    return { ctl, inView, show };
  }

  it.each([0, 250, 499])("is scrolled to in a view of one page (row %i of 500)", async (id) => {
    const { ctl, inView, show } = onPage();
    const s = manualSource(500);
    show(id);
    ctl.setSource(s.source);
    await s.deliver(rowsFor(0, 500), null);
    expect(ctl.focusIdx).toBe(id);
    expect(inView(id)).toBe(true);
  });

  it("is scrolled to in a view of several pages, once the last has come", async () => {
    const { ctl, inView, show } = onPage();
    const s = manualSource(500);
    show(499);
    ctl.setSource(s.source);
    // The rest is taller than the first page promised.
    await s.deliver(rowsFor(0, 250), "250");
    expect(ctl.focusIdx).toBe(-1);
    await s.deliver(rowsFor(250, 250, 300), null);
    expect(inView(499)).toBe(true);
  });

  it("is scrolled to when a change in place brings it, over the place the grid would keep", async () => {
    const { ctl, inView, show } = onPage();
    const s = manualSource(20);
    ctl.setSource(s.source);
    await s.deliver(rowsFor(0, 20), null);
    ctl.scrollToIndex(10);
    show(499);
    expect(ctl.replaceRows(rowsFor(0, 500))).toBe(true);
    expect(inView(499)).toBe(true);
  });

  it("is not looked for when the commit that ended the load began another query", async () => {
    const { ctl } = onPage();
    const loaded = vi.fn();
    ctl.callbacks.onLoaded = loaded;
    const a = manualSource(4);
    const b = manualSource(6);
    ctl.setSource(a.source);
    let turned = false;
    ctl.subscribe(() => {
      if (ctl.rows.count !== 4 || turned) return;
      turned = true;
      ctl.setSource(b.source);
    });
    await a.deliver(rowsFor(0, 4), null);
    expect(turned).toBe(true);
    expect(loaded).not.toHaveBeenCalled();
    await b.deliver(rowsFor(0, 6), null);
    expect(loaded).toHaveBeenCalledTimes(1);
  });
});

describe("changeRows", () => {
  const read = (id: number, h = 100): LayoutRow<number> => [id, 100, h, 0x123456];

  async function loaded(rows: LayoutRow<number>[]) {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 10 });
    ctl.setViewport(210, 400);
    const a = manualSource(rows.length);
    ctl.setSource(a.source);
    await a.deliver(rows, null);
    return ctl;
  }

  it("puts a color in its row: nothing is laid out, and only cards on screen are drawn", async () => {
    const ctl = await loaded(rowsFor(0, 500));
    const { layout, version } = ctl;
    expect(ctl.changeRows([read(400), read(401)])).toBe(true);
    expect(ctl.rows.colorAt(400)).toBe(0x123456);
    expect(ctl.version).toBe(version);
    expect(ctl.changeRows([read(1)])).toBe(true);
    expect(ctl.rows.colorAt(1)).toBe(0x123456);
    expect(ctl.version).toBe(version + 1);
    expect(ctl.layout).toBe(layout);
    expect(ctl.rows.count).toBe(500);
  });

  it("a size that comes above keeps the first card in view, the selection and the focus", async () => {
    const ctl = await loaded(
      rowsFor(0, 100).map((r): LayoutRow<number> => (r[0] < 6 ? [r[0], 0, 0, null] : r)),
    );
    const yOf = (idx: number) => (ctl.layout.rects[idx * 4 + 1] as number) - ctl.viewTop;
    ctl.handleScroll(1500);
    // Focused and selected far above, so the first card in view is the one that is held.
    ctl.click(8, { toggle: false, shift: false });
    const first = ctl.firstOnScreen();
    const at = yOf(first);
    expect(ctl.changeRows([read(0, 300), read(3, 40)])).toBe(true);
    expect(ctl.layout.rects[3]).toBe(300);
    expect(yOf(first)).toBe(at);
    expect(ctl.selection.has(8)).toBe(true);
    expect(ctl.focusIdx).toBe(8);
  });

  it("leaves out a row the grid does not have, and waits while pages are loading", async () => {
    const ctl = await loaded(rowsFor(0, 5));
    expect(ctl.changeRows([read(77)])).toBe(true);
    expect(ctl.rows.count).toBe(5);
    const b = manualSource(20);
    ctl.setSource(b.source);
    await b.deliver(rowsFor(0, 10), "more");
    expect(ctl.changeRows([read(1)])).toBe(false);
  });
});

describe("replaceRows in another order", () => {
  /** A hundred cards in two columns, 100 px tall with 0 px between, the grid scrolled to 1,000. */
  async function scrolled() {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 300);
    const a = manualSource(100);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 100), null);
    ctl.handleScroll(1000);
    return ctl;
  }
  const back = [...rowsFor(0, 100)].reverse();
  const top = (ctl: GridController<number, { id: number }>, id: number) =>
    (ctl.layout.rects[ctl.rows.indexOf(id) * 4 + 1] as number) - ctl.viewTop;

  it("shows the top of the new order when nothing in view was chosen", async () => {
    const ctl = await scrolled();
    expect(ctl.replaceRows(back, 100, true)).toBe(true);
    expect(ctl.scrollTop).toBe(0);
    expect(ctl.rows.idAt(ctl.firstOnScreen())).toBe(99);
    // The same rows as a change of what is there hold the first card in view instead.
    const kept = await scrolled();
    kept.replaceRows(back, 100);
    expect(kept.scrollTop).toBeGreaterThan(0);
  });

  it("keeps the chosen card where it stands, and the selection", async () => {
    const ctl = await scrolled();
    ctl.click(22, { toggle: false, shift: false });
    const before = top(ctl, 22);
    ctl.replaceRows(back, 100, true);
    expect(top(ctl, 22)).toBe(before);
    expect(ctl.selection.has(22)).toBe(true);
    expect(ctl.rows.idAt(ctl.focusIdx)).toBe(22);
  });

  it("lets go of a chosen card that is out of view", async () => {
    const ctl = await scrolled();
    ctl.click(22, { toggle: false, shift: false });
    ctl.handleScroll(4000);
    ctl.replaceRows(back, 100, true);
    expect(ctl.scrollTop).toBe(0);
  });
});

describe("replaceRows with select all", () => {
  it("does not select items another client adds after Select All", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    ctl.setViewport(200, 300);
    const a = manualSource(10);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 10), null);
    ctl.selectAll();
    expect(ctl.selection.size(ctl.total)).toBe(10);
    // Two items arrive at the top; one selected item leaves.
    const rows = [...rowsFor(100, 2), ...rowsFor(0, 10).filter(([id]) => id !== 5)];
    expect(ctl.replaceRows(rows)).toBe(true);
    expect(ctl.selection.has(100)).toBe(false);
    expect(ctl.selection.has(101)).toBe(false);
    expect(ctl.selection.has(0)).toBe(true);
    expect(ctl.selection.size(ctl.total)).toBe(9);
  });

  it("tells how many are left as some leave, and selects nothing once all have", async () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    const told: number[] = [];
    ctl.callbacks = { onSelectionChange: (s) => told.push(s.size(ctl.total)) };
    ctl.setViewport(200, 300);
    const a = manualSource(10);
    ctl.setSource(a.source);
    await a.deliver(rowsFor(0, 10), null);
    ctl.selectAll();
    ctl.replaceRows(rowsFor(0, 6));
    expect(told).toEqual([10, 6]);
    ctl.replaceRows([]);
    expect(told).toEqual([10, 6, 0]);
    // What comes back, as after an undo, is not selected.
    ctl.replaceRows(rowsFor(0, 10));
    expect(ctl.selection.all).toBe(false);
    expect(ctl.selection.size(ctl.total)).toBe(0);
  });
});

describe("decoded image memory", () => {
  it("remembers the most recent images only", () => {
    const ctl = new GridController<number, { id: number }>({ columns: 2, padding: 0, gap: 0 });
    for (let id = 0; id < IMAGE_MEMORY + 50; id++) ctl.markLoaded(id);
    expect(ctl.imageLoaded.size).toBe(IMAGE_MEMORY);
    expect(ctl.imageLoaded.has(0)).toBe(false);
    expect(ctl.imageLoaded.has(IMAGE_MEMORY + 49)).toBe(true);
  });
});
