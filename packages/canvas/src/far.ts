/**
 * The board from far away. Past a hundred or so things in view, a page made of elements repaints
 * too slowly to follow a hand (measured in WebKit: 300 pictures take 200 ms), so the board draws
 * them itself on one canvas: pictures from small copies gathered on a few sheets, everything else
 * as its plain shape. Words stay elements. Nothing here can be told from the elements at that size.
 */

import { isPage, pageFoot } from "@squurl/api/page-card";
import {
  ARROW_WIDTH,
  arrowBounds,
  arrowOf,
  pieceLines,
  piecePath,
  SHADE,
  shadeOf,
} from "./arrow.ts";
import { screenPixels } from "./density.ts";
import { boxToScreen, intersects, type Size, type Viewport } from "./geometry.ts";
import { hexOf, type Ink, type Stroke } from "./ink.ts";
import { liftKey } from "./lift.ts";
import type { BoardDoc, BoardItem, BoardNode, Box, NodeID } from "./model.ts";
import type { LiftedOf } from "./solids.ts";

/** More things than this in view are drawn from far; with fewer than NEAR, once the view is still,
 * they are elements again. */
export const FAR = 120;
export const NEAR = 90;

const SHEET = 2048;
const CELLS = [32, 64, 128, 256] as const;
/** Pictures being fetched and made small at once: more while nothing moves that could stutter. */
const AT_ONCE = 12;
const AT_ONCE_STILL = 48;
/** Those that come are shown together this often: to draw a full board takes as long as twenty. */
const SHOW_MS = 50;

interface Slot {
  sheet: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Small copies of pictures, `cell` px at most on a side, on as few sheets as they need. */
class Sheets {
  readonly cell: number;
  readonly slots = new Map<string, Slot>();
  #sheet: CanvasRenderingContext2D | null = null;
  #next = 0;

  constructor(cell: number) {
    this.cell = cell;
  }

  /**
   * Keeps a copy of the part of a picture that shows, its corners rounded as on the board. `foot`:
   * how much of the thing's height is no picture; what shows above it is the picture's top. `whole`:
   * it is not cut where the shapes differ, and its color shows beside it.
   */
  add(
    key: string,
    img: HTMLImageElement,
    n: BoardNode,
    foot: number,
    color: number | undefined,
    whole: boolean,
    clear: boolean,
  ): void {
    const across = Math.floor(SHEET / this.cell);
    if (!this.#sheet || this.#next === across * across) {
      const sheet = document.createElement("canvas");
      sheet.width = SHEET;
      sheet.height = SHEET;
      this.#sheet = sheet.getContext("2d");
      this.#next = 0;
    }
    const g = this.#sheet;
    if (!g) return;
    const x = (this.#next % across) * this.cell + 1;
    const y = Math.floor(this.#next / across) * this.cell + 1;
    this.#next += 1;
    const high = n.h - foot;
    const k = (this.cell - 2) / Math.max(n.w, high);
    const [w, h] = [Math.max(1, Math.round(n.w * k)), Math.max(1, Math.round(high * k))];
    const crop = n.item?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const [iw, ih] = [img.naturalWidth * crop.w, img.naturalHeight * crop.h];
    // Cut evenly where the shapes differ, as object-fit: cover.
    const fit = Math[whole ? "max" : "min"](iw / n.w, ih / high);
    const [sw, sh] = [n.w * fit, high * fit];
    const sx = img.naturalWidth * crop.x + (iw - sw) / 2;
    const sy = foot > 0 ? 0 : img.naturalHeight * crop.y + (ih - sh) / 2;
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, foot > 0 ? [10 * k, 10 * k, 0, 0] : clear ? 0 : 10 * k);
    g.clip();
    g.imageSmoothingQuality = "high";
    // What is clear in it shows its color, as from near.
    if (color !== undefined) {
      g.fillStyle = hexOf(color);
      g.fillRect(x, y, w, h);
    }
    g.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    g.restore();
    this.slots.set(key, { sheet: g.canvas, x, y, w, h });
  }
}

/** Of a lifted thing, on the longer side of the picture it is from. */
const LIFTED_PIXELS = 512;

type Inks = Record<"raised" | "fill" | "line" | "ink" | "accent" | Ink, string>;

export interface FarScene {
  doc: BoardDoc;
  viewport: Viewport;
  size: Size;
  seen(n: BoardNode): Box;
  /** The pieces of an arrow, each in its ink. */
  strokes(n: BoardNode): readonly Stroke[];
  /** The view is still and nothing is in the hand. */
  still: boolean;
  /** Seen for a while and never moved: the larger pictures are to be sharp as well. */
  fine?: boolean;
  /** These are not shown now. */
  without?: ReadonlySet<NodeID>;
  /** Rings drawn here, when there are too many for the overlay. */
  rings: ReadonlySet<NodeID> | null;
}

export class FarLayer {
  readonly canvas = document.createElement("canvas");
  readonly #g: CanvasRenderingContext2D | null;
  /** The smallest picture of an item; null for one without. */
  readonly #small: (item: BoardItem) => string | null;
  readonly #whole: (item: BoardItem) => boolean;
  readonly #lifted: LiftedOf | undefined;
  readonly #redraw: () => void;
  #sheets: Sheets | null = null;
  /** The copies made for another size, shown until there are new ones. */
  #before: Sheets | null = null;
  readonly #failed = new Set<string>();
  readonly #loading = new Set<string>();
  /** What the last frame drawn still lacked, and how far it has been asked for. */
  #wanted: readonly { n: BoardNode; key: string }[] = [];
  #asked = 0;
  #doc: BoardDoc | null = null;
  #most = AT_ONCE;
  #show: ReturnType<typeof setTimeout> | undefined;
  #inks: Inks | null = null;

  constructor(
    small: (item: BoardItem) => string | null,
    redraw: () => void,
    whole: (item: BoardItem) => boolean = () => false,
    lifted?: LiftedOf,
  ) {
    this.#small = small;
    this.#whole = whole;
    this.#lifted = lifted;
    this.#redraw = redraw;
    this.canvas.className = "sq-board__far";
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.hidden = true;
    this.#g = this.canvas.getContext("2d");
  }

  /** Whether a thing looks here as it does up close, so that its element may go. */
  has(n: BoardNode, doc: BoardDoc): boolean {
    const key = this.#key(n, doc);
    return key === null || this.#failed.has(key) || this.#slot(key) !== undefined;
  }

  /** Pictures are still being made small. */
  get loading(): boolean {
    return !this.canvas.hidden && this.#loading.size > 0;
  }

  /** Colors are read from the page's tokens; again after the scheme may have changed. */
  refresh(): void {
    this.#inks = null;
  }

  hide(): void {
    if (this.canvas.hidden) return;
    this.canvas.hidden = true;
    this.#sheets = null;
    this.#before = null;
    this.#wanted = [];
    this.#doc = null;
  }

  draw({ doc, viewport: v, size, seen, strokes, still, fine, without, rings }: FarScene): void {
    const g = this.#g;
    if (!g) return;
    const { canvas } = this;
    canvas.hidden = false;
    const dpr = screenPixels();
    const [w, h] = [Math.round(size.w * dpr), Math.round(size.h * dpr)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const inks = this.#colors();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const view = { x: 0, y: 0, ...size };
    const wanted: { n: BoardNode; key: string }[] = [];
    let sides = 0;
    let pictures = 0;
    for (const id of doc.paint) {
      const n = doc.nodes.get(id) as BoardNode;
      if (n.text || without?.has(id)) continue;
      const at = seen(n);
      if (n.arrow) {
        // Its bow may leave its box.
        const bounds = arrowBounds(arrowOf(at, n.arrow));
        if (intersects(boxToScreen(v, bounds), view)) this.#arrow(g, n, v, at, strokes(n), inks);
        continue;
      }
      const b = boxToScreen(v, at);
      if (!intersects(b, view)) continue;
      const item = doc.itemOf(n);
      const key = this.#key(n, doc);
      if (key === null) {
        const fill = n.color ? n.color.color : n.frame || item ? inks.raised : inks.fill;
        this.#plain(g, b, fill, (n.frame ? 12 : 10) * v.zoom, n.color ? null : inks.line);
        continue;
      }
      sides += Math.max(b.w, b.h);
      pictures += 1;
      g.globalAlpha = item?.trashedAt === undefined ? 1 : 0.4;
      const slot = this.#slot(key);
      const foot = item && isPage(item) ? pageFoot(n) * v.zoom : 0;
      if (foot > 0) this.#plain(g, b, inks.raised, 10 * v.zoom, inks.line);
      if (slot) {
        g.drawImage(slot.sheet, slot.x, slot.y, slot.w, slot.h, b.x, b.y, b.w, b.h - foot);
      } else if (!this.#cut(n, item)) {
        const color = item?.color;
        const fill = color === undefined ? inks.fill : hexOf(color);
        this.#plain(g, { ...b, h: b.h - foot }, fill, 10 * v.zoom, null);
      }
      if (!this.#sheets?.slots.has(key)) wanted.push({ n, key });
      g.globalAlpha = 1;
    }
    if (rings) this.#rings(g, rings, doc, v, seen, inks.accent);
    if (pictures > 0) {
      const side = (sides / pictures) * dpr * (fine ? 2.5 : 1);
      this.#fetch(wanted, doc, side, still);
    }
  }

  #key(n: BoardNode, doc: BoardDoc): string | null {
    const item = doc.itemOf(n);
    if (!item || item.width === 0 || this.#small(item) === null) return null;
    const c = n.item?.crop;
    const shape = Math.round((n.w / Math.max(n.h, 1)) * 50);
    const cut = this.#cut(n, item) && n.item?.lift ? liftKey(n.item.lift) : "";
    return `${item.id}/${item.color ?? ""}/${shape}/${c ? [c.x, c.y, c.w, c.h].map((f) => f.toFixed(3)).join() : ""}/${cut}`;
  }
  /** The address of what is lifted out of a picture; null for one with its ground. */
  #cut(n: BoardNode, item: BoardItem | undefined): string | null {
    const lift = n.item?.lift;
    return (item && lift && this.#lifted?.(item, lift, LIFTED_PIXELS)) || null;
  }
  #slot(key: string): Slot | undefined {
    return this.#sheets?.slots.get(key) ?? this.#before?.slots.get(key);
  }

  /** Gets what is missing, a few at a time, at the size things have now. */
  #fetch(
    wanted: { n: BoardNode; key: string }[],
    doc: BoardDoc,
    side: number,
    still: boolean,
  ): void {
    const cell = CELLS.find((c) => c >= side * 0.8) ?? 256;
    // A size up is needed at once to look right; a size down only saves room, and new sheets hold
    // up a frame or two: that waits until nothing moves.
    if (!this.#sheets || cell > this.#sheets.cell || (still && cell * 2 < this.#sheets.cell)) {
      if (this.#sheets?.slots.size) this.#before = this.#sheets;
      this.#sheets = new Sheets(cell);
    }
    if (wanted.length === 0) this.#before = null;
    this.#wanted = wanted;
    this.#asked = 0;
    this.#doc = doc;
    this.#most = still ? AT_ONCE_STILL : AT_ONCE;
    this.#next();
  }

  /** The next pictures as soon as there is room for them: a frame may be a long time off. */
  #next(): void {
    const sheets = this.#sheets;
    if (!sheets) return;
    for (; this.#asked < this.#wanted.length; this.#asked++) {
      if (this.#loading.size >= this.#most) return;
      const { n, key } = this.#wanted[this.#asked] as { n: BoardNode; key: string };
      const item = this.#doc?.itemOf(n);
      const cut = this.#cut(n, item);
      const src = cut ?? (item && this.#small(item));
      if (!src || this.#loading.has(key) || this.#failed.has(key) || sheets.slots.has(key))
        continue;
      this.#loading.add(key);
      const img = new Image();
      img.src = src;
      img
        .decode()
        .then(
          () => {
            if (this.#sheets === sheets)
              sheets.add(
                key,
                img,
                n,
                item && isPage(item) ? pageFoot(n) : 0,
                cut ? undefined : item?.color,
                item !== undefined && !n.item?.crop && this.#whole(item),
                cut !== null,
              );
          },
          () => this.#failed.add(key),
        )
        .finally(() => {
          this.#loading.delete(key);
          if (this.canvas.hidden) return;
          this.#next();
          this.#show ??= setTimeout(() => {
            this.#show = undefined;
            if (!this.canvas.hidden) this.#redraw();
          }, SHOW_MS);
        });
    }
  }

  #plain(g: CanvasRenderingContext2D, b: Box, fill: string, r: number, line: string | null): void {
    g.fillStyle = fill;
    if (r < 1.5) {
      // Too small for an edge to show. A stroke here would draw the last path made once more: with
      // everything chosen that is all the rings, again for each thing.
      g.fillRect(b.x, b.y, b.w, b.h);
      return;
    }
    g.beginPath();
    g.roundRect(b.x, b.y, b.w, b.h, Math.min(r, b.w / 2, b.h / 2));
    g.fill();
    if (!line) return;
    g.strokeStyle = line;
    g.lineWidth = 0.5;
    g.stroke();
  }

  #arrow(
    g: CanvasRenderingContext2D,
    n: BoardNode,
    v: Viewport,
    b: Box,
    strokes: readonly Stroke[],
    inks: Inks,
  ): void {
    if (!n.arrow) return;
    const a = arrowOf(b, n.arrow);
    g.save();
    g.translate(b.x * v.zoom + v.x, b.y * v.zoom + v.y);
    g.scale(v.zoom, v.zoom);
    g.lineJoin = "round";
    g.lineCap = "butt";
    for (const s of strokes) {
      if (!s.soft) continue;
      const path = new Path2D(piecePath(a, s, b));
      g.strokeStyle = shadeOf(s.ink);
      for (const { width, alpha } of SHADE) {
        g.globalAlpha = alpha;
        g.lineWidth = width;
        g.stroke(path);
      }
    }
    g.globalAlpha = 1;
    g.lineWidth = Math.max(0.75 / v.zoom, ARROW_WIDTH);
    for (const s of strokes) {
      g.strokeStyle = inks[s.ink ?? "ink"];
      for (const { d, round } of pieceLines(a, s, b)) {
        g.lineCap = round ? "round" : "butt";
        g.stroke(new Path2D(d));
      }
    }
    g.restore();
  }

  #rings(
    g: CanvasRenderingContext2D,
    ids: ReadonlySet<NodeID>,
    doc: BoardDoc,
    v: Viewport,
    seen: FarScene["seen"],
    accent: string,
  ): void {
    g.strokeStyle = accent;
    g.lineWidth = 1.5;
    g.beginPath();
    for (const id of ids) {
      const n = doc.nodes.get(id);
      if (!n || n.arrow) continue;
      const b = boxToScreen(v, seen(n));
      g.rect(b.x - 1.5, b.y - 1.5, b.w + 3, b.h + 3);
    }
    g.stroke();
  }

  #colors(): Inks {
    if (this.#inks) return this.#inks;
    const style = getComputedStyle(this.canvas);
    const read = (name: string) => style.getPropertyValue(name).trim() || "#888888";
    this.#inks = {
      raised: read("--sq-surface-raised"),
      fill: read("--sq-fill-control"),
      line: read("--sq-line-outline"),
      ink: read("--sq-text-primary"),
      accent: read("--sq-accent"),
      light: read("--sq-ref-grey-dark-text"),
      dark: read("--sq-ref-grey-900"),
    };
    return this.#inks;
  }
}
