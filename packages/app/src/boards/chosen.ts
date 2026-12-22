// What can be done with what is chosen on a board, for its bar and its menu.
import type { NodeID } from "@squurl/api/types";
import { type BoardDoc, hasPicture } from "@squurl/canvas";

export interface Chosen {
  count: number;
  /** Items among them that are in the Trash. */
  trashed: number;
  /** One item that is still in the library, in the Trash or not. */
  opens: boolean;
  /** One picture. */
  crops: boolean;
}

export function chosenOn(doc: BoardDoc, selection: ReadonlySet<NodeID>): Chosen {
  let trashed = 0;
  for (const id of selection) {
    const n = doc.get(id);
    if (n && doc.itemOf(n)?.trashedAt !== undefined) trashed++;
  }
  const [first] = selection;
  const only = selection.size === 1 && first ? doc.get(first) : undefined;
  const item = only && doc.itemOf(only);
  return {
    count: selection.size,
    trashed,
    opens: item !== undefined,
    crops: hasPicture(item),
  };
}
