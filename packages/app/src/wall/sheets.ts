// Where each thing's small picture lies in the drawing's memory: cells of one size on square sheets.
// The sheets together hold about as many points as the wall shows, whatever the library's size: many
// things are many small cells, a few are a few large ones.

/** The smallest and the largest cell, in pixels. */
const LEAST = 8;
const MOST = 512;
const SIDE = 2048;

export interface Sheets {
  /** A cell's side, and a sheet's, in pixels. */
  readonly cell: number;
  readonly side: number;
  /** Cells in a row of a sheet. */
  readonly along: number;
  readonly sheets: number;
  readonly bytes: number;
}

/** The sheets for `count` things of which one takes `area` square points, at `density`. */
export function sheetsFor(count: number, area: number, density: number): Sheets {
  const shown = Math.sqrt(area) * density;
  let cell = LEAST;
  // A picture is let up by a tenth before it gets a cell four times as large.
  while (cell < MOST && cell * 1.1 < shown) cell *= 2;
  let side = SIDE;
  while (side / 2 >= cell && (side / 2 / cell) ** 2 >= count) side /= 2;
  const along = side / cell;
  const sheets = Math.max(1, Math.ceil(count / along ** 2));
  return { cell, side, along, sheets, bytes: sheets * side * side * 4 };
}

/** Where the cell of thing `i` begins. */
export function cellOf(s: Sheets, i: number): { sheet: number; x: number; y: number } {
  const on = i % s.along ** 2;
  return {
    sheet: Math.floor(i / s.along ** 2),
    x: (on % s.along) * s.cell,
    y: Math.floor(on / s.along) * s.cell,
  };
}

/**
 * Which cell each thing has. It keeps it for as long as it is on the wall, so that a change of the
 * library costs the pictures that are new and no other.
 */
export class Cells<Id> {
  private readonly of = new Map<Id, number>();
  private free: number[] = [];
  private next = 0;

  /**
   * The cells of `ids`, in their order; the places in `ids` of those that had none before; and the
   * cells whose things have gone, some of which may be given again already.
   */
  give(ids: readonly Id[]): {
    cells: Float32Array<ArrayBuffer>;
    fresh: number[];
    gone: number[];
  } {
    const here = new Set(ids);
    const gone: number[] = [];
    for (const [id, cell] of this.of) {
      if (here.has(id)) continue;
      this.of.delete(id);
      this.free.push(cell);
      gone.push(cell);
    }
    // The first ones first, so that new things stand together.
    this.free.sort((a, b) => b - a);
    const fresh: number[] = [];
    const cells = Float32Array.from(ids, (id, i) => {
      const had = this.of.get(id);
      if (had !== undefined) return had;
      const cell = this.free.pop() ?? this.next++;
      this.of.set(id, cell);
      fresh.push(i);
      return cell;
    });
    return { cells, fresh, gone };
  }

  /** Every cell that was ever given lies below this. */
  get most(): number {
    return this.next;
  }
}

/** Runs of things whose cells lie side by side in one row of a sheet: each run is one picture. */
export function runsOf(things: readonly number[], cells: Float32Array, along: number): number[][] {
  const cell = (i: number) => cells[i] as number;
  const sorted = [...things].sort((a, b) => cell(a) - cell(b));
  const runs: number[][] = [];
  for (const i of sorted) {
    const run = runs.at(-1);
    const before = run ? cell(run.at(-1) as number) : -2;
    if (run && cell(i) === before + 1 && cell(i) % along !== 0) run.push(i);
    else runs.push([i]);
  }
  return runs;
}

/** The part of a picture that a thing of `aspect` shows: from its middle, a tall page from its top. */
export function shownPart(
  picture: { w: number; h: number },
  aspect: number,
  fromTop = false,
): { x: number; y: number; w: number; h: number } {
  const own = picture.w / picture.h;
  if (own > aspect) {
    const w = picture.h * aspect;
    return { x: (picture.w - w) / 2, y: 0, w, h: picture.h };
  }
  const h = picture.w / aspect;
  return { x: 0, y: fromTop ? 0 : (picture.h - h) / 2, w: picture.w, h };
}
