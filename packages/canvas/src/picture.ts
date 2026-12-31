/**
 * A board only to be looked at: a cover in the list (from `Board.preview`), or the whole of one
 * for a picture of it. Drawn by the same code as the board itself, so they never differ.
 */

import type { DrawItem } from "./faces.ts";
import { FAR, FarLayer } from "./far.ts";
import { squaredOn } from "./framing.ts";
import { fitBox, type Insets, type Size, union, type Viewport } from "./geometry.ts";
import { BoardDoc, type BoardItem, type BoardNode, type Box, boxOf } from "./model.ts";
import { drawnBox, NodeLayer } from "./nodes.ts";
import { Labels } from "./overlay.ts";
import type { LiftedOf } from "./solids.ts";
import { div } from "./stage.ts";

export interface BoardPictureOptions {
  draw: DrawItem;
  size: Size;
  /** Room around the things, in screen px (default 16 each side). */
  insets?: Insets;
  /** Frame titles and the hex on colors: in a picture of a board, too small to read on a cover. */
  words?: boolean;
  /**
   * As Present shows it: no titles, and nothing that is said to the board's owner alone, such as
   * where an item was deleted.
   */
  presented?: boolean;
  /** The frame it is a page of: what reaches a corner of it has a square one there. */
  page?: Box;
  /** A fixed view instead of one that shows everything. */
  viewport?: Viewport;
  /** Pixels in the picture for one of the page's px, where it becomes one (`still`). */
  density?: number;
  /**
   * For a picture of many things that is shown small: they are drawn on one canvas, as a board seen
   * from far is (far.ts), from the addresses of their smallest pictures. `shown` is the size it is
   * seen at, for one of its own.
   */
  far?: {
    small(item: BoardItem): string | null;
    whole?(item: BoardItem): boolean;
    shown: number;
  };
  /** The address of what is lifted out of a picture (`PictureOptions.lifted`). */
  lifted?: LiftedOf;
  /** It will be looked at from several places (`look`): all of it is in the page from the start. */
  whole?: boolean;
  /** The address of a small picture of an item, to see how light it is under words. */
  small?(item: BoardItem): string | null;
}

/** The most texts of a picture shown small: past it only the largest, the rest being mere lines. */
const WORDS_MOST = 200;

const NOTHING = new Set<never>();
const ROOM: Insets = { top: 16, right: 16, bottom: 16, left: 16 };

/** How a picture of these things is looked at: all of them in view, never larger than life. */
export function pictureViewport(
  nodes: Iterable<BoardNode>,
  size: Size,
  insets: Insets = ROOM,
): Viewport {
  // Captions are left out: on a cover they are not drawn.
  const boxes = [...nodes].map((n) => (n.arrow ? drawnBox(n) : boxOf(n)));
  return fitBox(union(boxes) ?? { x: 0, y: 0, w: 1, h: 1 }, size, insets);
}

export class BoardPicture {
  readonly root = div("sq-board sq-board--still");
  readonly #layer: NodeLayer;
  readonly #labels = new Labels();
  readonly #opts: BoardPictureOptions;
  readonly #far: FarLayer | null;
  /** All that is in the picture, and what of it is elements. */
  #all = new BoardDoc();
  #doc = new BoardDoc();
  #size: Size;
  #look: Viewport | undefined;
  readonly #waiting: (() => void)[] = [];

  constructor(host: HTMLElement, opts: BoardPictureOptions) {
    this.#opts = opts;
    this.#size = opts.size;
    this.#look = opts.viewport;
    this.root.setAttribute("aria-hidden", "true");
    this.root.inert = true;
    this.root.toggleAttribute("data-wordless", !opts.words);
    if (opts.presented) this.root.dataset.presenting = "";
    // Nothing fades in where the first frame is the picture.
    this.root.toggleAttribute("data-at-once", opts.density !== undefined);
    this.#layer = new NodeLayer({
      uid: `sq-picture-${Math.random().toString(36).slice(2, 8)}`,
      draw: opts.draw,
      budget: Number.POSITIVE_INFINITY,
      measured: () => this.#ink(),
      small: (item) => (opts.small ?? opts.far?.small)?.(item) ?? null,
      lifted: opts.lifted,
      whole: opts.far?.whole,
      density: opts.density,
    });
    this.#far = opts.far
      ? new FarLayer(opts.far.small, () => this.#drawFar(), opts.far.whole, opts.lifted)
      : null;
    this.root.append(
      ...(this.#far ? [this.#far.canvas] : []),
      this.#layer.world,
      this.#labels.root,
    );
    host.append(this.root);
  }

  show(nodes: Iterable<BoardNode>, items: Iterable<BoardItem>): void {
    this.#all = BoardDoc.of(nodes, items);
    this.#doc = this.#isFar ? largestWords(this.#all) : this.#all;
    this.#draw();
  }
  resize(size: Size): void {
    this.#size = size;
    this.#draw();
  }

  /** Looks at the same things, drawn as they were, from elsewhere: for one that is `whole`. */
  look(viewport: Viewport, size: Size): void {
    this.#look = viewport;
    this.#size = size;
    if (this.#isFar) this.#draw();
    else this.#layer.world.style.transform = placed(viewport);
  }

  /** Colors are read from the page's tokens: again once the picture stands on another ground. */
  refresh(): void {
    this.#far?.refresh();
    this.#layer.inkAgain();
    this.#ink();
  }

  /** Once every picture under words is read, for one that is taken as soon as it is drawn. */
  async inked(): Promise<void> {
    this.#layer.measure();
    this.#ink();
    if (this.#layer.reading) await new Promise<void>((done) => this.#waiting.push(done));
  }

  #ink(): void {
    this.#layer.ink(this.#all, false);
    // Arrows are drawn there in the inks this found.
    this.#drawFar();
    this.#labels.ink({ doc: this.#doc, viewport: this.#viewport }, this.#layer);
    if (this.#layer.reading) return;
    for (const done of this.#waiting.splice(0)) done();
  }

  get #isFar(): boolean {
    return this.#far !== null && this.#all.nodes.size > FAR;
  }

  get #viewport(): Viewport {
    const { insets } = this.#opts;
    return this.#look ?? pictureViewport(this.#all.nodes.values(), this.#size, insets);
  }

  #drawFar(): void {
    if (!this.#far || !this.#opts.far || !this.#isFar) return;
    const { shown } = this.#opts.far;
    const { x, y, zoom } = this.#viewport;
    this.#far.draw({
      doc: this.#all,
      viewport: { x: x * shown, y: y * shown, zoom: zoom * shown },
      size: { w: this.#size.w * shown, h: this.#size.h * shown },
      seen: (n) => n,
      strokes: this.#layer.strokesOf,
      still: true,
      fine: true,
      rings: null,
    });
  }

  #draw(): void {
    const doc = this.#doc;
    const viewport = this.#viewport;
    this.#layer.world.style.transform = placed(viewport);
    const scene = { doc, viewport, size: this.#size, selection: NOTHING, lift: null };
    this.#layer.cull(
      {
        ...scene,
        pinned: this.#opts.whole ? new Set(doc.nodes.keys()) : NOTHING,
        reading: new Map(),
        raised: NOTHING,
        held: NOTHING,
        kept: NOTHING,
        far: null,
      },
      true,
      true,
    );
    const { page } = this.#opts;
    if (page)
      for (const [id, corners] of squaredOn(page, doc.nodes.keys(), doc)) {
        const el = this.#layer.mounted.get(id)?.el;
        if (el) el.dataset.square = corners;
      }
    if (!this.#opts.words || this.#opts.presented) {
      this.#ink();
      return;
    }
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
    this.#ink();
  }

  destroy(): void {
    this.#far?.hide();
    this.#layer.destroy();
    this.root.remove();
  }
}

const placed = ({ x, y, zoom }: Viewport) => `translate(${x}px, ${y}px) scale(${zoom})`;

function largestWords(doc: BoardDoc): BoardDoc {
  const words = [...doc.nodes.values()].filter((n) => n.text);
  if (words.length > WORDS_MOST) words.sort((a, b) => b.w * b.h - a.w * a.h);
  return BoardDoc.of(words.slice(0, WORDS_MOST));
}
