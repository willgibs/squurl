// Where the start's pictures stand: the sample library's own grid, let down to the window's foot.
// Each picture is in the column it has in the grid, so opening the samples only raises them.
import {
  cardHeight,
  computeLayout,
  createLayout,
  type LayoutRow,
  type PlainRule,
  type Rect,
} from "../grid/index.ts";

/** How far below the band's top each column's first picture stands, so their tops are uneven. */
const STEPS = [0, 58, 22, 40, 8, 50, 16, 34];
/** The band height the steps are drawn for; a lower band has smaller ones. */
const FULL_STEPS = 320;
/** A column too short to reach the window's foot is let down until this much of it is cut off. */
const CUT = 24;

export interface StartGrid {
  columns: number;
  gap: number;
  /** The width of the grid's cards and the gaps between them. */
  width: number;
  /** The grid's rule for the height of a card without a picture. */
  plain: Pick<PlainRule<unknown>, "height" | "text">;
}

/** A picture's place in the band, and the column it stands in, from the left. */
export interface StartPlace extends Rect {
  column: number;
}

/**
 * A place for each row in the band, a box of `width` by `height` at the window's foot; null for a
 * row `shown` leaves out (it has no picture). With pictures for fewer columns than the grid has,
 * they stand together in the middle.
 */
export function startPlaces<Id>(
  rows: readonly LayoutRow<Id>[],
  grid: StartGrid,
  band: { width: number; height: number },
  shown: (row: number) => boolean,
): (StartPlace | null)[] {
  const { columns, gap, plain } = grid;
  const { colOf } = computeLayout(rows, columns, gap, Math.max(1, grid.width), plain);
  const { colX, colW } = createLayout(columns, gap, Math.max(1, band.width));
  const x = (column: number) => colX[column] as number;
  const held = Array.from({ length: columns }, () => [] as number[]);
  rows.forEach((_, i) => {
    if (shown(i)) held[colOf[i] as number]?.push(i);
  });
  const used = held.filter((column) => column.length > 0);
  const free = columns - used.length;
  // Half of the free columns, on the left.
  const shift = free === 0 ? 0 : Math.round((free * (band.width + gap)) / columns / 2);
  const steps = Math.min(1, band.height / FULL_STEPS);

  const out: (StartPlace | null)[] = rows.map(() => null);
  used.forEach((column, at) => {
    const w = colW[at] as number;
    const heights = column.map((i) => {
      const [, width, height] = rows[i] as LayoutRow<Id>;
      return cardHeight(w, width, height);
    });
    const tall = heights.reduce((sum, h) => sum + h + gap, -gap);
    const step = Math.round((STEPS[at % STEPS.length] as number) * steps);
    let y = Math.max(step, band.height - tall + Math.min(CUT, Math.round(tall / 4)));
    column.forEach((i, k) => {
      const h = heights[k] as number;
      out[i] = { x: x(at) + shift, y, w, h, column: at };
      y += h + gap;
    });
  });
  return out;
}

/** The largest place of `shape` inside a box about a point: where the first save is shown. */
export function fitAbout(
  center: { x: number; y: number },
  box: { w: number; h: number },
  shape: { w: number; h: number },
): Rect {
  const scale = Math.min(box.w / shape.w, box.h / shape.h);
  const w = shape.w * scale;
  const h = shape.h * scale;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h };
}
