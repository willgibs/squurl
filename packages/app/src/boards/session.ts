// A board that is open: what the core last said of it, kept by the engine, with the board's name,
// its items' records and the person's gestures on the undo log. It lives as long as the board is
// open and has no DOM; BoardPage.tsx puts it on screen.
import type {
  ActivityID,
  Board,
  BoardChangedEvent,
  BoardID,
  BoardItem,
  BoardsGetResult,
  ClientID,
  Item,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import { BoardEngine, readingOrder } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import type { ItemRecords } from "@squurl/data";
import { newNodeID } from "./ids.ts";
import { LateShapes } from "./lateShapes.ts";

export interface BoardSessionOptions {
  client: CoreClient;
  records: ItemRecords;
  /** A gesture is done: it can be undone. */
  done(board: BoardID, activityIds: readonly ActivityID[]): void;
  /** What a gesture put on the board got its own shape: a part of that gesture, not one more. */
  shaped(board: BoardID, gesture: ActivityID | undefined, activityId: ActivityID): void;
  /** The core refused a gesture, which has been taken back on screen. */
  refused(error: unknown): void;
  /** Words typed here and changed by someone else at once are both kept, as two texts. */
  parted(): void;
  /** The board has gone, or went to the Trash by another hand than this window's. */
  left(why: "gone" | "trashed", event: BoardChangedEvent | null): void;
  /** The name of the agent app that made a change; undefined for anyone else. */
  agentName(client: ClientID): string | undefined;
}

export class BoardSession {
  static #openings = 0;
  /** Tells one opening from the next, of the same board too. */
  readonly opening = ++BoardSession.#openings;
  readonly id: BoardID;
  readonly engine: BoardEngine;
  readonly records: ItemRecords;
  #board: Board;
  readonly #listeners = new Set<() => void>();
  readonly #offs: (() => void)[] = [];
  #closed = false;
  /** The change last heard of: when the board has gone, the one that took it. */
  #last: BoardChangedEvent | null = null;

  /** Listens first and reads then, so that no change falls between the two. */
  static async open(id: BoardID, o: BoardSessionOptions): Promise<BoardSession> {
    const early: BoardChangedEvent[] = [];
    let session: BoardSession | null = null;
    const off = o.client.subscribe((e) => {
      if (e.event !== "board.changed" || e.boardId !== id) return;
      if (session) session.#onChanged(e);
      else early.push(e);
    });
    try {
      session = new BoardSession(await o.client.call("boards.get", { id }), o, off);
    } catch (error) {
      off();
      throw error;
    }
    for (const e of early) session.#onChanged(e);
    return session;
  }

  /** A board just made, from the answer that made it: there is nothing to read. */
  static made(board: BoardsGetResult, o: BoardSessionOptions): BoardSession {
    let session: BoardSession | null = null;
    const off = o.client.subscribe((e) => {
      if (e.event !== "board.changed" || e.boardId !== board.board.id) return;
      if (session) session.#onChanged(e);
    });
    session = new BoardSession(board, o, off);
    return session;
  }

  readonly #o: BoardSessionOptions;
  readonly #late = new LateShapes();

  private constructor(read: BoardsGetResult, o: BoardSessionOptions, off: () => void) {
    this.#o = o;
    this.id = read.board.id;
    this.#board = read.board;
    this.records = o.records;
    const { client } = o;
    this.engine = new BoardEngine(read, {
      send: async ({ kind, ops }) => {
        const answer = await client.call("boards.applyOps", { id: this.id, ops });
        const { activityId } = answer;
        const ids = ops.flatMap((op) => (op.op === "add" ? op.node.id : op.id) ?? []);
        if (activityId && kind === "shape") {
          // Sent after the gesture was answered: which one it was is known by now.
          o.shaped(this.id, ids[0] && this.#late.gestureOf(ids[0]), activityId);
        } else if (activityId) {
          this.#late.done(ids, activityId);
          o.done(this.id, [activityId]);
        }
        return answer;
      },
      read: () => client.call("boards.get", { id: this.id }),
      newID: newNodeID,
      // Nobody asked for a shape: what cannot have its own stays as it is.
      refused: (command, error) => command.kind !== "shape" && o.refused(error),
      parted: () => o.parted(),
      gone: () => this.#left("gone", this.#last?.board ? null : this.#last),
    });
    this.#offs.push(
      off,
      client.onReconnect?.(() => this.engine.reconnected()) ?? (() => {}),
      o.records.subscribe((ids) => this.#onRecords(ids)),
      // What was placed since, by any hand, needs its record too.
      this.engine.subscribe((e) => {
        if (e.from === this.engine.doc) return;
        if (e.origin === "here") this.#late.changed(e.from, this.engine.doc);
        void o.records.want(this.engine.doc.items.keys());
      }),
    );
    void o.records.want(this.engine.doc.items.keys());
  }

  // useSyncExternalStore: the board's name and date.
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };
  get board(): Board {
    return this.#board;
  }

  /** Shows a new name at once; the core's own word for it follows as an event. */
  rename(name: string): void {
    this.#take({ ...this.#board, name });
  }

  /** The items on the board in the order they are read, each once, where it stands first. */
  items(): { id: ItemID; node: NodeID }[] {
    const { doc } = this.engine;
    const seen = new Set<ItemID>();
    const out: { id: ItemID; node: NodeID }[] = [];
    for (const node of readingOrder(doc)) {
      const id = doc.get(node)?.item?.itemId;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, node });
    }
    return out;
  }

  /** Ends it. What was still being gathered is sent. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.engine.close();
    for (const off of this.#offs) off();
    this.#listeners.clear();
  }

  #onChanged(e: BoardChangedEvent): void {
    this.#last = e;
    this.engine.receive(e, this.#o.agentName(e.clientId));
    const { board } = e;
    if (!board || this.#closed || board.rev < this.#board.rev) return;
    this.#take(board);
    if (board.trashedAt !== undefined) this.#left("trashed", e);
  }

  #take(board: Board): void {
    this.#board = board;
    for (const fn of [...this.#listeners]) fn();
  }

  #left(why: "gone" | "trashed", e: BoardChangedEvent | null): void {
    if (!this.#closed) this.#o.left(why, e);
  }

  /** An item went to the Trash, came back, or was measured: that is no change to the board. */
  #onRecords(ids: ReadonlySet<ItemID>): void {
    const { items } = this.engine.doc;
    const changed: BoardItem[] = [];
    for (const id of ids) {
      const rec = items.has(id) ? this.records.get(id) : undefined;
      if (rec) changed.push(boardItemOf(rec));
    }
    if (changed.length > 0) this.engine.updateItems(changed);
    for (const { id, box } of this.#late.came(ids, this.engine.doc))
      this.engine.change("shape", [{ op: "set", id, set: box }]);
  }
}

/** What a board needs of an item to draw its place. */
export function boardItemOf(rec: Item): BoardItem {
  return {
    id: rec.id,
    kind: rec.kind,
    width: rec.width,
    height: rec.height,
    ...(rec.color === undefined ? {} : { color: rec.color }),
    ...(rec.trashedAt === undefined ? {} : { trashedAt: rec.trashedAt }),
  };
}
