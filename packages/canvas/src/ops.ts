/**
 * What a change does to a board, shown before the core has answered. The core decides: it checks
 * every operation and answers with whole things. Here an operation that no longer fits (its thing
 * is gone) is passed over, so that a change on its way can always be laid over what is known.
 */

import { arriving, hundredth, sizeOf } from "@squurl/api/board-layout";
import { BOARD_COORD_MAX } from "@squurl/api/limits";
import type {
  BoardNodeInput,
  BoardNodePatch,
  BoardOp,
  BoardOpSet,
  BoardTextPatch,
} from "@squurl/api/types";
import { BoardDoc, type BoardNode, kindOf, type NodeID } from "./model.ts";

export type { BoardNodeInput, BoardNodePatch, BoardOp };

const NUMBERS = ["x", "y", "w", "h"] as const;
const KINDS = ["item", "text", "color", "arrow", "frame"] as const;

/** The smallest side a thing is given by hand, in the board's px (the contract allows 1). */
export const MIN_SIDE = 8;

/** The `z` that puts a new thing in front of everything beside it. */
export function frontZ(doc: BoardDoc, frameId: NodeID | undefined): number {
  let highest = 0;
  for (const n of doc.nodes.values()) if (n.frameId === frameId && n.z > highest) highest = n.z;
  return Math.min(Math.floor(highest) + 1, BOARD_COORD_MAX);
}

/** The thing an `add` makes, with everything it left out. */
export function complete(doc: BoardDoc, input: BoardNodeInput, id: NodeID): BoardNode {
  let { w, h } = input;
  if (input.item && (w === undefined || h === undefined)) {
    const item = doc.items.get(input.item.itemId);
    const thing = arriving(item?.kind ?? "file", item?.width ?? 0, item?.height ?? 0);
    if (w !== undefined) h = Math.max(1, w / thing.ratio);
    else if (h !== undefined) w = Math.max(1, h * thing.ratio);
    else ({ w, h } = sizeOf(thing));
  }
  const n: BoardNode = {
    id,
    x: hundredth(input.x),
    y: hundredth(input.y),
    w: hundredth(w ?? 1),
    h: hundredth(h ?? 1),
    z: input.z ?? frontZ(doc, input.frameId),
  };
  if (input.frameId) n.frameId = input.frameId;
  if (input.item) n.item = input.item;
  else if (input.text) {
    n.text = {
      face: "sans",
      size: "m",
      bold: false,
      align: "left",
      muted: false,
      ...defined(input.text),
    } as NonNullable<BoardNode["text"]>;
  } else if (input.color) n.color = input.color;
  else if (input.arrow) n.arrow = { start: input.arrow.start, bend: input.arrow.bend ?? 0 };
  else if (input.frame) n.frame = { title: input.frame.title ?? "" };
  return n;
}

/** A thing with some of its fields changed; the same object when nothing differs. */
export function patched(n: BoardNode, set: BoardNodePatch): BoardNode {
  const out: BoardNode = { ...n };
  for (const key of NUMBERS) if (set[key] !== undefined) out[key] = hundredth(set[key]);
  if (set.z !== undefined) out.z = set.z;
  if (set.frameId === null) delete out.frameId;
  else if (set.frameId !== undefined) out.frameId = set.frameId;
  const kind = kindOf(n);
  if (kind !== "unknown" && set[kind]) {
    const next: Record<string, unknown> = { ...n[kind] };
    for (const [key, value] of Object.entries(set[kind])) {
      if (value === null) delete next[key];
      else if (value !== undefined) next[key] = value;
    }
    (out as unknown as Record<string, unknown>)[kind] = next;
  }
  return same(n, out) ? n : out;
}

/** Whether two values of the contract's plain data are equal, absent and undefined alike. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!same(x[key], y[key])) return false;
  }
  return true;
}

/** The board with some operations done, each seeing what the ones before it did. */
export function applied(doc: BoardDoc, ops: readonly BoardOp[]): BoardDoc {
  if (ops.length === 0) return doc;
  const nodes = new Map(doc.nodes);
  let next = new BoardDoc(nodes, doc.items);
  let ordered = true;
  let changed = false;
  for (const op of ops) {
    if (op.op === "add") {
      const id = op.node.id as NodeID;
      if (!id || nodes.has(id)) continue;
      nodes.set(id, complete(next, op.node, id));
      ordered = false;
      changed = true;
    } else if (op.op === "set") {
      const n = nodes.get(op.id);
      const to = n && patched(n, op.set);
      if (!to || to === n) continue;
      if (to.z !== n.z || to.frameId !== n.frameId) ordered = false;
      nodes.set(op.id, to);
      changed = true;
    } else if (nodes.has(op.id)) {
      const gone = nodes.get(op.id) as BoardNode;
      nodes.delete(op.id);
      if (gone.frame) {
        for (const n of nodes.values()) {
          if (n.frameId !== op.id) continue;
          const { frameId: _, ...loose } = n;
          nodes.set(n.id, loose);
        }
      }
      ordered = false;
      changed = true;
    }
  }
  if (!changed) return doc;
  next = new BoardDoc(nodes, doc.items, ordered ? doc : undefined);
  return next;
}

/** One set with another laid over it. */
export function mergedPatch(a: BoardNodePatch, b: BoardNodePatch): BoardNodePatch {
  const out: Record<string, unknown> = { ...a, ...defined(b) };
  for (const key of KINDS) if (a[key] && b[key]) out[key] = { ...a[key], ...defined(b[key]) };
  return out as BoardNodePatch;
}

/** Two lists of sets as one, a thing named once. */
export function mergedSets(a: readonly BoardOp[], b: readonly BoardOp[]): BoardOp[] {
  const out = new Map<NodeID, BoardOpSet>();
  for (const op of [...a, ...b]) {
    if (op.op !== "set") throw new Error("only sets are gathered");
    const had = out.get(op.id);
    out.set(op.id, had ? { op: "set", id: op.id, set: mergedPatch(had.set, op.set) } : op);
  }
  return [...out.values()];
}

/** The fields of a patch that change something, or null when none does. */
export function setOp(n: BoardNode, set: BoardNodePatch): BoardOpSet | null {
  if (patched(n, set) === n) return null;
  const out: BoardNodePatch = {};
  for (const key of NUMBERS) {
    const v = set[key];
    if (v !== undefined && hundredth(v) !== n[key]) out[key] = hundredth(v);
  }
  if (set.z !== undefined && set.z !== n.z) out.z = set.z;
  if (set.frameId !== undefined && (set.frameId ?? undefined) !== n.frameId) {
    out.frameId = set.frameId;
  }
  for (const key of KINDS) {
    if (!set[key]) continue;
    const now = (n[key] ?? {}) as Record<string, unknown>;
    const fields = Object.entries(set[key]).filter(
      ([field, v]) => v !== undefined && !same(v ?? undefined, now[field]),
    );
    if (fields.length > 0) (out as Record<string, unknown>)[key] = Object.fromEntries(fields);
  }
  return { op: "set", id: n.id, set: out };
}

function defined<T extends object>(o: T | BoardTextPatch): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
