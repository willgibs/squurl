import { expect, test } from "vitest";
import { type RowsOf, rowsDrawn, rowsLayout, rowTop } from "./activityRows.ts";

const heights = { head: 50, plainHead: 40, row: 10 };
const session = (key: string, n: number, undoable = true): RowsOf => ({
  key,
  undoable,
  rows: Array.from({ length: n }, (_, i) => `${key}${i}`),
});
const layout = rowsLayout([session("a", 3), session("b", 100, false), session("c", 2)], heights);
const high = 80 + 1040 + 70;

/** What is drawn takes, with the room left out, exactly the whole list. */
function whole(drawn: ReturnType<typeof rowsDrawn>): number {
  return drawn.sessions.reduce((sum, s) => {
    const head = layout.sessions[s.at]?.undoable ? heights.head : heights.plainHead;
    const rows = s.rows.reduce((n, r) => n + r.before + heights.row, 0);
    return sum + s.before + head + rows + s.after;
  }, drawn.after);
}
const rowsOf = (drawn: ReturnType<typeof rowsDrawn>, at: number) =>
  drawn.sessions.find((s) => s.at === at)?.rows.map((r) => r.at);

test("a row and a head stand where those before them end", () => {
  expect(rowTop(layout, "a")).toBe(0);
  expect(rowTop(layout, "a2")).toBe(70);
  expect(rowTop(layout, "b")).toBe(80);
  expect(rowTop(layout, "b10")).toBe(220);
  expect(rowTop(layout, "c1")).toBe(high - 10);
  expect(rowTop(layout, "gone")).toBeUndefined();
});

test("only what the window reaches is drawn, and the rest keeps its room", () => {
  const drawn = rowsDrawn(layout, 220, 260, []);
  expect(drawn.sessions.map((s) => s.at)).toEqual([1]);
  expect(rowsOf(drawn, 1)).toEqual([10, 11, 12, 13]);
  for (let from = -200; from < high + 200; from += 35)
    expect(whole(rowsDrawn(layout, from, from + 90, []))).toBe(high);
});

test("one that has to stay is drawn wherever it is, in its place", () => {
  const drawn = rowsDrawn(layout, 0, 60, ["b50", "b7", "c", "gone"]);
  expect(rowsOf(drawn, 0)).toEqual([0]);
  expect(rowsOf(drawn, 1)).toEqual([7, 50]);
  expect(rowsOf(drawn, 2)).toEqual([]);
  expect(whole(drawn)).toBe(high);
});
