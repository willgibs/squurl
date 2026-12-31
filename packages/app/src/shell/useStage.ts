// The stage: one save shown large over the window, whatever set it is stepped through. This holds
// which save shows and the verbs that change it; StageLayer.tsx draws it, stageKeys.ts has its
// keys, and a `Way` says what comes next. The focused view steps through the grid behind it, which
// is the way unless `open` is given another.
import type { Item, ItemID, ItemsPagesResult } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { followItem, type LibraryStore } from "@squurl/data";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type FocusMorphHandle, type GridHandle, neighbor } from "../grid/index.ts";
import type { PictureRect } from "../grid/layout.ts";
import type { MorphHost } from "../grid/morph.ts";
import type { FocusStageHandle } from "./FocusStage.tsx";
import { focusIsFree } from "./focus.ts";
import { spokenLabel } from "./labels.ts";
import type { MediaOf } from "./media.ts";
import { inspectorPart, stagePart } from "./parts.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import type { CardSize } from "./views.ts";
import type { Margin, Size } from "./zoom.ts";

/** What draws the stage: a part of its own (stagePart.ts). */
type Drawing = typeof import("./stagePart.ts");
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

const NOWHERE: MorphHost<ItemID> = {
  sourceRect: () => null,
  naturalSize: () => null,
  reveal() {},
  pin: () => () => {},
  setHidden() {},
};

/** A ref to what comes after the first screen, and `here`, once it holds that. */
interface Seat<T> extends RefObject<T | null> {
  readonly here: Promise<void>;
}
function seat<T>(): Seat<T> {
  let held: T | null = null;
  let taken = () => {};
  const here = new Promise<void>((resolve) => {
    taken = resolve;
  });
  return {
    here,
    get current() {
      return held;
    },
    set current(now) {
      held = now;
      if (now) taken();
    },
  };
}

/** An opening puts the focus in the stage ("rename": in the title field); a step leaves it. */
type How = "open" | "rename" | "go";

/**
 * The grid's order, through a stack one after another, its focus following along, so closing lands on
 * the save shown last.
 */
function throughGrid(grid: Grid): Way {
  return {
    pages: true,
    step(id, dir) {
      const ctl = grid.current?.controller;
      const at = ctl ? ctl.rows.indexOf(id) : -1;
      if (!ctl || at < 0) return null;
      const next =
        typeof dir === "number"
          ? ctl.rows.itemFrom(id, dir)
          : ctl.rows.idsAt(neighbor(ctl.layout, at, dir))[0];
      const stays = typeof dir !== "number" && next === ctl.rows.idsAt(at)[0];
      if (next === undefined || next === id || stays) return null;
      ctl.setFocus(ctl.rows.indexOf(next));
      return next;
    },
    place(id) {
      const rows = grid.current?.controller.rows;
      return { index: rows?.placeOf(id) ?? 0, count: rows?.items ?? 1 };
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
  /**
   * Opens on a save, from its card where it has one, or from `at`, where its picture is seen;
   * `known` is its record, as for `show`.
   */
  open(id: ItemID, on?: { way?: Way; rename?: boolean; known?: Item; at?: PictureRect }): void;
  /**
   * Shows a save where the stage is open, else opens on it. `known` is its record, for a save that
   * may not be among the way's own.
   */
  show(id: ItemID, known?: Item): void;
  step(dir: StageStep): void;
  close(): void;
  /**
   * Closes as the grid is about to show other rows: once those are there, the picture goes on to its
   * place among them.
   */
  closeInto(rows: Promise<void>): void;
  /** Closes at once: something that stands over it shows the picture from here on. */
  leave(): void;
  /** Takes a save's record as answered; dropped when the person has moved on from it. */
  take(id: ItemID, item: Item | null): void;
  /** The save whose picture failed for good since it was opened. */
  pictureFailed: ItemID | null;
  setPictureFailed(id: ItemID): void;
  /** Where the focus goes once the stage has been drawn; taken once per opening. */
  takeLanding(): "layer" | "title" | null;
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
  const [morph] = useState(() => seat<FocusMorphHandle<ItemID>>());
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
  const landing = useRef<"layer" | "title" | null>(null);
  const giveBack = useRef(false);
  // An open or a step asked for before the save's record or the view's parts are in the page (a card
  // double-clicked as it arrives, an open in the first moment after launch): the stage waits for
  // them, so it is never empty. A later open or step, or a close, replaces the wait.
  const waiting = useRef<ItemID | null>(null);

  const take = useCallback((of: ItemID, next: Item | null) => {
    if (showing.current === of) setItem(next);
  }, []);
  const showNow = useCallback(
    (next: ItemID, how: How, rec: Item, on: Way, { pageOf }: Drawing, at?: PictureRect) => {
      // The card's image stands in if the focus image cannot be shown.
      const card = mediaOf(rec, "card", size);
      // A missing file has no full size to ask for: the card's image stands in.
      const gone = !!files()?.isMissing(next);
      const src = (gone ? card : mediaOf(rec, "focus")) ?? card ?? "";
      files()?.want([rec]);
      // A save that opens as a page has no picture to fly: it opens without the flight.
      const still = !gone && pageOf(rec, !card || !!grid.current?.showsWords(next, rec)) !== null;
      // Before the flight, which asks where it starts, and for the room and the size it lands in.
      stepping.current = on;
      drawn.current = rec;
      if (how === "go") morph.current?.go(next, src, card, still);
      else morph.current?.open(next, src, card, still, at);
      showing.current = next;
      setWay(on);
      // A picture that failed once is asked for again each time its save opens.
      setPictureFailed(null);
      setId(next);
      setItem(rec);
      // The focus moving into the dialog reads its name; a step is said.
      if (how === "go") announce((on.label ?? spokenLabel)(rec));
      else landing.current = how === "rename" ? "title" : "layer";
    },
    [grid, mediaOf, size, files, announce, morph],
  );
  const showWhenReady = useCallback(
    (next: ItemID, how: How, on: Way, known?: Item, at?: PictureRect) => {
      const rec = known ?? on.record?.(next) ?? grid.current?.controller.records?.get(next);
      const drawing = stagePart.ready();
      if (rec && drawing && morph.current && inspectorPart.ready()) {
        waiting.current = null;
        showNow(next, how, rec, on, drawing, at);
        return;
      }
      if (waiting.current === next) return;
      waiting.current = next;
      const found = rec
        ? Promise.resolve(rec)
        : client.call("items.get", { ids: [next] }).then((r) => r.items[0]);
      void Promise.all([found, stagePart.load(), inspectorPart.load(), morph.here]).then(
        ([got, drawing]) => {
          if (waiting.current !== next) return;
          waiting.current = null;
          if (!got || (!known && !on.has(next))) return;
          // A step whose stage closed meanwhile goes nowhere.
          if (how === "go" && !showing.current) return;
          showNow(next, how, got, on, drawing, at);
        },
        () => {
          if (waiting.current === next) waiting.current = null;
        },
      );
    },
    [client, grid, showNow, morph],
  );

  const open = useCallback(
    (
      next: ItemID,
      {
        way: on = behind,
        rename = false,
        known,
        at,
      }: { way?: Way; rename?: boolean; known?: Item; at?: PictureRect } = {},
    ) => showWhenReady(next, rename ? "rename" : "open", on, known, at),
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
  const closeInto = useCallback(
    (rows?: Promise<void>) => {
      waiting.current = null;
      giveBack.current = focusIsFree(".sq-morph");
      morph.current?.close(stepping.current.cards ? undefined : rows);
      const open = showing.current !== null;
      showing.current = null;
      setId(null);
      if (open) stepping.current.closed?.();
    },
    [morph],
  );
  const close = useCallback(() => closeInto(), [closeInto]);
  const leave = useCallback(() => {
    waiting.current = null;
    morph.current?.leave();
    showing.current = null;
    setId(null);
  }, [morph]);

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
        const paper = stagePart.ready()?.paperOf(rec, stepping.current);
        return { w: rec.width, h: rec.height, paper };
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
    closeInto,
    leave,
    take,
    pictureFailed,
    setPictureFailed,
    ...verbs,
    morph,
    controls,
  };
}
