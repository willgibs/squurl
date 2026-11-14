/**
 * Intents to op lists: the engine's interaction and agents both build changes with these, then
 * apply them as one batch. Every function is pure and returns resolved ops (or none).
 */

import { center, containsPoint } from "./geometry.ts";
import {
  type BoardDoc,
  type CanvasNode,
  childrenOf,
  type NodeId,
  nodeOf,
  paintOrder,
} from "./model.ts";
import { applyOp, type Op } from "./ops.ts";

/** Runs ops one by one against a scratch copy, so later ops see earlier ones; returns them resolved. */
export class OpBuilder {
  doc: BoardDoc;
  readonly ops: Op[] = [];
  constructor(doc: BoardDoc) {
    this.doc = doc;
  }
  push(op: Op): this {
    const r = applyOp(this.doc, op);
    this.doc = r.doc;
    this.ops.push(r.applied);
    return this;
  }
}

/** The ids plus the children of any frame among them, without duplicates, in paint order. */
export function withChildren(doc: BoardDoc, ids: Iterable<NodeId>): NodeId[] {
  const set = new Set<NodeId>();
  for (const id of ids) {
    const n = nodeOf(doc, id);
    if (!n) continue;
    set.add(id);
    if (n.kind === "frame") for (const c of childrenOf(doc, id)) set.add(c);
  }
  return paintOrder(doc).filter((id) => set.has(id));
}

/** Moves the nodes (frames carry their children) by a world delta; then settles membership. */
export function moveOps(doc: BoardDoc, ids: Iterable<NodeId>, dx: number, dy: number): Op[] {
  const b = new OpBuilder(doc);
  const all = withChildren(doc, ids);
  if (dx !== 0 || dy !== 0) {
    for (const id of all) {
      const n = nodeOf(doc, id) as CanvasNode;
      b.push({ op: "move", id, to: { x: n.x + dx, y: n.y + dy } });
    }
  }
  const carried = new Set(all.filter((id) => nodeOf(doc, id)?.kind === "frame"));
  const loose = all.filter((id) => {
    const p = nodeOf(doc, id)?.parent;
    return !(p && carried.has(p));
  });
  for (const op of membershipOps(b.doc, loose)) b.push(op);
  return b.ops;
}

/**
 * The frame a node would drop into: the topmost frame (excluding `exclude`) whose box holds the
 * node's centre, or null.
 */
export function dropTarget(
  doc: BoardDoc,
  node: CanvasNode,
  exclude: ReadonlySet<NodeId> = new Set(),
): NodeId | null {
  if (node.kind === "frame") return null;
  const c = center(node);
  const order = paintOrder(doc);
  for (let i = order.length - 1; i >= 0; i--) {
    const f = nodeOf(doc, order[i] as NodeId) as CanvasNode;
    if (f.kind === "frame" && !exclude.has(f.id) && containsPoint(f, c)) return f.id;
  }
  return null;
}

/** Parent changes so each (non-frame) node belongs to the frame its centre is in, or none. */
export function membershipOps(doc: BoardDoc, ids: Iterable<NodeId>): Op[] {
  const ops: Op[] = [];
  for (const id of ids) {
    const n = nodeOf(doc, id);
    if (!n || n.kind === "frame") continue;
    const target = dropTarget(doc, n);
    if (target !== n.parent) ops.push({ op: "parent", id, to: target, from: n.parent });
  }
  return ops;
}

/** Removes the nodes; a frame takes its children with it (children first). */
export function removeOps(doc: BoardDoc, ids: Iterable<NodeId>): Op[] {
  const all = withChildren(doc, ids);
  const b = new OpBuilder(doc);
  // Paint order puts a frame just below its children, so reversed it removes children first.
  for (const id of all.slice().reverse()) b.push({ op: "remove", id });
  return b.ops;
}

/**
 * Copies of the nodes (frames with their children), offset by `offset` world px, added on top.
 * Returns the ops and the new ids of the copies of `ids` (not of carried children).
 */
export function duplicateOps(
  doc: BoardDoc,
  ids: Iterable<NodeId>,
  newId: () => NodeId,
  offset = 16,
): { ops: Op[]; ids: NodeId[] } {
  const wanted = new Set(ids);
  const all = withChildren(doc, wanted);
  const map = new Map<NodeId, NodeId>();
  for (const id of all) map.set(id, newId());
  const b = new OpBuilder(doc);
  for (const id of all) {
    const n = nodeOf(doc, id) as CanvasNode;
    const parent = n.parent && map.has(n.parent) ? (map.get(n.parent) as NodeId) : n.parent;
    b.push({
      op: "add",
      node: { ...n, id: map.get(id) as NodeId, x: n.x + offset, y: n.y + offset, parent },
    });
  }
  const top = all.filter((id) => wanted.has(id)).map((id) => map.get(id) as NodeId);
  return { ops: b.ops, ids: top };
}

/**
 * Moves each node one step forward (`dir` 1) or backward (-1) among its siblings (board-level
 * nodes, or the children of the same frame). A run of selected siblings moves together.
 */
export function stepOrderOps(doc: BoardDoc, ids: Iterable<NodeId>, dir: 1 | -1): Op[] {
  const wanted = new Set(ids);
  const b = new OpBuilder(doc);
  const sorted = doc.order.filter((id) => wanted.has(id));
  if (dir === 1) sorted.reverse();
  for (const id of sorted) {
    const n = nodeOf(b.doc, id) as CanvasNode;
    const siblings = b.doc.order.filter((s) => nodeOf(b.doc, s)?.parent === n.parent);
    const at = siblings.indexOf(id);
    const next = siblings[at + dir];
    if (next === undefined || wanted.has(next)) continue;
    const without = b.doc.order.filter((s) => s !== id);
    const j = without.indexOf(next);
    b.push({ op: "reorder", id, to: dir === 1 ? j + 1 : j });
  }
  return b.ops;
}
