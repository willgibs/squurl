import { describe, expect, it } from "vitest";
import { ROW_GAP, ROW_MOST, similarRow } from "./similarRow.ts";

const of = (...ratios: number[]) => ratios.map((r) => ({ width: r * 1000, height: 1000 }));
const fills = (widths: number[]) =>
  widths.reduce((a, b) => a + b, 0) + ROW_GAP * (widths.length - 1);

describe("the line of pictures in More Like This", () => {
  it("fills the label's width, whole pictures at one height", () => {
    // The design's own three: two wide prints and a tall one.
    const row = similarRow(of(1.57, 1.52, 0.68, 1), 264);
    expect(row.height).toBe(67);
    expect(row.widths).toHaveLength(3);
    expect(fills(row.widths)).toBe(264);
  });

  it("takes more of tall pictures and fewer of wide ones", () => {
    expect(similarRow(of(0.7, 0.7, 0.7, 0.7, 0.7, 0.7), 264).widths).toHaveLength(5);
    expect(similarRow(of(2.2, 2.2, 2.2), 264).widths).toHaveLength(2);
    for (const r of [0.4, 0.7, 1, 1.5, 3])
      expect(similarRow(of(r, r, r, r, r, r), 264).height).toBeLessThanOrEqual(ROW_MOST);
  });

  it("does not blow up the only ones there are", () => {
    expect(similarRow(of(0.8), 264)).toEqual({ height: ROW_MOST, widths: [64] });
    expect(similarRow(of(1, 1), 264)).toEqual({ height: ROW_MOST, widths: [80, 80] });
    expect(similarRow([], 264).widths).toEqual([]);
  });

  it("keeps a sliver or a picture of no known size to a shape that can be seen", () => {
    expect(similarRow(of(0.05), 264).widths).toEqual([32]);
    expect(similarRow([{ width: 0, height: 0 }], 264).widths).toEqual([80]);
  });
});
