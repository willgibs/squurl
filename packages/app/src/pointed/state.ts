// What the stage and the Inspector beside it both know of a picture's details: which one is lit,
// which one the picture went to, and whether one is being made. The stage keeps it
// (usePointed.tsx); the Inspector reads it from the stage's handle and asks through it.
import type { DetailID, ItemDetail } from "@squurl/api/types";
import { type RefObject, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { FocusStageHandle } from "../shell/FocusStage.tsx";
import type { Size } from "../shell/zoom.ts";

export interface PointedState {
  /** A frame can be drawn on what shows. */
  readonly can: boolean;
  /** Under the pointer, on the picture or in the list. */
  readonly hot: DetailID | null;
  /** The picture went there; the same press again goes back. */
  readonly gone: DetailID | null;
  /** What to do is said while a frame is asked for or in the hand: null at any other time. */
  readonly hint: string | null;
  /** The list shows all of them. */
  readonly open: boolean;
  /** Just made here: its row comes into view. */
  readonly fresh: DetailID | null;
}

export const AT_REST: PointedState = {
  can: false,
  hot: null,
  gone: null,
  hint: null,
  open: false,
  fresh: null,
};

/** A picture to cut a detail's crop from. */
export interface CropSource {
  readonly src: string;
  /** What shows where the first does not load. */
  readonly spare?: string | undefined;
  /** The picture's size as its record says it; 0 by 0 where it says none. */
  readonly size: Size;
  /** The ground a clear picture stands on. */
  readonly tile?: string | undefined;
}

export interface PointedHandle {
  subscribe(fn: () => void): () => void;
  get(): PointedState;
  /** The list's own pointer or focus is on a row, or has left it. */
  light(id: DetailID | null): void;
  /** To a detail, or back from the one the picture is at. */
  go(id: DetailID): void;
  /** Asks for a frame: a drag draws it, or with the keys one stands in the middle. */
  ask(byKeys: boolean): void;
  /** Nothing is made after all. */
  cancel(): void;
  adjust(id: DetailID): void;
  /** Each resolves once the core has it, and rejects when it refused (it has said why). */
  say(id: DetailID, words: string): Promise<void>;
  remove(id: DetailID): Promise<void>;
  unfold(open: boolean): void;
  /** Null where there is no picture of it: one that was lost, a video's moment. */
  crop(detail: ItemDetail): CropSource | null;
}

const never = () => () => {};
const rest = () => AT_REST;

/** The stage's own, for what stands beside it; null while there is no stage. */
export function usePointedOn(
  stage: RefObject<FocusStageHandle | null> | undefined,
): (PointedState & { on: PointedHandle }) | null {
  const [on, setOn] = useState<PointedHandle | null>(null);
  // The stage comes in the same drawing, before what is beside it.
  useLayoutEffect(() => {
    const now = stage?.current?.pointed ?? null;
    if (now !== on) setOn(now);
  });
  const state = useSyncExternalStore(on?.subscribe ?? never, on?.get ?? rest, rest);
  return on ? { ...state, on } : null;
}

/** An agent made it, or a script: its words have the agents' mark, as a tag of theirs has. */
export const byAgent = ({ madeBy }: ItemDetail): boolean =>
  madeBy.clientKind === "agent" || madeBy.clientKind === "cli";

/** The rows a list of so many shows until all are asked for. */
export const ROWS_MOST = 5;
const ROWS_FOLDED = 4;
export const rowsShown = (count: number, open: boolean): number =>
  open || count <= ROWS_MOST ? count : ROWS_FOLDED;
