import type { GridColour, LayoutRow } from "./layout.ts";

/**
 * The rows of one query, in order, with an id to index map. A layout index is
 * the row index, so it is stable across relayouts of the same query.
 */
export class RowStore<Id> {
  readonly rows: LayoutRow<Id>[] = [];
  private readonly index = new Map<Id, number>();

  get count(): number {
    return this.rows.length;
  }

  append(rows: ArrayLike<LayoutRow<Id>>): void {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as LayoutRow<Id>;
      this.index.set(row[0], this.rows.length);
      this.rows.push(row);
    }
  }

  clear(): void {
    this.rows.length = 0;
    this.index.clear();
  }

  indexOf(id: Id): number {
    return this.index.get(id) ?? -1;
  }

  idAt(idx: number): Id {
    return (this.rows[idx] as LayoutRow<Id>)[0];
  }

  colourAt(idx: number): GridColour {
    return (this.rows[idx] as LayoutRow<Id>)[3];
  }
}

/** CSS for a placeholder colour: 0xRRGGBB becomes `#rrggbb`, strings pass through. */
export function cssColour(c: GridColour): string {
  if (c === null) return "";
  if (typeof c === "string") return c;
  return `#${(c & 0xffffff).toString(16).padStart(6, "0")}`;
}
