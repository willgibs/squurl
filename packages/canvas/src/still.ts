/** A picture of a board: which things are on it, how large it comes out and at which scale. */

import { type Size, union, type Viewport } from "./geometry.ts";
import type { BoardNode, Box, NodeID } from "./model.ts";
import { drawnBox } from "./nodes.ts";
import { titleBox } from "./overlay.ts";
import { div } from "./stage.ts";
import { takeBox } from "./take.ts";
import { styleWords } from "./text.ts";

export interface StillWanted {
  /**
   * This frame alone, as a page: what it holds, cut at its edges, without the frame's own look. It is
   * longer where a caption under one of its pictures reaches past its foot.
   */
  frameId?: NodeID | undefined;
  /** This part of the board alone, as a page, whatever is given to be on it. */
  box?: Box | null | undefined;
  /** Pixels in the picture for one of the board's. */
  scale: number;
  /** No side of the picture is longer; it is drawn smaller instead. */
  maxSide: number;
  /** How tall words are drawn, whatever their box says (`wordHeights`). */
  tall?: ReadonlyMap<NodeID, number>;
}

export interface Still {
  nodes: readonly BoardNode[];
  /**
   * How the page looks at the board, and how large it is, in its own px: a little larger than the
   * picture, which is its top left part.
   */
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

/** What the frame holds, or everything. */
export function shownOn(nodes: Iterable<BoardNode>, frameId?: NodeID): BoardNode[] {
  const all = [...nodes];
  return frameId ? all.filter((n) => n.frameId === frameId) : all;
}

/**
 * The board as a screen would show it. Up to 1 the page is zoomed out, as the board on screen is, so
 * a frame's title stays large enough to read; above that it is the board at its own size on a screen
 * with more pixels. Null when there is nothing on it.
 */
export function still(all: Iterable<BoardNode>, want: StillWanted): Still | null {
  const known = [...all];
  const nodes = shownOn(known, want.frameId);
  const page = want.box ?? known.find((n) => n.id === want.frameId);
  const isPage = !!want.box || want.frameId !== undefined;
  const around = isPage ? alone(page && withCaptions(page, nodes)) : withRoom(nodes, want.tall);
  if (!around) return null;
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
  const side = (v: number) => Math.min(want.maxSide, Math.max(1, Math.round(v * scale)));
  const [width, height] = [side(b.w), side(b.h)];
  // Even and a little over, so that a screen with two pixels to a point can give every one of them.
  const even = (pixels: number) => Math.ceil(pixels / density / 2 + 1) * 2;
  // On whole px, so that what stands on them on the board does in the picture. A frame's edge is
  // the picture's, wherever it stands.
  const at = isPage ? (v: number) => -v * zoom : (v: number) => Math.round(-v * zoom);
  return {
    nodes,
    viewport: { zoom, x: at(b.x), y: at(b.y) },
    size: { w: even(width), h: even(height) },
    density,
    width,
    height,
    scale,
  };
}

/** The part of the board a picture of it at a scale shows. */
type Around = (scale: number) => Box;

function alone(page: Box | undefined): Around | null {
  return page ? () => page : null;
}

/** What a caption has to the edge of its page at least, in the board's px. */
const CAPTION_ROOM = 16;

/** A page down to the last of the captions whose picture ends on it. */
function withCaptions(page: Box, nodes: readonly BoardNode[]): Box {
  const foot = page.y + page.h;
  let to = foot;
  for (const n of nodes) {
    const caption = takeBox(n);
    if (!caption || n.y + n.h > foot || n.y + n.h <= page.y) continue;
    const end = caption.y + caption.h;
    if (end > foot) to = Math.max(to, end + CAPTION_ROOM);
  }
  return { x: page.x, y: page.y, w: page.w, h: to - page.y };
}

function withRoom(nodes: readonly BoardNode[], tall?: ReadonlyMap<NodeID, number>): Around | null {
  const things = union(
    nodes.map((n) => {
      const h = tall?.get(n.id);
      return n.text && h ? { x: n.x, y: n.y, w: n.w, h } : drawnBox(n);
    }),
  );
  if (!things) return null;
  return (scale) => {
    const titles = nodes.flatMap((n) => titleBox(n, Math.min(1, scale)) ?? []);
    const b = union([things, ...titles]) as Box;
    const room = Math.max(ROOM, Math.max(b.w, b.h) * ROOM_SHARE);
    return { x: b.x - room, y: b.y - room, w: b.w + room * 2, h: b.h + room * 2 };
  };
}

/** How tall the words are drawn, measured in `host`, which must be in the page. */
export const wordHeights = (host: HTMLElement, nodes: Iterable<BoardNode>): Map<NodeID, number> =>
  measured(host, nodes, "height");

/** How far the words go, in a box that may be wider: that of the longest line, at most the box's. */
export const wordWidths = (host: HTMLElement, nodes: Iterable<BoardNode>): Map<NodeID, number> =>
  measured(host, nodes, "width");

function measured(
  host: HTMLElement,
  nodes: Iterable<BoardNode>,
  side: "width" | "height",
): Map<NodeID, number> {
  const root = div("sq-board sq-board--still");
  root.style.visibility = "hidden";
  const drawn = [...nodes].flatMap((n) => {
    if (!n.text) return [];
    const el = div("sq-node sq-node--text");
    el.style[side === "width" ? "maxWidth" : "width"] = `${n.w}px`;
    const words = div("sq-node__words");
    styleWords(words, n.text);
    words.textContent = n.text.text;
    el.append(words);
    return [[n.id, el] as const];
  });
  root.append(...drawn.map(([, el]) => el));
  host.append(root);
  const read = (el: HTMLElement) => (side === "width" ? el.offsetWidth : el.offsetHeight);
  const found = new Map(drawn.map(([id, el]) => [id, Math.ceil(read(el))]));
  root.remove();
  return found;
}
