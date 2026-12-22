/** A picture of a board: which things are on it, how large it comes out and at which scale. */

import { type Size, union, type Viewport } from "./geometry.ts";
import type { BoardNode, Box, NodeID } from "./model.ts";
import { drawnBox } from "./nodes.ts";
import { titleBox } from "./overlay.ts";
import { div } from "./stage.ts";
import { styleWords } from "./text.ts";

export interface StillWanted {
  /** Only this frame and what it holds. */
  frameId?: NodeID | undefined;
  /** Pixels in the picture for one of the board's. */
  scale: number;
  /** No side of the picture is longer; it is drawn smaller instead. */
  maxSide: number;
  /** How tall words are drawn, whatever their box says (`wordHeights`). */
  tall?: ReadonlyMap<NodeID, number>;
}

export interface Still {
  nodes: readonly BoardNode[];
  /** How the page looks at the board, and how large it is, in its own px. */
  viewport: Viewport;
  size: Size;
  /** Pixels in the picture for one of the page's px. */
  density: number;
  /** The picture's own size, and its pixels for one of the board's: less than asked at `maxSide`. */
  width: number;
  height: number;
  scale: number;
}

/** The room around the things, in the board's px, and what it grows to around a large board. */
const ROOM = 64;
const ROOM_SHARE = 0.03;

/** The frame and what it holds, or everything. */
export function shownOn(nodes: Iterable<BoardNode>, frameId?: NodeID): BoardNode[] {
  const all = [...nodes];
  return frameId ? all.filter((n) => n.id === frameId || n.frameId === frameId) : all;
}

/**
 * The board as a screen would show it. Up to 1 the page is zoomed out, as the board on screen is, so
 * a frame's title stays large enough to read; above that it is the board at its own size on a screen
 * with more pixels. Null when there is nothing on it.
 */
export function still(all: Iterable<BoardNode>, want: StillWanted): Still | null {
  const nodes = shownOn(all, want.frameId);
  const boxes = nodes.map((n) => {
    const h = want.tall?.get(n.id);
    return n.text && h ? { x: n.x, y: n.y, w: n.w, h } : drawnBox(n);
  });
  const things = union(boxes);
  if (!things) return null;
  const around = (scale: number): Box => {
    const zoom = Math.min(1, scale);
    const titles = nodes.flatMap((n) => titleBox(n, zoom) ?? []);
    const b = union([things, ...titles]) as Box;
    const room = Math.max(ROOM, Math.max(b.w, b.h) * ROOM_SHARE);
    return { x: b.x - room, y: b.y - room, w: b.w + room * 2, h: b.h + room * 2 };
  };
  let { scale } = want;
  let b = around(scale);
  // Titles take more of a board the smaller it is drawn, so the scale that fits is come to in steps.
  for (let i = 0; i < 24; i++) {
    const long = Math.max(b.w, b.h) * scale;
    if (long <= want.maxSide * 1.0001) break;
    scale *= want.maxSide / long;
    b = around(scale);
  }
  const zoom = Math.min(1, scale);
  const density = Math.max(1, scale);
  // Even, so that a screen with two pixels to a point can give the picture just this size.
  const even = (v: number) => Math.max(2, Math.floor(v / 2 + 1e-6) * 2);
  const most = want.maxSide / density;
  const side = (v: number) => even(Math.min(most, Math.ceil(v * zoom - 0.01) + 1));
  const size = { w: side(b.w), h: side(b.h) };
  const width = even(size.w * density);
  return {
    nodes,
    // On whole px, so that what stands on them on the board does in the picture.
    viewport: { zoom, x: Math.round(-b.x * zoom), y: Math.round(-b.y * zoom) },
    size,
    density,
    width,
    height: even((size.h * width) / size.w),
    scale,
  };
}

/** How tall the words are drawn, measured in `host`, which must be in the page. */
export function wordHeights(host: HTMLElement, nodes: Iterable<BoardNode>): Map<NodeID, number> {
  const root = div("sq-board sq-board--still");
  root.style.visibility = "hidden";
  const drawn = [...nodes].flatMap((n) => {
    if (!n.text) return [];
    const el = div("sq-node sq-node--text");
    el.style.width = `${n.w}px`;
    const words = div("sq-node__words");
    styleWords(words, n.text);
    words.textContent = n.text.text;
    el.append(words);
    return [[n.id, el] as const];
  });
  root.append(...drawn.map(([, el]) => el));
  host.append(root);
  const tall = new Map(drawn.map(([id, el]) => [id, Math.ceil(el.offsetHeight)]));
  root.remove();
  return tall;
}
