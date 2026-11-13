import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GridController } from "./controller.ts";
import type { LayoutRow } from "./layout.ts";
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

    ctl.setSource(manualSource(10).source);
    expect(selections.at(-1)?.isEmpty(10)).toBe(true);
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
