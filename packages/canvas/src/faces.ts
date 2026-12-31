/** How an item is drawn in its place. The host decides; `pictures` is a plain way to do it. */

import type { BoardCrop, BoardLift } from "@squurl/api/types";
import type { BoardItem, ItemID, NodeID } from "./model.ts";

/** An item's place, for whoever draws in it. The element fills the place's box by itself. */
export interface ItemPlace {
  id: NodeID;
  itemId: ItemID;
  /** What came with the board; absent for a moment while an item just placed is not known yet. */
  item: BoardItem | undefined;
  /** The part that shows, when it is not the whole picture. */
  crop: BoardCrop | undefined;
  /** What is lifted out of the picture: the rest of it is clear. */
  lift?: BoardLift | undefined;
  /** The box, in the board's px. Text in a card is set at this size and zooms with the board. */
  w: number;
  h: number;
  /**
   * How many device pixels the longer side of the whole picture covers now, stepped so that it
   * changes seldom and only once the view is still: ask for a picture about that large.
   */
  pixels: number;
}

export interface ItemFace {
  /** The place changed: its item, crop, box or the pixels it covers. */
  update(place: ItemPlace): void;
  /** It left the board or the view; let go of everything. */
  remove(): void;
  /**
   * A small mark at the place's bottom left that keeps its size at any zoom, such as "In the
   * Trash, 23 days left". Read after every `update`. The view positions it. With the width its
   * words need as `data-needs`, it has `data-tight` where the place is narrower.
   */
  readonly mark?: HTMLElement | null;
}

/** Draws an item into `el`, which is clipped to the place's rounded box. */
export type DrawItem = (el: HTMLElement, place: ItemPlace) => ItemFace;

export interface PictureOptions {
  /** The address of a picture about `pixels` on its longer side, or null when there is none. */
  src(item: BoardItem, pixels: number): string | null;
  /**
   * The address of what is lifted out of a picture, laid out as the whole picture is and clear around
   * it, or null when there is none: then the picture shows with its ground.
   */
  lifted?(item: BoardItem, lift: BoardLift, pixels: number): string | null;
  /** The item's file cannot be found: its picture is drawn faded and gray. */
  missing?(item: BoardItem): boolean;
  mark?(item: BoardItem): HTMLElement | null;
  /**
   * The tile behind a picture whose own ground is clear, as CSS: it stays, as faded as the picture. In
   * a box of another shape such a picture is whole on it, unless a person cropped it.
   */
  tile?(item: BoardItem): string | undefined;
  /** The first picture at `src` did not load, so only the item's color shows. */
  failed?(item: BoardItem, src: string): void;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** Lays a whole picture, or a video, so that the part of it that is cropped fills its place. */
export function placeCrop(img: HTMLElement, crop: BoardCrop | undefined): void {
  const s = img.style;
  s.width = crop ? `${100 / crop.w}%` : "";
  s.height = crop ? `${100 / crop.h}%` : "";
  s.left = crop ? `${(-100 * crop.x) / crop.w}%` : "";
  s.top = crop ? `${(-100 * crop.y) / crop.h}%` : "";
}

/** Draws items as their pictures: cropped, with their color until they load, faded when gone. */
export function pictures(opts: PictureOptions): DrawItem {
  return (el, first) => {
    let latest = first;
    let img: HTMLImageElement | null = null;
    let wanted: string | null = null;
    let known: BoardItem | undefined;
    let mark: HTMLElement | null = null;
    let tile: string | undefined;
    let gone = false;
    /** An address at which nothing lifted was found. */
    let without: string | null = null;

    const load = (src: string) => {
      const next = document.createElement("img");
      next.className = "sq-picture";
      next.alt = "";
      next.draggable = false;
      next.decoding = "async";
      placeCrop(next, latest.crop);
      const old = img;
      // Its color shows until the first one is there, which then fades in. A sharper one takes the
      // place of the one that shows, with no empty moment between.
      if (!old) {
        img = next;
        el.append(next);
      }
      const loaded = () => {
        if (gone || src !== wanted) return;
        next.dataset.loaded = "";
        if (img === next) return;
        placeCrop(next, latest.crop);
        img?.replaceWith(next);
        img = next;
      };
      next.src = src;
      // One the page has shown already is here at once, with nothing to fade in from.
      if (next.complete && next.naturalWidth > 0) {
        next.decoding = "sync";
        next.dataset.instant = "";
        loaded();
      } else {
        next.addEventListener("load", loaded);
        next.addEventListener("error", () => {
          if (gone || src !== wanted || !latest.item) return;
          if (el.hasAttribute("data-cutout")) {
            without = src;
            update(latest);
            return;
          }
          // Without a sharper picture, the one that shows stays.
          if (img !== next) return;
          opts.failed?.(latest.item, src);
        });
      }
    };

    const update = (p: ItemPlace) => {
      latest = p;
      const { item, crop } = p;
      if (item !== known) {
        known = item;
        const color = item?.color === undefined ? "" : hex(item.color);
        el.style.setProperty("--sq-place-color", color || null);
        tile = item && opts.tile?.(item);
        el.style.setProperty("--sq-place-tile", tile ?? null);
        el.toggleAttribute("data-trashed", item?.trashedAt !== undefined);
        el.toggleAttribute("data-missing", item !== undefined && (opts.missing?.(item) ?? false));
        mark = item ? (opts.mark?.(item) ?? null) : null;
      }
      const cut = (item && p.lift && opts.lifted?.(item, p.lift, p.pixels)) || null;
      const lifted = cut !== null && cut !== without;
      // It stands on the board itself: no box, no tile and no color of its own (canvas.css).
      el.toggleAttribute("data-cutout", lifted);
      el.parentElement?.toggleAttribute("data-cutout", lifted);
      // Cropped, it fills its box with the part that was chosen, on its tile as well.
      el.toggleAttribute("data-tile", tile !== undefined && !crop && !lifted);
      const src = lifted ? cut : item ? opts.src(item, p.pixels) : null;
      if (img) placeCrop(img, crop);
      if (src === wanted) return;
      wanted = src;
      if (src) load(src);
      else {
        img?.remove();
        img = null;
      }
    };
    update(first);
    return {
      update,
      remove() {
        gone = true;
        img?.removeAttribute("src");
      },
      get mark() {
        return mark;
      },
    };
  };
}
