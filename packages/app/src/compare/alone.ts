// One of those that are compared, opened alone: the app's stage steps through them and no others, and
// its picture flies from its place among them and back to it.
import type { Item, ItemID } from "@squurl/api/types";
import { tileOf } from "@squurl/data";
import type { PictureRect } from "../grid/layout.ts";
import { pictureOnTile } from "../grid/tile.ts";
import type { Way } from "../shell/useStage.ts";
import { cutOf, type Flying } from "./flight.ts";

/** Where a picture is seen, without the tile behind it. */
export function seenAt(flier: Flying, item: Item | undefined): PictureRect {
  const { at, seen } = flier.drawn;
  return cutOf({ at: tileOf(item?.color) ? pictureOnTile(at) : at, seen });
}

export function throughCompared(
  items: () => readonly Item[],
  fliers: ReadonlyMap<ItemID, Flying>,
  /** The stage has closed, on this one. */
  closed: (last: ItemID | null) => void,
): Way {
  let last: ItemID | null = null;
  const placeOf = (id: ItemID) => items().findIndex((i) => i.id === id);
  const record = (id: ItemID) => items()[placeOf(id)];
  return {
    pages: true,
    step: (id, dir) => (typeof dir === "number" ? (items()[placeOf(id) + dir]?.id ?? null) : null),
    place: (id) => ({ index: Math.max(0, placeOf(id)), count: items().length }),
    has: (id) => placeOf(id) >= 0,
    record,
    cards: () => ({
      sourceRect(id) {
        const flier = fliers.get(id);
        return flier ? seenAt(flier, record(id)) : null;
      },
      naturalSize: () => null,
      // They stand where they stand, whatever the stage steps to.
      reveal() {},
      pin: () => () => {},
      setHidden(id) {
        last = id ?? last;
        for (const [of, flier] of fliers) flier.show(of !== id);
      },
    }),
    closed: () => closed(last),
  };
}
