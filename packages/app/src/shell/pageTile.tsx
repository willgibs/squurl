// A saved page as the parts draw it: a tile of any height, on a shelf, in Sort and in Rediscover. The grid's
// cards have theirs in cardWords.tsx.
import { isPage } from "@squurl/api/page-card";
import type { Item } from "@squurl/api/types";
import type { CSSProperties } from "react";
import { PAGE_RULE, PageFoot, tallness } from "./cardWords.tsx";

/** From this height words are set as on a card at Medium. */
export const WORDS_MEDIUM = 200;

/** Lower than this a foot would leave no room for the picture, which then stands alone. */
const FOOT_FROM = 130;

/** The foot of a page's card that is `h` high, 0 where its picture stands alone. */
export const pageFootAt = (h: number): number =>
  h < FOOT_FROM ? 0 : PAGE_RULE[h < WORDS_MEDIUM ? "small" : "medium"].foot;

/** How wide a page's card of this height is, its picture as whole as any card shows it. */
export const pageWidthAt = (h: number, width: number, height: number): number =>
  Math.round((h - pageFootAt(h)) / tallness(width, height));

/** What a tile that shows a page needs besides its picture: its attributes, and its foot. */
export function pageTile(item: Item | undefined, h: number) {
  if (!item || !isPage(item)) return { at: {}, style: {}, foot: null, page: false };
  const foot = pageFootAt(h);
  return {
    page: true,
    at: { "data-page": "" },
    style: { "--sq-card-foot-height": `${foot}px` } as CSSProperties,
    foot: foot > 0 ? <PageFoot item={item} size={h < WORDS_MEDIUM ? "small" : "medium"} /> : null,
  };
}
