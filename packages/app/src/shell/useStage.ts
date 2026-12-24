// The stage: one save shown large over the window, whatever set it is stepped through. This holds
// which save shows and the verbs that change it; StageLayer.tsx draws it, stageKeys.ts has its
// keys, and a `Way` says what comes next. The focused view steps through the grid behind it, which
// is the way unless `open` is given another.
import type { Item, ItemID, ItemsPagesResult } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { followItem, type LibraryStore } from "@squurl/data";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type FocusMorphHandle, type GridHandle, neighbor } from "../grid/index.ts";
import type { MorphHost } from "../grid/morph.ts";
import { isSvg, isUndrawn } from "./details.ts";
import type { FocusStageHandle } from "./FocusStage.tsx";
import { focusIsFree } from "./focus.ts";
import { pageOf } from "./focusPage.ts";
import { itemLabel } from "./labels.ts";
import type { MediaOf } from "./media.ts";
import { focusStagePart, inspectorPart } from "./parts.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import type { CardSize } from "./views.ts";
import { MAX_ZOOM, type Margin, type Size } from "./zoom.ts";

type Grid = RefObject<GridHandle<ItemID, Item> | null>;

/** To the next or the previous save, or to the one above or below where the way has rows. */
export type StageStep = 1 | -1 | "up" | "down";

/** What the stage asks of the set of saves it steps through; the same object while it is open. */
export interface Way {
  /** Moves on from `id`: the save to show now, or null to stay. */
  step(id: ItemID, dir: StageStep): ItemID | null;
  /**
   * Where `id` stands, from 0, and how many there are, for the counter; absent, there is none.
   * With `more` something comes after the last one, so Next goes on from it too.
   */
  place?(id: ItemID): { index: number; count: number; more?: boolean };
  /** Whether `id` is still among them: one that left while its record was read is not shown. */
  has(id: ItemID): boolean;
  /** A save's record where the way has it, for one that may not be in the grid. */
  record?(id: ItemID): Item | undefined;
  /**
   * What stands around the save, in place of the focused view's own Inspector, zoom capsule and
   * Close: the way draws those as StageLayer's children. Asked at each render and as a save opens.
   */
  frame?(): Frame | undefined;
  /**
   * Where the saves stand while the stage is closed, for the flights; asked at each open, step and
   * close. Absent, their cards in the grid. Null, nowhere: the stage fades, and the grid stays put.
   */
  cards?(): MorphHost<ItemID> | null;
  /** A PDF's pages can all be read here; absent (Sort, Rediscover), it shows its first. */
  pages?: boolean;
  /** The layer's name and what a step says; the save's own label when absent. */
  label?(item: Item): string;
  /** The stage has closed, whatever closed it. */
  closed?(): void;
}

/** The room a way's own surroundings take, in px. */
export interface Frame {
  /**
   * What stands at the stage's sides. With something at the left (the rail) the stage is a part of
   * the window beside it, not a dialog over it.
   */
  left?: number;
  right?: number;
  /** The least a picture at Fit keeps at its sides and under it; the focused view's when absent. */
  margin?: Margin;
}

/** What makes a save's picture a page (zoom.ts), which fills the stage and is drawn anew for every zoom:
 * a PDF whose pages are counted, and an SVG, which is one and goes out to its own size. */
export const paperOf = (item: Item, way: Way): Size["paper"] => {
  if (!way.pages) return undefined;
  if (isSvg(item)) return isUndrawn(item) ? undefined : { most: MAX_ZOOM, pages: 1, least: 1 };
  return item.pageCount ? { most: MAX_ZOOM, pages: item.pageCount } : undefined;
};

const NOWHERE: MorphHost<ItemID> = {
  sourceRect: () => null,
  naturalSize: () => null,
  reveal() {},
  pin: () => () => {},
  setHidden() {},
};

/** An opening puts the focus in the stage ("rename": in the title field, "pick": it is there for the
 * lens that picks a color); a step leaves it. */
type How = "open" | "rename" | "pick" | "go";
/** Where the focus goes as it opens. */
type Landing = "layer" | "title" | "pick";

/** The grid's order, its focus following along, so closing lands on the save shown last. */
function throughGrid(grid: Grid): Way {
  return {
    pages: true,
    step(id, dir) {
      const ctl = grid.current?.controller;
      const at = ctl ? ctl.rows.indexOf(id) : -1;
      if (!ctl || at < 0) return null;
      const next =
        typeof dir === "number"
          ? Math.max(0, Math.min(ctl.rows.count - 1, at + dir))
          : neighbor(ctl.layout, at, dir);
      if (next === at || next < 0) return null;
      ctl.setFocus(next);
      return ctl.rows.idAt(next);
    },
    place(id) {
      const rows = grid.current?.controller.rows;
      return { index: rows?.indexOf(id) ?? 0, count: rows?.count ?? 1 };
    },
    has: (id) => (grid.current?.controller.rows.indexOf(id) ?? -1) >= 0,
  };
}

export interface Stage {
  /** The save that shows; null while the stage is closed. */
  id: ItemID | null;
  /** Its record; null once it is gone. Kept while the stage closes. */
  item: Item | null;
  /** The save that shows as of the call: `id` lags a render behind an open, a step or a close. */
  shown(): ItemID | null;
  /** The way it was opened on, which also says what stands around the save. */
  way: Way;
  /** What stands around the save as of the call: null for the focused view's own. */
  frame(): Frame | null;
  /** Where the saves stand, for the flights, as of the call. */
  cards(): MorphHost<ItemID> | null;
  /** The size of the save shown as its record states it, as of the call. */
  stated(id: ItemID): Size | null;
  /** What the core says of a PDF's pages, their sizes from page `from` on. */
  pagesOf(id: ItemID, from: number): Promise<ItemsPagesResult>;
  /** Opens on a save, from its card where it has one; `known` is its record, as for `show`. */
  open(id: ItemID, on?: { way?: Way; for?: "rename" | "pick"; known?: Item }): void;
  /**
   * Shows a save where the stage is open, else opens on it. `known` is its record, for a save that
   * may not be among the way's own.
   */
  show(id: ItemID, known?: Item): void;
  step(dir: StageStep): void;
  close(): void;
  /** Takes a save's record as answered; dropped when the person has moved on from it. */
  take(id: ItemID, item: Item | null): void;
  /** The save whose picture failed for good since it was opened. */
  pictureFailed: ItemID | null;
  setPictureFailed(id: ItemID): void;
  /** Where the focus goes once the stage has been drawn; taken once per opening. */
  takeLanding(): Landing | null;
  /** Whether closing gives the focus back to the grid; taken once per closing. */
  takeReturn(): boolean;
  /** The picture's flight between its card and the stage, and the picture itself. */
  morph: RefObject<FocusMorphHandle<ItemID> | null>;
  /** The stage's zoom and player keys. */
  controls: RefObject<FocusStageHandle | null>;
}

export function useStage(o: {
  client: CoreClient;
  store: LibraryStore | null;
  grid: Grid;
  mediaOf: MediaOf;
  /** The card size: its image stands in for the picture while that loads, or if it cannot. */
  size: CardSize;
  files: FileCheck["files"];
  announce(text: string): void;
}): Stage {
  const { client, store, grid, mediaOf, size, files, announce } = o;
  const morph = useRef<FocusMorphHandle<ItemID>>(null);
  const controls = useRef<FocusStageHandle>(null);
  const [id, setId] = useState<ItemID | null>(null);
  const [item, setItem] = useState<Item | null>(null);
  const behind = useMemo(() => throughGrid(grid), [grid]);
  const [way, setWay] = useState<Way>(behind);
  const [pictureFailed, setPictureFailed] = useState<ItemID | null>(null);
  // These hold what is so at once, between renders: answers from the core, frames and further keys
  // arrive before the next one.
  const showing = useRef<ItemID | null>(null);
  const stepping = useRef<Way>(behind);
  const drawn = useRef<Item | null>(null);
  const landing = useRef<Landing | null>(null);
  const giveBack = useRef(false);
  // An open or a step asked for before the save's record or the view's parts are here (a card
  // double-clicked as it arrives, an open in the first moment after launch): the stage waits for
  // them, so it is never empty. A later open or step, or a close, replaces the wait.
  const waiting = useRef<ItemID | null>(null);

  const take = useCallback((of: ItemID, next: Item | null) => {
    if (showing.current === of) setItem(next);
  }, []);
  const showNow = useCallback(
    (next: ItemID, how: How, rec: Item, on: Way) => {
      // The card's image stands in if the focus image cannot be shown.
      const card = mediaOf(rec, "card", size);
      // A missing file has no full size to ask for: the card's image stands in.
      const gone = !!files()?.isMissing(next);
      const src = (gone ? card : mediaOf(rec, "focus")) ?? card ?? "";
      files()?.want([rec]);
      // A save that opens as a page has no picture to fly: it opens without the flight.
      const still = !gone && pageOf(rec, !card || !!grid.current?.showsWords(next)) !== null;
      // Before the flight, which asks where it starts, and for the room and the size it lands in.
      stepping.current = on;
      drawn.current = rec;
      morph.current?.[how === "go" ? "go" : "open"](next, src, card, still);
      showing.current = next;
      setWay(on);
      // A picture that failed once is asked for again each time its save opens.
      setPictureFailed(null);
      setId(next);
      setItem(rec);
      // The focus moving into the dialog reads its name; a step is said.
      if (how === "go") announce((on.label ?? itemLabel)(rec));
      else landing.current = how === "rename" ? "title" : how === "pick" ? "pick" : "layer";
    },
    [grid, mediaOf, size, files, announce],
  );
  const showWhenReady = useCallback(
    (next: ItemID, how: How, on: Way, known?: Item) => {
      const rec = known ?? on.record?.(next) ?? grid.current?.controller.records?.get(next);
      if (rec && focusStagePart.ready() && inspectorPart.ready()) {
        waiting.current = null;
        showNow(next, how, rec, on);
        return;
      }
      if (waiting.current === next) return;
      waiting.current = next;
      const found = rec
        ? Promise.resolve(rec)
        : client.call("items.get", { ids: [next] }).then((r) => r.items[0]);
      void Promise.all([found, focusStagePart.load(), inspectorPart.load()]).then(
        ([got]) => {
          if (waiting.current !== next) return;
          waiting.current = null;
          if (!got || (!known && !on.has(next))) return;
          // A step whose stage closed meanwhile goes nowhere.
          if (how === "go" && !showing.current) return;
          showNow(next, how, got, on);
        },
        () => {
          if (waiting.current === next) waiting.current = null;
        },
      );
    },
    [client, grid, showNow],
  );

  const open = useCallback(
    (
      next: ItemID,
      {
        way: on = behind,
        for: how,
        known,
      }: { way?: Way; for?: "rename" | "pick"; known?: Item } = {},
    ) => showWhenReady(next, how ?? "open", on, known),
    [behind, showWhenReady],
  );
  const show = useCallback(
    (next: ItemID, known?: Item) =>
      showing.current
        ? showWhenReady(next, "go", stepping.current, known)
        : showWhenReady(next, "open", behind, known),
    [behind, showWhenReady],
  );
  const step = useCallback(
    (dir: StageStep) => {
      // From the save a step still waits for, so a held key walks on while records arrive.
      const from = showing.current && (waiting.current ?? showing.current);
      const next = from && stepping.current.step(from, dir);
      if (next) showWhenReady(next, "go", stepping.current);
    },
    [showWhenReady],
  );
  const close = useCallback(() => {
    waiting.current = null;
    giveBack.current = focusIsFree(".sq-morph");
    morph.current?.close();
    const open = showing.current !== null;
    showing.current = null;
    setId(null);
    if (open) stepping.current.closed?.();
  }, []);

  useEffect(
    () => (id ? followItem(client, store, id, (now) => take(id, now)) : undefined),
    [client, store, id, take],
  );

  const verbs = useMemo(
    () => ({
      shown: () => showing.current,
      frame: () => stepping.current.frame?.() ?? null,
      cards: () => {
        const { cards } = stepping.current;
        return cards ? (cards() ?? NOWHERE) : (grid.current?.morphHost() ?? null);
      },
      stated: (of: ItemID) => {
        const rec = drawn.current;
        if (rec?.id !== of) return null;
        return { w: rec.width, h: rec.height, paper: paperOf(rec, stepping.current) };
      },
      pagesOf: (of: ItemID, from: number) => client.call("items.pages", { id: of, from }),
      takeLanding: () => {
        const at = landing.current;
        landing.current = null;
        return at;
      },
      takeReturn: () => {
        const back = giveBack.current;
        giveBack.current = false;
        return back;
      },
    }),
    [grid, client],
  );
  return {
    id,
    item,
    way,
    open,
    show,
    step,
    close,
    take,
    pictureFailed,
    setPictureFailed,
    ...verbs,
    morph,
    controls,
  };
}
