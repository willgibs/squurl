/**
 * Seeded generators for documents and ops, for property tests and the performance story. No
 * dependency: a small PRNG (mulberry32) keeps every case reproducible from its seed.
 */

import { type BoardDoc, type CanvasNode, type NodeId, nodeOf } from "../model.ts";
import type { Op } from "../ops.ts";

export type Rng = () => number;

export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function int(r: Rng, min: number, max: number): number {
  return min + Math.floor(r() * (max - min + 1));
}

export function pick<T>(r: Rng, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)] as T;
}

/** A coordinate that is sometimes fractional, sometimes negative, never NaN. */
function coord(r: Rng): number {
  const v = int(r, -2000, 2000);
  return r() < 0.3 ? v + Math.round(r() * 1000) / 1000 : v;
}

function size(r: Rng): number {
  return int(r, 8, 600) + (r() < 0.3 ? 0.5 : 0);
}

let counter = 0;
export function freshId(r: Rng): NodeId {
  counter += 1;
  return `n${Math.floor(r() * 1e9).toString(36)}${counter}`;
}

export function randomNode(r: Rng, kind?: CanvasNode["kind"], parent: NodeId | null = null) {
  const k = kind ?? pick(r, ["image", "image", "text", "frame"] as const);
  const base = {
    id: freshId(r),
    x: coord(r),
    y: coord(r),
    w: size(r),
    h: size(r),
    rotation: 0,
    parent: k === "frame" ? null : parent,
  };
  if (k === "image") {
    return {
      ...base,
      kind: "image",
      itemId: `item-${int(r, 1, 9999)}`,
      naturalWidth: int(r, 1, 4000),
      naturalHeight: int(r, 1, 4000),
    } satisfies CanvasNode;
  }
  if (k === "text") {
    return {
      ...base,
      kind: "text",
      text: pick(r, ["", "Note", "Modules, not motifs", "émoji 🐿️ text", "a\nb"]),
      style: pick(r, ["title", "body"] as const),
    } satisfies CanvasNode;
  }
  return {
    ...base,
    kind: "frame",
    title: pick(r, ["", "Frame", "Spring identity · v1"]),
  } satisfies CanvasNode;
}

export function randomDoc(r: Rng, count = int(r, 0, 14)): BoardDoc {
  const nodes: Record<NodeId, CanvasNode> = {};
  const order: NodeId[] = [];
  const frames: NodeId[] = [];
  for (let i = 0; i < count; i++) {
    const parent = frames.length > 0 && r() < 0.4 ? pick(r, frames) : null;
    const n = randomNode(r, undefined, parent);
    nodes[n.id] = n;
    order.splice(int(r, 0, order.length), 0, n.id);
    if (n.kind === "frame") frames.push(n.id);
  }
  return { version: 1, nodes, order };
}

/**
 * An op for `doc`: usually valid, sometimes deliberately not (a missing id, a wrong `from`, a
 * frame that still has children), so callers can check refusals too.
 */
export function randomOp(r: Rng, doc: BoardDoc): Op {
  const ids = doc.order;
  const frames = ids.filter((id) => nodeOf(doc, id)?.kind === "frame");
  const any = (): NodeId => (ids.length > 0 && r() < 0.95 ? pick(r, ids) : "missing");
  const node = (id: NodeId) => nodeOf(doc, id);
  switch (int(r, 0, 6)) {
    case 0: {
      const parent = frames.length > 0 && r() < 0.4 ? pick(r, frames) : null;
      const op: Op = { op: "add", node: randomNode(r, undefined, parent) };
      if (r() < 0.6) op.index = int(r, 0, ids.length + (r() < 0.05 ? 1 : 0));
      return op;
    }
    case 1: {
      const id = any();
      return r() < 0.3 ? { op: "remove", id, index: ids.indexOf(id) } : { op: "remove", id };
    }
    case 2: {
      const id = any();
      const n = node(id);
      const op: Op = { op: "move", id, to: { x: coord(r), y: coord(r) } };
      if (n && r() < 0.3) op.from = r() < 0.9 ? { x: n.x, y: n.y } : { x: n.x + 1, y: n.y };
      return op;
    }
    case 3: {
      const id = any();
      return { op: "resize", id, to: { x: coord(r), y: coord(r), w: size(r), h: size(r) } };
    }
    case 4: {
      const id = any();
      return { op: "reorder", id, to: int(r, 0, Math.max(0, ids.length - 1)) };
    }
    case 5: {
      const id = any();
      const n = node(id);
      const op: Op = { op: "edit", id, to: pick(r, ["", "x", "Changed title", "🐿️"]) };
      if (n?.kind === "text" && r() < 0.3) op.from = n.text;
      return op;
    }
    default: {
      const id = any();
      const to = frames.length > 0 && r() < 0.7 ? pick(r, frames) : null;
      return { op: "parent", id, to };
    }
  }
}
