// Boards' rows in the mock: what is read from them, what a change did to them, and the rules that
// follow from a row going (packages/api/README.md, "Boards"). The commands are in boards.ts.
import { BOARD_EVENT_NODES_MAX, BOARD_PREVIEW_MAX } from "@squurl/api";
import { boundsOf } from "@squurl/api/board-layout";
import type {
  ActivityID,
  Board,
  BoardCrop,
  BoardID,
  BoardItem,
  BoardNode,
  ClientID,
  ClientStamp,
  Event,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import type { MockLibrary } from "./library.ts";
import { layoutSize } from "./noteSize.ts";
import type { RowOp, Tx } from "./store.ts";

export interface BoardRow {
  id: BoardID;
  name: string;
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
  trashedBy?: ClientStamp;
  /** Changes with every change on the board, so the row's rev does. */
  stamp: number;
  rev: number;
}
/** `itemId` stands beside `item`, as the store has a column for it: a crop's undo names no item. */
export type BoardNodeRow = Omit<BoardNode, "item"> & {
  boardId: BoardID;
  itemId?: ItemID;
  item?: { crop?: BoardCrop };
  rev: number;
};

const iso = (ms: number): string => new Date(ms).toISOString();
export const byPaint = (a: BoardNodeRow, b: BoardNodeRow) => a.z - b.z || (a.id < b.id ? -1 : 1);
/** The board's things in paint order: each frame right before what it holds. */
export function nodesOf(lib: MockLibrary, id: BoardID): BoardNodeRow[] {
  const all = [...lib.tables.board_node.values()].filter((n) => n.boardId === id).sort(byPaint);
  const held = new Map<string, BoardNodeRow[]>();
  for (const n of all) {
    if (!n.frameId) continue;
    const inside = held.get(n.frameId);
    if (inside) inside.push(n);
    else held.set(n.frameId, [n]);
  }
  return all.filter((n) => !n.frameId).flatMap((n) => [n, ...(held.get(n.id) ?? [])]);
}

export function nodeView({ boardId: _b, rev: _r, itemId, item, ...node }: BoardNodeRow): BoardNode {
  return structuredClone({
    ...node,
    ...(item ? { item: { ...(itemId ? { itemId } : {}), ...item } } : {}),
  });
}

export function itemsOf(lib: MockLibrary, nodes: readonly BoardNode[]): BoardItem[] {
  const ids = new Set(nodes.flatMap((n) => (n.item?.itemId ? [n.item.itemId] : [])));
  return [...ids].flatMap((id) => {
    const row = lib.tables.item.get(id);
    if (!row) return [];
    return [
      {
        id,
        kind: row.kind,
        ...layoutSize(row),
        ...(row.color !== undefined ? { color: row.color } : {}),
        ...(row.trashedAt !== undefined ? { trashedAt: iso(row.trashedAt) } : {}),
      },
    ];
  });
}

export function boardView(lib: MockLibrary, row: BoardRow, preview = false): Board {
  const nodes = nodesOf(lib, row.id);
  const bounds = boundsOf(nodes);
  const { stamp: _s, createdAt, updatedAt, trashedAt, trashedBy, ...rest } = row;
  const largest = new Set(
    nodes
      .slice()
      .sort((a, b) => b.w * b.h - a.w * a.h)
      .slice(0, BOARD_PREVIEW_MAX)
      .map((n) => n.id),
  );
  return {
    ...rest,
    nodeCount: nodes.length,
    ...(bounds ? { bounds } : {}),
    ...(preview
      ? {
          preview: nodes
            .filter((n) => largest.has(n.id))
            .map(nodeView)
            .map((n) =>
              n.text
                ? { ...n, text: { ...n.text, text: [...n.text.text].slice(0, 500).join("") } }
                : n,
            ),
        }
      : {}),
    createdAt: iso(createdAt),
    updatedAt: iso(updatedAt),
    ...(trashedAt !== undefined ? { trashedAt: iso(trashedAt) } : {}),
    ...(trashedBy ? { trashedBy } : {}),
  };
}

/** Marks a board as changed: its rev rises, and `updatedAt` too when a client changed it. */
export function touch(tx: Tx, id: BoardID, edited = true): void {
  const row = tx.get("board", id);
  if (!row) return;
  tx.put("board", id, {
    ...row,
    ...(edited ? { updatedAt: tx.now } : {}),
    stamp: row.stamp + 1,
  });
}

/**
 * What a set of row operations did to one board. The records are as they are now; `rev` is the one
 * these operations left, so that the activities of one batch undo still follow one another.
 */
export function changeOf(lib: MockLibrary, ops: readonly RowOp[], id: BoardID) {
  const touched = new Set<NodeID>();
  const gone = new Set<NodeID>();
  let previousRev: number | undefined;
  let rev: number | undefined;
  for (const op of ops) {
    if (op.entity === "board" && op.key === id) {
      previousRev ??= op.before?.rev ?? 0;
      rev = op.after?.rev ?? op.seq;
    }
    const row = (op.after ?? op.before) as BoardNodeRow | undefined;
    if (op.entity !== "board_node" || row?.boardId !== id) continue;
    touched.add(row.id);
  }
  for (const n of touched) if (!lib.tables.board_node.has(n)) gone.add(n);
  const nodes = [...touched]
    .filter((n) => !gone.has(n))
    .map((n) => nodeView(lib.tables.board_node.get(n) as BoardNodeRow));
  // A thing added and removed by one command was never there for anyone else.
  const added = new Set<string>();
  const existed = new Set<string>();
  for (const op of ops) {
    if (op.entity !== "board_node" || added.has(op.key)) continue;
    if (op.before) existed.add(op.key);
    else added.add(op.key);
  }
  const row = lib.tables.board.get(id);
  return {
    ...(row ? { board: boardView(lib, row) } : {}),
    rev: rev ?? row?.rev ?? 0,
    previousRev: previousRev ?? row?.rev ?? 0,
    nodes,
    removedIds: [...gone].filter((n) => existed.has(n)),
    items: itemsOf(lib, nodes),
  };
}

/** One board.changed per board an activity touched. */
export function boardEvents(
  lib: MockLibrary,
  ops: readonly RowOp[],
  who: { clientId: ClientID; activityId: ActivityID },
  at: string,
): Event[] {
  const ids = new Set(
    ops.flatMap((op) => {
      const row = (op.after ?? op.before) as BoardNodeRow | undefined;
      if (op.entity === "board") return [op.key as BoardID];
      return op.entity === "board_node" && row ? [row.boardId] : [];
    }),
  );
  return [...ids].map((boardId): Event => {
    const c = changeOf(lib, ops, boardId);
    const truncated =
      c.nodes.length > BOARD_EVENT_NODES_MAX || c.removedIds.length > BOARD_EVENT_NODES_MAX;
    return {
      event: "board.changed",
      at,
      boardId,
      ...(c.board ? { board: { ...c.board, rev: c.rev } } : {}),
      rev: c.rev,
      previousRev: c.previousRev,
      ...who,
      nodes: truncated ? [] : c.nodes,
      removedIds: truncated ? [] : c.removedIds,
      items: truncated ? [] : c.items,
      truncated,
    };
  });
}

/** Empties an item's places on boards before its record goes: the box stays, nameless. */
export function emptyPlaces(lib: MockLibrary, tx: Tx, itemId: ItemID): void {
  for (const n of [...lib.tables.board_node.values()]) {
    if (n.itemId !== itemId) continue;
    const { itemId: _gone, ...rest } = n;
    tx.put("board_node", n.id, rest);
  }
}

/** The things that show an item. */
export function placesOf(lib: MockLibrary, itemId: string): string[] {
  return [...lib.tables.board_node.values()].filter((n) => n.itemId === itemId).map((n) => n.id);
}

/**
 * After an undo wrote these rows: a thing put back into a frame that is gone stands on the board
 * itself, and one that names an item whose record is gone cannot come back (false).
 */
export function settlePlaces(tx: Tx, ops: readonly RowOp[]): boolean {
  for (const op of ops) {
    const n = op.entity === "board_node" ? tx.get("board_node", op.key) : undefined;
    if (!n) continue;
    if (n.itemId !== undefined && !tx.get("item", n.itemId)) return false;
    if (n.frameId && !tx.get("board_node", n.frameId)?.frame) {
      const { frameId: _gone, ...rest } = n;
      tx.put("board_node", n.id, rest);
    }
  }
  return true;
}

/** What a frame holds stays on the board itself when the frame goes. */
export function releaseHeld(lib: MockLibrary, tx: Tx, frameId: string): void {
  for (const n of [...lib.tables.board_node.values()]) {
    if (n.frameId !== frameId) continue;
    const { frameId: _gone, ...rest } = n;
    tx.put("board_node", n.id, rest);
  }
}

/** Every board whose things `ops` changed is marked changed once, last. */
export function settleBoards(tx: Tx, ops: readonly RowOp[], edited = true): void {
  const ids = new Set(
    ops.flatMap((op) => {
      const row = (op.after ?? op.before) as BoardNodeRow | undefined;
      if (op.entity === "board_node" && row) return [row.boardId];
      // A name put back is a change of the board too; its Trash is not.
      const [b, c] = [op.before, op.after] as (BoardRow | undefined)[];
      return op.entity === "board" && b && c && b.name !== c.name ? [b.id] : [];
    }),
  );
  for (const id of ids) touch(tx, id, edited);
}

/** Deletes boards and everything on them, inside `tx`. */
export function deleteBoardRows(lib: MockLibrary, tx: Tx, id: BoardID): void {
  for (const n of [...lib.tables.board_node.values()]) {
    if (n.boardId === id) tx.delete("board_node", n.id);
  }
  tx.delete("board", id);
}
