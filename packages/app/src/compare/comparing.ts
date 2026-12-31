// What can be compared, and what a comparison is opened with. In the first chunk: the bar for what is
// chosen asks it.
import type { Item, ItemID } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";
import type { PictureRect } from "../grid/layout.ts";
import type { Way } from "../shell/useStage.ts";

export const LEAST = 2;
export const MOST = 4;

/** Something to look at: a picture, a video by its frame, a link or a post with a picture. */
export const comparable = (item: Item | null | undefined): item is Item =>
  item != null &&
  item.kind !== "note" &&
  item.kind !== "file" &&
  item.width > 0 &&
  item.height > 0 &&
  hasPicture(item);

export interface Opening {
  readonly items: readonly Item[];
  /** The open picture it was started from, and where the pictures are seen there: it goes back to that. */
  readonly from?:
    | {
        readonly id: ItemID;
        readonly way: Way;
        readonly at: ReadonlyMap<ItemID, PictureRect>;
      }
    | undefined;
}

/** What the window's keys and commands ask of a comparison that is open. */
export interface CompareHandle {
  /** A key while it is open: true when it was taken. */
  key(e: KeyboardEvent): boolean;
  /** Asked for again while its pictures are on their way back: they turn round. */
  again(): void;
}
