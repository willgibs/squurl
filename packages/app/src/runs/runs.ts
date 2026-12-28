// Runs of screenshots in the Inbox (packages/api/README.md, "Runs of screenshots"). The rows of the
// query stay what they are, one an item; this makes of them what the grid shows: a stack for each run,
// and inside of an opened one its pictures in the order they were taken. What is filed or thrown away
// is out of its stack as soon as it is out of the rows, before the core has said which runs are left.
import type { ItemID, ItemSort, LayoutRow as Row } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ItemQuery, ViewRow } from "@squurl/data";
import type { LayoutPage, LayoutRow } from "../grid/index.ts";

type GridRow = LayoutRow<ItemID>;

export interface Shown {
  rows: readonly GridRow[];
  /** How many items they are part of. */
  total: number;
}

/** What an opened run is. */
export interface OpenRun {
  app: string | undefined;
  /** Its pictures that are still here. */
  ids: readonly ItemID[];
}

/** The orders in which what was taken together lies together. */
const BY_TIME: ReadonlySet<ItemSort> = new Set(["newest", "oldest"]);

interface Run {
  app: string | undefined;
  rows: readonly Row[];
}

export class Runs {
  /** The run whose pictures show in place of the Inbox. */
  opened: OpenRun | null = null;
  /** The core is asked which runs there are. */
  reading: Promise<void> | null = null;
  #runs: readonly Run[] = [];
  #runOf = new Map<ItemID, Run>();
  #said = "";
  #again = false;
  /** What was given out on the pages so far, on a stack, while the first load goes on. */
  readonly #given = new Set<ItemID>();

  constructor(
    readonly client: CoreClient,
    readonly items: ItemQuery,
    /** The pictures of the runs that were taken apart; whoever keeps it says for how long. */
    readonly apart: Set<ItemID>,
    /** There are other runs than there were. */
    readonly changed: () => void,
  ) {}

  /** Asks again; while an answer is on its way, once more after it. A failed one leaves what was known. */
  read(): Promise<void> {
    if (this.reading) this.#again = true;
    else
      this.reading = this.#ask().finally(() => {
        this.reading = null;
        if (!this.#again) return;
        this.#again = false;
        void this.read();
      });
    return this.reading;
  }

  async #ask(): Promise<void> {
    const { filter } = this.items.query;
    const answer = await this.client.call("items.runs", { filter }).catch(() => null);
    const said = answer && JSON.stringify(answer.runs);
    if (!answer || !said || said === this.#said) return;
    this.#said = said;
    this.#runs = answer.runs.map(({ app, rows }) => ({ app, rows }));
    this.#runOf = new Map();
    for (const run of this.#runs) {
      for (const [id] of run.rows) this.#runOf.set(id, run);
      // One more of a run that was taken apart stays beside the others.
      if (run.rows.some(([id]) => this.apart.has(id)))
        for (const [id] of run.rows) this.apart.add(id);
    }
    this.changed();
  }

  /** Whether one of these rows is on a stack, so that the grid cannot take them as they are. */
  holds(rows: readonly ViewRow[]): boolean {
    return rows.some(([id]) => this.#stackOf(id) !== undefined);
  }

  #stackOf(id: ItemID): Run | undefined {
    const run = this.#runOf.get(id);
    return run && !this.apart.has(id) ? run : undefined;
  }

  /** The rows of the query as the grid shows them. */
  show(): Shown {
    const rows = this.items.rows();
    const { total } = this.items;
    if (this.opened) {
      const inside = this.#inside(rows);
      if (inside.length > 0) return { rows: inside, total: inside.length };
      this.opened = null;
    }
    return { rows: this.#stacked(rows, new Set()), total };
  }

  /** A page of the first load, whose stacks lie where the first of their pictures comes. */
  page(page: LayoutPage<ItemID>, isFirst: boolean): LayoutPage<ItemID> {
    if (isFirst) this.#given.clear();
    return { ...page, rows: this.#stacked(page.rows, this.#given) };
  }

  #stacked(rows: readonly GridRow[], given: Set<ItemID>): readonly GridRow[] {
    // Any other order says where each picture belongs by itself.
    if (this.#runs.length === 0 || !BY_TIME.has(this.items.query.sort)) return rows;
    // Until every page is here nobody can tell what has gone from what is still to come.
    const all = this.items.complete;
    const here = new Map<ItemID, GridRow>();
    for (const row of rows) if (this.#stackOf(row[0])) here.set(row[0], row);
    const out: GridRow[] = [];
    for (const row of rows) {
      const run = this.#stackOf(row[0]);
      if (!run) {
        out.push(row);
        continue;
      }
      if (given.has(row[0])) continue;
      const stack: GridRow[] = run.rows
        .filter(([id]) => !given.has(id) && (!all || here.has(id)))
        .map((known) => here.get(known[0]) ?? known);
      for (const [id] of stack) given.add(id);
      const [id, w, h, color] = stack[0] ?? row;
      out.push(stack.length > 1 ? [id, w, h, color, undefined, undefined, stack] : row);
    }
    return out;
  }

  /**
   * The rows of the opened run in the order its pictures were taken. One that came to it meanwhile is
   * there too, and one that is of no run any more stays to the end.
   */
  #inside(rows: readonly ViewRow[]): readonly ViewRow[] {
    const was = this.opened as OpenRun;
    const runs = new Set(was.ids.flatMap((id) => this.#runOf.get(id) ?? []));
    const ids = new Set([...[...runs].flatMap((run) => run.rows.map(([id]) => id)), ...was.ids]);
    const here = new Map<ItemID, ViewRow>();
    for (const row of rows) if (ids.has(row[0])) here.set(row[0], row);
    if (!this.items.complete)
      for (const run of runs)
        for (const row of run.rows) if (!here.has(row[0])) here.set(row[0], row);
    const inside = [...ids].map((id) => here.get(id)).filter((row) => row !== undefined);
    this.opened = { app: was.app, ids: inside.map(([id]) => id) };
    return inside;
  }

  /** The run the item lies in, where it shows as a stack. */
  runOf(id: ItemID): OpenRun | null {
    const run = this.opened ? undefined : this.#stackOf(id);
    return run ? { app: run.app, ids: run.rows.map(([of]) => of) } : null;
  }

  /** Its pictures lie by themselves from now on. */
  takeApart(run: OpenRun): void {
    for (const id of run.ids) this.apart.add(id);
  }
}
