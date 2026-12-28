/**
 * What is drawn over the board and never on it: the rings around what is chosen, the handles, the
 * guides, the marquee, a thing's size, frame titles and marks. All of it keeps its size on screen
 * at any zoom. Elements are kept and moved, never made anew, so that a cursor over a handle or a
 * press on one is not lost between two frames.
 */

import { type Arrow, arrowOf, middleOf } from "./arrow.ts";
import {
  boxToScreen,
  containsPoint,
  type Handle,
  inflate,
  intersects,
  type Size,
  toScreen,
  union,
  type Viewport,
} from "./geometry.ts";
import { type Ink, type Inking, PLAIN } from "./ink.ts";
import type { BoardDoc, BoardNode, Box, NodeID, Point } from "./model.ts";
import { drawnBox } from "./nodes.ts";
import { div, type Guides, svg } from "./stage.ts";
import { takeBox } from "./take.ts";
import { clearInk, inkColor, SIZES, writeInk } from "./text.ts";

/** An arrow's own handles: its ends and the middle of its line. */
export type ArrowHandle = "from" | "to" | "bend";
export type AnyHandle = Handle | ArrowHandle;

export interface OverlayScene {
  doc: BoardDoc;
  viewport: Viewport;
  size: Size;
  selection: ReadonlySet<NodeID>;
  /** Where a thing is seen now, in the board's px. */
  seen(n: BoardNode): Box;
  /** The thing with keyboard focus, when that is to be shown. */
  focused: NodeID | null;
  editing: NodeID | null;
  cropping: NodeID | null;
  /** A gesture is on: `move` shows rings alone, `shape` also the size. */
  gesture: "none" | "move" | "shape" | "other";
  guides: Guides | null;
  marquee: Box | null;
  into: NodeID | null;
  /** The thing an agent has in hand. */
  held: NodeID | null;
  /** The board is worked on with the keyboard: what a pointer would find by being near is shown. */
  keys: boolean;
  /** The rings of what is chosen are drawn elsewhere: there are very many. */
  ringless?: boolean;
}

/** How far a ring stands from its thing, in screen px. */
export const RING_GAP = 3;
/** The corner radius of each kind on the board (--sq-radius-card, --sq-radius-cover). */
const radius = (n: BoardNode) => (n.frame ? 12 : n.text ? 2 : 10);
const HANDLES: readonly AnyHandle[] = [
  ...(["n", "e", "s", "w", "nw", "ne", "sw", "se"] as const),
  ...(["from", "to", "bend"] as const),
];
/** A side shorter than this on screen has no handle of its own. */
const SIDE_ROOM = 44;
/** A mark stands on a thing at least this large on screen, either way. */
const MARK_ROOM = 96;
/** How large a handle is to press; less on a small thing, whose middle is there to move it by. */
const REACH = 20;
const LEAST_REACH = 8;

/** Which handles a single thing has: corners resize, and edges crop a picture. */
export function handlesOf(n: BoardNode, doc: BoardDoc): readonly AnyHandle[] {
  const corners = ["nw", "ne", "sw", "se"] as const;
  if (n.arrow) return ["from", "to", "bend"];
  if (n.text) return ["e", "w"];
  if (n.item) {
    const item = doc.itemOf(n);
    // Nothing to crop in an empty place, nor in one whose picture is on its way out.
    if (!item || item.trashedAt !== undefined) return corners;
    return [...corners, "n", "e", "s", "w"];
  }
  return n.color || n.frame ? [...corners, "n", "e", "s", "w"] : corners;
}

function rounded(b: Box, r: number): string {
  const k = Math.min(r, b.w / 2, b.h / 2);
  const f = (v: number) => v.toFixed(2);
  const arc = (x: number, y: number) => `a${f(k)} ${f(k)} 0 0 1 ${f(x)} ${f(y)}`;
  return (
    `M${f(b.x + k)} ${f(b.y)}h${f(b.w - 2 * k)}${arc(k, k)}v${f(b.h - 2 * k)}${arc(-k, k)}` +
    `h${f(2 * k - b.w)}${arc(-k, -k)}v${f(2 * k - b.h)}${arc(k, -k)}z`
  );
}

export class Overlay {
  readonly root = div("sq-board__overlay");
  readonly #lines = svg("svg", "sq-board__lines");
  readonly #rings = svg("path", "sq-board__ring");
  readonly #focusGap = svg("path", "sq-board__focus-gap");
  readonly #focusLine = svg("path", "sq-board__focus-line");
  readonly #group = svg("path", "sq-board__group");
  readonly #into = svg("path", "sq-board__into");
  readonly #held = svg("path", "sq-board__held");
  readonly #guides = svg("path", "sq-board__guide");
  readonly #gaps = svg("path", "sq-board__gap");
  readonly #marquee = svg("path", "sq-board__marquee");
  readonly #handles = new Map<AnyHandle, HTMLDivElement>();
  readonly #pill = div("sq-board__size");
  /** The box around several things chosen, in screen px. */
  #several: Box | null = null;
  #pointer: Point | null = null;
  #keys = false;

  constructor() {
    this.root.setAttribute("aria-hidden", "true");
    this.#lines.append(this.#into, this.#marquee, this.#guides, this.#gaps, this.#focusGap);
    this.#lines.append(this.#focusLine, this.#rings, this.#group, this.#held);
    this.root.append(this.#lines);
    for (const h of HANDLES) {
      const el = div("sq-board__handle");
      el.dataset.handle = h;
      el.hidden = true;
      this.#handles.set(h, el);
      this.root.append(el);
    }
    this.#pill.hidden = true;
    this.root.append(this.#pill);
  }

  /** The pointer moved over the board, or left it (null). */
  hover(at: Point | null): void {
    this.#pointer = at;
    const near = at && this.#several && containsPoint(inflate(this.#several, 28), at);
    this.root.toggleAttribute("data-near", this.#keys || near === true);
  }

  draw(s: OverlayScene): void {
    const { doc, viewport: v, size, selection } = s;
    const view = { x: 0, y: 0, ...size };
    const box = (n: BoardNode) => boxToScreen(v, s.seen(n));
    const ring = (n: BoardNode, gap: number) =>
      rounded(inflate(box(n), gap), radius(n) * v.zoom + gap);

    const single = selection.size === 1 && !s.editing ? doc.get([...selection][0] as NodeID) : null;
    const rings: string[] = [];
    // The box of what is chosen, for one set of handles around several.
    const chosen: Box[] = [];
    for (const id of selection) {
      const n = doc.get(id);
      if (!n) continue;
      const b = box(n);
      chosen.push(b);
      // An arrow shows it is chosen along its own line.
      if (!s.ringless && !n.arrow && id !== s.editing && intersects(inflate(b, 8), view))
        rings.push(ring(n, RING_GAP));
    }
    const edited = s.editing ? doc.get(s.editing) : undefined;
    if (edited?.text) {
      const b = box(edited);
      rings.push(rounded({ x: b.x - 6, y: b.y - 3, w: b.w + 12, h: b.h + 10 }, 6));
    }
    const focused = s.focused ? doc.get(s.focused) : undefined;
    if (focused && !selection.has(focused.id)) rings.push(ring(focused, RING_GAP));
    path(this.#rings, rings.join(""));
    const outside = focused ? ring(focused, RING_GAP + 1.5) : "";
    path(this.#focusGap, outside);
    path(this.#focusLine, outside);
    const into = s.into ? doc.get(s.into) : undefined;
    path(this.#into, into ? ring(into, 0) : "");
    const held = s.held ? doc.get(s.held) : undefined;
    path(this.#held, held ? ring(held, 2.5) : "");
    this.#drawGuides(s.guides, v);
    path(this.#marquee, s.marquee ? rounded(boxToScreen(v, s.marquee), 0) : "");

    const steady = s.gesture === "none" || s.gesture === "shape";
    const around = steady && !s.editing ? union(chosen) : null;
    if (single?.arrow) this.#arrowHandles(steady ? moved(arrowOf(single, single.arrow), v) : null);
    else {
      const which = single
        ? s.cropping
          ? HANDLES.slice(0, 8)
          : handlesOf(single, doc)
        : undefined;
      this.#boxHandles(around, which ?? ["nw", "ne", "sw", "se"]);
    }
    this.#several = single ? null : around;
    path(this.#group, this.#several ? rounded(inflate(this.#several, RING_GAP), 2) : "");
    this.root.toggleAttribute("data-several", this.#several !== null && s.gesture === "none");
    this.#keys = s.keys;
    this.hover(this.#pointer);
    const sized = single && !single.arrow && !single.text ? single : null;
    // At rest a size is said only where it covers nothing.
    const size_ = sized && s.seen(sized);
    const caption = around && sized && takeBox(sized);
    // Under what the picture is here for, never on it.
    const foot = caption
      ? { ...around, h: Math.max(around.h, bottomOf(boxToScreen(v, caption)) - around.y) }
      : around;
    const said = foot && size_ && (s.gesture === "shape" || clearUnder(foot, s));
    this.#drawPill(said ? foot : null, size_);
    this.root.toggleAttribute("data-cropping", s.cropping !== null);
  }

  #drawGuides(guides: Guides | null, v: Viewport): void {
    let lines = "";
    for (const g of guides?.lines ?? []) {
      const [a, b] = [g.from, g.to].map((along) =>
        toScreen(v, g.axis === "x" ? { x: g.at, y: along } : { x: along, y: g.at }),
      ) as [Point, Point];
      const over = 8;
      lines +=
        g.axis === "x"
          ? `M${crisp(a.x)} ${a.y - over}V${b.y + over}`
          : `M${a.x - over} ${crisp(a.y)}H${b.x + over}`;
    }
    path(this.#guides, lines);
    let gaps = "";
    for (const g of guides?.gaps ?? []) {
      const [a, b] = [g.from, g.to].map((along) =>
        toScreen(v, g.axis === "x" ? { x: along, y: g.at } : { x: g.at, y: along }),
      ) as [Point, Point];
      // A bar across the space with a foot at each end.
      gaps +=
        g.axis === "x"
          ? `M${a.x} ${crisp(a.y)}H${b.x}M${a.x + 0.5} ${a.y - 4}v9M${b.x - 0.5} ${a.y - 4}v9`
          : `M${crisp(a.x)} ${a.y}V${b.y}M${a.x - 4} ${a.y + 0.5}h9M${a.x - 4} ${b.y - 0.5}h9`;
    }
    path(this.#gaps, gaps);
  }

  #boxHandles(around: Box | null, which: readonly AnyHandle[]): void {
    const short = around ? Math.min(around.w, around.h) : 0;
    const reach = Math.min(REACH, Math.max(LEAST_REACH, short * 0.4));
    this.root.style.setProperty("--sq-reach", `${Math.round(reach)}px`);
    const b = around && Math.max(around.w, around.h) >= REACH ? inflate(around, RING_GAP) : null;
    for (const [h, el] of this.#handles) {
      const side = h.length === 1;
      const long = h === "n" || h === "s" ? (b?.w ?? 0) : (b?.h ?? 0);
      const shown = b !== null && which.includes(h) && (!side || long >= SIDE_ROOM);
      if (el.hidden === shown) el.hidden = !shown;
      if (!shown) continue;
      // Corners sit a pixel inside the ring's, whose rounding would leave them in the air.
      const at = {
        x: h.includes("w")
          ? b.x + (side ? 0 : 1)
          : h.includes("e")
            ? b.x + b.w - (side ? 0 : 1)
            : b.x + b.w / 2,
        y: h.includes("n")
          ? b.y + (side ? 0 : 1)
          : h.includes("s")
            ? b.y + b.h - (side ? 0 : 1)
            : b.y + b.h / 2,
      };
      el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
  }

  #arrowHandles(a: Arrow | null): void {
    this.root.style.setProperty("--sq-reach", `${REACH}px`);
    for (const [h, el] of this.#handles) {
      const at = !a
        ? null
        : h === "from"
          ? a.from
          : h === "to"
            ? a.to
            : h === "bend"
              ? middleOf(a)
              : null;
      // On a short arrow the middle would lie under the ends.
      const room =
        a && (h !== "bend" || Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y) > SIDE_ROOM);
      el.hidden = !at || !room;
      if (at) el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
  }

  #drawPill(at: Box | null, size: Box | null): void {
    this.#pill.hidden = !at || !size;
    if (!at || !size) return;
    const text = `${Math.round(size.w)} × ${Math.round(size.h)}`;
    if (this.#pill.textContent !== text) this.#pill.textContent = text;
    // Centered by its own width in CSS, so drawing never reads layout.
    this.#pill.style.transform = `translate(${at.x + at.w / 2}px, ${at.y + at.h + 12}px) translateX(-50%)`;
  }
}

const bottomOf = (b: Box): number => b.y + b.h;

/** Whether there is room for a size under a box without covering another thing. */
function clearUnder(around: Box, s: OverlayScene): boolean {
  const at = { x: around.x + around.w / 2 - 36, y: around.y + around.h + 12, w: 72, h: 20 };
  for (const n of s.doc.nodes.values()) {
    if (n.frame || s.selection.has(n.id)) continue;
    if (intersects(boxToScreen(s.viewport, drawnBox(n)), at)) return false;
  }
  return true;
}

const crisp = (v: number) => Math.round(v - 0.5) + 0.5;

function moved(a: Arrow, v: Viewport): Arrow {
  return { from: toScreen(v, a.from), to: toScreen(v, a.to), bend: a.bend };
}

function path(el: SVGPathElement, d: string): void {
  if ((el.getAttribute("d") ?? "") !== d) el.setAttribute("d", d);
}

/** What says the ink for words over the board (`NodeLayer`). */
export interface InkOver {
  readonly inkTurn: number;
  inkOver(box: Box, font: number, now?: Ink | null): Inking;
}
interface Title {
  /** Where it stands; its shade is in this one, under the words. */
  el: HTMLDivElement;
  words: HTMLDivElement;
  ink: Inking;
  /** What its ink was chosen from. */
  from: readonly unknown[];
}
/** How wide a letter of a title runs, at the least, as a share of its font size. */
const TITLE_LETTER = 0.5;

/** The width a frame's title may take on a frame narrower than that, in screen px. */
const TITLE_LEAST = 48;
/** The line height of a title (`.sq-board__title`), as a share of its font size. */
const TITLE_LINE = 1.375;

/** A frame's title at a zoom, in screen px: never under 11, and how far it stands above its frame. */
function titleType(zoom: number): { font: number; gap: number } {
  return { font: Math.max(11, 16 * zoom), gap: Math.max(5, 10 * zoom) };
}

/** The most a frame's title can take above it, in the board's px at that zoom. */
export function titleBox(n: BoardNode, zoom: number): Box | null {
  if (!n.frame?.title) return null;
  const { font, gap } = titleType(zoom);
  const h = (font * TITLE_LINE + gap) / zoom;
  return { x: n.x, y: n.y - h, w: Math.max(TITLE_LEAST / zoom, n.w), h };
}

/** Frame titles and the marks items carry: words that keep a readable size at any zoom. */
export class Labels {
  readonly root = div("sq-board__labels");
  readonly #titles = new Map<NodeID, Title>();
  readonly #marks = new Map<NodeID, HTMLElement>();
  /** The title being typed. */
  editing: NodeID | null = null;

  /** The words of a frame's title. */
  titleOf(id: NodeID): HTMLDivElement | undefined {
    return this.#titles.get(id)?.words;
  }

  /** Gives titles the ink that reads on what they lie on, at the zoom they are drawn at. */
  ink({ doc, viewport: { zoom } }: Pick<OverlayScene, "doc" | "viewport">, over: InkOver): void {
    const { font, gap } = titleType(zoom);
    for (const [id, title] of this.#titles) {
      const n = doc.get(id);
      if (!n) continue;
      const { el, words } = title;
      const typed = this.editing === id;
      const text = words.textContent ?? "";
      const from = [n, zoom, text, typed, over.inkTurn];
      if (from.every((v, i) => v === title.from[i])) continue;
      const first = title.from.length === 0;
      title.from = from;
      const h = font * TITLE_LINE;
      const w = Math.min(Math.max(TITLE_LEAST, n.w * zoom), text.length * font * TITLE_LETTER);
      const box = { x: n.x, y: n.y - (h + gap) / zoom, w: w / zoom, h: h / zoom };
      const was = title.ink;
      const ink = over.inkOver(
        box,
        Math.min(font / zoom, SIZES.m.font),
        typed ? (was.ink ?? was.parts[0]?.ink) : null,
      );
      title.ink = ink;
      if (ink === PLAIN) {
        if (was !== PLAIN) clearInk(el, words);
        continue;
      }
      words.toggleAttribute(
        "data-settles",
        !first && ink.parts.length === 0 && was.parts.length === 0,
      );
      // Small type, quiet on the board itself, needs all of its ink on anything else.
      writeInk(el, words, ink, { as: (i) => inkColor(i, i === null && !typed), scale: zoom });
    }
  }

  draw(s: OverlayScene, marks: Iterable<[NodeID, HTMLElement]>): void {
    const { doc, viewport: v, size } = s;
    const view = inflate({ x: 0, y: 0, ...size }, 40);
    const { font, gap } = titleType(v.zoom);
    const seen = new Set<NodeID>();
    for (const n of doc.nodes.values()) {
      if (!n.frame) continue;
      const b = boxToScreen(v, s.seen(n));
      const { title } = n.frame;
      const chosen = s.selection.has(n.id);
      if (!intersects(b, view) || (!title && !chosen && this.editing !== n.id)) continue;
      seen.add(n.id);
      let t = this.#titles.get(n.id);
      if (!t) {
        const [el, words] = [div("sq-board__title"), div("sq-board__title-words")];
        el.dataset.nodeId = n.id;
        el.dataset.title = "";
        // The frame itself says its title; only one being typed is there to be read.
        words.setAttribute("aria-hidden", "true");
        el.append(words);
        t = { el, words, ink: PLAIN, from: [] };
        this.#titles.set(n.id, t);
        this.root.append(el);
      }
      const { el, words } = t;
      el.style.transform = `translate(${b.x}px, ${b.y - gap}px) translateY(-100%)`;
      words.style.maxWidth = `${Math.max(TITLE_LEAST, b.w)}px`;
      const px = `${font}px`;
      if (el.style.fontSize !== px) el.style.fontSize = px;
      if (this.editing === n.id) continue;
      el.toggleAttribute("data-unnamed", !title);
      const text = title || "Untitled";
      if (words.textContent !== text) words.textContent = text;
    }
    for (const [id, { el }] of this.#titles) {
      if (seen.has(id)) continue;
      el.remove();
      this.#titles.delete(id);
    }
    const left = new Set(this.#marks.keys());
    for (const [id, el] of marks) {
      const n = doc.get(id);
      if (!n) continue;
      left.delete(id);
      const had = this.#marks.get(id);
      if (had !== el) {
        had?.remove();
        el.classList.add("sq-board__mark");
        el.setAttribute("aria-hidden", "true");
        this.#marks.set(id, el);
        this.root.append(el);
      }
      const b = boxToScreen(v, s.seen(n));
      // A small picture is left whole: it is faint already, and a mark would cover most of it.
      const room = b.w >= MARK_ROOM && b.h >= MARK_ROOM;
      el.hidden = !room;
      if (!room) continue;
      el.style.maxWidth = `${b.w - 20}px`;
      // Its words take this much, as its maker said: where that is most of the picture's width, or
      // more, its icon stands alone.
      const { needs } = el.dataset;
      if (needs) el.toggleAttribute("data-tight", b.w * 0.7 < Number(needs));
      el.style.transform = `translate(${b.x + 10}px, ${b.y + b.h - 10}px) translateY(-100%)`;
    }
    for (const id of left) {
      this.#marks.get(id)?.remove();
      this.#marks.delete(id);
    }
  }
}
