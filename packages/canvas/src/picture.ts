/**
 * A board only to be looked at: a cover in the list (from `Board.preview`), or the whole of one
 * for a picture of it. Drawn by the same code as the board itself, so they never differ.
 */

import type { DrawItem } from "./faces.ts";
import { fitBox, type Insets, type Size, union, type Viewport } from "./geometry.ts";
import { BoardDoc, type BoardItem, type BoardNode } from "./model.ts";
import { drawnBox, NodeLayer } from "./nodes.ts";
import { Labels } from "./overlay.ts";
import { div } from "./stage.ts";

export interface BoardPictureOptions {
  draw: DrawItem;
  size: Size;
  /** Room around the things, in screen px (default 16 each side). */
  insets?: Insets;
  /** Frame titles and the hex on colors: in a picture of a board, too small to read on a cover. */
  words?: boolean;
  /** A fixed view instead of one that shows everything. */
  viewport?: Viewport;
  /** Pixels in the picture for one of the page's px, where it becomes one (`still`). */
  density?: number;
}

const NOTHING = new Set<never>();
const ROOM: Insets = { top: 16, right: 16, bottom: 16, left: 16 };

/** How a picture of these things is looked at: all of them in view, never larger than life. */
export function pictureViewport(
  nodes: Iterable<BoardNode>,
  size: Size,
  insets: Insets = ROOM,
): Viewport {
  return fitBox(union([...nodes].map(drawnBox)) ?? { x: 0, y: 0, w: 1, h: 1 }, size, insets);
}

export class BoardPicture {
  readonly root = div("sq-board sq-board--still");
  readonly #layer: NodeLayer;
  readonly #labels = new Labels();
  readonly #opts: BoardPictureOptions;
  #doc = new BoardDoc();
  #size: Size;

  constructor(host: HTMLElement, opts: BoardPictureOptions) {
    this.#opts = opts;
    this.#size = opts.size;
    this.root.setAttribute("aria-hidden", "true");
    this.root.inert = true;
    this.root.toggleAttribute("data-wordless", !opts.words);
    // Nothing fades in where the first frame is the picture.
    this.root.toggleAttribute("data-at-once", opts.density !== undefined);
    this.#layer = new NodeLayer({
      uid: `sq-picture-${Math.random().toString(36).slice(2, 8)}`,
      draw: opts.draw,
      budget: Number.POSITIVE_INFINITY,
      measured: () => {},
      density: opts.density,
    });
    this.root.append(this.#layer.world, this.#labels.root);
    host.append(this.root);
  }

  show(nodes: Iterable<BoardNode>, items: Iterable<BoardItem>): void {
    this.#doc = BoardDoc.of(nodes, items);
    this.#draw();
  }
  resize(size: Size): void {
    this.#size = size;
    this.#draw();
  }

  #draw(): void {
    const doc = this.#doc;
    const viewport =
      this.#opts.viewport ?? pictureViewport(doc.nodes.values(), this.#size, this.#opts.insets);
    const { x, y, zoom } = viewport;
    this.#layer.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    const scene = { doc, viewport, size: this.#size, selection: NOTHING, lift: null };
    this.#layer.cull(
      {
        ...scene,
        pinned: NOTHING,
        reading: new Map(),
        raised: NOTHING,
        held: NOTHING,
        kept: NOTHING,
        far: null,
      },
      true,
      true,
    );
    if (!this.#opts.words) return;
    this.#labels.draw(
      {
        ...scene,
        seen: (n) => n,
        focused: null,
        editing: null,
        cropping: null,
        gesture: "none",
        guides: null,
        marquee: null,
        into: null,
        held: null,
        keys: false,
      },
      [],
    );
  }

  destroy(): void {
    this.#layer.destroy();
    this.root.remove();
  }
}
