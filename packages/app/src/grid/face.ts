// What a card shows (lane KC1): its picture, or the save's own words on the card's ground. Kept
// apart from the component so the rule is tested without a DOM.
import type { ReactNode } from "react";

/** A card's words, built once per record by the host (records are replaced, never mutated). */
export interface GridWords {
  /** The card shows its words whatever picture it has (a note). */
  always: boolean;
  /**
   * The words for a card `w` by `h` px. `clear` is true on a card that can show a caption or
   * the missing mark, whose words keep its bottom free for them.
   */
  render(w: number, h: number, clear: boolean): ReactNode;
  /** A saved page's foot, `w` px wide, under its picture. */
  foot?: ((w: number) => ReactNode) | undefined;
}

export interface CardFace {
  /** The address the card's `<img>` asks for; undefined draws none. */
  src: string | undefined;
  /** The card is a words card: its ground is the placeholder fill, never the row's color. */
  words: boolean;
  /**
   * The words layer is drawn: on a words card, and under a picture asked for again after a
   * failure, which covers the words (grid.css) only once it has loaded.
   */
  layer: boolean;
}

/**
 * The face of a card. `picture` is the host's address for the record (never the held one: a card
 * whose host gives a picture is not a words card while a fast scroll holds images), `failed` the
 * address that failed to load, `mayLoad` whether an image may be asked for now.
 */
export function cardFace(
  words: GridWords | null,
  picture: string | undefined,
  failed: string | undefined,
  mayLoad: boolean,
): CardFace {
  const asWords = words !== null && (words.always || !picture || failed === picture);
  const retry = !asWords && picture !== undefined && failed !== undefined;
  return {
    // A card with no words (an image, a GIF) keeps asking as it did before: a failure only
    // stops the asking where words can stand in.
    src:
      !asWords && picture && mayLoad && (words === null || picture !== failed)
        ? picture
        : undefined,
    words: asWords,
    layer: asWords || (words !== null && retry),
  };
}
