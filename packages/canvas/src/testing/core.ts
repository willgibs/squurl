/**
 * A core for one board, in memory, for tests and stories: it answers `boards.applyOps` by the
 * contract's rules (all or nothing, NOT_FOUND for a set on what is gone), tells what changed as
 * `board.changed` does, and undoes. Answers and events can be held back to play a slow core.
 */

import type { BoardAnswer, BoardCommand, BoardEvent, BoardRead } from "../engine.ts";
import type { BoardItem, BoardNode, NodeID } from "../model.ts";
import { BoardDoc } from "../model.ts";
import { applied, type BoardOp, patched } from "../ops.ts";

export class Refusal extends Error {
  readonly error: { code: string; details?: Record<string, unknown>; retryable?: boolean };
  constructor(code: string, details?: Record<string, unknown>, retryable = false) {
    super(code);
    this.error = { code, ...(details ? { details } : {}), ...(retryable ? { retryable } : {}) };
  }
}

interface Activity {
  before: Map<NodeID, BoardNode | undefined>;
  after: Map<NodeID, BoardNode | undefined>;
  by: string;
}

export class MemoryBoard {
  doc: BoardDoc;
  rev = 1;
  readonly activities: Activity[] = [];
  readonly #listeners = new Set<(e: BoardEvent, by: string) => void>();
  readonly #redo: Activity[] = [];

  constructor(nodes: Iterable<BoardNode>, items: Iterable<BoardItem> = []) {
    this.doc = BoardDoc.of(nodes, items);
  }

  subscribe(fn: (e: BoardEvent, by: string) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  get(): BoardRead {
    const nodes = this.doc.paint.map((id) => this.doc.nodes.get(id) as BoardNode);
    return { board: { rev: this.rev }, nodes, items: [...this.doc.items.values()] };
  }

  /** Makes items known, as the library knows them. */
  know(items: readonly BoardItem[]): void {
    const all = new Map([...this.doc.items, ...items.map((i) => [i.id, i] as const)]);
    this.doc = new BoardDoc(this.doc.nodes, all, this.doc);
  }

  applyOps(ops: readonly BoardOp[], by = "app"): BoardAnswer {
    let doc = this.doc;
    const touched = new Set<NodeID>();
    for (const [i, op] of ops.entries()) {
      if (op.op === "add") {
        const id = op.node.id as NodeID;
        if (doc.nodes.has(id)) throw new Refusal("CONFLICT", { reason: "node_exists", op: i, id });
        const { frameId } = op.node;
        if (frameId && !doc.nodes.get(frameId)?.frame) {
          throw new Refusal("NOT_FOUND", { op: i, id: frameId });
        }
        touched.add(id);
      } else {
        const n = doc.nodes.get(op.id);
        if (op.op === "set") {
          if (!n) throw new Refusal("NOT_FOUND", { op: i, id: op.id });
          if (op.expect && patched(n, op.expect) !== n)
            throw new Refusal("CONFLICT", { reason: "changed_since", op: i, id: op.id });
          const { frameId } = op.set;
          if (frameId && !doc.nodes.get(frameId)?.frame) {
            throw new Refusal("NOT_FOUND", { op: i, id: frameId });
          }
        } else for (const held of doc.heldBy(op.id)) touched.add(held);
        if (n) touched.add(op.id);
      }
      doc = applied(doc, [op]);
    }
    const answer = this.#commit(doc, touched, by, true);
    if (answer.nodes.length + answer.removedIds.length > 0) this.#redo.length = 0;
    return answer;
  }

  /** Takes back the newest change by `by`, or does again what was taken back. */
  undo(by = "app"): boolean {
    const at = this.activities.findLastIndex((a) => a.by === by);
    const activity = this.activities[at];
    if (!activity) return false;
    this.activities.splice(at, 1);
    this.#redo.push(activity);
    this.#put(activity.before);
    return true;
  }
  redo(): boolean {
    const activity = this.#redo.pop();
    if (!activity) return false;
    this.activities.push(activity);
    this.#put(activity.after);
    return true;
  }

  #put(state: Activity["after"]): void {
    const nodes = new Map(this.doc.nodes);
    for (const [id, n] of state) {
      if (n) nodes.set(id, n);
      else nodes.delete(id);
    }
    this.#commit(new BoardDoc(nodes, this.doc.items), state.keys(), "app", false);
  }

  #commit(doc: BoardDoc, touched: Iterable<NodeID>, by: string, keep: boolean): BoardAnswer {
    const [before, after]: Activity["after"][] = [new Map(), new Map()];
    for (const id of touched) {
      if (this.doc.nodes.get(id) === doc.nodes.get(id)) continue;
      before?.set(id, this.doc.nodes.get(id));
      after?.set(id, doc.nodes.get(id));
    }
    const previousRev = this.rev;
    const nodes = [...(after as Activity["after"]).values()].filter((n) => n !== undefined);
    const removedIds = [...(after as Activity["after"])].filter(([, n]) => !n).map(([id]) => id);
    const items = nodes.flatMap((n) => doc.itemOf(n) ?? []);
    this.doc = doc;
    if (after?.size) {
      this.rev += 1;
      if (keep) this.activities.push({ before, after, by } as Activity);
      const e = { board: { rev: this.rev }, rev: this.rev, previousRev, truncated: false };
      for (const fn of [...this.#listeners]) fn({ ...e, nodes, removedIds, items }, by);
    }
    return { board: { rev: this.rev }, previousRev, nodes, removedIds, items };
  }

  /** `EngineOptions` for a page on this board, with answers `ms` late. */
  client(ms = 0): { send(c: BoardCommand): Promise<BoardAnswer>; read(): Promise<BoardRead> } {
    const wait = () => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
    return {
      send: async ({ ops }) => {
        await wait();
        const answer = this.applyOps(ops);
        await wait();
        return answer;
      },
      read: async () => {
        await wait();
        return this.get();
      },
    };
  }
}
