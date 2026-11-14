/**
 * The board document: plain, serialisable data. Positions are absolute world coordinates (CSS px
 * at 100% zoom). A frame owns the nodes whose `parent` is its id; it does not move them by
 * itself, so every change stays one explicit operation (see ops.ts).
 */

export type NodeId = string;

interface NodeBase {
  id: NodeId;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Always 0 in stage 1; kept so documents do not change shape when rotation lands. */
  rotation: number;
  /** The frame that owns this node, or null on the board itself. Frames are never owned. */
  parent: NodeId | null;
}

/** A saved item placed on the board, by item id, with the item's natural pixel size. */
export interface ImageNode extends NodeBase {
  kind: "image";
  itemId: string;
  naturalWidth: number;
  naturalHeight: number;
}

/** Text in one of two styles from the type scale. */
export interface TextNode extends NodeBase {
  kind: "text";
  text: string;
  style: TextStyle;
}

/** A titled region that owns the nodes inside it. */
export interface FrameNode extends NodeBase {
  kind: "frame";
  title: string;
}

export type TextStyle = "title" | "body";
export type CanvasNode = ImageNode | TextNode | FrameNode;
export type NodeKind = CanvasNode["kind"];

export interface BoardDoc {
  /** Shape version of this document. */
  version: 1;
  nodes: Record<NodeId, CanvasNode>;
  /** Paint order, back to front, of every node id. A frame paints its children right above it. */
  order: NodeId[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Smallest width or height a node can be resized to, in world px. */
export const MIN_SIZE = 8;

export function emptyDoc(): BoardDoc {
  return { version: 1, nodes: {}, order: [] };
}

export function boxOf(n: Box): Box {
  return { x: n.x, y: n.y, w: n.w, h: n.h };
}

/** Children of a frame in paint order. */
export function childrenOf(doc: BoardDoc, frameId: NodeId): NodeId[] {
  return doc.order.filter((id) => doc.nodes[id]?.parent === frameId);
}

/**
 * Effective paint order, back to front: board-level nodes in `order`, each frame immediately
 * followed by its own children in `order`.
 */
export function paintOrder(doc: BoardDoc): NodeId[] {
  const kids = new Map<NodeId, NodeId[]>();
  const top: NodeId[] = [];
  for (const id of doc.order) {
    const n = doc.nodes[id];
    if (!n) continue;
    if (n.parent === null) top.push(id);
    else {
      const list = kids.get(n.parent);
      if (list) list.push(id);
      else kids.set(n.parent, [id]);
    }
  }
  const out: NodeId[] = [];
  for (const id of top) {
    out.push(id);
    const list = kids.get(id);
    if (list) out.push(...list);
  }
  return out;
}

/** Problems with a document's invariants; an empty list means it is well formed. */
export function checkDoc(doc: BoardDoc): string[] {
  const issues: string[] = [];
  const ids = Object.keys(doc.nodes);
  if (doc.version !== 1) issues.push("unknown version");
  if (new Set(doc.order).size !== doc.order.length) issues.push("order has duplicates");
  if (doc.order.length !== ids.length) issues.push("order and nodes differ in size");
  for (const id of doc.order) if (!doc.nodes[id]) issues.push(`order names missing node ${id}`);
  for (const id of ids) {
    const n = doc.nodes[id] as CanvasNode;
    if (n.id !== id) issues.push(`node ${id} has id ${n.id}`);
    if (!isFiniteBox(n)) issues.push(`node ${id} has a bad box`);
    if (n.rotation !== 0) issues.push(`node ${id} is rotated`);
    if (n.parent !== null) {
      const p = doc.nodes[n.parent];
      if (p?.kind !== "frame") issues.push(`node ${id} has a parent that is not a frame`);
      if (n.kind === "frame") issues.push(`frame ${id} is nested`);
    }
  }
  return issues;
}

export function isFiniteBox(b: Box): boolean {
  return (
    Number.isFinite(b.x) &&
    Number.isFinite(b.y) &&
    Number.isFinite(b.w) &&
    Number.isFinite(b.h) &&
    b.w >= MIN_SIZE &&
    b.h >= MIN_SIZE
  );
}

/** A short accessible name for a node. */
export function nodeLabel(n: CanvasNode, itemTitle?: string): string {
  if (n.kind === "frame") return n.title.trim() || "Untitled frame";
  if (n.kind === "text") return n.text.trim().slice(0, 80) || "Empty text";
  return itemTitle ?? "Image";
}
