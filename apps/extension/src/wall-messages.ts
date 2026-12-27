// What the panel and the frame with the wall say to each other. Both are pages of this extension;
// the frame is one without the browser's cookies, and has no part in saving.
import type { PagePictures } from "./page-pictures.ts";

/** How the pictures that were last sent are doing: a letter of `MARK` for each. */
export interface Going {
  marks: string;
  saving: boolean;
  /** What to say of them once it is over. */
  says: string;
  /** Why each of those that failed did, in their order. */
  why: string[];
}

export type ToWall =
  /** `keys`: the person came with the keyboard, so where the focus is shows from the start. */
  | { show: PagePictures; scrolled: boolean; keys: boolean }
  /** The browser did not let the extension look at the page. */
  | { refused: true }
  | { going: Going };

export type FromWall =
  | { ready: true }
  /** The height the wall wants. */
  | { height: number }
  /** The pictures to save, by their place in the list. */
  | { save: number[] }
  | { stop: true }
  | { scroll: true }
  | { back: true };
