/**
 * A board being worked on, without a DOM: what the core last said, the person's changes the core
 * has not answered yet laid over it, and the selection.
 *
 * - Every gesture is one command, sent in order, one at a time. It shows at once and stays shown
 *   until a board that holds it has arrived, so nothing jumps back in between.
 * - Changes from elsewhere are taken in the order of their revs. One that arrives early waits a
 *   moment for the one before it; when that does not come, the board is read again.
 * - The core keeps the undo history. Nothing here can undo.
 */

import { BOARD_GAP_DEFAULT } from "@squurl/api/board-layout";
import type {
  ApiError,
  BoardChangedEvent,
  BoardChangeResult,
  BoardsGetResult,
} from "@squurl/api/types";
import { BoardDoc, type BoardItem, type BoardNode, type ItemID, type NodeID } from "./model.ts";
import { applied, type BoardNodeInput, type BoardOp, mergedSets, patched, same } from "./ops.ts";

/** What a gesture was, for the host's words about it and for undo. */
export type CommandKind =
  | "add"
  | "align"
  | "arrange"
  | "color"
  | "crop"
  | "duplicate"
  | "frame"
  | "lift"
  | "move"
  | "order"
  | "remove"
  | "resize"
  /** Things get their own shape, which was not known when they were put down: no one's gesture. */
  | "shape"
  | "style"
  | "take"
  | "words";

/** One gesture, as `boards.applyOps` takes it. */
export interface BoardCommand {
  kind: CommandKind;
  ops: BoardOp[];
}

/** What the engine needs of an answer; of an event, `rev` stands beside the lists. */
export type BoardAnswer = Pick<
  BoardChangeResult,
  "previousRev" | "nodes" | "removedIds" | "items"
> & { board: { rev: number } };
export type BoardEvent = Pick<
  BoardChangedEvent,
  "rev" | "previousRev" | "nodes" | "removedIds" | "items" | "truncated"
> & { board?: { rev: number } | undefined };
export type BoardRead = Pick<BoardsGetResult, "nodes" | "items"> & { board: { rev: number } };

export interface EngineOptions {
  /** Sends one gesture (`boards.applyOps`). Rejects with the client's error (`code`, `error`). */
  send(command: BoardCommand): Promise<BoardAnswer>;
  /** Reads the whole board (`boards.get`). */
  read(): Promise<BoardRead>;
  /** An id for a new thing: `nod_` and a ULID. */
  newID(): NodeID;
  /**
   * The core refused a gesture for good; it has been taken back on screen. A thing that was
   * removed meanwhile is no reason: the rest of the gesture is sent again without it.
   */
  refused?(command: BoardCommand, error: unknown): void;
  /**
   * Someone else changed words while they were typed here. Theirs stay, and the ones typed are a
   * text of their own under them.
   */
  parted?(): void;
  /** The board itself is gone: deleted forever, or its creation undone. */
  gone?(): void;
}

export interface EngineChange {
  /** The board as it showed before; the same object when only the selection changed. */
  from: BoardDoc;
  selection: boolean;
  /** `here`: the person's own hand on this board. `elsewhere`: whatever else changed it. */
  origin: "here" | "elsewhere";
  /** Who did it, when the host said so with the event. */
  by?: string;
}

interface Pending {
  command: BoardCommand;
  /** Still taking key presses. */
  gathering: boolean;
  /**
   * The board's rev that holds it, once that is known: from the answer, or from an event or a
   * read that shows it done though no answer has come. Whatever is newer than that goes over it.
   */
  rev: number | null;
  /** It has been on its way to the core, which may have done it even if no answer came. */
  sent: boolean;
  /** The rev the board had when it was made: nothing up to there can be it. */
  since: number;
  /** The texts it gives new words, as they were: words outlive a text that someone removes. */
  texts: ReadonlyMap<NodeID, BoardNode>;
}

interface Arrival extends Pick<BoardEvent, "nodes" | "removedIds" | "items"> {
  rev: number;
  by?: string | undefined;
}

/** Key presses this close together are one command (plan, "One undo"). */
export const GATHER_MS = 600;
/** How long a change waits for the one before it: events come a display frame after answers. */
const GAP_MS = 250;

/** Tries something again after 0.5 s, then twice as long each time, up to half a minute. */
class Again {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #tries = 0;
  readonly #run: () => void;
  constructor(run: () => void) {
    this.#run = run;
  }
  soon(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.#run, Math.min(30_000, 500 * 2 ** this.#tries++));
  }
  reset(): void {
    clearTimeout(this.#timer);
    this.#tries = 0;
  }
}

export class BoardEngine {
  readonly #opts: EngineOptions;
  /** What the core last said. */
  #known: BoardDoc;
  #rev: number;
  /** `#known` with `#pending` laid over it. */
  #doc: BoardDoc;
  #pending: Pending[] = [];
  #early = new Map<number, Arrival>();
  #selection: ReadonlySet<NodeID> = new Set();
  #listeners = new Set<(e: EngineChange) => void>();
  #idle: (() => void)[] = [];
  #gather: ReturnType<typeof setTimeout> | undefined;
  #gap: ReturnType<typeof setTimeout> | undefined;
  readonly #sendAgain = new Again(() => this.#pump());
  readonly #readAgain = new Again(() => void this.refresh());
  #sending = false;
  #reading: Promise<void> | null = null;
  #closed = false;

  constructor(board: BoardRead, opts: EngineOptions) {
    this.#opts = opts;
    this.#known = BoardDoc.of(board.nodes, board.items);
    this.#rev = board.board.rev;
    this.#doc = this.#known;
  }

  /** The board as it shows. */
  get doc(): BoardDoc {
    return this.#doc;
  }
  get rev(): number {
    return this.#rev;
  }
  get selection(): ReadonlySet<NodeID> {
    return this.#selection;
  }
  /** Gestures the core has not answered. */
  get unanswered(): number {
    return this.#pending.filter((p) => p.rev === null).length;
  }

  newID(): NodeID {
    return this.#opts.newID();
  }
  parted(): void {
    this.#opts.parted?.();
  }

  subscribe(fn: (e: EngineChange) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  select(ids: Iterable<NodeID>): void {
    const next = this.#existing(ids);
    if (sameSet(next, this.#selection)) return;
    this.#selection = next;
    this.#emit({ from: this.#doc, selection: true, origin: "here" });
  }

  /**
   * One gesture: shown at once, then sent. With `gather`, it joins the one before it when that
   * was gathered too and changed the same things, and is sent once the keys have been still; with
   * "held", not before `flush`.
   */
  change(
    kind: CommandKind,
    ops: readonly BoardOp[],
    opts: { select?: Iterable<NodeID>; gather?: boolean | "held" } = {},
  ): boolean {
    if (ops.length === 0 || this.#closed) return false;
    const last = this.#pending.at(-1);
    if (opts.gather && last?.gathering && last.command.kind === kind && sameThings(last, ops)) {
      last.command = { kind, ops: mergedSets(last.command.ops, ops) };
    } else {
      this.#release();
      const gathering = Boolean(opts.gather);
      const command = { kind, ops: [...ops] };
      const texts = new Map<NodeID, BoardNode>();
      for (const op of ops) {
        const n = op.op === "set" && op.set.text?.text ? this.#doc.get(op.id) : undefined;
        if (n) texts.set(n.id, n);
      }
      const since = this.#rev;
      this.#pending.push({ command, gathering, rev: null, sent: false, since, texts });
    }
    clearTimeout(this.#gather);
    if (opts.gather === true) this.#gather = setTimeout(() => this.flush(), GATHER_MS);
    this.#show("here", opts.select);
    this.#pump();
    return true;
  }

  /** Sends key presses still being gathered. */
  flush(): void {
    this.#release();
    this.#pump();
  }

  /** Resolves once every gesture so far is answered: wait for it before `history.undo`. */
  settled(): Promise<void> {
    this.flush();
    if (this.unanswered === 0) return Promise.resolve();
    return new Promise((resolve) => this.#idle.push(resolve));
  }

  /** A `board.changed` for this board. `by` names an agent whose work is to be shown. */
  receive(event: BoardEvent, by?: string): void {
    if (this.#closed) return;
    if (!event.board) {
      this.#lost();
      return;
    }
    if (event.truncated && event.rev > this.#rev) {
      void this.refresh();
      return;
    }
    const { rev, previousRev, nodes, removedIds, items } = event;
    this.#take(previousRev, { rev, nodes, removedIds, items, by });
  }

  /** Reads the board again: after the connection to the core was lost, say. */
  refresh(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    this.#reading ??= this.#opts.read().then(
      (board) => {
        this.#reading = null;
        this.#readAgain.reset();
        if (this.#closed) return;
        this.#load(board);
        // What came early meanwhile may still wait for something newer.
        if (this.#early.size > 0) this.#awaitGap();
      },
      (error: unknown) => {
        this.#reading = null;
        if (this.#closed) return;
        if (codeOf(error) !== "NOT_FOUND") this.#readAgain.soon();
        else this.#lost();
      },
    );
    return this.#reading;
  }

  /** The connection is back: what was cut off is sent again, and what was missed is read. */
  reconnected(): void {
    this.#sendAgain.reset();
    this.#readAgain.reset();
    void this.refresh().then(() => this.#pump());
  }

  /** The library changed items: one went to the Trash, came back, or was measured. */
  updateItems(items: readonly BoardItem[]): void {
    const { nodes, items: known } = this.#known;
    const next = withItems(
      known,
      items.filter((i) => known.has(i.id)),
    );
    if (next === known) return;
    this.#known = new BoardDoc(nodes, next, this.#known);
    this.#show("elsewhere");
  }

  /** Items about to be placed, so that a new place can be drawn before the core has answered. */
  introduce(items: readonly BoardItem[]): void {
    const next = withItems(this.#known.items, items);
    this.#known = new BoardDoc(this.#known.nodes, next, this.#known);
    this.#doc = new BoardDoc(this.#doc.nodes, next, this.#doc);
  }

  /** Takes in nothing more. What was gathered is still sent. */
  close(): void {
    this.flush();
    this.#closed = true;
    clearTimeout(this.#gap);
    this.#readAgain.reset();
    this.#listeners.clear();
  }

  // --- from the core ---

  #lost(): void {
    this.close();
    this.#opts.gone?.();
  }

  #take(previousRev: number, arrival: Arrival): void {
    const known = this.#recognize(arrival.rev, (ops) => saysDone(arrival, ops));
    if (arrival.rev <= this.#rev) {
      if (!known) return;
      this.#clearPending();
      this.#show("elsewhere");
      return;
    }
    if (previousRev !== this.#rev) {
      this.#early.set(previousRev, arrival);
      this.#awaitGap();
      return;
    }
    this.#fold(arrival);
    this.#show("elsewhere", undefined, arrival.by);
    this.#drain();
  }

  #fold({ rev, nodes, removedIds, items }: Arrival): void {
    const next = new Map(this.#known.nodes);
    for (const id of removedIds) next.delete(id);
    for (const n of nodes) next.set(n.id, n);
    this.#known = new BoardDoc(next, withItems(this.#known.items, items));
    this.#rev = rev;
    this.#clearPending();
  }

  /** Whatever waited for the rev the board now has. */
  #drain(): void {
    for (const [previous, arrival] of [...this.#early]) {
      if (arrival.rev <= this.#rev) this.#early.delete(previous);
    }
    const next = this.#early.get(this.#rev);
    if (next) {
      const previous = this.#rev;
      this.#early.delete(previous);
      this.#take(previous, next);
    } else if (this.#early.size === 0) {
      clearTimeout(this.#gap);
      this.#gap = undefined;
    }
  }

  #awaitGap(): void {
    this.#gap ??= setTimeout(() => {
      this.#gap = undefined;
      if (this.#early.size > 0) void this.refresh();
    }, GAP_MS);
  }

  #load(board: BoardRead): void {
    // A read that began before the latest change answers with an older board.
    if (board.board.rev < this.#rev) return;
    const items = withItems(this.#known.items, board.items);
    this.#known = new BoardDoc(new Map(board.nodes.map((n) => [n.id, n])), items);
    this.#rev = board.board.rev;
    this.#recognize(
      this.#rev,
      (ops) => kept(applied(this.#known, ops), this.#known) === this.#known,
    );
    this.#clearPending();
    this.#show("elsewhere");
    this.#drain();
  }

  /** Notes that the gesture on its way is done when what just came shows it. */
  #recognize(rev: number, done: (ops: readonly BoardOp[]) => boolean): boolean {
    const next = this.#pending.find((p) => p.rev === null);
    if (!next?.sent || rev <= next.since || !done(next.command.ops)) return false;
    next.rev = rev;
    return true;
  }

  /** Lets go of gestures the known board holds. */
  #clearPending(): void {
    this.#pending = this.#pending.filter((p) => p.rev === null || p.rev > this.#rev);
  }

  // --- to the core ---

  #release(): void {
    clearTimeout(this.#gather);
    const last = this.#pending.at(-1);
    if (last) last.gathering = false;
  }

  #pump(): void {
    if (this.#sending) return;
    this.#pending = this.#pending.filter((p) => p.command.ops.length > 0);
    const next = this.#pending.find((p) => p.rev === null);
    if (!next) {
      for (const done of this.#idle.splice(0)) done();
      return;
    }
    if (next.gathering) return;
    this.#sending = true;
    next.sent = true;
    this.#opts.send(next.command).then(
      (answer) => {
        this.#sending = false;
        this.#sendAgain.reset();
        next.rev = answer.board.rev;
        const { previousRev, nodes, removedIds, items } = answer;
        const rev = answer.board.rev;
        if (rev <= this.#rev) this.#clearPending();
        else if (!this.#closed) this.#take(previousRev, { rev, nodes, removedIds, items });
        // The answer can say less than was asked for (a side the core rounds): show what it says.
        if (!this.#closed) this.#show("elsewhere");
        this.#pump();
      },
      (error: unknown) => {
        this.#sending = false;
        this.#fail(next, error);
      },
    );
  }

  #fail(pending: Pending, error: unknown): void {
    // Cut off after the core had done it: sending it again could undo what came later.
    if (pending.rev !== null) {
      this.#pump();
      return;
    }
    if (isPassing(error)) {
      this.#sendAgain.soon();
      return;
    }
    const { code, details } = apiError(error);
    if (code === "CONFLICT" && details?.reason === "node_exists") {
      // Added already: the answer to that was lost. The board says what became of it.
      const { id } = details;
      void this.refresh().then(() => {
        const { kind, ops } = pending.command;
        pending.command = { kind, ops: ops.filter((op) => op.op !== "add" || op.node.id !== id) };
        this.#pump();
      });
      return;
    }
    const beside = code === "CONFLICT" && details?.reason === "changed_since";
    const words = beside ? this.#wordsKept(pending, details.id, true) : [];
    if (words.length > 0) {
      const { kind, ops } = pending.command;
      pending.command = { kind, ops: [...ops.filter((o) => !isSetOf(o, details?.id)), ...words] };
      if (!this.#closed) this.#show("elsewhere");
      this.parted();
      this.#pump();
      return;
    }
    const rest = withoutStale(pending.command.ops, error, this.#doc)?.concat(
      this.#wordsKept(pending, details?.id),
    );
    if (rest && rest.length > 0) {
      pending.command = { ...pending.command, ops: rest };
      this.#pump();
      return;
    }
    this.#pending = this.#pending.filter((p) => p !== pending);
    if (!rest) this.#opts.refused?.(pending.command, error);
    if (!this.#closed) this.#show("elsewhere");
    this.#pump();
  }

  /**
   * Words given to a text that is gone, as a text of their own in its place; under it, when it is
   * there with the words of another.
   */
  #wordsKept({ command, texts }: Pending, of: unknown, under = false): BoardOp[] {
    return command.ops.flatMap((op): BoardOp[] => {
      const was = isSetOf(op, of) ? texts.get(op.id) : undefined;
      if (op.op !== "set" || !was) return [];
      const { frameId, z: _, ...n } = patched(was, op.set);
      const held = frameId && this.#doc.nodes.has(frameId) ? { frameId } : {};
      const y = under ? was.y + was.h + BOARD_GAP_DEFAULT : n.y;
      return [{ op: "add", node: { ...n, ...held, y, id: this.newID() } as BoardNodeInput }];
    });
  }

  // --- to the view ---

  /** Works out what shows, and says so when it differs from what did. */
  #show(origin: EngineChange["origin"], select?: Iterable<NodeID>, by?: string): void {
    const from = this.#doc;
    let doc = this.#known;
    for (const p of this.#pending) doc = applied(doc, p.command.ops);
    doc = kept(doc, from);
    this.#doc = doc;
    const selection = this.#existing(select ?? this.#selection);
    const selected = !sameSet(selection, this.#selection);
    this.#selection = selection;
    if (doc !== from || selected) {
      this.#emit({ from, selection: selected, origin, ...(by === undefined ? {} : { by }) });
    }
  }

  #existing(ids: Iterable<NodeID>): ReadonlySet<NodeID> {
    const out = new Set<NodeID>();
    for (const id of ids) if (this.#doc.nodes.has(id)) out.add(id);
    return out;
  }

  #emit(e: EngineChange): void {
    for (const fn of [...this.#listeners]) fn(e);
  }
}

// --- errors ---

function apiError(error: unknown): Partial<ApiError> {
  if (typeof error !== "object" || error === null) return {};
  const e = error as { error?: unknown };
  return (typeof e.error === "object" && e.error !== null ? e.error : error) as Partial<ApiError>;
}

const isSetOf = (op: BoardOp, id: unknown): op is Extract<BoardOp, { op: "set" }> =>
  op.op === "set" && op.id === id;

const codeOf = (error: unknown) => apiError(error).code;

/** A failure that says nothing about the change itself: it is sent again. */
function isPassing(error: unknown): boolean {
  const { code, retryable } = apiError(error);
  return retryable === true || code === "APP_NOT_RUNNING" || code === "LIBRARY_LOCKED";
}

/**
 * What is left of a refused command when only some of it no longer fits, because a thing, a frame
 * or an item was removed. Null when it was refused for another reason.
 */
function withoutStale(ops: readonly BoardOp[], error: unknown, shown: BoardDoc): BoardOp[] | null {
  const { code, details } = apiError(error);
  const at = details?.op;
  const id = details?.id;
  if (typeof at !== "number" || !ops[at]) return null;
  if (code !== "NOT_FOUND" || typeof id !== "string") return null;
  const out: BoardOp[] = [];
  let changed = false;
  for (const op of ops) {
    if (op.op === "remove") out.push(op);
    else if (op.op === "add") {
      if (op.node.item?.itemId !== id && op.node.frameId !== id) out.push(op);
      else {
        changed = true;
        if (op.node.frameId === id) out.push({ op: "add", node: omit(op.node, "frameId") });
      }
    } else if (op.id === id || !shown.nodes.has(op.id)) changed = true;
    else if (op.set.frameId !== id) out.push(op);
    else {
      changed = true;
      const set = omit(op.set, "frameId");
      if (Object.keys(set).length > 0) out.push({ ...op, set });
    }
  }
  return changed ? out : null;
}

function omit<T extends object, K extends keyof T>(o: T, key: K): Omit<T, K> {
  const { [key]: _, ...rest } = o;
  return rest;
}

// --- comparing ---

function sameThings(p: Pending, ops: readonly BoardOp[]): boolean {
  const ids = (list: readonly BoardOp[]) =>
    new Set(list.map((op) => (op.op === "add" ? (op.node.id as NodeID) : op.id)));
  return ops.every((op) => op.op === "set") && sameSet(ids(p.command.ops), ids(ops));
}

/** Whether a change that came from the core is, or includes, what a command asks for. */
function saysDone({ nodes, removedIds }: Arrival, ops: readonly BoardOp[]): boolean {
  const now = new Map(nodes.map((n) => [n.id, n]));
  // Nobody else can have added a thing with one of its ids, and a command is done whole.
  if (ops.some((op) => op.op === "add" && now.has(op.node.id as NodeID))) return true;
  return ops.every((op) => {
    if (op.op === "add") return false;
    if (op.op === "remove") return removedIds.includes(op.id);
    const n = now.get(op.id);
    return n !== undefined && patched(n, op.set) === n;
  });
}

/** The board with every thing that did not change as the object it was, or the one from before. */
function kept(doc: BoardDoc, from: BoardDoc): BoardDoc {
  if (doc === from) return doc;
  let differs = doc.nodes.size !== from.nodes.size || doc.items !== from.items;
  let replaced: Map<NodeID, BoardNode> | undefined;
  for (const [id, n] of doc.nodes) {
    const was = from.nodes.get(id);
    if (was === n) continue;
    if (was && same(was, n)) {
      replaced ??= new Map(doc.nodes);
      replaced.set(id, was);
    } else differs = true;
  }
  if (!differs) return from;
  return replaced ? new BoardDoc(replaced, doc.items, doc) : doc;
}

/** The items with some said anew; the same map when they say nothing new. */
function withItems(
  known: ReadonlyMap<ItemID, BoardItem>,
  items: readonly BoardItem[],
): ReadonlyMap<ItemID, BoardItem> {
  const fresh = items.filter((item) => !same(known.get(item.id), item));
  return fresh.length === 0 ? known : new Map([...known, ...fresh.map((i) => [i.id, i] as const)]);
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
