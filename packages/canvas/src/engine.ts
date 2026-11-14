/**
 * The board's state without any DOM: the document, the selection and undo history. Every change
 * goes through `apply`, and undo and redo replay the inverses that `applyOps` returned. Because
 * the inverses carry the values they expect (`from`), an undo that would clobber a change made
 * since (say, by an agent) is refused instead of applied.
 */

import { type BoardDoc, emptyDoc, type NodeId, nodeOf } from "./model.ts";
import { type Applied, applyOps, checkDoc, type Op, OpError } from "./ops.ts";

export interface HistoryEntry {
  label: string;
  ops: Op[];
  inverse: Op[];
  selectionBefore: NodeId[];
  selectionAfter: NodeId[];
}

export type ChangeKind = "doc" | "selection";
export interface ChangeEvent {
  kinds: ReadonlySet<ChangeKind>;
  /** Ops just applied (empty for a selection-only change). */
  ops: readonly Op[];
  /** "local" for this engine's own edits, undo and redo; "remote" for `applyRemote`. */
  origin: "local" | "remote";
}

export interface ApplyOptions {
  /** Shown in the undo announcement ("Undo move"). */
  label?: string;
  /** Selection after the change; defaults to the current one minus removed nodes. */
  select?: Iterable<NodeId>;
  /** Record in undo history (default true). */
  record?: boolean;
}

const HISTORY_LIMIT = 500;

export class CanvasEngine {
  #doc: BoardDoc;
  #selection: ReadonlySet<NodeId> = new Set();
  #undo: HistoryEntry[] = [];
  #redo: HistoryEntry[] = [];
  #listeners = new Set<(e: ChangeEvent) => void>();

  constructor(doc: BoardDoc = emptyDoc()) {
    const issues = checkDoc(doc);
    if (issues.length > 0) throw new OpError("invalid", `bad document: ${issues.join("; ")}`);
    this.#doc = doc;
  }

  get doc(): BoardDoc {
    return this.#doc;
  }
  get selection(): ReadonlySet<NodeId> {
    return this.#selection;
  }
  get canUndo(): boolean {
    return this.#undo.length > 0;
  }
  get canRedo(): boolean {
    return this.#redo.length > 0;
  }
  /** Label of the change Undo would revert. */
  get undoLabel(): string | undefined {
    return this.#undo.at(-1)?.label;
  }
  get redoLabel(): string | undefined {
    return this.#redo.at(-1)?.label;
  }

  subscribe(fn: (e: ChangeEvent) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** Applies a batch atomically and records it as one undo step. Throws OpError. */
  apply(ops: readonly Op[], opts: ApplyOptions = {}): Op[] {
    if (ops.length === 0) return [];
    const before = [...this.#selection];
    const r = applyOps(this.#doc, ops);
    this.#doc = r.doc;
    const after = this.#pruned(opts.select ?? this.#selection);
    if (opts.record !== false) {
      this.#undo.push({
        label: opts.label ?? "change",
        ops: r.applied,
        inverse: r.inverse,
        selectionBefore: before,
        selectionAfter: [...after],
      });
      if (this.#undo.length > HISTORY_LIMIT) this.#undo.shift();
      this.#redo = [];
    }
    const kinds = new Set<ChangeKind>(["doc"]);
    if (!sameSet(after, this.#selection)) kinds.add("selection");
    this.#selection = after;
    this.#emit({ kinds, ops: r.applied, origin: "local" });
    return r.applied;
  }

  /**
   * Applies ops made elsewhere (an agent, another window). Not recorded; local history stays,
   * and an undo that no longer fits is refused when it is tried.
   */
  applyRemote(ops: readonly Op[]): Op[] {
    if (ops.length === 0) return [];
    const r = applyOps(this.#doc, ops);
    this.#doc = r.doc;
    const after = this.#pruned(this.#selection);
    const kinds = new Set<ChangeKind>(["doc"]);
    if (!sameSet(after, this.#selection)) kinds.add("selection");
    this.#selection = after;
    this.#emit({ kinds, ops: r.applied, origin: "remote" });
    return r.applied;
  }

  /** Reverts the last change. Returns its entry, or null if there was nothing (or it conflicts). */
  undo(): HistoryEntry | null {
    return this.#step(this.#undo, this.#redo, "inverse", "selectionBefore");
  }

  redo(): HistoryEntry | null {
    return this.#step(this.#redo, this.#undo, "ops", "selectionAfter");
  }

  select(ids: Iterable<NodeId>): void {
    const next = this.#pruned(ids);
    if (sameSet(next, this.#selection)) return;
    this.#selection = next;
    this.#emit({ kinds: new Set(["selection"]), ops: [], origin: "local" });
  }

  /** Replaces the whole document (loading a board). Clears history and selection. */
  load(doc: BoardDoc): void {
    const issues = checkDoc(doc);
    if (issues.length > 0) throw new OpError("invalid", `bad document: ${issues.join("; ")}`);
    this.#doc = doc;
    this.#undo = [];
    this.#redo = [];
    this.#selection = new Set();
    this.#emit({ kinds: new Set(["doc", "selection"]), ops: [], origin: "local" });
  }

  #step(
    from: HistoryEntry[],
    to: HistoryEntry[],
    key: "ops" | "inverse",
    sel: "selectionBefore" | "selectionAfter",
  ): HistoryEntry | null {
    const entry = from.pop();
    if (!entry) return null;
    let r: Applied;
    try {
      r = applyOps(this.#doc, rebaseIndices(this.#doc, entry[key]));
    } catch (e) {
      // Something else changed these nodes since; this step (and older ones) no longer fit.
      if (e instanceof OpError) {
        from.length = 0;
        return null;
      }
      throw e;
    }
    this.#doc = r.doc;
    // Keep the pair exact against the board as it is now, so the step back is exact too.
    to.push(
      key === "inverse"
        ? { ...entry, ops: r.inverse, inverse: r.applied }
        : { ...entry, ops: r.applied, inverse: r.inverse },
    );
    const after = this.#pruned(entry[sel]);
    const kinds = new Set<ChangeKind>(["doc"]);
    if (!sameSet(after, this.#selection)) kinds.add("selection");
    this.#selection = after;
    this.#emit({ kinds, ops: r.applied, origin: "local" });
    return entry;
  }

  #pruned(ids: Iterable<NodeId>): ReadonlySet<NodeId> {
    const out = new Set<NodeId>();
    for (const id of ids) if (nodeOf(this.#doc, id)) out.add(id);
    return out;
  }

  #emit(e: ChangeEvent): void {
    for (const fn of this.#listeners) fn(e);
  }
}

/**
 * A history step replayed after other clients' changes: the values it expects (`from`, a removed
 * node) still guard it, but paint-order positions are where they are now. Another client adding a
 * node shifts every index above it, and that alone must not make Undo refuse an unrelated step.
 */
function rebaseIndices(doc: BoardDoc, ops: readonly Op[]): Op[] {
  let size = doc.order.length;
  return ops.map((op): Op => {
    switch (op.op) {
      case "add":
        size += 1;
        return op.index === undefined ? op : { ...op, index: Math.min(op.index, size - 1) };
      case "remove": {
        size -= 1;
        const { index: _index, ...rest } = op;
        return rest;
      }
      case "reorder": {
        const { from: _from, ...rest } = op;
        return { ...rest, to: Math.min(op.to, Math.max(0, size - 1)) };
      }
      default:
        return op;
    }
  });
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
