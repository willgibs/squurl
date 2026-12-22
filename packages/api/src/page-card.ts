// The card of a saved page, a link that carries a picture of its page: what every place that draws or
// lays one out agrees on. Apart from the rest of a board's layout (board-layout.ts), because the
// first frame of the app needs this and not that.

/** A link that carries a picture of its page; one without is 0 by 0. */
export function isPage(item: { kind: string; width: number; height: number }): boolean {
  return (item.kind === "url" || item.kind === "post") && item.width > 0 && item.height > 0;
}

/** The low and the tall limit of a saved page's picture on every card, height over width. */
export const PAGE_LOW = 0.36;
export const PAGE_TALL = 1.25;
/** The height of a page's foot on a board, for one whose card has an area of 1. */
export const PAGE_FOOT = 0.144;

/** How high the foot of a page's card is on a board, in the units of the card. */
export function pageFoot(card: { w: number; h: number }): number {
  return PAGE_FOOT * Math.sqrt(card.w * card.h);
}
