/**
 * The things on the board as DOM: only what is in or near the view, mounted a few dozen a frame,
 * each written only when something about it changed.
 */

import { takeCaption } from "@squurl/api/board-take";
import { arrowBounds, arrowOf, arrowPath, pieceLines, piecePath, SHADE, shadeOf } from "./arrow.ts";
import { screenPixels } from "./density.ts";
import type { DrawItem, ItemFace, ItemPlace } from "./faces.ts";
import {
  containsBox,
  inflate,
  intersects,
  type Size,
  union,
  type Viewport,
  visible,
} from "./geometry.ts";
import { Glides } from "./glide.ts";
import {
  type Ground,
  Grounds,
  groundsOf,
  hexInk,
  type Ink,
  type Inking,
  inkAlong,
  inkOn,
  PLAIN,
  runOf,
  type Stroke,
  WHOLE,
} from "./ink.ts";
import {
  BoardDoc,
  type BoardItem,
  type BoardNode,
  type Box,
  boxOf,
  hasPicture,
  kindOf,
  kindWord,
  type NodeID,
  nameOf,
  type Point,
} from "./model.ts";
import { Samples } from "./samples.ts";
import { type LiftedOf, Solids } from "./solids.ts";
import { div, type Lift, svg } from "./stage.ts";
import { plateTo, TAKE_FONT, takeBox, writeTake } from "./take.ts";
import { inkColor, SIZES, styleWords, writeInk } from "./text.ts";

export interface Mounted {
  readonly el: HTMLDivElement;
  readonly look: string;
  /** Where the host draws, or the words themselves. */
  readonly inner: HTMLElement;
  node: BoardNode | null;
  item: BoardItem | undefined;
  /** Which asking of the host its name is from (`nameAgain`). */
  named: number;
  face: ItemFace | null;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  pixels: number;
  selected: boolean;
  lifted: boolean;
  position: number;
  total: number;
  /** The ink of words (`ink`), and what it was chosen from: null for what is not read yet. */
  ink: Inking | null;
  inkFrom: readonly unknown[];
  /** An arrow's pieces, each in its ink. */
  strokes: readonly Stroke[];
  /** What a picture is for, under it. */
  take: HTMLElement | null;
}

/** A set, or the keys of a map: only asked whether it has one. */
export interface Has {
  has(id: NodeID): boolean;
}

export interface NodeScene {
  doc: BoardDoc;
  viewport: Viewport;
  size: Size;
  selection: ReadonlySet<NodeID>;
  lift: Lift | null;
  /** Kept in the page wherever they are: what has focus, what is being edited. */
  pinned: ReadonlySet<NodeID>;
  /** Where each thing comes when read aloud, from 1. */
  reading: ReadonlyMap<NodeID, number>;
  /** Drawn in front of everything: what is dropped lands on top. */
  raised: Has;
  /** In the hand: moved, or brought in from outside. */
  held: Has;
  /** Places for what is being saved. */
  kept: Has;
  /**
   * Set while the board is drawn from far (far.ts): whether a thing looks right there. Then only
   * words are elements, and what is pinned.
   */
  far: ((n: BoardNode) => boolean) | null;
  /** The far drawing still lies under the elements that take over from it: they need not hurry. */
  under?: boolean;
  /** The view is on its way: elements come several at once and none goes (`cull`). */
  moving?: boolean;
  /**
   * On a flight over many things: what is an element stays, and only what is pinned comes. The rest
   * is drawn from far, but for words, which nobody could read as they pass.
   */
  flying?: boolean;
  /** The zoom a thing will be seen at next, where that is known: its picture is as sharp already. */
  zoomOf?: ((id: NodeID) => number | undefined) | undefined;
}

export interface NodeLayerOptions {
  uid: string;
  draw: DrawItem;
  name?: ((item: BoardItem) => string | undefined) | undefined;
  /** Most things put in the page in one frame. */
  budget: number;
  /** Words came out taller or shorter than their box said, or what lies under some is known. */
  measured(): void;
  /** The address of the smallest picture of an item, to see how light it is under words. */
  small?: ((item: BoardItem) => string | null) | undefined;
  /** The address of what is lifted out of a picture, to see where it is solid. */
  lifted?: LiftedOf | undefined;
  /** Whether a picture is never cut to its box, unless a person cropped it. */
  whole?: ((item: BoardItem) => boolean) | undefined;
  /**
   * The pixels one of the page's px takes, for a picture of the board: each of its pictures is then
   * asked for at just the size it takes. Without it the screen's, in steps.
   */
  density?: number | undefined;
}

/** What stays in the page around the view, as a share of the view's size on each side. */
const AROUND = 0.3;
/** While the view moves, the next elements come when one of them is as near to it as this. */
const AROUND_LEAST = 0.1;
/** The most that is kept for as long as the view moves, wherever it has gone. */
const MOVING_MOST = 300;
/** Things put in the page in a frame while the far drawing shows them anyway. */
const BUDGET_UNDER = 20;
/** How far the ground reaches past the things on it at least, in the board's px. */
const GROUND_ROOM = 320;
const PIXEL_STEPS = [128, 256, 512, 1024, 2048, 4096];

/** What a thing draws on, kept per node: nodes are never changed, only replaced. */
const reach = new WeakMap<BoardNode, Box>();
/** The box of a thing with what it draws outside it: the bow of an arrow, a picture's caption. */
export function drawnBox(n: BoardNode): Box {
  const caption = takeBox(n);
  if (caption) return union([boxOf(n), caption]) as Box;
  if (!n.arrow) return n;
  let b = reach.get(n);
  if (!b) {
    b = arrowBounds(arrowOf(n, n.arrow));
    reach.set(n, b);
  }
  return b;
}

export class NodeLayer {
  readonly world = div("sq-board__world");
  readonly glides = new Glides();
  readonly mounted = new Map<NodeID, Mounted>();
  /** Words being typed: their text is the editor's until it ends. */
  editing: NodeID | null = null;
  readonly #opts: NodeLayerOptions;
  /**
   * An empty element under everything and larger than all of it. A layer is as large as what is in
   * it, and WebKit draws the whole of one again when that changes: with this, things that come and
   * go at the edges of the view cost only themselves (23 slow frames in 240 became 2).
   */
  readonly #ground = div("sq-board__ground");
  #grounded: Box = { x: 0, y: 0, w: 0, h: 0 };
  #groundedFar = false;
  readonly #tall = new Map<NodeID, number>();
  readonly #sizes: ResizeObserver;
  readonly #samples: Samples;
  readonly #solids: Solids;
  /** Words whose ink is to be looked at, and whether all are. */
  readonly #uninked = new Set<NodeID>();
  #inkAll = true;
  /** Counts up as the host is to be asked for names again. */
  #asking = 0;
  /** Another number whenever the ink of something may have become another. */
  inkTurn = 0;
  #grounds = new Grounds(new BoardDoc());
  /** The appearance's own ink. */
  #own: Ink | null = null;
  /** The inks of arrows, and in which turn they were chosen. */
  readonly #strokes = new WeakMap<BoardNode, { turn: number; strokes: readonly Stroke[] }>();
  /** The board as it was drawn last. */
  #doc = new BoardDoc();
  #order: { paint: readonly NodeID[]; at: ReadonlyMap<NodeID, number> } | null = null;

  constructor(opts: NodeLayerOptions) {
    this.#opts = opts;
    this.world.setAttribute("role", "none");
    this.world.append(this.#ground);
    // Told after layout, so nothing here ever asks the page to lay itself out.
    this.#sizes = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.nodeId as NodeID;
        const h = Math.ceil(e.borderBoxSize[0]?.blockSize ?? 0);
        if (h === 0 || this.#tall.get(id) === h) continue;
        this.#tall.set(id, h);
        this.#uninked.add(id);
        changed = true;
      }
      if (changed) this.#opts.measured();
    });
    this.#solids = new Solids(
      (item, lift, pixels) => opts.lifted?.(item, lift, pixels) ?? null,
      () => {
        for (const m of this.mounted.values()) {
          m.inkFrom = [];
          if (m.node?.item?.lift) this.#stand(m, m.node);
        }
        this.#inkAll = true;
        this.inkTurn += 1;
        opts.measured();
      },
    );
    this.#samples = new Samples(
      (item) => opts.small?.(item) ?? null,
      () => {
        for (const [id, m] of this.mounted)
          if (m.inkFrom.includes(null) || m.node?.arrow) this.#uninked.add(id);
        this.inkTurn += 1;
        opts.measured();
      },
    );
  }

  destroy(): void {
    this.#sizes.disconnect();
    for (const m of this.mounted.values()) m.face?.remove();
    this.mounted.clear();
  }

  idOf(id: NodeID): string {
    return `${this.#opts.uid}-${id}`;
  }

  /** Pictures that have not come yet. */
  get loading(): boolean {
    return this.world.querySelector("img.sq-picture:not([data-loaded])") !== null;
  }

  /** The box a thing takes: words are as tall as they are drawn, whatever their box says. */
  boxOf(n: BoardNode): Box {
    const tall = n.text && this.#tall.get(n.id);
    return tall ? { x: n.x, y: n.y, w: n.w, h: tall } : boxOf(n);
  }

  /**
   * Keeps the ground under what is on the board, with some room for what is put beside it. Not
   * under all that is in view: a board opens out of its small cover, from where a hundred things are
   * a speck, and over a ground as large as that view WebKit draws the things again and again while
   * they are panned. Seen from far only words are in the layer, and they come and go as it moves:
   * there the large ground is the quicker one.
   */
  #layGround(all: Box | null, view: Box, far: boolean): void {
    const need = far ? union(all ? [all, view] : [view]) : all;
    if (!need || (far === this.#groundedFar && containsBox(this.#grounded, need))) return;
    const [least, share] = far ? [2000, 2] : [GROUND_ROOM, 10];
    const b = inflate(need, Math.max(least, need.w / share, need.h / share));
    this.#groundedFar = far;
    this.#grounded = b;
    const s = this.#ground.style;
    s.transform = `translate(${b.x}px, ${b.y}px)`;
    s.width = `${b.w}px`;
    s.height = `${b.h}px`;
  }

  /**
   * Puts in the page what is near the view and takes out the rest. `full` writes everything again
   * (the board or the selection changed), `still` lets pictures get sharper. True while some wait.
   *
   * WebKit draws the layer they are all in again when one comes or goes, which takes longer than a
   * frame. So while the view moves they come by the armful, and go once it has stopped.
   */
  cull(scene: NodeScene, full: boolean, still: boolean): boolean {
    const { doc, viewport, size, pinned, lift, far } = scene;
    this.#doc = doc;
    const view = visible(viewport, size);
    const near = widened(view, AROUND);
    const flying = scene.flying && far;
    const stays = flying || (scene.moving && !far && this.mounted.size <= MOVING_MOST);
    this.#layGround(union(doc.nodes.values()), view, far !== null);
    const waiting: BoardNode[] = [];
    let kept = 0;
    for (const n of doc.nodes.values()) {
      const m = this.mounted.get(n.id);
      let here = intersects(drawnBox(n), near) || pinned.has(n.id) || lift?.from.has(n.id);
      // An element there already goes once the far drawing has its picture.
      if (here && far && !n.text && !pinned.has(n.id)) here = m !== undefined && !far(n);
      if (!here && !(m && (stays || this.glides.running(n.id)))) {
        if (m) this.#unmount(n.id, m);
      } else if (m && m.look === lookOf(n)) {
        kept += 1;
        if (full) this.update(n, m, scene);
        if (still) this.#sharpen(n, m, zoomFor(n, scene));
      } else {
        if (m) this.#unmount(n.id, m);
        if (!flying || m || pinned.has(n.id)) waiting.push(n);
      }
    }
    // Things taken off the board since.
    if (this.mounted.size > kept) {
      for (const [id, m] of this.mounted) if (!doc.nodes.has(id)) this.#unmount(id, m);
    }
    if (waiting.length === 0) return false;
    if (scene.moving && !far && !scene.under) {
      const soon = widened(view, AROUND_LEAST);
      if (!waiting.some((n) => pinned.has(n.id) || intersects(drawnBox(n), soon))) return false;
    }
    const budget = scene.under ? BUDGET_UNDER : this.#opts.budget;
    // What is in view comes first, then what is around it.
    if (waiting.length > budget) {
      waiting.sort((a, b) => Number(intersects(b, view)) - Number(intersects(a, view)));
    }
    const fresh = document.createDocumentFragment();
    for (const [i, n] of waiting.entries()) {
      if (i < budget || pinned.has(n.id)) fresh.append(this.#mount(n, scene).el);
    }
    this.world.append(fresh);
    return waiting.length > budget;
  }

  /** Writes what is different about one thing. */
  update(n: BoardNode, m: Mounted, scene: NodeScene): void {
    const { doc, lift, selection, reading, raised } = scene;
    const picked = lift?.from.get(n.id);
    const x = picked && lift ? picked.x + lift.dx : n.x;
    const y = picked && lift ? picked.y + lift.dy : n.y;
    const { el } = m;
    // In the hand, or in it until a moment ago.
    if (m.lifted !== scene.held.has(n.id)) {
      m.lifted = !m.lifted;
      el.toggleAttribute("data-lifted", m.lifted);
    }
    if (m.x !== x || m.y !== y) {
      el.style.transform = `translate(${x}px, ${y}px)`;
      m.x = x;
      m.y = y;
    }
    const resized = m.w !== n.w || m.h !== n.h;
    if (resized) {
      el.style.width = `${n.w}px`;
      // Words are as tall as they need; their box says how wide they run.
      if (!n.text) el.style.height = `${n.h}px`;
      m.w = n.w;
      m.h = n.h;
    }
    const z = (this.#paint(doc).get(n.id) ?? 0) + (raised.has(n.id) ? doc.nodes.size + 1 : 0);
    if (m.z !== z) {
      el.style.zIndex = String(z);
      m.z = z;
    }
    const selected = selection.has(n.id);
    if (m.selected !== selected) {
      el.setAttribute("aria-selected", String(selected));
      m.selected = selected;
    }
    const position = reading.get(n.id) ?? 0;
    if (m.position !== position) {
      el.setAttribute("aria-posinset", String(position));
      m.position = position;
    }
    if (m.total !== reading.size) {
      el.setAttribute("aria-setsize", String(reading.size));
      m.total = reading.size;
    }
    const item = doc.itemOf(n);
    if (m.node === n && m.item === item && !resized) {
      if (m.named !== this.#asking) this.#name(m, n, scene);
      return;
    }
    if (n.text) this.#uninked.add(n.id);
    const before = m.node;
    m.node = n;
    m.item = item;
    if (n.item?.itemId) {
      if (m.take ? before?.item?.take !== n.item.take : n.item.take) this.#take(n, m);
      if (m.take) this.#uninked.add(n.id);
      this.#face(n, m, zoomFor(n, scene));
    } else if (n.text && before?.text !== n.text) {
      this.#wash(m);
      styleWords(m.inner, n.text);
      if (this.editing !== n.id) m.inner.textContent = n.text.text;
    } else if (n.color && before?.color !== n.color) {
      const { color } = n.color;
      m.inner.style.background = color;
      // Both, as the setting can change while the board is open (canvas.css).
      m.inner.style.setProperty("--sq-hex-ink", hexInk(color, false));
      m.inner.style.setProperty("--sq-hex-ink-more", hexInk(color, true));
      m.inner.textContent = color.slice(1).toUpperCase();
    } else if (n.arrow) {
      // In the hand it keeps its inks, each at its share of the line, until they are looked at.
      drawArrow(m, n, m.strokes);
      this.#uninked.add(n.id);
    }
    this.#name(m, n, scene);
  }

  /** What a thing is called, which is what a screen reader says of it. */
  #name(m: Mounted, n: BoardNode, { doc, kept }: NodeScene): void {
    m.named = this.#asking;
    const held = n.frameId && doc.get(n.frameId)?.frame?.title.trim();
    const item = kept.has(n.id) ? "Being saved" : nameOf(n, m.item && this.#opts.name?.(m.item));
    const take = n.item?.itemId && n.item.take;
    const own = take ? `${item}. ${takeCaption(take)}` : item;
    const name = held ? `${own}, in ${held}` : own;
    if (m.el.getAttribute("aria-label") !== name) m.el.setAttribute("aria-label", name);
  }

  /** The host may know more names than it did: a board is made before its items' records are here. */
  nameAgain(): void {
    this.#asking += 1;
  }

  #paint(doc: BoardDoc): ReadonlyMap<NodeID, number> {
    const { paint } = doc;
    if (this.#order?.paint !== paint) {
      this.#order = { paint, at: new Map(paint.map((id, i) => [id, i + 1])) };
    }
    return this.#order.at;
  }

  #mount(n: BoardNode, scene: NodeScene): Mounted {
    const look = lookOf(n);
    const el = div(`sq-node sq-node--${look}`);
    el.id = this.idOf(n.id);
    el.dataset.nodeId = n.id;
    el.setAttribute("role", "option");
    el.setAttribute("aria-roledescription", kindWord(n));
    el.setAttribute("aria-selected", "false");
    const inner = div(n.text ? "sq-node__words" : "sq-node__face");
    if (scene.kept.has(n.id)) el.dataset.kept = "";
    // A place that waits for something says nothing of what was there.
    else if (look === "empty" && !scene.held.has(n.id)) inner.append(emptyMark());
    if (look === "unknown") inner.textContent = "From a newer Squurl";
    if (n.arrow) {
      const lines = svg("svg", "sq-node__lines");
      lines.append(
        svg("path", "sq-node__halo"),
        ...["shade", "line"].map((c) => svg("g", `sq-node__${c}`)),
      );
      el.append(lines);
    } else if (!n.frame) el.append(inner);
    const m: Mounted = {
      el,
      look,
      inner,
      node: null,
      item: undefined,
      named: -1,
      face: null,
      x: Number.NaN,
      y: Number.NaN,
      w: Number.NaN,
      h: Number.NaN,
      z: -1,
      pixels: 0,
      selected: false,
      lifted: false,
      position: -1,
      total: -1,
      ink: null,
      inkFrom: [],
      strokes: WHOLE,
      take: null,
    };
    this.mounted.set(n.id, m);
    this.update(n, m, scene);
    if (n.text) this.#sizes.observe(el);
    return m;
  }

  #unmount(id: NodeID, m: Mounted): void {
    if (m.look === "text") this.#sizes.unobserve(m.el);
    this.glides.drop(id);
    m.face?.remove();
    m.el.remove();
    this.mounted.delete(id);
    this.#uninked.delete(id);
  }

  // --- the ink of words (ink.ts) ---

  /** The appearance changed, or what the host says of its pictures. */
  inkAgain(): void {
    this.#own = null;
    this.#samples.again();
    this.#inkAll = true;
    this.inkTurn += 1;
  }

  /** What is under words is read once nothing else is to be done; until then its color has to do. */
  set busy(on: boolean) {
    this.#samples.waits = on;
  }

  /** Asks the page how tall words are, where nothing waits to be told. */
  measure(): void {
    for (const [id, m] of this.mounted) if (m.node?.text) this.#tall.set(id, m.el.offsetHeight);
    this.#inkAll = true;
  }

  /** Pictures under words are still being read, or where things stand. */
  get reading(): boolean {
    return this.#samples.busy || this.#solids.busy;
  }

  /**
   * Gives words the ink that reads on what is under them in `doc`: all of them when that changed,
   * else those that did. While something is `held`, only words that have none yet: the ink of what
   * a hand moves settles once it lets go.
   */
  ink(doc: BoardDoc, held: boolean): void {
    if (doc !== this.#grounds.doc && !held) {
      this.#grounds = new Grounds(doc);
      this.#inkAll = true;
      this.inkTurn += 1;
    }
    if (this.editing) this.#uninked.add(this.editing);
    const all = this.#inkAll && !held;
    if (all) this.#inkAll = false;
    for (const id of all ? this.mounted.keys() : this.#uninked) {
      const m = this.mounted.get(id);
      if (m?.node?.arrow) {
        this.#uninked.delete(id);
        const strokes = this.strokesOf(m.node);
        if (strokes !== m.strokes) drawArrow(m, m.node, strokes);
        continue;
      }
      if (!(m?.node?.text || m?.take) || (held && m.ink)) continue;
      this.#uninked.delete(id);
      if (m.take) this.#inkTake(m, m.node as BoardNode, m.take);
      else this.#inkOne(m, m.node as BoardNode);
    }
  }

  /** The caption of what a picture is for, written anew, or gone. */
  #take(n: BoardNode, m: Mounted): void {
    const take = n.item?.take;
    m.ink = null;
    m.inkFrom = [];
    m.take?.remove();
    m.take = take ? writeTake(take) : null;
    if (m.take) m.el.append(m.take);
  }

  #inkTake(m: Mounted, n: BoardNode, el: HTMLElement): void {
    const box = takeBox(n) as Box;
    const things = this.#under(n.id, box);
    if (things.length === 0 && (m.ink ?? PLAIN) === PLAIN) {
      m.ink = PLAIN;
      return;
    }
    const { doc } = this.#grounds;
    const more = this.#more();
    const items = things.map((g) => doc.itemOf(g));
    const samples = items.map((i) => i && this.#samples.of(i));
    this.#own ??= ownInk(this.world);
    const from = [n, this.#own, more, ...things, ...items, ...samples];
    if (m.ink && from.length === m.inkFrom.length && from.every((v, i) => v === m.inkFrom[i]))
      return;
    const fades = m.ink !== null && !m.inkFrom.includes(null);
    m.inkFrom = from;
    const under = things.flatMap((g) => this.#groundsOf(g, more));
    const ink = inkOn(box, TAKE_FONT, under, this.#own, true);
    const line = el.querySelector(".sq-take__line") as HTMLElement;
    const whole = ink.parts.length === 0;
    line.toggleAttribute("data-settles", fades && whole && !m.ink?.parts.length);
    m.ink = ink;
    writeInk(el, line, ink, { as: (i) => inkColor(i, false) });
    if (ink.soft.length) el.style.setProperty("--sq-plate-to", plateTo(ink.soft, box));
    // The mark is no word: it takes the ink of where it stands.
    const [first] = ink.parts;
    const mark = el.querySelector<SVGElement>(".sq-take__mark");
    if (mark) mark.style.color = inkColor(first && first.x <= 0 ? first.ink : ink.ink, false);
  }

  #inkOne(m: Mounted, n: BoardNode): void {
    const t = n.text as NonNullable<BoardNode["text"]>;
    const typed = this.editing === n.id;
    const tall = this.boxOf(n);
    // Words being typed are not in the board yet, and their box is as wide as they are.
    const box = typed ? tall : runOf(n, tall.h);
    const things = t.color ? [] : this.#under(n.id, box);
    if (things.length === 0 && (m.ink ?? PLAIN) === PLAIN) {
      m.ink = PLAIN;
      return;
    }
    const { doc } = this.#grounds;
    const more = this.#more();
    const under = things.flatMap((g) => this.#groundsOf(g, more));
    const items = things.map((g) => doc.itemOf(g));
    const samples = items.map((i) => i && this.#samples.of(i));
    this.#own ??= ownInk(this.world);
    // While words grow, they keep the ink they have for as long as it is about as good.
    const own = (typed && (m.ink?.ink ?? m.ink?.parts[0]?.ink)) || this.#own;
    const from = [
      n,
      box.h,
      own,
      more,
      typed && m.inner.textContent,
      ...things,
      ...items,
      ...samples,
    ];
    if (m.ink && from.length === m.inkFrom.length && from.every((v, i) => v === m.inkFrom[i]))
      return;
    // Not where a picture has only now been read: on a full board hundreds would fade at once.
    const fades = m.ink !== null && !m.inkFrom.includes(null);
    m.inkFrom = from;
    const ink = inkOn(box, SIZES[t.size].font, under, own);
    this.#paintInk(m, n, ink, box.x - n.x, fades);
  }

  /**
   * An arrow's pieces in the inks that read on what is under them. The answer can be another once
   * `inkTurn` is.
   */
  readonly strokesOf = (n: BoardNode): readonly Stroke[] => {
    if (!n.arrow) return WHOLE;
    const had = this.#strokes.get(n);
    if (had?.turn === this.inkTurn) return had.strokes;
    const more = this.#more();
    const under = this.#under(n.id, drawnBox(n)).flatMap((g) => this.#groundsOf(g, more));
    this.#own ??= ownInk(this.world);
    const strokes = inkAlong(arrowOf(n, n.arrow), under, this.#own);
    this.#strokes.set(n, { turn: this.inkTurn, strokes });
    return strokes;
  };

  /** Whether the Mac's Increase Contrast is on, and has a say: not on what is handed out. */
  #more(): boolean {
    const isOn = window.matchMedia("(prefers-contrast: more)").matches;
    return isOn && this.world.closest("[data-handed-out]") === null;
  }

  #groundsOf(g: BoardNode, more: boolean): Ground[] {
    const { doc } = this.#grounds;
    return groundsOf(g, doc, this.#samples.of, this.#opts.whole, more, (n, p) =>
      this.#solids.at(n, doc, p),
    );
  }

  /** Whether a thing is there at a point of the board that lies in its box. */
  isSolid(n: BoardNode, doc: BoardDoc, p: Point): boolean {
    return !n.item?.lift || this.#solids.at(n, doc, p);
  }

  #under(id: NodeID | null, box: Box): BoardNode[] {
    // One whose file is missing is drawn so faint that the board shows.
    const faint = (g: BoardNode) => this.mounted.get(g.id)?.inner.hasAttribute("data-missing");
    return this.#grounds.under(id, box).filter((g) => !faint(g));
  }

  /**
   * The ink for words over the whole board (a frame's title) of a size, which run in `box`, both in
   * the board's px. `now` is what they have, kept for as long as it is about as good. The answer
   * can be another once `inkTurn` is.
   */
  inkOver(box: Box, font: number, now?: Ink | null): Inking {
    const things = this.#under(null, box);
    if (things.length === 0) return PLAIN;
    const more = this.#more();
    this.#own ??= ownInk(this.world);
    const under = things.flatMap((g) => this.#groundsOf(g, more));
    return inkOn(box, font, under, now ?? this.#own);
  }

  /** `at` is where the words begin in their box. */
  #paintInk(m: Mounted, n: BoardNode, ink: Inking, at: number, fades: boolean): void {
    const t = n.text as NonNullable<BoardNode["text"]>;
    const { inner } = m;
    const whole = ink.parts.length === 0;
    const first = m.ink === null;
    const plain = whole && ink.ink === null && ink.soft.length === 0;
    if (plain && (first || m.ink === PLAIN)) {
      m.ink = PLAIN;
      return;
    }
    // From one ink to the other, a moment's fade; an ink that ends at an edge has none.
    inner.toggleAttribute("data-settles", fades && whole && !m.ink?.parts.length);
    m.ink = plain ? PLAIN : ink;
    if (ink.soft.length > 0)
      for (const key of ["font", "letterSpacing", "textAlign"] as const)
        m.el.style[key] = inner.style[key];
    writeInk(m.el, inner, ink, { as: (i) => t.color ?? inkColor(i, t.muted), at });
  }

  /** Before words get another style: their ink is chosen anew. */
  #wash(m: Mounted): void {
    if (!m.ink) return;
    m.ink = null;
    m.inkFrom = [];
    m.inner.removeAttribute("data-split");
    m.inner.removeAttribute("data-settles");
    m.inner.style.background = "";
    delete m.el.dataset.shade;
  }

  // --- kinds ---

  #face(n: BoardNode, m: Mounted, zoom: number): void {
    if (m.pixels === 0) m.pixels = this.#pixels(n, m.item, zoom, 0);
    const place: ItemPlace = {
      id: n.id,
      itemId: n.item?.itemId as ItemPlace["itemId"],
      item: m.item,
      crop: n.item?.crop,
      lift: n.item?.lift,
      w: n.w,
      h: n.h,
      pixels: m.pixels,
    };
    if (m.face) m.face.update(place);
    else m.face = this.#opts.draw(m.inner, place);
    if (n.item?.lift) this.#stand(m, n);
  }

  /** Says where a lifted thing touches the ground, for its shadow there (canvas.css). */
  #stand(m: Mounted, n: BoardNode): void {
    const foot = this.#solids.foot(n, this.#doc);
    const s = m.el.style;
    s.setProperty("--sq-foot-x", foot ? (foot.x - foot.w / 2).toFixed(4) : null);
    s.setProperty("--sq-foot-y", foot ? foot.y.toFixed(4) : null);
    s.setProperty("--sq-foot-w", foot ? foot.w.toFixed(4) : null);
    // As large as what stands there is wide, but no pool under a wide thing.
    const px = foot && Math.min(foot.w * n.w, Math.max(n.w, n.h) * 0.45);
    s.setProperty("--sq-foot-px", px ? px.toFixed(2) : null);
  }

  #pixels(n: BoardNode, item: BoardItem | undefined, zoom: number, now: number): number {
    const { density } = this.#opts;
    if (density !== undefined) return Math.ceil(pixelsFor(n, item, zoom * density));
    return stepped(pixelsFor(n, item, zoom * screenPixels()), now);
  }

  /** The zoom has settled: pictures as sharp as it needs. */
  #sharpen(n: BoardNode, m: Mounted, zoom: number): void {
    if (!m.face) return;
    const pixels = this.#pixels(n, m.item, zoom, m.pixels);
    if (pixels === m.pixels) return;
    m.pixels = pixels;
    this.#face(n, m, zoom);
  }
}

/** Draws an arrow in its element: what shows that it is chosen, the shades, and the line itself. */
function drawArrow(m: Mounted, n: BoardNode, strokes: readonly Stroke[]): void {
  m.strokes = strokes;
  const a = arrowOf(n, n.arrow as NonNullable<BoardNode["arrow"]>);
  const [halo, shade, line] = m.el.querySelectorAll<SVGElement>(".sq-node__lines > *");
  halo?.setAttribute("d", arrowPath(a, n));
  const path = (d: string, stroke: string, cap: string) => {
    const el = svg("path");
    el.setAttribute("d", d);
    el.style.stroke = stroke;
    el.style.strokeLinecap = cap;
    return el;
  };
  shade?.replaceChildren(
    ...strokes.flatMap((s) =>
      (s.soft ? SHADE : []).map(({ width, alpha }) => {
        const el = path(piecePath(a, s, n), shadeOf(s.ink), "butt");
        el.style.strokeWidth = `${width}`;
        el.style.strokeOpacity = `${alpha}`;
        return el;
      }),
    ),
  );
  line?.replaceChildren(
    ...strokes.flatMap((s) =>
      pieceLines(a, s, n).map(({ d, round }) =>
        path(d, inkColor(s.ink, false), round ? "round" : "butt"),
      ),
    ),
  );
}

const zoomFor = (n: BoardNode, { viewport, zoomOf }: NodeScene): number =>
  Math.max(viewport.zoom, zoomOf?.(n.id) ?? 0);

/** The view with a share of its size more on every side. */
const widened = (v: Box, by: number): Box => ({
  x: v.x - v.w * by,
  y: v.y - v.h * by,
  w: v.w * (1 + by * 2),
  h: v.h * (1 + by * 2),
});

/** Which element a thing needs: one drawn by the host, or one the board draws itself. */
function lookOf(n: BoardNode): string {
  const kind = kindOf(n);
  return kind === "item" && !n.item?.itemId ? "empty" : kind;
}

/**
 * How many pixels the longer side of the whole picture covers, at so many for one of the board's:
 * more than its box where that shows only a part. Never more than the picture has.
 */
export function pixelsFor(n: BoardNode, item: BoardItem | undefined, scale: number): number {
  const crop = n.item?.crop;
  const [w, h] = [n.w / (crop?.w ?? 1), n.h / (crop?.h ?? 1)];
  if (!hasPicture(item)) return Math.max(w, h) * scale;
  // It fills its box, so the side that would fall short says how large it is drawn.
  const long = Math.max(item.width, item.height);
  return Math.min(long, long * Math.max(w / item.width, h / item.height) * scale);
}

/** The step just above that many. It goes down only when it would by two steps. */
function stepped(need: number, now: number): number {
  const step = PIXEL_STEPS.find((p) => p >= need) ?? (PIXEL_STEPS.at(-1) as number);
  return step * 2 === now ? now : step;
}

/** Which of the two inks the page writes in. */
function ownInk(el: HTMLElement): Ink {
  const [r = 0] = getComputedStyle(el).color.match(/\d+/g)?.map(Number) ?? [];
  return r > 128 ? "light" : "dark";
}

/** A picture's outline with a line through it: what was here was deleted. */
function emptyMark(): SVGSVGElement {
  const mark = svg("svg", "sq-node__empty");
  mark.setAttribute("viewBox", "0 0 28 28");
  const line = svg("path");
  line.setAttribute(
    "d",
    "M4 4.5 24 24.5M8.5 4.5H20.5A3.5 3.5 0 0 1 24 8V20M4.2 7.3A3.5 3.5 0 0 0 4 8V21" +
      "A3.5 3.5 0 0 0 7.5 24.5H20.5M4 20 9.6 14.4M17.5 10.4A1.6 1.6 0 1 1 18.6 12.8",
  );
  mark.append(line);
  return mark;
}
