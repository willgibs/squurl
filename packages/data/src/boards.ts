// The list of boards and what each one's cover is drawn from (`boards.list`), kept as the core has
// it. A change to a board says what changed, so its name, count and date follow at once; its cover
// is read again soon after, and not while the list is out of sight (`hold`): a board being worked on
// says so with every gesture.
import type {
  Board,
  BoardChangedEvent,
  BoardID,
  BoardItem,
  BoardNode,
  ChangeEntity,
  ItemID,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Clock, systemClock } from "./reading.ts";

export interface BoardsSnapshot {
  status: "loading" | "ready" | "error";
  error: unknown;
  /** The one changed last first. */
  boards: readonly Board[];
  /** Those in the Trash, in the same order. */
  trashed: readonly Board[];
  /** Every item the covers show. */
  items: ReadonlyMap<ItemID, BoardItem>;
}

/** The least time between two readings of the list. */
export const BOARDS_GAP_MS = 1000;
/** A change waits this long for the ones that come with it. */
const SOON_MS = 60;
/** The things `boards.list` puts on a cover: the largest. */
export const BOARD_COVER_MOST = 60;

const INITIAL: BoardsSnapshot = {
  status: "loading",
  error: null,
  boards: [],
  trashed: [],
  items: new Map(),
};

/** What a cover draws of an item: its picture and whether it is in the Trash. */
const DRAWN = new Set<ChangeEntity>(["item", "item_media", "item_color"]);

const lastFirst = (a: Board, b: Board): number =>
  a.updatedAt !== b.updatedAt ? (a.updatedAt < b.updatedAt ? 1 : -1) : a.id < b.id ? 1 : -1;

type Patch = (board: Board) => Board | null;

export class BoardsStore {
  private snap: BoardsSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];
  /** The boards as the core last said, and the changes on their way to it laid over them. */
  private known = new Map<BoardID, Board>();
  private readonly pending = new Map<number, { id: BoardID; patch: Patch }>();
  private nextPending = 1;
  /** Gone for good, so an older answer does not bring them back. */
  private readonly gone = new Set<BoardID>();
  private started = 0;
  private lastLoad = Number.NEGATIVE_INFINITY;
  private due: (() => void) | null = null;
  private dirty = false;
  private holds = 0;
  private disposed = false;

  constructor(
    private readonly client: CoreClient,
    private readonly clock: Clock = systemClock,
  ) {}

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): BoardsSnapshot => this.snap;

  get(id: BoardID): Board | undefined {
    return this.snap.boards.find((b) => b.id === id) ?? this.snap.trashed.find((b) => b.id === id);
  }

  /** Follows the core, and reads the list. */
  start(): Promise<void> {
    this.offs.push(
      this.client.subscribe((e) => {
        if (e.event === "board.changed") this.onBoard(e);
        else if (e.event === "changes" && e.entities.some((x) => DRAWN.has(x)))
          this.onItems(e.itemIds, e.truncated);
        else if (e.event === "media.ready") this.onItems(e.itemIds, e.truncated);
      }),
      this.client.onReconnect?.(() => void this.load()) ?? (() => {}),
    );
    return this.load();
  }

  /** Reads the list again, now. */
  async load(): Promise<void> {
    if (this.disposed) return;
    this.due?.();
    this.due = null;
    this.dirty = false;
    this.lastLoad = this.clock.now();
    const n = ++this.started;
    try {
      const [here, trashed] = await Promise.all([
        this.client.call("boards.list", {}),
        this.client.call("boards.list", { trashed: true }),
      ]);
      if (n !== this.started || this.disposed) return;
      const next = new Map<BoardID, Board>();
      for (const b of [...here.boards, ...trashed.boards]) {
        if (this.gone.has(b.id)) continue;
        // An event overtook the answer: what it said holds, over the cover just read.
        const was = this.known.get(b.id);
        next.set(b.id, was && was.rev > b.rev ? { ...was, ...coverOf(b) } : b);
      }
      this.known = next;
      const items = new Map([...here.items, ...trashed.items].map((i) => [i.id, i]));
      this.show({ status: "ready", error: null, items });
    } catch (error) {
      if (n !== this.started || this.disposed) return;
      // What shows stays; only a list never read says that it could not be.
      if (this.snap.status !== "ready") this.show({ status: "error", error });
    }
  }

  /** The list is out of sight until released: covers wait. */
  hold(): () => void {
    this.holds++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.holds--;
      if (this.holds === 0 && this.dirty) void this.load();
    };
  }

  /** Takes a board just made onto the list with the cover its maker's answer shows. */
  made(board: Board, nodes: readonly BoardNode[], items: readonly BoardItem[]): void {
    if (this.known.has(board.id)) return;
    const preview = [...nodes].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, BOARD_COVER_MOST);
    this.known.set(board.id, { ...board, preview });
    this.show({ items: new Map([...this.snap.items, ...items.map((i) => [i.id, i] as const)]) });
  }

  /** Shows a change to one board at once (null takes it off the list), and takes it back if `run` fails. */
  async change<T>(id: BoardID, patch: Patch, run: () => Promise<T>): Promise<T> {
    const token = this.nextPending++;
    this.pending.set(token, { id, patch });
    this.show({});
    try {
      const result = await run();
      // What the core did is in the list from here on, whether its event has come or not.
      const was = this.known.get(id);
      const now = was && patch(was);
      if (now) this.known.set(id, now);
      return result;
    } finally {
      this.pending.delete(token);
      this.show({});
    }
  }

  dispose(): void {
    this.disposed = true;
    this.due?.();
    for (const off of this.offs) off();
    this.listeners.clear();
  }

  private onBoard(e: BoardChangedEvent): void {
    const { board, boardId: id } = e;
    if (!board) {
      this.gone.add(id);
      this.known.delete(id);
    } else {
      // Its making may have been undone and done again.
      this.gone.delete(id);
      const was = this.known.get(id);
      // One not heard of yet comes with its cover, when the list is read again; an empty one has
      // none to wait for.
      const comes = was ? was.rev <= board.rev : board.nodeCount === 0;
      if (comes) this.known.set(id, { ...board, ...coverOf(was) });
    }
    this.show({});
    this.soon();
  }

  private onItems(ids: readonly ItemID[], truncated: boolean): void {
    if (truncated || ids.some((id) => this.snap.items.has(id))) this.soon();
  }

  private soon(): void {
    this.dirty = true;
    if (this.holds > 0 || this.due) return;
    const wait = Math.max(SOON_MS, this.lastLoad + BOARDS_GAP_MS - this.clock.now());
    this.due = this.clock.after(wait, () => {
      this.due = null;
      if (this.holds === 0) void this.load();
    });
  }

  private show(patch: Partial<BoardsSnapshot>): void {
    if (this.disposed) return;
    const all: Board[] = [];
    for (const [id, b] of this.known) {
      let board: Board | null = b;
      for (const p of this.pending.values()) if (board && p.id === id) board = p.patch(board);
      if (board) all.push(board);
    }
    all.sort(lastFirst);
    this.snap = {
      ...this.snap,
      ...patch,
      boards: all.filter((b) => b.trashedAt === undefined),
      trashed: all.filter((b) => b.trashedAt !== undefined),
    };
    for (const fn of [...this.listeners]) fn();
  }
}

/** The part of a board only the list says. */
function coverOf(b: Board | undefined): Pick<Board, "preview"> {
  return b?.preview ? { preview: b.preview } : {};
}
