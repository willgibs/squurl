/** What the parts of the view say to each other. */

import type { BoardEngine, CommandKind } from "./engine.ts";
import type { Insets, Size, Viewport } from "./geometry.ts";
import type { BoardDoc, BoardItem, BoardNode, Box, NodeID, Point } from "./model.ts";
import type { BoardOp } from "./ops.ts";
import type { AlignLine, GapMark, Snapper } from "./snap.ts";

/** `select` is the pointer; the others make one thing and hand back to it. */
export type Tool = "select" | "text" | "arrow" | "frame" | "color";

/** A pointer where it is now, in the board element's own CSS px, and the keys held with it. */
export interface Input {
  at: Point;
  shift: boolean;
  alt: boolean;
  /** Command (or Control): the thing goes exactly where the hand puts it, with no stops. */
  free: boolean;
}

/** Things following the pointer: where each was when it was picked up, and how far it has come. */
export interface Lift {
  from: ReadonlyMap<NodeID, Point>;
  dx: number;
  dy: number;
}

export interface Guides {
  lines: readonly AlignLine[];
  gaps: readonly GapMark[];
}

/** What a gesture shows while it lasts. Nothing of it is on the board until `commit`. */
export interface Showing {
  /** Changes drawn as if they were made. */
  ops?: readonly BoardOp[];
  lift?: Lift | null;
  guides?: Guides | null;
  marquee?: Box | null;
  /** The frame that would hold what is being moved. */
  into?: NodeID | null;
  /** What moves is about to land in another frame or out of one: it is drawn on top already. */
  raise?: boolean;
  /** The whole picture behind one being cropped. */
  behind?: { id: NodeID; picture: Box } | null;
}

export interface Gesture {
  /** What the cursor looks like for as long as it lasts. */
  readonly cursor?: string;
  /** Things move: the dots show, and the board scrolls when the pointer is held at its edge. */
  readonly moves: boolean;
  /** Something is still easing to its stop: draw again though the pointer rests. */
  readonly settling?: boolean;
  update(input: Input): void;
  /** The pointer was let go. */
  commit(): void;
  /** Escape, a lost pointer, a second one: nothing happened. */
  cancel(): void;
}

/** What a gesture may ask of the view. */
export interface Stage {
  readonly engine: BoardEngine;
  readonly doc: BoardDoc;
  readonly viewport: Viewport;
  readonly size: Size;
  readonly insets: Insets;
  newID(): NodeID;
  /** The box a thing takes on the board, words as tall as they are drawn. */
  boxOf(n: BoardNode): Box;
  /** Where a thing is seen now, which is what a hand takes hold of: it may be on its way. */
  seen(n: BoardNode): Box;
  /** Whether the picture of an item is never cut to its box (`BoardViewOptions.whole`). */
  whole(item: BoardItem): boolean;
  /** What can be aligned with near `around`, the things that move left out. */
  snapper(except: ReadonlySet<NodeID>, around: Box): Snapper;
  show(what: Showing): void;
  change(
    kind: CommandKind,
    ops: readonly BoardOp[],
    say?: string,
    select?: Iterable<NodeID>,
  ): boolean;
  say(text: string): void;
}

/** How near, in screen px, a thing must come to a stop to be brought to it. */
export const SNAP_PX = 6;

/** The finest step a hand can see at a zoom: whole px on the board up to 100%, finer above. */
export function step(v: number, zoom: number): number {
  const fine = zoom <= 1 ? 1 : zoom <= 2 ? 2 : 10;
  return Math.round(v * fine) / fine;
}

export const count = (n: number) => (n === 1 ? "1 thing" : `${n} things`);

export function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
/** A drawing, which says nothing: what it stands for has a name of its own. */
export function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  className?: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, name);
  if (className) el.classList.add(className);
  if (name === "svg") el.setAttribute("aria-hidden", "true");
  return el;
}
