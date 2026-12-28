// Tells the core what is open and selected in the window (view.set), for whoever may ask what "these"
// are. While a selection is being drawn, or the arrow keys run on, nothing is sent: only what stands
// once it has rested, and only when that is something else than what was said last. Everything
// selected goes as the query that shows it, so ⌘A over a whole library is a few words.
import type { ParamsOf } from "@squurl/api/commands";
import { VIEW_SELECTED_MAX } from "@squurl/api/limits";
import type { BoardID, CollectionID, ItemID, NodeID, ViewSelection } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { asksForClosest, type ViewQuery } from "@squurl/data";
import type { Selection } from "../grid/index.ts";

/** What has to have stood still, ms, before it is said. */
export const RESTS_FOR = 200;

/** The grid as far as its selection goes; its controller is one. */
export interface SelectedIn {
  selection: Selection<ItemID>;
  total: number;
  /** The frame a selection is being drawn with, until it is let go. */
  lasso?: unknown;
  rows: { count: number; rows: readonly (readonly [ItemID, ...unknown[]])[] };
}

/** What is in front of the person now, as the shell knows it. */
export interface InFront {
  item?: ItemID | null | undefined;
  board?: BoardID | null | undefined;
  collection?: CollectionID | null | undefined;
  /** What is selected on the board. */
  things?: ReadonlySet<NodeID> | undefined;
  /** The grid, while what is selected in it is in sight. */
  grid?: SelectedIn | null | undefined;
  /** What the grid shows, where that is a query's answer. */
  query?: ViewQuery | null | undefined;
}

type Said = ParamsOf<"view.set">;

export function viewOf(now: InFront): Said {
  const selected = now.board ? thingsOf(now.things) : itemsOf(now);
  return {
    ...(now.item ? { itemId: now.item } : {}),
    ...(now.board ? { boardId: now.board } : {}),
    ...(now.collection && !now.board ? { collectionId: now.collection } : {}),
    ...(selected ? { selected } : {}),
  };
}

function thingsOf(things: ReadonlySet<NodeID> | undefined): ViewSelection | undefined {
  return things?.size ? { kind: "nodes", ids: [...things].slice(0, VIEW_SELECTED_MAX) } : undefined;
}

function itemsOf({ grid, query }: InFront): ViewSelection | undefined {
  if (!grid || grid.selection.isEmpty(grid.total)) return undefined;
  const { selection, rows, total } = grid;
  const count = selection.size(total);
  // More than half of a list that is all here is said as what is not selected.
  const but = selection.all || (count * 2 > total && rows.count === total);
  if (query && but) {
    const except = selection.all
      ? [...selection.set]
      : inOrder(rows.rows, (id) => !selection.has(id), total - count);
    if (except.length <= VIEW_SELECTED_MAX) {
      const { filter, sort } = query;
      const closest = asksForClosest(filter) ? { closest: true } : {};
      return { kind: "all", query: { filter, sort, ...closest }, except };
    }
  }
  const ids = inOrder(rows.rows, (id) => selection.has(id), Math.min(count, VIEW_SELECTED_MAX));
  return ids.length > 0 ? { kind: "items", ids } : undefined;
}

/** The first `most` ids of the rows that `is` holds for. */
function inOrder(
  rows: SelectedIn["rows"]["rows"],
  is: (id: ItemID) => boolean,
  most: number,
): ItemID[] {
  const ids: ItemID[] = [];
  for (const [id] of rows) {
    if (ids.length >= most) break;
    if (is(id)) ids.push(id);
  }
  return ids;
}

export class ViewTeller {
  #said: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #touched = 0;
  readonly #off: (() => void) | undefined;

  constructor(
    readonly client: CoreClient,
    readonly now: () => InFront,
  ) {
    // Another core, or the same one with another library, has heard nothing yet.
    this.#off = client.onReconnect?.(() => {
      this.#said = undefined;
      this.touch();
    });
    this.touch();
  }

  /** Something may be open or selected that was not. Costs a look at the clock, at every step of a drag. */
  touch(): void {
    this.#touched = performance.now();
    this.#timer ??= setTimeout(this.#look, RESTS_FOR);
  }

  stop(): void {
    this.#off?.();
    clearTimeout(this.#timer);
  }

  #look = (): void => {
    const now = this.now();
    const left = now.grid?.lasso ? RESTS_FOR : RESTS_FOR - (performance.now() - this.#touched);
    this.#timer = left > 1 ? setTimeout(this.#look, left) : undefined;
    if (this.#timer !== undefined) return;
    const view = viewOf(now);
    const said = JSON.stringify(view);
    if (said === this.#said) return;
    this.#said = said;
    // Refused, or unanswered as the library goes: it is said again with the next change.
    this.client.call("view.set", view).catch(() => {
      this.#said = undefined;
    });
  };
}
