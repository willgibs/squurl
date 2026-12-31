/**
 * The board as the contract says it (packages/api, "Boards"): things with a box, an order and one
 * of five kinds. A `BoardDoc` is a snapshot that is never changed; ops.ts makes the next one.
 */

import { BOARD_TEXT_MAX, BOARD_WORDS_MAX } from "@squurl/api/limits";
import { isPage } from "@squurl/api/page-card";
import type { BoardItem, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import { colorName } from "./colors.ts";

export type { BoardItem, BoardNode, ItemID, NodeID };

export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}

/** `unknown` is a kind made after this version: it keeps its place, and is moved and removed. */
export type Kind = "item" | "text" | "color" | "arrow" | "frame" | "unknown";

export function kindOf(n: BoardNode): Kind {
  if (n.item) return "item";
  if (n.text) return "text";
  if (n.color) return "color";
  if (n.arrow) return "arrow";
  if (n.frame) return "frame";
  return "unknown";
}

export function boxOf(b: Box): Box {
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

/** Paint order among what shares a frame: `z`, then the id. */
export function beside(a: BoardNode, b: BoardNode): number {
  return a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

interface Order {
  paint: readonly NodeID[];
  held: ReadonlyMap<NodeID, readonly NodeID[]>;
}

export class BoardDoc {
  readonly nodes: ReadonlyMap<NodeID, BoardNode>;
  readonly items: ReadonlyMap<ItemID, BoardItem>;
  #order: Order | undefined;

  constructor(
    nodes: ReadonlyMap<NodeID, BoardNode> = new Map(),
    items: ReadonlyMap<ItemID, BoardItem> = new Map(),
    /** A snapshot with the same things in the same order, whose sorting still holds. */
    sameOrder?: BoardDoc,
  ) {
    this.nodes = nodes;
    this.items = items;
    if (sameOrder) this.#order = sameOrder.#order;
  }

  static of(nodes: Iterable<BoardNode>, items: Iterable<BoardItem> = []): BoardDoc {
    return new BoardDoc(
      new Map([...nodes].map((n) => [n.id, n])),
      new Map([...items].map((i) => [i.id, i])),
    );
  }

  get(id: NodeID): BoardNode | undefined {
    return this.nodes.get(id);
  }

  /** What a place shows, when the item still exists. */
  itemOf(n: BoardNode): BoardItem | undefined {
    return n.item?.itemId ? this.items.get(n.item.itemId) : undefined;
  }

  /** Everything, back to front, each frame right before what it holds. */
  get paint(): readonly NodeID[] {
    return this.#sorted().paint;
  }

  /** What a frame holds, back to front. */
  heldBy(frame: NodeID): readonly NodeID[] {
    return this.#sorted().held.get(frame) ?? [];
  }

  #sorted(): Order {
    if (this.#order) return this.#order;
    const top: BoardNode[] = [];
    const inside = new Map<NodeID, BoardNode[]>();
    for (const n of this.nodes.values()) {
      // A frame that is not there (a change still on its way) holds nothing: its things show.
      if (n.frameId === undefined || !this.nodes.has(n.frameId)) top.push(n);
      else {
        const list = inside.get(n.frameId);
        if (list) list.push(n);
        else inside.set(n.frameId, [n]);
      }
    }
    const paint: NodeID[] = [];
    const held = new Map<NodeID, readonly NodeID[]>();
    for (const n of top.sort(beside)) {
      paint.push(n.id);
      const ids = inside
        .get(n.id)
        ?.sort(beside)
        .map((c) => c.id);
      if (!ids) continue;
      held.set(n.id, ids);
      for (const id of ids) paint.push(id);
    }
    this.#order = { paint, held };
    return this.#order;
  }
}

/** An item with a picture keeps its shape; one shown as a card of words can take any. */
export function hasPicture(item: BoardItem | undefined): item is BoardItem {
  return item !== undefined && item.kind !== "note" && item.width > 0 && item.height > 0;
}

/** A picture can be cropped. A page cannot: its card shows the top of its picture. */
export function canCrop(item: BoardItem | undefined): item is BoardItem {
  return hasPicture(item) && !isPage(item);
}

/** It moves while a board is presented, where the host lets it. */
export const canPlay = (item: BoardItem | undefined): boolean =>
  item?.kind === "video" || item?.kind === "gif";

/** Whether a thing on a board can move. What is lifted out of its picture stands still. */
export const playsOn = (doc: BoardDoc, n: BoardNode): boolean =>
  !n.item?.lift && canPlay(doc.itemOf(n));

/** The order the keyboard walks: down the board and across, what a frame holds right after it. */
export function readingOrder(doc: BoardDoc): NodeID[] {
  const byPlace = (a: BoardNode, b: BoardNode) =>
    Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x || beside(a, b);
  const at = (id: NodeID) => doc.nodes.get(id) as BoardNode;
  const inFrame = new Set<NodeID>();
  for (const id of doc.paint) for (const held of doc.heldBy(id)) inFrame.add(held);
  const out: NodeID[] = [];
  const top = doc.paint.filter((id) => !inFrame.has(id)).map(at);
  for (const n of top.sort(byPlace)) {
    out.push(n.id);
    for (const held of doc.heldBy(n.id).map(at).sort(byPlace)) out.push(held.id);
  }
  return out;
}

const KIND_WORDS: Record<Kind, string> = {
  item: "item",
  text: "text",
  color: "color",
  arrow: "arrow",
  frame: "frame",
  unknown: "item",
};

/** What a screen reader calls the kind of a thing. */
export function kindWord(n: BoardNode): string {
  return KIND_WORDS[kindOf(n)];
}

/** What a screen reader calls a thing. `itemName` is the item's own name, from the host. */
export function nameOf(n: BoardNode, itemName?: string): string {
  switch (kindOf(n)) {
    case "item":
      return n.item?.itemId ? itemName || "Untitled" : "Empty place, its item was deleted";
    case "text":
      return n.text?.text.trim().slice(0, 120) || "Text";
    case "color":
      return colorName(n.color?.color ?? "");
    case "arrow":
      return "Arrow";
    case "frame":
      return n.frame?.title.trim() || "Untitled frame";
    default:
      return "Made with a newer version of Squurl";
  }
}

/**
 * How many characters a text on this board may have: what one holds, or what is left of what all
 * hold together. `except` is the text they are for. Below 0 on a board with more words than fit.
 */
export function wordsRoom(doc: BoardDoc, except?: NodeID): number {
  const count = (long: (words: string) => number) => {
    let all = 0;
    for (const n of doc.nodes.values()) if (n.text && n.id !== except) all += long(n.text.text);
    return Math.min(BOARD_TEXT_MAX, BOARD_WORDS_MAX - all);
  };
  // A string is at least as long as its characters are many, and knows it without being read.
  const least = count((words) => words.length);
  return least === BOARD_TEXT_MAX ? least : count((words) => [...words].length);
}
