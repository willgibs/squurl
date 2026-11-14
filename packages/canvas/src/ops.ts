/**
 * Operations: every change to a board is one of these, applied through `applyOps`. They are
 * plain JSON so the Core API can carry them later (a `canvas.applyOps` command would take
 * `{ board, ops }` and return the applied ops) and agents can edit boards the same way.
 *
 * Each op may name the value it expects to replace (`from`; for remove, `node` and `index`).
 * When given, a mismatch is a conflict and nothing is applied; when left out, it is filled in.
 * The applied (resolved) op always carries it, so its inverse is exact: applying an op and then
 * its inverse restores the document value for value.
 *
 * Ops are atomic and never cascade: moving a frame does not move its children and removing a
 * frame that still owns nodes is refused. Helpers in edit.ts build the full lists.
 */

import {
  type BoardDoc,
  type Box,
  type CanvasNode,
  isCoord,
  isFiniteBox,
  MAX_COORD,
  MAX_ID,
  MAX_NODES,
  MAX_TEXT,
  MIN_SIZE,
  type NodeId,
  nodeOf,
  type TextStyle,
} from "./model.ts";

export interface Point {
  x: number;
  y: number;
}

export type Op =
  | { op: "add"; node: CanvasNode; index?: number }
  | { op: "remove"; id: NodeId; node?: CanvasNode; index?: number }
  | { op: "move"; id: NodeId; to: Point; from?: Point }
  | { op: "resize"; id: NodeId; to: Box; from?: Box }
  | { op: "reorder"; id: NodeId; to: number; from?: number }
  | { op: "edit"; id: NodeId; to: string; from?: string }
  | { op: "parent"; id: NodeId; to: NodeId | null; from?: NodeId | null };

export type OpName = Op["op"];

export type OpErrorCode = "invalid" | "not_found" | "exists" | "conflict" | "has_children";

export class OpError extends Error {
  readonly code: OpErrorCode;
  /** Index of the failing op within a batch, when known. */
  index: number | undefined;
  constructor(code: OpErrorCode, message: string) {
    super(message);
    this.name = "OpError";
    this.code = code;
    this.index = undefined;
  }
}

export interface Applied {
  doc: BoardDoc;
  /** The ops as applied, with every `from` filled in. */
  applied: Op[];
  /** Undoes `applied`: already in the order to apply. */
  inverse: Op[];
}

/** Applies a batch atomically: either every op applies, or the document is returned unchanged. */
export function applyOps(doc: BoardDoc, ops: readonly Op[]): Applied {
  let cur = doc;
  const applied: Op[] = [];
  const inverse: Op[] = [];
  ops.forEach((raw, i) => {
    try {
      const r = applyOp(cur, raw);
      cur = r.doc;
      applied.push(r.applied);
      inverse.unshift(r.inverse);
    } catch (e) {
      if (e instanceof OpError) e.index = i;
      throw e;
    }
  });
  return { doc: cur, applied, inverse };
}

/**
 * Applies one op. Throws OpError and leaves `doc` untouched if the op does not fit. The op is
 * checked with `parseOp` first, so nothing below trusts a shape it did not check.
 */
export function applyOp(doc: BoardDoc, raw: Op): { doc: BoardDoc; applied: Op; inverse: Op } {
  const op = parseOp(raw);
  switch (op.op) {
    case "add": {
      const node = op.node;
      if (nodeOf(doc, node.id)) throw new OpError("exists", `node ${node.id} already exists`);
      if (doc.order.length >= MAX_NODES) invalid(`a board holds at most ${MAX_NODES} nodes`);
      checkParent(doc, node, node.parent);
      const index = op.index ?? doc.order.length;
      checkIndex(index, doc.order.length);
      const order = doc.order.slice();
      order.splice(index, 0, node.id);
      return {
        doc: { ...doc, nodes: { ...doc.nodes, [node.id]: node }, order },
        applied: { op: "add", node, index },
        inverse: { op: "remove", id: node.id, node, index },
      };
    }
    case "remove": {
      const node = get(doc, op.id);
      const index = doc.order.indexOf(op.id);
      if (op.index !== undefined && op.index !== index) conflict(op.id, "index");
      if (op.node !== undefined && !sameNode(op.node, node)) conflict(op.id, "node");
      if (node.kind === "frame" && doc.order.some((id) => nodeOf(doc, id)?.parent === node.id)) {
        throw new OpError("has_children", `frame ${node.id} still owns nodes`);
      }
      const nodes = { ...doc.nodes };
      delete nodes[op.id];
      const order = doc.order.slice();
      order.splice(index, 1);
      return {
        doc: { ...doc, nodes, order },
        applied: { op: "remove", id: op.id, node, index },
        inverse: { op: "add", node, index },
      };
    }
    case "move": {
      const node = get(doc, op.id);
      const from = { x: node.x, y: node.y };
      if (op.from && (op.from.x !== from.x || op.from.y !== from.y)) conflict(op.id, "position");
      const to = op.to;
      return {
        doc: put(doc, { ...node, x: to.x, y: to.y }),
        applied: { op: "move", id: op.id, to, from },
        inverse: { op: "move", id: op.id, to: from, from: to },
      };
    }
    case "resize": {
      const node = get(doc, op.id);
      const from = { x: node.x, y: node.y, w: node.w, h: node.h };
      if (op.from && !sameBox(op.from, from)) conflict(op.id, "box");
      const to = op.to;
      return {
        doc: put(doc, { ...node, ...to }),
        applied: { op: "resize", id: op.id, to, from },
        inverse: { op: "resize", id: op.id, to: from, from: to },
      };
    }
    case "reorder": {
      get(doc, op.id);
      const from = doc.order.indexOf(op.id);
      if (op.from !== undefined && op.from !== from) conflict(op.id, "index");
      checkIndex(op.to, doc.order.length - 1);
      const order = doc.order.slice();
      order.splice(from, 1);
      order.splice(op.to, 0, op.id);
      return {
        doc: { ...doc, order },
        applied: { op: "reorder", id: op.id, to: op.to, from },
        inverse: { op: "reorder", id: op.id, to: from, from: op.to },
      };
    }
    case "edit": {
      const node = get(doc, op.id);
      let from: string;
      let next: CanvasNode;
      if (node.kind === "text") {
        from = node.text;
        next = { ...node, text: op.to };
      } else if (node.kind === "frame") {
        from = node.title;
        next = { ...node, title: op.to };
      } else throw new OpError("invalid", `node ${op.id} has no text`);
      if (op.from !== undefined && op.from !== from) conflict(op.id, "text");
      return {
        doc: put(doc, next),
        applied: { op: "edit", id: op.id, to: op.to, from },
        inverse: { op: "edit", id: op.id, to: from, from: op.to },
      };
    }
    case "parent": {
      const node = get(doc, op.id);
      const from = node.parent;
      if (op.from !== undefined && op.from !== from) conflict(op.id, "parent");
      checkParent(doc, node, op.to);
      return {
        doc: put(doc, { ...node, parent: op.to }),
        applied: { op: "parent", id: op.id, to: op.to, from },
        inverse: { op: "parent", id: op.id, to: from, from: op.to },
      };
    }
    default:
      throw new OpError("invalid", `unknown op ${(op as { op?: unknown }).op}`);
  }
}

/**
 * Checks untrusted JSON (from an agent or the Core API) and returns a typed op. Unknown keys are
 * dropped (as the Core API does); nothing is coerced. Throws OpError("invalid").
 */
export function parseOp(value: unknown): Op {
  if (!isObject(value)) invalid("an op must be an object");
  const id = () => nodeId(value.id);
  switch (value.op) {
    case "add": {
      const out: Op = { op: "add", node: normalizeNode(value.node) };
      if (value.index !== undefined) out.index = int(value.index);
      return out;
    }
    case "remove": {
      const out: Op = { op: "remove", id: id() };
      if (value.node !== undefined) out.node = normalizeNode(value.node);
      if (value.index !== undefined) out.index = int(value.index);
      return out;
    }
    case "move": {
      const out: Op = { op: "move", id: id(), to: point(value.to) };
      if (value.from !== undefined) out.from = point(value.from);
      return out;
    }
    case "resize": {
      const out: Op = { op: "resize", id: id(), to: box(value.to) };
      if (value.from !== undefined) out.from = box(value.from);
      return out;
    }
    case "reorder": {
      const out: Op = { op: "reorder", id: id(), to: int(value.to) };
      if (value.from !== undefined) out.from = int(value.from);
      return out;
    }
    case "edit": {
      const out: Op = { op: "edit", id: id(), to: str(value.to) };
      if (value.from !== undefined) out.from = str(value.from);
      return out;
    }
    case "parent": {
      const out: Op = { op: "parent", id: id(), to: parentRef(value.to) };
      if (value.from !== undefined) out.from = parentRef(value.from);
      return out;
    }
    default:
      return invalid(`unknown op ${String(value.op)}`);
  }
}

/**
 * A fresh node with only the known fields, in a fixed key order. Throws OpError("invalid").
 */
export function normalizeNode(value: unknown): CanvasNode {
  if (!isObject(value)) invalid("a node must be an object");
  const base = {
    id: nodeId(value.id),
    x: coord(value.x),
    y: coord(value.y),
    w: coord(value.w),
    h: coord(value.h),
    rotation: value.rotation === undefined ? 0 : num(value.rotation),
    parent: parentRef(value.parent ?? null),
  };
  if (!isFiniteBox(base)) invalid(`node ${base.id} must be at least ${MIN_SIZE} px each way`);
  if (base.rotation !== 0) invalid("rotation is not supported yet");
  switch (value.kind) {
    case "image": {
      const naturalWidth = num(value.naturalWidth);
      const naturalHeight = num(value.naturalHeight);
      if (!(naturalWidth > 0 && naturalHeight > 0)) invalid("natural size must be positive");
      if (naturalWidth > MAX_COORD || naturalHeight > MAX_COORD) invalid("natural size too large");
      return {
        ...base,
        kind: "image",
        itemId: nodeId(value.itemId),
        naturalWidth,
        naturalHeight,
      };
    }
    case "text": {
      const style = value.style ?? "body";
      if (style !== "title" && style !== "body") invalid("text style is title or body");
      return { ...base, kind: "text", text: str(value.text), style: style as TextStyle };
    }
    case "frame":
      return { ...base, kind: "frame", title: str(value.title) };
    default:
      return invalid(`unknown node kind ${String(value.kind)}`);
  }
}

/**
 * Problems with a document's invariants; an empty list means it is well formed. Every node is
 * checked as strictly as an added one, and every id in `order` names exactly one node.
 */
export function checkDoc(doc: BoardDoc): string[] {
  const issues: string[] = [];
  if (!isObject(doc) || !isObject(doc.nodes) || !Array.isArray(doc.order)) return ["not a board"];
  const ids = Object.keys(doc.nodes);
  if (doc.version !== 1) issues.push("unknown version");
  if (ids.length > MAX_NODES) issues.push(`more than ${MAX_NODES} nodes`);
  if (new Set(doc.order).size !== doc.order.length) issues.push("order has duplicates");
  if (doc.order.length !== ids.length) issues.push("order and nodes differ in size");
  for (const id of doc.order) if (!nodeOf(doc, id)) issues.push(`order names missing node ${id}`);
  for (const id of ids) {
    const n = nodeOf(doc, id) as CanvasNode;
    try {
      normalizeNode(n);
    } catch (e) {
      issues.push(`node ${id}: ${(e as Error).message}`);
      continue;
    }
    if (n.id !== id) issues.push(`node ${id} has id ${n.id}`);
    if (n.parent !== null) {
      const p = nodeOf(doc, n.parent);
      if (p?.kind !== "frame") issues.push(`node ${id} has a parent that is not a frame`);
      if (n.kind === "frame") issues.push(`frame ${id} is nested`);
    }
  }
  return issues;
}

/** The id of the node an op touches. */
export function opTarget(op: Op): NodeId {
  return op.op === "add" ? op.node.id : op.id;
}

// --- helpers ---

function get(doc: BoardDoc, id: NodeId): CanvasNode {
  const n = nodeOf(doc, id);
  if (!n) throw new OpError("not_found", `no node ${id}`);
  return n;
}

function put(doc: BoardDoc, node: CanvasNode): BoardDoc {
  return { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
}

function checkParent(doc: BoardDoc, node: CanvasNode, parent: NodeId | null): void {
  if (parent === null) return;
  if (node.kind === "frame") invalid("frames cannot be nested");
  const p = nodeOf(doc, parent);
  if (!p) throw new OpError("not_found", `no frame ${parent}`);
  if (p.kind !== "frame") invalid(`${parent} is not a frame`);
}

function checkIndex(index: number, max: number): void {
  if (!Number.isInteger(index) || index < 0 || index > max) invalid(`index ${index} out of range`);
}

function conflict(id: NodeId, what: string): never {
  throw new OpError("conflict", `node ${id} ${what} changed`);
}

function invalid(message: string): never {
  throw new OpError("invalid", message);
}

function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function sameNode(a: CanvasNode, b: CanvasNode): boolean {
  return JSON.stringify(normalizeNode(a)) === JSON.stringify(normalizeNode(b));
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) invalid("expected a finite number");
  return v;
}

function int(v: unknown): number {
  const n = num(v);
  if (!Number.isInteger(n)) invalid("expected an integer");
  return n;
}

function str(v: unknown): string {
  if (typeof v !== "string") invalid("expected a string");
  if (v.length > MAX_TEXT) invalid(`text is longer than ${MAX_TEXT} characters`);
  return v;
}

function nodeId(v: unknown): NodeId {
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_ID) invalid("expected an id");
  return v;
}

function parentRef(v: unknown): NodeId | null {
  return v === null ? null : nodeId(v);
}

function coord(v: unknown): number {
  if (!isCoord(v)) invalid(`expected a coordinate within ±${MAX_COORD}`);
  return v;
}

function point(v: unknown): Point {
  if (!isObject(v)) invalid("expected a point");
  return { x: coord(v.x), y: coord(v.y) };
}

function box(v: unknown): Box {
  if (!isObject(v)) invalid("expected a box");
  const b = { x: coord(v.x), y: coord(v.y), w: coord(v.w), h: coord(v.h) };
  if (!isFiniteBox(b)) invalid(`a box must be at least ${MIN_SIZE} px each way`);
  return b;
}
