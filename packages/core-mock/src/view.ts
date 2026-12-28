// What is open and selected in the window, as the window said it (packages/api/README.md, "What is
// selected or open"). Kept beside the library and never in it. The Swift core does the same
// (native/Sources/SquurlCore/ViewHandlers.swift).
import { readingOrder } from "@squurl/api/board-layout";
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import { VIEW_GET_DEFAULT } from "@squurl/api/limits";
import type { BoardNode, ItemID, NodeID, ViewQuery } from "@squurl/api/types";
import { nodesOf, nodeView } from "./board-rows.ts";
import type { Context, MockClient, MockLibrary } from "./library.ts";
import { MockError } from "./store.ts";

interface Said {
  by: MockClient;
  view: ParamsOf<"view.set">;
  /** Which selection this is: a cursor goes on in one, and in no later one. */
  selection: number;
  /**
   * Everything selected, in the order it is seen, once somebody asked: a page then goes on where the
   * last one ended, whatever became of its items meanwhile.
   */
  ids?: readonly string[];
}

export class MockView {
  #said: Said | undefined;
  #selections = 0;

  set(by: MockClient, view: ParamsOf<"view.set">): void {
    const was = this.#said;
    const same =
      was !== undefined &&
      was.by === by &&
      JSON.stringify([was.view.boardId, was.view.selected]) ===
        JSON.stringify([view.boardId, view.selected]);
    this.#said = same
      ? { ...was, view }
      : { by, view: structuredClone(view), selection: ++this.#selections };
  }

  /** The window is gone, and what it said with it. */
  closed(by: MockClient): void {
    if (this.#said?.by === by) this.#said = undefined;
  }

  get(
    { lib }: Context,
    p: ParamsOf<"view.get">,
    /** Whether whoever asks may see boards. */
    boards: boolean,
    /** Every item a query finds, in its order. */
    found: (query: ViewQuery) => ItemID[],
  ): ResultOf<"view.get"> {
    const said = this.#said;
    const [name, selection, at] = p.cursor?.split(".") ?? [];
    const start = p.cursor === undefined ? 0 : Number(at);
    if (
      p.cursor !== undefined &&
      (name !== lib.epoch || said?.selection !== Number(selection) || !Number.isInteger(start))
    ) {
      throw new MockError("CURSOR_EXPIRED", "something else is selected now; ask again");
    }
    const kept = boards ? {} : { boardsNotAllowed: true as const };
    if (!said) return { window: false, total: 0, itemIds: [], cursor: null, ...kept };

    const { itemId, boardId, collectionId, selected } = said.view;
    const board = boards && boardId ? lib.tables.board.get(boardId) : undefined;
    const onBoard = board && board.trashedAt === undefined ? board : undefined;
    const collection = collectionId && lib.tables.collection.get(collectionId);
    const things = new Map<string, BoardNode>();
    if (onBoard && selected?.kind === "nodes") {
      const wanted = new Set<NodeID>(selected.ids);
      for (const row of nodesOf(lib, onBoard.id))
        if (wanted.has(row.id) && (!row.itemId || isSeen(lib, row.itemId)))
          things.set(row.id, nodeView(row));
    }
    said.ids ??= listed(said.view, things, found);
    const isThere = (id: string) =>
      selected?.kind === "nodes" ? things.has(id) : isSeen(lib, id as ItemID);

    const page: string[] = [];
    let total = 0;
    let next: number | null = null;
    for (const [i, id] of said.ids.entries()) {
      if (!isThere(id)) continue;
      total++;
      if (i < start) continue;
      if (page.length < (p.limit ?? VIEW_GET_DEFAULT)) page.push(id);
      else next ??= i;
    }
    const nodes = page.flatMap((id) => things.get(id) ?? []);
    return {
      window: true,
      ...(itemId && isSeen(lib, itemId) ? { itemId } : {}),
      ...(onBoard ? { board: { id: onBoard.id, name: onBoard.name } } : {}),
      ...(collection ? { collection: { id: collection.id, name: collection.name } } : {}),
      total,
      itemIds:
        selected?.kind === "nodes"
          ? [...new Set(nodes.flatMap((n) => n.item?.itemId ?? []))]
          : (page as ItemID[]),
      ...(nodes.length > 0 ? { nodes } : {}),
      cursor: next === null ? null : `${lib.epoch}.${said.selection}.${next}`,
      ...kept,
    };
  }
}

/** Neither hidden nor in the Trash, nor gone. */
function isSeen(lib: MockLibrary, id: ItemID): boolean {
  const row = lib.tables.item.get(id);
  return (
    row !== undefined &&
    row.trashedAt === undefined &&
    row.hiddenAt === undefined &&
    !(lib.sight.seer === "agent" && lib.sight.hidesItem(id))
  );
}

function listed(
  { selected }: ParamsOf<"view.set">,
  things: ReadonlyMap<string, BoardNode>,
  found: (query: ViewQuery) => ItemID[],
): readonly string[] {
  switch (selected?.kind) {
    case "items":
      return [...new Set(selected.ids)];
    case "all": {
      const except = new Set(selected.except);
      return found(selected.query).filter((id) => !except.has(id));
    }
    case "nodes": {
      const nodes = [...things.values()];
      return readingOrder("rows", nodes).map((i) => (nodes[i] as BoardNode).id);
    }
    default:
      return [];
  }
}
