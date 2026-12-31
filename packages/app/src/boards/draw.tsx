// How a board draws an item, on its cover and when it is open: its picture at about the size it is
// seen, its own words where it has no picture, faded and with its days left while it is in the
// Trash, gray while its file is missing.
import { BOARD_NEW_ITEM_AREA } from "@squurl/api/board-layout";
import { isPage } from "@squurl/api/page-card";
import type { BoardItem, Item, ItemID, NodeID } from "@squurl/api/types";
import {
  canCrop,
  type DrawItem,
  type ItemFace,
  type ItemPlace,
  type LiftedOf,
  pictures,
} from "@squurl/canvas";
import { type ItemRecords, tileOf } from "@squurl/data";
import { Icon } from "@squurl/ui";
import { FileQuestion, Trash2 } from "lucide-react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { LiftedUrl } from "../host.ts";
import { cardWordsOf, PageFoot } from "../shell/cardWords.tsx";
import { spokenLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { daysLeft, missingLabel } from "../shell/messages.ts";
import { boardDaysLeft } from "../shell/partWords.ts";
import type { CardSize } from "../shell/views.ts";
import { type Moving, movingIn } from "./moving.ts";

/** The type a card without a picture is set in on a board, which zooms with it. */
const WORDS_SIZE: CardSize = "medium";
/**
 * The side of a square as large as a newly placed thing: a page of this area has its foot in the
 * card's own type, a larger or smaller one in proportion, whatever its shape (`newPage`).
 */
const PAGE_SIDE = Math.sqrt(BOARD_NEW_ITEM_AREA);
/** Seen this large (device pixels on the longer side) or smaller, a picture is the one named. */
const MARK_PIXELS = 256;
const CARD_PIXELS = 512;
const BOARD_PIXELS = 2048;
/** What a board asks pictures for. */
const USES = ["mark", "card", "board", "focus"] as const;
/** A picture is sharpened once it has had this long to arrive: past any flight into place. */
const SHARPEN_MS = 480;

export interface BoardDrawingOptions {
  records: Pick<ItemRecords, "get" | "subscribe">;
  mediaOf: MediaOf;
  /** Addresses of what is lifted out of pictures; without it they show with their ground. */
  liftedOf?: LiftedUrl | undefined;
  /** The grid's card size: its picture is in memory already, so it is the one shown first. */
  size(): CardSize;
  isMissing(id: ItemID): boolean;
  now?(): number;
  /** Each picture as sharp as it gets from the first: for a picture of the board. */
  atOnce?: boolean;
}

export interface BoardDrawing {
  /** On a cover or a picture of a board, where nothing moves. */
  draw: DrawItem;
  /** On the board that is open, where `play` and `point` say what moves. */
  drawOpen: DrawItem;
  /** The smallest picture there is, for a board seen from far. */
  small(item: BoardItem): string | null;
  /** What is lifted out of a picture; null where there is no address of it. */
  lifted: LiftedOf;
  /** Whether a thing can be lifted out of an item's picture here. */
  canLift(item: BoardItem): boolean;
  /** Whether a picture is shown whole on its tile, whatever the shape of its box. */
  whole(item: BoardItem): boolean;
  /** Its record, once that is here. */
  record(id: ItemID): Item | undefined;
  /** What a screen reader calls it. */
  name(item: BoardItem): string | undefined;
  /** Draws these again: a record came, or a file went missing or was found. */
  refresh(ids: Iterable<ItemID> | "all"): void;
  /**
   * Lets the videos and the animated pictures among these things move, without a sound, for as long
   * as a board is presented; null lets all of them rest.
   */
  play(things: ReadonlySet<NodeID> | null): void;
  /** The same for the one thing the pointer rests on, while the board is worked on. */
  point(thing: NodeID | null): void;
  /** Hears of every `refresh`, for a view's marks and names. */
  subscribe(fn: () => void): () => void;
  /** How often it was refreshed: another number, other answers from `small` and `name`. */
  readonly version: number;
  dispose(): void;
}

/**
 * Enough of a record to ask for a picture before the record is here. A drawing (SVG) or a link
 * without a picture answers nothing at that address, and shows its color until the record comes.
 */
function guessed(item: BoardItem): Item | null {
  if (item.width === 0 || item.kind === "note") return null;
  return { ...item, mime: item.kind === "video" ? "video/mp4" : "image/jpeg" } as unknown as Item;
}

export function boardDrawing(o: BoardDrawingOptions): BoardDrawing {
  const { records, mediaOf } = o;
  const faces = new Map<ItemID, Set<(again?: boolean) => void>>();
  // An address is no promise of a picture: a file of a type nothing can draw has one too.
  const failed = new Map<ItemID, string>();
  /** What moves now, and how each thing is told that this has changed. */
  let playing: ReadonlySet<NodeID> = new Set();
  let pointed: NodeID | null = null;
  const movers = new Map<NodeID, () => void>();
  const src = (item: BoardItem, pixels: number): string | null => {
    const rec = records.get(item.id) ?? guessed(item);
    if (!rec) return null;
    const use =
      pixels <= MARK_PIXELS
        ? "mark"
        : pixels <= CARD_PIXELS
          ? "card"
          : pixels <= BOARD_PIXELS
            ? "board"
            : "focus";
    return mediaOf(rec, use, o.size()) ?? null;
  };
  const lifted: LiftedOf = (item, lift, pixels) => {
    const rec = records.get(item.id) ?? guessed(item);
    if (!rec || o.isMissing(item.id)) return null;
    return o.liftedOf?.(rec, lift, pixels) ?? null;
  };
  const now = o.now ?? Date.now;
  const broke = (id: ItemID, address: string) => {
    failed.set(id, address);
    for (const show of [...(faces.get(id) ?? [])]) show();
  };
  const picture = pictures({
    src,
    lifted,
    missing: (item) => o.isMissing(item.id),
    mark: (item) => {
      const left = daysLeft(item.trashedAt, now());
      if (left) return chip("trash", left);
      return o.isMissing(item.id) ? chip("missing") : null;
    },
    tile: (item) => tileOf(item.color),
    failed: (item, address) => broke(item.id, address),
  });
  const hasPicture = (rec: Item) => {
    if (!mediaOf(rec, "card", o.size())) return false;
    const bad = failed.get(rec.id);
    return bad === undefined || !USES.some((use) => mediaOf(rec, use, o.size()) === bad);
  };
  const wordsOf = (rec: Item | undefined) => {
    if (!rec) return null;
    const words = cardWordsOf(rec, WORDS_SIZE, o.isMissing(rec.id));
    return words && (words.always || !hasPicture(rec)) ? words : null;
  };

  const pressed = o.atOnce ? press() : null;
  const drawing = (el: HTMLElement, first: ItemPlace, moves: boolean): ItemFace => {
    let place = first;
    let face: ItemFace | null = null;
    let words: Root | null = null;
    /** Draws a card in the place: words, or a page's picture with its foot. */
    const card = (drawn: ReactElement) => {
      face?.remove();
      face = null;
      if (pressed) {
        el.replaceChildren(...pressed(drawn));
        return;
      }
      if (!words) {
        // Of its own: a root empties its element once more when it goes, which is after the picture
        // that takes the card's place is there.
        const own = document.createElement("div");
        own.className = "sq-board-drawn";
        el.replaceChildren(own);
        words = createRoot(own);
      }
      words.render(drawn);
    };
    let soft = !o.atOnce && place.pixels > CARD_PIXELS;
    let sharpen: ReturnType<typeof setTimeout> | undefined;

    let moving: Moving | null = null;
    const move = () => {
      // What is lifted out of its picture stands still.
      const plays = moves && !place.lift && (playing.has(place.id) || pointed === place.id);
      const rec = plays && face ? records.get(place.itemId) : undefined;
      const can = rec && (rec.kind === "video" || rec.kind === "gif") && !o.isMissing(rec.id);
      const src = can ? mediaOf(rec, "play") : undefined;
      if (moving && moving.src !== src) {
        moving.stop();
        moving = null;
      }
      if (src && rec) moving ??= movingIn(el, src, rec.mime ?? "", rec.kind === "video");
      moving?.place(place.crop);
    };
    const show = (again = false) => {
      drawNow(again);
      move();
    };
    const drawNow = (again = false) => {
      // A picture looks at its item again only when it is another one: what is said of the same
      // item (its file is missing) may have changed too.
      if (again && place.item) place = { ...place, item: { ...place.item } };
      const rec = records.get(place.itemId);
      if (rec && isPage(rec) && !o.isMissing(rec.id) && hasPicture(rec)) {
        delete el.dataset.words;
        el.dataset.page = "";
        el.toggleAttribute("data-trashed", place.item?.trashedAt !== undefined);
        const k = Math.sqrt(place.w * place.h) / PAGE_SIDE;
        const address = src(rec, place.pixels) ?? "";
        card(
          <div
            className="sq-board-webpage"
            style={{ width: place.w / k, height: place.h / k, transform: `scale(${k})` }}
          >
            <img
              src={address}
              alt=""
              draggable={false}
              style={{ backgroundColor: tileOf(rec.color) }}
              onError={() => broke(rec.id, address)}
            />
            <PageFoot item={rec} size={WORDS_SIZE} />
          </div>,
        );
        return;
      }
      delete el.dataset.page;
      const says = wordsOf(rec);
      if (says) {
        el.dataset.words = "";
        el.toggleAttribute("data-trashed", place.item?.trashedAt !== undefined);
        card(<div className="sq-grid-words">{says.render(place.w, place.h, false)}</div>);
        return;
      }
      if (words) {
        unmount(words);
        words = null;
        delete el.dataset.words;
        el.replaceChildren();
      }
      // The card's picture first, which the grid most likely has in memory, then the sharper one.
      const seen = soft ? { ...place, pixels: CARD_PIXELS } : place;
      if (face) face.update(seen);
      else face = picture(el, seen);
      if (soft && sharpen === undefined) {
        sharpen = setTimeout(() => {
          soft = false;
          show();
        }, SHARPEN_MS);
      }
    };

    const drawn = faces.get(place.itemId) ?? new Set();
    faces.set(place.itemId, drawn);
    drawn.add(show);
    if (moves) movers.set(place.id, move);
    show();
    return {
      update(next: ItemPlace) {
        place = next;
        show();
      },
      remove() {
        clearTimeout(sharpen);
        moving?.stop();
        if (movers.get(first.id) === move) movers.delete(first.id);
        drawn.delete(show);
        if (drawn.size === 0) faces.delete(first.itemId);
        face?.remove();
        if (words) unmount(words);
      },
      get mark() {
        if (face) return face.mark ?? null;
        return wordsMark(place.item);
      },
    };
  };

  /** The days left on a card of words, kept while they are the same. */
  const marks = new WeakMap<BoardItem, HTMLElement | null>();
  const wordsMark = (item: BoardItem | undefined): HTMLElement | null => {
    if (!item) return null;
    let mark = marks.get(item);
    if (mark === undefined) {
      const left = daysLeft(item.trashedAt, now());
      mark = left ? chip("trash", left) : null;
      marks.set(item, mark);
    }
    return mark;
  };

  const heard = new Set<() => void>();
  let version = 0;
  const refresh = (ids: Iterable<ItemID> | "all") => {
    for (const id of ids === "all" ? [...faces.keys()] : ids)
      for (const show of [...(faces.get(id) ?? [])]) show(true);
    version++;
    for (const fn of [...heard]) fn();
  };
  const seen = new Set<ItemID>();
  const off = records.subscribe((ids) => {
    for (const id of ids) {
      // Another record of the same item: its picture may have been made since.
      if (seen.has(id)) failed.delete(id);
      else if (records.get(id)) seen.add(id);
    }
    refresh(ids);
  });
  return {
    draw: (el, place) => drawing(el, place, false),
    drawOpen: (el, place) => drawing(el, place, true),
    whole: (item) => tileOf(item.color) !== undefined,
    lifted,
    canLift: (item) => canCrop(item) && item.trashedAt === undefined && !!lifted(item, {}, 1),
    small: (item) => {
      const rec = records.get(item.id) ?? guessed(item);
      return rec ? (mediaOf(rec, "mark", o.size()) ?? null) : null;
    },
    record: (id) => records.get(id),
    name: (item) => {
      const rec = records.get(item.id);
      if (!rec) return undefined;
      const label = spokenLabel(rec);
      const name = o.isMissing(item.id) ? missingLabel(label) : label;
      const left = boardDaysLeft(item.trashedAt, now());
      return left ? `${name}, ${left}` : name;
    },
    refresh,
    play(things) {
      const was = playing;
      playing = things ?? new Set();
      for (const id of new Set([...was, ...playing])) movers.get(id)?.();
    },
    point(thing) {
      const was = pointed;
      pointed = thing;
      for (const id of new Set([was, thing])) if (id) movers.get(id)?.();
    },
    subscribe(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
    get version() {
      return version;
    },
    dispose() {
      off();
      heard.clear();
      movers.clear();
      faces.clear();
      failed.clear();
    },
  };
}

/**
 * One root that draws card after card and gives a copy of each. A root listens for every event there
 * is, which for the five thousand cards of a picture took longer than to draw them; nobody presses
 * anything in a picture.
 */
function press(): (card: ReactElement) => Node[] {
  const el = document.createElement("div");
  const root = createRoot(el);
  return (card) => {
    flushSync(() => root.render(card));
    return [...el.cloneNode(true).childNodes];
  };
}

/** React refuses to unmount one root while it draws another. */
function unmount(root: Root): void {
  setTimeout(() => root.unmount());
}

const CHIPS: Record<"trash" | "missing", ReactElement> = {
  trash: <Icon icon={Trash2} size={14} />,
  missing: <Icon icon={FileQuestion} size={14} />,
};

/** A small mark over a picture: glass, an icon, and words where there is room for all of them. */
function chip(kind: "trash" | "missing", words?: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "sq-glass sq-board-chip";
  el.dataset.material = "chip";
  el.dataset.kind = kind;
  // Its icon, its padding and about this much for each letter: the board leaves the words out
  // where a thing is narrower, without measuring anything as it draws.
  if (words) el.dataset.needs = String(Math.ceil(34 + words.length * 6.4));
  createRoot(el).render(
    <>
      {CHIPS[kind]}
      {words ? <span>{words}</span> : null}
    </>,
  );
  return el;
}
