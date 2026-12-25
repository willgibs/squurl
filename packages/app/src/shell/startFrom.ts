// What the start's going needs to know: its pictures, whether what comes in its place has been drawn, and
// where that comes from. useStart.tsx says when it goes; this comes with the start (startPart.ts).
import type { Item, ItemID, ItemSort } from "@squurl/api/types";
import { rowsOf } from "@squurl/data";
import type { GridHandle, Rect } from "../grid/index.ts";
import type { SampleSession } from "../host.ts";
import type { FirstPictures } from "./Start.tsx";
import { fitAbout } from "./startLayout.ts";
import { queryFor } from "./views.ts";

/** Pictures asked for: more than the widest window shows, so the last come from past its foot. */
const FIRST = 40;
/** Of the window's height, how far under its place each of the first folders' pictures begins. */
const RISE = 0.55;

/** The first rows of the samples' own All, in the window's order, with their records. */
export async function firstPictures(
  { client, mediaUrl }: SampleSession,
  sort: ItemSort,
): Promise<FirstPictures | null> {
  const rows = rowsOf(
    await client.call("items.query", { ...queryFor("all", "", sort), limit: FIRST }),
  );
  if (rows.length === 0) return null;
  const { items } = await client.call("items.get", { ids: rows.map(([id]) => id) });
  return { rows, items: new Map(items.map((item) => [item.id, item])), mediaUrl };
}

/** The cards' pictures that have been decoded: one of them is drawn in the frame that shows it. */
const decoded = new WeakSet<HTMLImageElement>();

/** This share of the cards in view show what they will show: their picture, or their words. */
export function cardsDrawn(grid: GridHandle<ItemID, Item> | null, share: number): boolean {
  const ctl = grid?.controller;
  if (!ctl || ctl.rows.count === 0) return false;
  let seen = 0;
  let missing = 0;
  for (const i of ctl.visible) {
    const place = ctl.viewportRect(i);
    if (!place || place.y >= ctl.box.top + ctl.viewportH) continue;
    seen += 1;
    const card = ctl.elementAt(i);
    const img = card?.querySelector("img");
    if (!card || ctl.record(i) === undefined) missing += 1;
    else if (img && !decoded.has(img)) {
      missing += 1;
      // One that failed has no picture yet: it is asked for again once there is one.
      if (img.hasAttribute("data-loaded")) {
        const done = () => void decoded.add(img);
        img.decode().then(done, done);
      }
    }
  }
  return missing <= seen * (1 - share);
}

/** Where the first pictures of folders come from: straight under their places. */
export function rising(ctl: GridHandle<ItemID, Item>["controller"] | undefined): Map<ItemID, Rect> {
  const from = new Map<ItemID, Rect>();
  for (const i of ctl?.visible ?? []) {
    const to = ctl?.viewportRect(i);
    if (ctl && to) from.set(ctl.rows.idAt(i), { ...to, y: to.y + innerHeight * RISE });
  }
  return from;
}

/** The most a card of words grows, so its type stays type. */
const WORDS_SCALE = 1.2;
/** The least room between a picture shown large and the window's edge. */
const EDGE = 16;

/**
 * Where first saves come from: the pointer that dropped them, or the middle of the window, where the
 * words were. The very first is shown `large` there; a later one, half its size at the pointer.
 */
export function landing(
  ctl: GridHandle<ItemID, Item>["controller"] | undefined,
  dropped: { x: number; y: number } | null,
  large: boolean,
): Map<ItemID, Rect> {
  const from = new Map<ItemID, Rect>();
  const middle = { x: innerWidth / 2, y: innerHeight * 0.42 };
  for (const i of ctl?.visible ?? []) {
    const to = ctl?.viewportRect(i);
    if (!ctl || !to) continue;
    const words = ctl.elementAt(i)?.hasAttribute("data-words");
    const box = words
      ? { w: to.w * WORDS_SCALE, h: to.h * WORDS_SCALE }
      : { w: Math.min(520, innerWidth * 0.5), h: innerHeight * 0.5 };
    const place =
      dropped && !large
        ? fitAbout(dropped, { w: to.w / 2, h: to.h / 2 }, to)
        : fitAbout(dropped ?? middle, box, to);
    const inside = (at: number, length: number, room: number) =>
      Math.max(EDGE, Math.min(at, room - EDGE - length));
    from.set(ctl.rows.idAt(i), {
      ...place,
      x: inside(place.x, place.w, innerWidth),
      y: inside(place.y, place.h, innerHeight),
    });
  }
  return from;
}
