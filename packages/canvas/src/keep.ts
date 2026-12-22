/** Places on a board for things on their way to it: files that are being saved. */

import { newItem } from "@squurl/api/board-layout";
import { boxesAround, type Carried, type Landing } from "./carry.ts";
import { center, union } from "./geometry.ts";
import type { BoardItem, Box, ItemID, NodeID, Point } from "./model.ts";
import type { BoardOp } from "./ops.ts";

export interface Kept {
  /**
   * Puts each saved item in its place and chooses them; null for one that could not be saved.
   * Answers with what is on the board now: nothing, when the board has been closed since.
   */
  fill(items: readonly (BoardItem | null)[]): NodeID[];
  /** Nothing comes: the places go. Without effect once they are filled. */
  leave(): void;
}

/** How far a picture's shape may be from its place's (as a share) and still go in as it is. */
const NEAR = 0.02;

export class Places {
  readonly ids: readonly NodeID[];
  readonly #boxes: readonly Box[];

  readonly #newID: () => NodeID;

  constructor(
    things: readonly Carried[],
    newID: () => NodeID,
    landing: Landing | null,
    middle: Point,
  ) {
    this.#newID = newID;
    this.ids = things.map(() => newID());
    this.#boxes =
      landing?.boxes.length === things.length ? landing.boxes : boxesAround(things, middle);
  }

  /** As they are drawn. An item without an id is a place, which nothing can send. */
  shown(): BoardOp[] {
    return this.#boxes.map((box, i) => ({
      op: "add",
      node: { id: this.ids[i] as NodeID, ...box, item: {} as { itemId: ItemID } },
    }));
  }

  /**
   * Where the items go that came. Each takes its own place while all of them have the shape that was
   * expected; otherwise they are laid out anew where the places were, never cut or stretched.
   */
  filled(items: readonly (BoardItem | null)[]): { id: NodeID; box: Box; item: BoardItem }[] {
    const came = items.flatMap((item, i) => (item ? [{ item, i }] : []));
    const fits =
      items.length === this.#boxes.length &&
      came.every(({ item, i }) => {
        const box = this.#boxes[i] as Box;
        const { ratio } = newItem(item.width, item.height);
        return Math.abs(Math.log(ratio / (box.w / box.h))) < NEAR;
      });
    const around = center(union(this.#boxes) ?? { x: 0, y: 0, w: 0, h: 0 });
    const anew = fits
      ? []
      : boxesAround(
          came.map((c) => c.item),
          around,
        );
    return came.flatMap(({ item, i }, n) => {
      const box = fits ? this.#boxes[i] : anew[n];
      // More may have come than was seen on its way.
      return box ? [{ id: this.ids[fits ? i : n] ?? this.#newID(), box, item }] : [];
    });
  }
}
