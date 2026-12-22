import { describe, expect, it } from "vitest";
import { MORE_WIDTH, ROW_GAP, rowsOf } from "./rows.ts";

const long = (row: number[]) => row.reduce((a, b) => a + b, 0) + ROW_GAP * (row.length - 1);
const lengths = (r: { rows: number[][] }) => r.rows.map((row) => row.length);

describe("the saves passed over", () => {
  it("lie in one row while they fit", () => {
    expect(rowsOf([100, 100, 100], 3, 400)).toEqual({ rows: [[100, 100, 100]], more: 0 });
  });

  it("then in two about as long as each other, all of them", () => {
    const ten = [72, 95, 136, 134, 136, 72, 139, 139, 139, 139];
    const r = rowsOf(ten, 10, 960);
    expect(lengths(r)).toEqual([5, 5]);
    expect(r.more).toBe(0);
    expect(r.rows.flat()).toEqual(ten);
  });

  it("then say how many more, inside the second row", () => {
    const r = rowsOf(Array(20).fill(100), 200, 500);
    expect(lengths(r)).toEqual([4, 3]);
    expect(r.more).toBe(193);
    expect(long(r.rows[1] ?? []) + ROW_GAP + MORE_WIDTH).toBeLessThanOrEqual(500);
  });

  it("show one a row where nothing fits", () => {
    expect(rowsOf([200, 200, 200], 3, 90)).toEqual({ rows: [[200], [200]], more: 1 });
    expect(rowsOf([], 0, 500)).toEqual({ rows: [], more: 0 });
  });
});
