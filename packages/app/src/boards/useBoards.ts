// Boards for the whole window, as one controller the shell makes once: the list of them, the one
// that is open, and what can be done to any. Every change goes through the Core API and says so in
// a toast with its Undo; what a hand does on an open board is on the log without one.
//
// Which board is open is part of where the window is (`LibraryView.board`), so whatever goes
// somewhere else closes it. What is on screen follows: a board opens once it has been read, and a
// closed one stays a moment longer while it goes back to its cover.
import type {
  ActivityID,
  Board,
  BoardChangedEvent,
  BoardID,
  BoardLayout,
  BoardNode,
  BoardOp,
  BoardsGetResult,
  ClientID,
  CollectionID,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type BoardsSnapshot,
  BoardsStore,
  ItemRecords,
  isAgentClient,
  type LibraryStore,
} from "@squurl/data";
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { displayName, typedName } from "../collections/names.ts";
import type { LiftedUrl } from "../host.ts";
import { onLeaving } from "../leaving.ts";
import { doWith } from "../shell/acts.ts";
import { useEvent } from "../shell/hooks.ts";
import type { MediaOf } from "../shell/media.ts";
import { agentName, BOARD_THINGS_MOST, plural, refusalText } from "../shell/messages.ts";
import { boardPart, doingPart } from "../shell/parts.ts";
import type { FileCheck } from "../shell/useMissingFiles.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import type { CardSize } from "../shell/views.ts";
import type { BoardDrawing } from "./draw.tsx";
import type { BoardSession, BoardSessionOptions } from "./session.ts";
import {
  addedToBoard,
  createdBoard,
  deletedBoard,
  goneBoard,
  renamedBoard,
  restoredBoard,
  TEXT_PARTED,
  TOO_MANY,
  trashedBoard,
  trashedByOther,
} from "./words.ts";

/** Where a board's things are seen before it opens, in the window: they come from there. */
export interface Origin {
  /** Items' own cards. `leave` empties them and answers with what fills them again. */
  cards?(ids: readonly ItemID[]): { at: ReadonlyMap<ItemID, DOMRect>; leave(): () => void };
  /** They lay on the window's own ground: the board's is there at once, not faded in over it. */
  ground?: boolean;
}

/** What a new board starts from: some items, in their order, a whole collection, or nothing. */
export interface BoardStart {
  itemIds?: readonly ItemID[];
  collectionId?: CollectionID;
  /** What it is called until the person names it. */
  name?: string;
  /** Things as they are to stand on it. */
  things?: readonly BoardOp[];
  /** What is said once it is there, in place of how many items it began with. */
  said?: string;
}

export interface OpenBoard {
  session: BoardSession;
  origin: Origin | null;
  /** Its name is ready to type. */
  naming: boolean;
  /** Closed: it only plays its way out. */
  leaving: boolean;
}

export interface Boards {
  list: BoardsSnapshot;
  /** Reads the list again after it could not be read. */
  retry(): void;
  drawing: BoardDrawing | null;
  records: ItemRecords | null;
  /** What is on screen; null when no board is. */
  open: OpenBoard | null;
  show(id: BoardID): void;
  /** The board has played its way out. */
  left(session: BoardSession): void;
  /** The name of a board just made has been seen to, typed or left as it was. */
  named(): void;
  /** False when it could not be made, which is said. */
  create(from?: BoardStart, by?: Origin): Promise<boolean>;
  add(board: Board, ids: readonly ItemID[]): void;
  /** The same for the board that is open, where they are seen to arrive: nothing is said. */
  addHere(ids: readonly ItemID[]): Promise<readonly NodeID[]>;
  /**
   * Lays out groups of things on the open board, each in its own place, as one change to undo.
   * Answers with what is somewhere else now.
   */
  tidyHere(groups: readonly NodeID[][], layout: BoardLayout): Promise<readonly BoardNode[]>;
  rename(board: Board, name: string): void;
  trash(board: Board): void;
  restore(board: Board): void;
  deleteForever(boards: readonly Board[]): Promise<boolean>;
  restoreItems(ids: readonly ItemID[]): void;
}

const NONE: BoardsSnapshot = {
  status: "loading",
  error: null,
  boards: [],
  trashed: [],
  items: new Map(),
};
const noop = () => () => {};

export function useBoards(o: {
  client: CoreClient;
  library: LibraryStore | null;
  /** The first screen is drawn, or a board is what opens: nothing of boards holds that up. */
  ready: boolean;
  /** The board the window is on, and how to be on one. */
  at: BoardID | null;
  go(board: BoardID | null): void;
  undo: UndoLog;
  mediaOf: MediaOf;
  liftedOf?: LiftedUrl | undefined;
  size: CardSize;
  files: FileCheck;
  /** Items were taken from the grid onto a new board: they are not selected any more. */
  clearSelection(): void;
}): Boards {
  const { client, library, at, go, undo, files } = o;
  // Once and for all: a library that is read again does not close the board that is open.
  const [ready, setReady] = useState(o.ready);
  if (o.ready && !ready) setReady(true);
  const { toast } = undo;

  // ------------------------------------------------------------ the list

  const [held, setHeld] = useState<{ client: CoreClient; store: BoardsStore } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const store = new BoardsStore(client);
    setHeld({ client, store });
    void store.start();
    return () => store.dispose();
  }, [client, ready]);
  const store = held?.client === client ? held.store : null;
  const list = useSyncExternalStore(
    store?.subscribe ?? noop,
    () => store?.getSnapshot() ?? NONE,
    () => store?.getSnapshot() ?? NONE,
  );

  // -------------------------------------------------- how items are drawn

  const mediaOf = useEvent(o.mediaOf);
  const { liftedOf } = o;
  const size = useRef(o.size);
  size.current = o.size;
  const [drawn, setDrawn] = useState<{
    library: LibraryStore;
    records: ItemRecords;
    drawing: BoardDrawing;
  } | null>(null);
  const { isMissing, files: missingFiles } = files;
  useEffect(() => {
    if (!library || !ready) return;
    const records = new ItemRecords(client, library);
    let live = true;
    let drawing: BoardDrawing | null = null;
    // Whether their files are there is asked about as for the grid's records.
    const off = records.subscribe((ids) => {
      const known = [...ids].flatMap((id) => records.get(id) ?? []);
      missingFiles()?.want(known);
    });
    void boardPart.load().then((part) => {
      if (!live) return;
      drawing = part.boardDrawing({
        ...{ records, mediaOf, liftedOf, isMissing },
        size: () => size.current,
      });
      setDrawn({ library, records, drawing });
    });
    return () => {
      live = false;
      off();
      drawing?.dispose();
      records.dispose();
      setDrawn(null);
    };
  }, [client, library, ready, mediaOf, liftedOf, isMissing, missingFiles]);
  const { missing } = files;
  const wasMissing = useRef(missing);
  useEffect(() => {
    if (wasMissing.current === missing) return;
    wasMissing.current = missing;
    drawn?.drawing.refresh("all");
  }, [missing, drawn]);

  // ---------------------------------------------------- the one that is open

  const [open, setOpen] = useState<OpenBoard | null>(null);
  const shown = useRef<OpenBoard | null>(null);
  const put = useCallback((next: OpenBoard | null) => {
    const was = shown.current;
    if (was && was.session !== next?.session) was.session.close();
    shown.current = next;
    setOpen(next);
  }, []);
  // What the arrows did a moment ago is still being gathered, and one change waits for another.
  useEffect(() => onLeaving("boards.applyOps", () => shown.current?.session.engine.settled()), []);
  // The library that shows was changed for another: its board goes with it, at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another client is what ends it.
  useEffect(() => () => put(null), [client, put]);

  const agents = useRef(new Map<ClientID, string>());
  const session = useEvent(
    (records: ItemRecords): BoardSessionOptions => ({
      client,
      records,
      done: (board: BoardID, ids: readonly ActivityID[]) => undo.recordOnBoard(board, ids),
      shaped: (board: BoardID, gesture: ActivityID | undefined, id: ActivityID) => {
        if (!gesture || !undo.joinTo(gesture, [id])) undo.recordOnBoard(board, [id]);
      },
      refused: (error) => toast(`Could not change the board: ${refusalText(error)}`),
      parted: () => toast(TEXT_PARTED),
      agentName: (id) => agents.current.get(id),
      left: (why, event) => leftBy(why, event),
    }),
  );
  const leftBy = useEvent((why: "gone" | "trashed", e: BoardChangedEvent | null) => {
    const now = shown.current;
    if (!now || now.leaving) return;
    const { board } = now.session;
    const own = e !== null && e.clientId === library?.getSnapshot().info?.caller.id;
    go(null);
    if (own) return;
    const who = e ? agents.current.get(e.clientId) : undefined;
    if (why === "trashed") toast(trashedByOther(board, who), e ? [e.activityId] : []);
    else toast(goneBoard(board));
  });

  // Which clients are agents, by name, for the hand that shows an agent's changes.
  useEffect(() => {
    if (!ready) return;
    const read = () =>
      client.call("clients.list", {}).then(
        ({ clients }) => {
          agents.current = new Map(
            clients.flatMap((c) => (isAgentClient(c) ? [[c.id, agentName(c.name)] as const] : [])),
          );
        },
        () => {},
      );
    void read();
    return client.subscribe((e) => {
      if (e.event === "client.presence" && !agents.current.has(e.clientId)) void read();
    });
  }, [client, ready]);

  /** What was asked for last before the code of boards was here: done once it is. */
  const early = useRef<{ begin(): void; drop(): void } | null>(null);
  const once = useCallback((begin: () => void, drop = () => {}) => {
    early.current?.drop();
    early.current = { begin, drop };
  }, []);
  useEffect(() => {
    if (!drawn) return;
    const was = early.current;
    early.current = null;
    was?.begin();
  }, [drawn]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another client is another library.
  useEffect(
    () => () => {
      early.current?.drop();
      early.current = null;
    },
    [client],
  );

  /** The latest board asked for: a slower answer for an earlier one is dropped. */
  const asked = useRef<BoardID | "new" | null>(null);
  const show = useEvent((id: BoardID): void => {
    const records = drawn?.records;
    const now = shown.current;
    if (!records) {
      once(() => show(id));
      return;
    }
    if (asked.current === id || (now?.session.id === id && !now.leaving)) return;
    asked.current = id;
    void boardPart
      .load()
      .then((part) => part.BoardSession.open(id, session(records)))
      .then(
        (s) => {
          if (asked.current !== id) return s.close();
          asked.current = null;
          put({ session: s, origin: null, naming: false, leaving: false });
          go(id);
        },
        (e: unknown) => {
          if (asked.current !== id) return;
          asked.current = null;
          go(null);
          toast(`Could not open the board: ${refusalText(e)}`);
        },
      );
  });
  // Asked for from outside (the start of a story, the palette): it opens once it can.
  useEffect(() => {
    if (at && drawn) show(at);
  }, [at, drawn, show]);
  useEffect(() => {
    const now = shown.current;
    if (at === null && now && !now.leaving) {
      asked.current = null;
      put({ ...now, leaving: true });
    }
  }, [at, put]);
  const left = useCallback(
    (s: BoardSession) => {
      if (shown.current?.session === s) put(null);
    },
    [put],
  );
  const named = useCallback(() => {
    const now = shown.current;
    if (now?.naming) put({ ...now, naming: false });
  }, [put]);
  // While a board covers it, the list waits with its covers.
  const covered = open !== null && !open.leaving;
  useEffect(() => (covered ? store?.hold() : undefined), [covered, store]);

  // --------------------------------------------------------------- changes

  const create = useEvent(async (from: BoardStart = {}, by?: Origin): Promise<boolean> => {
    const records = drawn?.records;
    if (!records)
      return new Promise((made) => {
        once(
          () => made(create(from, by)),
          () => made(false),
        );
      });
    if (asked.current === "new") return false;
    const { itemIds, collectionId, name, things } = from;
    if ((itemIds?.length ?? 0) > BOARD_THINGS_MOST || (things?.length ?? 0) > BOARD_THINGS_MOST) {
      toast(TOO_MANY);
      return false;
    }
    asked.current = "new";
    return Promise.all([
      boardPart.load(),
      client
        .call("boards.create", {
          ...(itemIds?.length ? { itemIds: [...itemIds] } : {}),
          ...(collectionId ? { collectionId } : {}),
          ...(name ? { name } : {}),
        })
        // One with things on it is put together by the boards' own part.
        .then(async (made) => (await boardPart.load()).withThings(client, made, things)),
    ]).then(
      ([part, made]) => {
        const placed = made.nodes.length;
        const read: BoardsGetResult = { board: made.board, nodes: made.nodes, items: made.items };
        store?.made(made.board, made.nodes, made.items);
        const activityIds = made.putOn ? [made.activityId, made.putOn] : [made.activityId];
        toast(from.said ?? createdBoard(placed), activityIds, { board: made.board.id });
        if (asked.current !== "new") return true;
        asked.current = null;
        put({
          session: part.BoardSession.made(read, session(records)),
          origin: by ?? null,
          naming: true,
          leaving: false,
        });
        go(made.board.id);
        if (itemIds) o.clearSelection();
        return true;
      },
      (e: unknown) => {
        asked.current = null;
        toast(`Could not create the board: ${refusalText(e)}`);
        return false;
      },
    );
  });

  const add = useEvent((board: Board, ids: readonly ItemID[]) => {
    if (ids.length === 0) return;
    if (ids.length + board.nodeCount > BOARD_THINGS_MOST) {
      toast(TOO_MANY);
      return;
    }
    void client.call("boards.addItems", { id: board.id, itemIds: [...ids] }).then(
      (r) => {
        const { activityId } = r;
        toast(addedToBoard(r.nodes.length, board), activityId ? [activityId] : [], {
          board: board.id,
        });
      },
      (e: unknown) => toast(`Could not add to ${displayName(board)}: ${refusalText(e)}`),
    );
  });

  const addHere = useEvent(async (ids: readonly ItemID[]): Promise<readonly NodeID[]> => {
    const board = shown.current?.session.board;
    if (!board || ids.length === 0) return [];
    try {
      const r = await client.call("boards.addItems", { id: board.id, itemIds: [...ids] });
      if (r.activityId) undo.recordOnBoard(board.id, [r.activityId]);
      return r.nodes.map((n) => n.id);
    } catch (e) {
      toast(`Could not add to ${displayName(board)}: ${refusalText(e)}`);
      return [];
    }
  });

  const tidyHere = useEvent(async (groups: readonly NodeID[][], layout: BoardLayout) => {
    const now = shown.current?.session;
    if (!now || groups.length === 0) return [];
    const done: ActivityID[] = [];
    const moved: BoardNode[] = [];
    try {
      // What a hand did just now is on the board before the core looks where things are.
      await now.engine.settled();
      for (const nodeIds of groups) {
        const r = await client.call("boards.arrange", { id: now.id, nodeIds, layout });
        if (r.activityId) done.push(r.activityId);
        moved.push(...r.nodes);
      }
    } catch (e) {
      toast(`Could not tidy up: ${refusalText(e)}`);
    }
    if (done.length > 0) undo.recordOnBoard(now.id, done);
    return moved;
  });

  const rename = useEvent((board: Board, typed: string) => {
    const name = typedName(typed);
    if (!name || name === board.name) return;
    const now = shown.current?.session;
    const here = now?.id === board.id ? now : null;
    // The first name of a board just made belongs to its making: one Undo takes both.
    const first = here !== null && shown.current?.naming === true;
    here?.rename(name);
    const run = () => client.call("boards.update", { id: board.id, name });
    const sent = store ? store.change(board.id, (b) => ({ ...b, name }), run) : run();
    void sent.then(
      ({ activityId }) => {
        if (!activityId) return;
        if (first && undo.join(board.id, [activityId])) return;
        toast(renamedBoard(board, { name }), [activityId], { board: board.id });
      },
      (e: unknown) => {
        here?.rename(board.name);
        toast(`Could not rename the board: ${refusalText(e)}`);
      },
    );
  });

  const setTrashed = useEvent((board: Board, trashed: boolean) => {
    if (trashed && shown.current?.session.id === board.id) go(null);
    const patch = (b: Board): Board => {
      const { trashedAt: _, trashedBy: __, ...rest } = b;
      return trashed ? { ...rest, trashedAt: new Date().toISOString() } : rest;
    };
    const run = () => client.call(trashed ? "boards.trash" : "boards.restore", { ids: [board.id] });
    const sent = store ? store.change(board.id, patch, run) : run();
    void sent.then(
      ({ activityId }) =>
        toast(trashed ? trashedBoard(board) : restoredBoard(board), activityId ? [activityId] : []),
      (e: unknown) =>
        toast(`Could not ${trashed ? "trash" : "restore"} the board: ${refusalText(e)}`),
    );
  });

  const deleteForever = useEvent(async (boards: readonly Board[]) => {
    if (boards.length === 0) return true;
    try {
      await client.call("boards.deleteForever", { ids: boards.map((b) => b.id) });
      const [only] = boards;
      if (only && boards.length === 1) toast(deletedBoard(only));
      return true;
    } catch (e) {
      toast(`Could not delete ${plural(boards.length, "board")}: ${refusalText(e)}`);
      return false;
    }
  });

  const restoreItems = useEvent((ids: readonly ItemID[]) => {
    void doWith(doingPart, (d) => d.restoreItems({ client, toast }, ids));
  });

  const retry = useCallback(() => void store?.load(), [store]);
  return useMemo(
    () => ({
      list,
      retry,
      drawing: drawn?.drawing ?? null,
      records: drawn?.records ?? null,
      open,
      show,
      left,
      named,
      create,
      add,
      addHere,
      tidyHere,
      rename,
      trash: (board: Board) => setTrashed(board, true),
      restore: (board: Board) => setTrashed(board, false),
      deleteForever,
      restoreItems,
    }),
    [
      list,
      retry,
      drawn,
      open,
      show,
      left,
      named,
      create,
      add,
      addHere,
      tidyHere,
      rename,
      setTrashed,
      deleteForever,
      restoreItems,
    ],
  );
}

/** The cards of the grid, as where a new board's things come from. */
export function fromCards(
  root: RefObject<HTMLElement | null>,
  indexOf: (id: ItemID) => number,
): Origin {
  return {
    cards(ids) {
      const at = new Map<ItemID, DOMRect>();
      const cards: HTMLElement[] = [];
      const view = root.current?.getBoundingClientRect();
      for (const id of ids) {
        const card = root.current?.querySelector<HTMLElement>(
          `.sq-grid-card[data-idx="${indexOf(id)}"]`,
        );
        const r = card?.getBoundingClientRect();
        if (!card || !r || !view || r.bottom < view.top || r.top > view.bottom) continue;
        at.set(id, r);
        cards.push(card);
      }
      return {
        at,
        leave() {
          for (const card of cards) card.style.opacity = "0";
          return () => {
            for (const card of cards) card.style.opacity = "";
          };
        },
      };
    },
  };
}
