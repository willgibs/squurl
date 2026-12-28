// What makes a save's picture a page (zoom.ts), which fills the stage and is drawn anew for every zoom:
// a PDF whose pages are counted, and an SVG, which is one and goes out to its own size.
import type { Item } from "@squurl/api/types";
import { isSvg, isUndrawn } from "./details.ts";
import type { Way } from "./useStage.ts";
import { MAX_ZOOM, type Size } from "./zoom.ts";

export const paperOf = (item: Item, way: Way): Size["paper"] => {
  if (!way.pages) return undefined;
  if (isSvg(item)) return isUndrawn(item) ? undefined : { most: MAX_ZOOM, pages: 1, least: 1 };
  return item.pageCount ? { most: MAX_ZOOM, pages: item.pageCount } : undefined;
};
