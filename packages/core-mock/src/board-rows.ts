// Boards' rows in the mock: what is read from them, what a change did to them, and the rules that
// follow from a row going (packages/api/README.md, "Boards"). The commands are in boards.ts.
import { BOARD_EVENT_NODES_MAX, BOARD_PREVIEW_MAX } from "@squurl/api";
import { boundsOf, type LayoutBox } from "@squurl/api/board-layout";
import type {
  ActivityID,
  Board,
  BoardCrop,
  BoardID,
  BoardItem,
  BoardLift,
  BoardNode,
  BoardTake,
  ClientID,
  ClientStamp,
  Event,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import type { MockLibrary } from "./library.ts";
import { type ActivityRow, changedFields, type RowOp, type Tables, type Tx } from "./store.ts";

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
/**
 * `itemId` and `take` stand beside `item`, as the store has a column for each: a crop's undo names
 * no item, and says nothing of what the picture is for.
 */
export type BoardNodeRow = Omit<BoardNode, "item"> & {
  boardId: BoardID;
  itemId?: ItemID;
  item?: { crop?: BoardCrop; lift?: BoardLift };
  take?: BoardTake;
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

export function nodeView(row: BoardNodeRow): BoardNode {
  const { boardId: _b, rev: _r, itemId, item, take, ...node } = row;
  return structuredClone({
    ...node,
    ...(item
      ? { item: { ...(itemId ? { itemId } : {}), ...item, ...(take ? { take } : {}) } }
      : {}),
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
        ...lib.sizeOf(row),
        ...(row.color !== undefined ? { color: row.color } : {}),
        ...(row.trashedAt !== undefined ? { trashedAt: iso(row.trashedAt) } : {}),
      },
    ];
  });
}

/**
 * What a board's cover shows, in paint order: everything or, past BOARD_PREVIEW_MAX, what fits in
 * the smallest opening of 3 to 2 from the top left corner of the board's bounds.
 */
function coverOf(nodes: BoardNodeRow[], bounds: LayoutBox | undefined): BoardNodeRow[] {
  if (!bounds || nodes.length <= BOARD_PREVIEW_MAX) return nodes;
  const reach = (n: BoardNodeRow) =>
    Math.max((n.x + n.w - bounds.x) / 3, (n.y + n.h - bounds.y) / 2);
  const shown = new Set(
    nodes
      .slice()
      .sort((a, b) => reach(a) - reach(b) || (a.id < b.id ? -1 : 1))
      .slice(0, BOARD_PREVIEW_MAX),
  );
  return nodes.filter((n) => shown.has(n));
}

export function boardView(lib: MockLibrary, row: BoardRow, preview = false): Board {
  const nodes = nodesOf(lib, row.id);
  const bounds = boundsOf(nodes);
  const { stamp: _s, createdAt, updatedAt, trashedAt, trashedBy, ...rest } = row;
  return {
    ...rest,
    nodeCount: nodes.length,
    ...(bounds ? { bounds } : {}),
    ...(preview
      ? {
          preview: coverOf(nodes, bounds)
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

/** What a set of row operations did to one board, read while the rows are as they left them. */
export function changeOf(lib: MockLibrary, ops: readonly RowOp[], id: BoardID) {
  const touched = new Set<NodeID>();
  const gone = new Set<NodeID>();
  let previousRev: number | undefined;
  let rev = 0;
  for (const op of ops) {
    if (op.entity === "board" && op.key === id) {
      previousRev ??= op.before?.rev ?? 0;
      rev = op.seq;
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
    rev: row?.rev ?? rev,
    previousRev: previousRev ?? row?.rev ?? 0,
    nodes,
    removedIds: [...gone].filter((n) => existed.has(n)),
    items: itemsOf(lib, nodes),
  };
}

export type BoardChange = ReturnType<typeof changeOf> & { boardId: BoardID };

/**
 * What each board an activity touched has to be told. Read it before anything else is written, so
 * that each activity of a batch undo says what was so right after it.
 */
export function boardChanges(lib: MockLibrary, ops: readonly RowOp[]): BoardChange[] {
  const ids = new Set(
    ops.flatMap((op) => {
      const row = (op.after ?? op.before) as BoardNodeRow | undefined;
      if (op.entity === "board") return [op.key as BoardID];
      return op.entity === "board_node" && row ? [row.boardId] : [];
    }),
  );
  return [...ids].map((boardId) => ({ boardId, ...changeOf(lib, ops, boardId) }));
}

export function boardEvent(
  c: BoardChange,
  who: { clientId: ClientID; activityId: ActivityID },
  at: string,
): Event {
  const truncated =
    c.nodes.length > BOARD_EVENT_NODES_MAX || c.removedIds.length > BOARD_EVENT_NODES_MAX;
  return {
    event: "board.changed",
    at,
    boardId: c.boardId,
    ...(c.board ? { board: c.board } : {}),
    rev: c.rev,
    previousRev: c.previousRev,
    ...who,
    nodes: truncated ? [] : c.nodes,
    removedIds: truncated ? [] : c.removedIds,
    items: truncated ? [] : c.items,
    truncated,
  };
}

/** Empties an item's places on boards before its record goes: the box stays, nameless. */
export function emptyPlaces(lib: MockLibrary, tx: Tx, itemId: ItemID): void {
  for (const n of [...lib.tables.board_node.values()]) {
    if (n.itemId !== itemId) continue;
    const { itemId: _gone, ...rest } = n;
    tx.put("board_node", n.id, rest);
  }
}

// Links ---------------------------------------------------------------------
// A place's itemId and a thing's frameId are cleared when what they name goes. That is nobody's
// edit: it does not count as another client's work, block an undo, or seal an activity.

type Journal = Pick<ActivityRow, "command" | "ops">;

/** The fields an update to a board's row changed, bookkeeping aside. */
function edited(op: RowOp): string[] {
  if (!op.before || !op.after) return [];
  return changedFields(op.before, op.after).filter((k) => k !== "updatedAt" && k !== "stamp");
}

/** A frameId cleared because this activity removed the frame. */
export function isRelease(op: RowOp, activity: Journal): boolean {
  if (op.entity !== "board_node" || !op.before || !op.after) return false;
  const [was, is] = [op.before, op.after] as unknown as BoardNodeRow[];
  return (
    was?.frameId !== undefined &&
    is?.frameId === undefined &&
    activity.ops.some((o) => o.entity === "board_node" && o.key === was.frameId && !o.after)
  );
}

/**
 * An update that only keeps a board in step: a link emptied or filled again, or the mark that the
 * board changed.
 */
export function isUpkeep(op: RowOp, activity: Journal): boolean {
  if ((op.entity !== "board" && op.entity !== "board_node") || !op.before || !op.after) {
    return false;
  }
  const fields = edited(op);
  if (op.entity === "board") return fields.length === 0;
  if (fields.length !== 1) return false;
  if (fields[0] === "itemId") return true;
  if (fields[0] !== "frameId") return false;
  if (isRelease(op, activity)) return true;
  // An undo that brought a frame back and put what it held in it again.
  const frameId = (op.after as BoardNodeRow).frameId;
  return (
    activity.command === "history.undo" &&
    activity.ops.some((o) => o.entity === "board_node" && o.key === frameId && !o.before)
  );
}

/**
 * Whether undo may pass over this field: a link that is empty now because what the activity left
 * it naming has gone since.
 */
export function linkGone(
  tables: Tables,
  op: RowOp,
  activity: Journal,
  current: object,
  field: string,
): boolean {
  if (op.entity !== "board_node") return false;
  const wrote = (op.after as BoardNodeRow | undefined) ?? undefined;
  const now = current as BoardNodeRow;
  if (field === "itemId") {
    // An empty place counts as emptied, even when the item is in the library again.
    return now.itemId === undefined && !!wrote?.itemId;
  }
  if (field !== "frameId") return false;
  if (isRelease(op, activity)) return true;
  return now.frameId === undefined && !!wrote?.frameId && !tables.board_node.has(wrote.frameId);
}

/** The things that show an item. */
export function placesOf(lib: MockLibrary, itemId: string): string[] {
  return [...lib.tables.board_node.values()].filter((n) => n.itemId === itemId).map((n) => n.id);
}

/**
 * After an undo wrote these rows: a thing put back into a frame that is gone stands on the board
 * itself; one that names an item whose record is gone, or whose board is gone, cannot come back
 * (false).
 */
export function settlePlaces(tx: Tx, ops: readonly RowOp[]): boolean {
  for (const op of ops) {
    const n = op.entity === "board_node" ? tx.get("board_node", op.key) : undefined;
    if (!n) continue;
    if (!tx.get("board", n.boardId)) return false;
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
