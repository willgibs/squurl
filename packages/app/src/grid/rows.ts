import type { GridColor, LayoutRow } from "./layout.ts";

/** How many items the rows hold: one each, and all of a stack's. */
export function itemsIn<Id>(rows: ArrayLike<LayoutRow<Id>>): number {
  let n = rows.length;
  for (let i = 0; i < rows.length; i++) n += (rows[i]?.[6]?.length ?? 1) - 1;
  return n;
}

/**
 * The rows of one query, in order, with an id to index map. A layout index is
 * the row index, so it is stable across relayouts of the same query. A stack is
 * one row, and every item in it is found there.
 */
export class RowStore<Id> {
  readonly rows: LayoutRow<Id>[] = [];
  private readonly index = new Map<Id, number>();

  /** Items beyond one a row. */
  private stacked = 0;

  /** The rows; `items` counts what is in them. */
  get count(): number {
    return this.rows.length;
  }

  get items(): number {
    return this.rows.length + this.stacked;
  }

  append(rows: ArrayLike<LayoutRow<Id>>): void {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as LayoutRow<Id>;
      const stack = row[6];
      if (stack) {
        this.stacked += stack.length - 1;
        for (const [id] of stack) this.index.set(id, this.rows.length);
      }
      this.index.set(row[0], this.rows.length);
      this.rows.push(row);
    }
  }

  clear(): void {
    this.rows.length = 0;
    this.index.clear();
    this.stacked = 0;
  }

  indexOf(id: Id): number {
    return this.index.get(id) ?? -1;
  }

  idAt(idx: number): Id {
    return (this.rows[idx] as LayoutRow<Id>)[0];
  }

  /** The ids of all that the row stands for, in their order. */
  idsAt(idx: number): readonly Id[] {
    const row = this.rows[idx];
    return row ? (row[6]?.map(([id]) => id) ?? [row[0]]) : [];
  }

  /** The ids of every item, a stack's in their own order. */
  ids(): Id[] {
    return this.stacked === 0
      ? this.rows.map((row) => row[0])
      : this.rows.flatMap((_, i) => this.idsAt(i));
  }

  /** How many items stand before this one; -1 where it is not here. */
  placeOf(id: Id): number {
    const idx = this.indexOf(id);
    if (idx < 0 || this.stacked === 0) return idx;
    return itemsIn(this.rows.slice(0, idx)) + Math.max(0, this.idsAt(idx).indexOf(id));
  }

  /** The item so many places on in the order, as far as it goes. */
  itemFrom(id: Id, by: number): Id | undefined {
    if (this.stacked === 0) return this.rows[this.within(this.indexOf(id) + by)]?.[0];
    const ids = this.ids();
    return ids[Math.max(0, Math.min(ids.length - 1, this.placeOf(id) + by))];
  }

  private within(idx: number): number {
    return Math.max(0, Math.min(this.count - 1, idx));
  }

  colorAt(idx: number): GridColor {
    return (this.rows[idx] as LayoutRow<Id>)[3];
  }
}

/** CSS for a placeholder colour: 0xRRGGBB becomes `#rrggbb`, strings pass through. */
export function cssColor(c: GridColor): string {
  if (c === null) return "";
  if (typeof c === "string") return c;
  return `#${(c & 0xffffff).toString(16).padStart(6, "0")}`;
}
