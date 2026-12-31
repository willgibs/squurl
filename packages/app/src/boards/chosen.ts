// What can be done with what is chosen on a board, for its bar and its menu.
import type { ItemID, NodeID } from "@squurl/api/types";
import {
  type BoardDoc,
  type BoardItem,
  type BoardNode,
  canCrop,
  hasPicture,
  type Kind,
  kindOf,
} from "@squurl/canvas";
import { canBeInSight } from "../inSight.ts";

export interface Chosen {
  count: number;
  /** What the one thing is, when it is one. */
  only: Kind | null;
  /** Items among them that are in the Trash. */
  trashed: number;
  /** One item that is still in the library, in the Trash or not. */
  opens: boolean;
  /** One picture. */
  crops: boolean;
  /** One picture that a thing can be lifted out of, or whose thing can be put back. */
  lifts: "lift" | "back" | null;
  /** One item with a picture, a page too: what it is here for can be said. */
  takes: boolean;
  /** Things that can be laid out in rows, columns or a grid. */
  tidies: boolean;
  /** Things that can be lined up: with each other, or one with the frame it is in. */
  aligns: boolean;
  /** Three or more, whose spaces can be made even. */
  spaces: boolean;
  /** Things a new frame can be put around. */
  frames: boolean;
  /** Nothing but texts. */
  words: boolean;
}

/** The chosen pictures and videos that can be kept in sight, each once. */
export function sightsOn(doc: BoardDoc, selection: ReadonlySet<NodeID>): ItemID[] {
  const found = new Set<ItemID>();
  for (const id of selection) {
    const n = doc.get(id);
    const item = n && doc.itemOf(n);
    if (item && canBeInSight(item)) found.add(item.id);
  }
  return [...found];
}

const isLoose = (n: BoardNode) => n.item !== undefined || n.color !== undefined;

/**
 * What Tidy Up lays out, by where it stands: on the board itself and in each frame, every group in
 * its own place. A chosen frame stands for what it holds; no `ids` is everything. A picture alone
 * in its place is in order already.
 */
export function tidyGroups(doc: BoardDoc, ids?: Iterable<NodeID>): NodeID[][] {
  const groups = new Map<NodeID | undefined, Set<NodeID>>();
  const add = (id: NodeID) => {
    const n = doc.get(id);
    if (!n || !isLoose(n)) return;
    groups.set(n.frameId, (groups.get(n.frameId) ?? new Set()).add(id));
  };
  for (const id of ids ?? doc.nodes.keys()) {
    add(id);
    for (const held of doc.heldBy(id)) add(held);
  }
  return [...groups.values()].filter((g) => g.size > 1).map((g) => [...g]);
}

export function chosenOn(
  doc: BoardDoc,
  selection: ReadonlySet<NodeID>,
  canLift: (item: BoardItem) => boolean = () => false,
): Chosen {
  let trashed = 0;
  let movable = 0;
  let framed = 0;
  let texts = 0;
  for (const id of selection) {
    const n = doc.get(id);
    if (!n) continue;
    if (doc.itemOf(n)?.trashedAt !== undefined) trashed++;
    // In a chosen frame it goes where the frame goes.
    if (!n.frameId || !selection.has(n.frameId)) movable++;
    if (!n.frame) framed++;
    if (n.text) texts++;
  }
  const [first] = selection;
  const only = selection.size === 1 && first ? doc.get(first) : undefined;
  const item = only && doc.itemOf(only);
  return {
    count: selection.size,
    only: only ? kindOf(only) : null,
    trashed,
    opens: item !== undefined,
    crops: canCrop(item),
    lifts: item && canLift(item) ? (only?.item?.lift ? "back" : "lift") : null,
    takes: hasPicture(item) && item.trashedAt === undefined,
    tidies: tidyGroups(doc, selection).length > 0,
    aligns: movable > 1,
    spaces: movable > 2,
    frames: framed > 0,
    words: texts > 0 && texts === selection.size,
  };
}
