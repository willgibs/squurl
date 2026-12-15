/**
 * The board on screen: DOM nodes moved with CSS transforms inside one world layer, and an SVG
 * overlay in screen space for selection, handles, guides and the marquee. No framework.
 *
 * - Only nodes in or near the view are in the DOM, mounted a few dozen per frame.
 * - Input is coalesced into one animation frame. A gesture previews its change without touching
 *   the document; it lands as one `engine.apply` on release, or not at all if it is cancelled
 *   (Escape, pointercancel, lost capture, window blur, a second pointer).
 * - Only transform and opacity animate; viewport moves are instant under reduced motion.
 */

import { duration, ease, prefersReducedMotion } from "@squurl/tokens";
import {
  duplicateOps,
  membershipOps,
  moveOps,
  OpBuilder,
  removeOps,
  stepOrderOps,
  withChildren,
} from "./edit.ts";
import type { CanvasEngine, ChangeEvent } from "./engine.ts";
import {
  boxFromPoints,
  boxToScreen,
  containsBox,
  fitBox,
  type Guide,
  HANDLES,
  type Handle,
  inflate,
  intersects,
  panBy,
  resizeBox,
  snapBox,
  toScreen,
  toWorld,
  union,
  type Viewport,
  visibleWorld,
  zoomAt,
} from "./geometry.ts";
import {
  type BoardDoc,
  type Box,
  boxOf,
  type CanvasNode,
  MIN_SIZE,
  type NodeId,
  nodeLabel,
  nodeOf,
  paintOrder,
} from "./model.ts";
import { easingFromToken } from "./motion.ts";
import { type Op, OpError, type Point } from "./ops.ts";

export interface ImageInfo {
  /** URL of a display-size rendition, or null while there is none. */
  src: string | null;
  /** A colour shown until the image loads. */
  placeholder?: string;
  /** The saved item's title, used as the node's accessible name. */
  title?: string;
}

export interface CanvasViewOptions {
  engine: CanvasEngine;
  /** The board's name, the canvas's accessible name. */
  label: string;
  /** Looks up a saved item's image. */
  image?: (itemId: string) => ImageInfo;
  /** Ids for duplicated nodes. */
  newId?: () => NodeId;
  /** Starting viewport; "fit" shows every node. */
  viewport?: Viewport | "fit";
  /** Most DOM nodes created in one frame (default 40). */
  mountBudget?: number;
  /** Called after each frame the view draws, with the milliseconds its own work took. */
  onFrame?: (workMs: number) => void;
}

const SVG = "http://www.w3.org/2000/svg";
/** Screen px a press must travel before it becomes a drag. */
const DRAG_THRESHOLD = 3;
/** Snap distance in screen px. */
const SNAP_PX = 6;
/** Extra world around the view that stays mounted, as a share of the view's size. */
const OVERSCAN = 0.5;
/** Selection ring distance outside the node, in screen px (Boards board: inset -3px). */
const RING_GAP = 3;
const HANDLE_SIZE = 8;
const HANDLE_HIT = 16;
/** Corner radius of each kind in world px (mirrors --sq-radius-card, --sq-radius-cover). */
const RADIUS: Record<CanvasNode["kind"], number> = { image: 10, frame: 12, text: 2 };
const NUDGE = 1;
const NUDGE_BIG = 10;
const KEY_PAN = 48;
const KEY_PAN_BIG = 240;
/** Duplicates land this far down and right (--sq-space-4). */
const DUPLICATE_OFFSET = 16;
/** Grid cell (Boards board: 24px); doubles while it would be under 12 screen px. */
const GRID = 24;
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
/** Idle time after a gesture before layers are flattened again for crisp text. */
const SETTLE_MS = 160;

interface Mounted {
  el: HTMLDivElement;
  node: CanvasNode | null;
  box: Box | null;
  z: number;
  selected: boolean;
  img: HTMLImageElement | null;
  src: string | null;
  posinset: number;
  setsize: number;
}

type Gesture =
  | { kind: "pan"; pointerId: number; last: Point }
  | {
      kind: "press";
      pointerId: number;
      start: Point;
      id: NodeId;
      additive: boolean;
      wasSelected: boolean;
    }
  | {
      kind: "move";
      pointerId: number;
      start: Point;
      roots: NodeId[];
      ids: NodeId[];
      base: Map<NodeId, Box>;
      bbox: Box;
      others: Box[];
      dx: number;
      dy: number;
    }
  | {
      kind: "resize";
      pointerId: number;
      id: NodeId;
      handle: Handle;
      start: Box;
      others: Box[];
      box: Box;
    }
  | {
      kind: "marquee";
      pointerId: number;
      start: Point;
      current: Point;
      additive: boolean;
      base: NodeId[];
    };

interface Editing {
  id: NodeId;
  el: HTMLElement;
  host: HTMLDivElement;
  kind: "text" | "frame";
}

export class CanvasView {
  readonly root: HTMLDivElement;
  readonly #engine: CanvasEngine;
  readonly #opts: CanvasViewOptions;
  readonly #grid: HTMLDivElement;
  readonly #world: HTMLDivElement;
  readonly #overlay: SVGSVGElement;
  readonly #sizeLabel: HTMLDivElement;
  readonly #live: HTMLDivElement;
  readonly #uid = `sq-board-${Math.random().toString(36).slice(2, 8)}`;

  #viewport: Viewport = { x: 0, y: 0, zoom: 1 };
  #size = { w: 0, h: 0 };
  #mounted = new Map<NodeId, Mounted>();
  #paint = new Map<NodeId, number>();
  #reading: NodeId[] = [];
  #readingIndex = new Map<NodeId, number>();
  #paintedDoc: BoardDoc | null = null;
  #raf = 0;
  /** viewport: moved; doc: document or selection changed; preview: a gesture's preview moved. */
  #dirty = { viewport: true, doc: true, overlay: true, preview: false, pending: false };
  #gesture: Gesture | null = null;
  #latest: { p: Point; shift: boolean; mod: boolean; alt: boolean } | null = null;
  #preview = new Map<NodeId, Box>();
  #guides: Guide[] = [];
  #focused: NodeId | null = null;
  #keyboardFocus = false;
  #spaceDown = false;
  #spaceUsed = false;
  /** Set by Space: the selection was built by hand, so Tab moves focus without replacing it. */
  #pinned = false;
  #editing: Editing | null = null;
  #tween = 0;
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  #pinchBase: { zoom: number; at: Point } | null = null;
  #unsubscribe: () => void;
  #resize: ResizeObserver;
  #disposed = false;

  constructor(host: HTMLElement, opts: CanvasViewOptions) {
    this.#engine = opts.engine;
    this.#opts = opts;
    const root = document.createElement("div");
    root.className = "sq-board";
    root.tabIndex = 0;
    root.setAttribute("role", "listbox");
    root.setAttribute("aria-multiselectable", "true");
    root.setAttribute("aria-roledescription", "board");
    root.setAttribute("aria-label", opts.label);
    root.setAttribute("aria-describedby", `${this.#uid}-help`);
    this.root = root;

    this.#grid = div("sq-board__grid");
    this.#grid.setAttribute("aria-hidden", "true");
    this.#world = div("sq-board__world");
    this.#world.setAttribute("role", "none");
    this.#overlay = document.createElementNS(SVG, "svg");
    this.#overlay.classList.add("sq-board__overlay");
    this.#overlay.setAttribute("aria-hidden", "true");
    this.#sizeLabel = div("sq-board__size");
    this.#sizeLabel.setAttribute("aria-hidden", "true");
    this.#sizeLabel.hidden = true;
    const help = div("sq-board__sr");
    help.id = `${this.#uid}-help`;
    help.textContent =
      "Tab moves between items and selects each; Space keeps the selection and adds or removes the focused item. Arrow keys move the selection, " +
      "Shift for larger steps; Option with arrows resizes. Enter edits text. Delete removes, " +
      "Command D duplicates, Command ] and [ bring forward and send backward, Command Z undoes. " +
      "Arrow keys pan when nothing is selected; Command plus and minus zoom, Shift 1 fits the board.";
    this.#live = div("sq-board__sr");
    this.#live.setAttribute("aria-live", "polite");
    root.append(this.#grid, this.#world, this.#overlay, this.#sizeLabel, help, this.#live);
    host.append(root);

    root.addEventListener("pointerdown", this.#onPointerDown);
    root.addEventListener("pointermove", this.#onPointerMove);
    root.addEventListener("pointerup", this.#onPointerUp);
    root.addEventListener("pointercancel", this.#onPointerCancel);
    root.addEventListener("lostpointercapture", this.#onLostCapture);
    root.addEventListener("dblclick", this.#onDoubleClick);
    root.addEventListener("wheel", this.#onWheel, { passive: false });
    root.addEventListener("gesturestart", this.#onGestureStart as EventListener);
    root.addEventListener("gesturechange", this.#onGestureChange as EventListener);
    root.addEventListener("gestureend", this.#onGestureEnd as EventListener);
    root.addEventListener("keydown", this.#onKeyDown);
    root.addEventListener("keyup", this.#onKeyUp);
    root.addEventListener("focus", this.#onFocus);
    root.addEventListener("blur", this.#onBlur);
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("blur", this.#onWindowBlur);

    this.#unsubscribe = this.#engine.subscribe(this.#onChange);
    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(root);
    this.#measure();
    if (opts.viewport === "fit") this.#viewport = this.#fitAll();
    else if (opts.viewport) this.#viewport = { ...opts.viewport };
    this.#renderNow();
  }

  destroy(): void {
    this.#disposed = true;
    cancelAnimationFrame(this.#raf);
    cancelAnimationFrame(this.#tween);
    clearTimeout(this.#settleTimer);
    this.#unsubscribe();
    this.#resize.disconnect();
    window.removeEventListener("blur", this.#onWindowBlur);
    this.root.remove();
  }

  get viewport(): Viewport {
    return { ...this.#viewport };
  }

  /** How many nodes are in the DOM now. */
  get mountedCount(): number {
    return this.#mounted.size;
  }

  setViewport(v: Viewport, animate = false): void {
    if (animate) this.#animateTo(v);
    else {
      this.#stopTween();
      this.#viewport = { ...v };
      this.#invalidate("viewport");
    }
  }

  zoomToFit(animate = true): void {
    this.setViewport(this.#fitAll(), animate);
  }

  zoomToSelection(animate = true): void {
    const b = union(this.#selectedIds().map((id) => nodeOf(this.#engine.doc, id) as CanvasNode));
    if (b) this.setViewport(fitBox(inflate(b, 24), this.#size, 64, 2), animate);
  }

  /** Zooms by a factor around the centre of the view. */
  zoomBy(factor: number, animate = true): void {
    const c = { x: this.#size.w / 2, y: this.#size.h / 2 };
    this.setViewport(zoomAt(this.#viewport, c, factor), animate);
  }

  // --- engine and frame loop ---

  #onChange = (e: ChangeEvent): void => {
    if (e.kinds.has("selection")) this.#dirty.doc = true;
    if (e.kinds.has("doc")) {
      this.#dirty.doc = true;
      if (this.#focused && !nodeOf(this.#engine.doc, this.#focused)) {
        // Another client (or undo) removed the focused node: keep the place in reading order
        // rather than dropping focus to nothing. #reading is still the order before this change.
        this.#focused = this.#neighbour(this.#focused);
      }
      if (this.#editing && !nodeOf(this.#engine.doc, this.#editing.id)) this.#endEdit(false);
    }
    this.#invalidate("overlay");
  };

  /** The nearest node that still exists after `id` in reading order, else before it. */
  #neighbour(id: NodeId): NodeId | null {
    const doc = this.#engine.doc;
    const at = this.#reading.indexOf(id);
    if (at === -1) return null;
    for (let i = at + 1; i < this.#reading.length; i++) {
      const next = this.#reading[i] as NodeId;
      if (nodeOf(doc, next)) return next;
    }
    for (let i = at - 1; i >= 0; i--) {
      const prev = this.#reading[i] as NodeId;
      if (nodeOf(doc, prev)) return prev;
    }
    return null;
  }

  #invalidate(what: "viewport" | "doc" | "overlay" | "preview"): void {
    this.#dirty[what] = true;
    if (what !== "overlay") this.#dirty.overlay = true;
    if (!this.#raf && !this.#disposed) this.#raf = requestAnimationFrame(this.#frame);
  }

  #frame = (): void => {
    this.#raf = 0;
    const t0 = this.#opts.onFrame ? performance.now() : 0;
    if (this.#latest && this.#gesture) this.#updateGesture();
    this.#renderNow();
    this.#opts.onFrame?.(performance.now() - t0);
  };

  #renderNow(): void {
    const d = this.#dirty;
    const doc = this.#engine.doc;
    if (doc !== this.#paintedDoc) {
      d.doc = true;
      const order = paintOrder(doc);
      this.#paint = new Map(order.map((id, i) => [id, i + 1]));
      this.#reading = readingOrder(doc);
      this.#readingIndex = new Map(this.#reading.map((id, i) => [id, i + 1]));
      this.#paintedDoc = doc;
    }
    if (d.viewport) this.#placeWorld();
    if (d.viewport || d.doc || d.pending) this.#cull(d.doc);
    else if (d.preview) {
      for (const id of this.#preview.keys()) {
        const m = this.#mounted.get(id);
        if (m) this.#update(id, m);
      }
    }
    this.#syncFocus();
    if (d.overlay || d.viewport || d.doc || d.preview) this.#drawOverlay();
    d.viewport = false;
    d.doc = false;
    d.overlay = false;
    d.preview = false;
  }

  #placeWorld(): void {
    const v = this.#viewport;
    this.#world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    let cell = GRID * v.zoom;
    while (cell < 12) cell *= 2;
    const ox = mod(v.x + 12 * v.zoom, cell) - cell;
    const oy = mod(v.y + 12 * v.zoom, cell) - cell;
    const g = this.#grid.style;
    g.setProperty("--sq-board-cell", `${cell}px`);
    g.width = `${this.#size.w + cell * 2}px`;
    g.height = `${this.#size.h + cell * 2}px`;
    g.transform = `translate(${ox}px, ${oy}px)`;
    this.root.dataset.zoom = String(Math.round(v.zoom * 100));
  }

  /**
   * Mounts what is in or near the view and unmounts the rest. `full` rewrites every mounted node
   * (the document or selection changed); otherwise only new and previewed nodes are touched, so a
   * pan or zoom frame costs one pass over the boxes.
   */
  #cull(full: boolean): void {
    const doc = this.#engine.doc;
    const view = visibleWorld(this.#viewport, this.#size);
    const near = {
      x: view.x - view.w * OVERSCAN,
      y: view.y - view.h * OVERSCAN,
      w: view.w * (1 + OVERSCAN * 2),
      h: view.h * (1 + OVERSCAN * 2),
    };
    const want = new Set<NodeId>();
    for (const id of doc.order) {
      const n = nodeOf(doc, id) as CanvasNode;
      const b = this.#preview.get(id) ?? n;
      // A frame's title sits above its box.
      const hit = n.kind === "frame" ? { ...b, y: b.y - 32, h: b.h + 32 } : b;
      if (intersects(hit, near)) want.add(id);
    }
    if (this.#focused) want.add(this.#focused);
    if (this.#editing) want.add(this.#editing.id);
    for (const [id, m] of this.#mounted) {
      if (!want.has(id)) {
        m.el.remove();
        this.#mounted.delete(id);
      }
    }
    const missing: NodeId[] = [];
    for (const id of want) {
      const m = this.#mounted.get(id);
      if (!m) missing.push(id);
      else if (full || this.#preview.has(id)) this.#update(id, m);
    }
    let budget = this.#opts.mountBudget ?? 40;
    let pending = false;
    const fresh: HTMLDivElement[] = [];
    for (const id of paintOrderOf(missing, this.#paint)) {
      if (budget <= 0 && id !== this.#focused) {
        pending = true;
        continue;
      }
      budget--;
      const m = this.#create(nodeOf(doc, id) as CanvasNode);
      this.#mounted.set(id, m);
      fresh.push(m.el);
      this.#update(id, m);
    }
    if (fresh.length > 0) this.#world.append(...fresh);
    this.#dirty.pending = pending;
    if (pending && !this.#raf) this.#raf = requestAnimationFrame(this.#frame);
    this.root.dataset.mounted = String(this.#mounted.size);
    if (!pending) delete this.root.dataset.mounting;
    else this.root.dataset.mounting = "";
  }

  #create(n: CanvasNode): Mounted {
    const el = div(`sq-node sq-node--${n.kind}`);
    el.id = `${this.#uid}-${n.id}`;
    el.dataset.nodeId = n.id;
    el.setAttribute("role", "option");
    el.setAttribute("aria-roledescription", n.kind);
    let img: HTMLImageElement | null = null;
    if (n.kind === "image") {
      img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      img.addEventListener("load", () => img?.setAttribute("data-loaded", ""));
      el.append(img);
    } else {
      el.append(div(n.kind === "frame" ? "sq-node__title" : "sq-node__text"));
    }
    return {
      el,
      node: null,
      box: null,
      z: 0,
      selected: false,
      img,
      src: null,
      posinset: 0,
      setsize: 0,
    };
  }

  #update(id: NodeId, m: Mounted): void {
    const n = nodeOf(this.#engine.doc, id);
    if (!n) return;
    const box = this.#preview.get(id) ?? n;
    const el = m.el;
    if (!m.box || m.box.x !== box.x || m.box.y !== box.y) {
      el.style.transform = `translate(${box.x}px, ${box.y}px)`;
    }
    if (!m.box || m.box.w !== box.w || m.box.h !== box.h) {
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;
    }
    m.box = boxOf(box);
    const z = this.#paint.get(id) ?? 0;
    if (z !== m.z) {
      el.style.zIndex = String(z);
      m.z = z;
    }
    const selected = this.#engine.selection.has(id);
    if (selected !== m.selected || m.node === null) {
      el.setAttribute("aria-selected", String(selected));
      m.selected = selected;
    }
    const pos = this.#readingIndex.get(id) ?? 0;
    if (pos !== m.posinset) {
      el.setAttribute("aria-posinset", String(pos));
      m.posinset = pos;
    }
    if (m.setsize !== this.#reading.length) {
      m.setsize = this.#reading.length;
      el.setAttribute("aria-setsize", String(m.setsize));
    }
    if (m.node === n) return;
    const editing = this.#editing?.id === id;
    if (n.kind === "image") {
      const info = this.#opts.image?.(n.itemId);
      if (info?.placeholder) el.style.setProperty("--sq-node-placeholder", info.placeholder);
      const src = info?.src ?? null;
      if (m.img && src !== m.src) {
        m.img.removeAttribute("data-loaded");
        if (src) m.img.src = src;
        else m.img.removeAttribute("src");
        m.src = src;
      }
      el.setAttribute("aria-label", nodeLabel(n, info?.title));
    } else if (n.kind === "text") {
      el.dataset.style = n.style;
      if (!editing) (el.firstElementChild as HTMLElement).textContent = n.text;
      el.setAttribute("aria-label", nodeLabel(n));
    } else {
      if (!editing) (el.firstElementChild as HTMLElement).textContent = n.title;
      el.setAttribute("aria-label", nodeLabel(n));
    }
    m.node = n;
  }

  #syncFocus(): void {
    const id = this.#focused;
    const m = id ? this.#mounted.get(id) : undefined;
    if (m) this.root.setAttribute("aria-activedescendant", m.el.id);
    else this.root.removeAttribute("aria-activedescendant");
  }

  #drawOverlay(): void {
    const v = this.#viewport;
    const doc = this.#engine.doc;
    const parts: SVGElement[] = [];
    const view = inflate(visibleWorld(v, this.#size), 64 / v.zoom);
    const selected = this.#selectedIds();
    const ring = (n: CanvasNode, cls: string, gap: number) => {
      const b = boxToScreen(v, this.#preview.get(n.id) ?? n);
      const r = Math.max(2, RADIUS[n.kind] * v.zoom + 2);
      parts.push(rect(cls, inflate(b, gap), r + gap - RING_GAP));
    };
    for (const id of selected) {
      const n = nodeOf(doc, id) as CanvasNode;
      if (intersects(this.#preview.get(id) ?? n, view)) ring(n, "sq-board__ring", RING_GAP);
    }
    const focused = this.#focused ? nodeOf(doc, this.#focused) : undefined;
    if (focused && this.#keyboardFocus && document.activeElement === this.root) {
      ring(focused, "sq-board__focus-halo", RING_GAP + 1.5);
      if (!this.#engine.selection.has(focused.id)) ring(focused, "sq-board__ring", RING_GAP);
    }
    const single = selected.length === 1 ? nodeOf(doc, selected[0] as NodeId) : undefined;
    const showHandles =
      single &&
      !this.#editing &&
      (this.#gesture === null || this.#gesture.kind === "resize" || this.#gesture.kind === "press");
    if (single && showHandles) {
      const b = inflate(boxToScreen(v, this.#preview.get(single.id) ?? single), RING_GAP);
      for (const h of HANDLES) {
        const c = {
          x: h === "nw" || h === "sw" ? b.x : b.x + b.w,
          y: h === "nw" || h === "ne" ? b.y : b.y + b.h,
        };
        const hs = HANDLE_SIZE / 2;
        parts.push(rect("sq-board__handle", { x: c.x - hs, y: c.y - hs, w: hs * 2, h: hs * 2 }, 2));
        const hit = rect(
          "sq-board__handle-hit",
          { x: c.x - HANDLE_HIT / 2, y: c.y - HANDLE_HIT / 2, w: HANDLE_HIT, h: HANDLE_HIT },
          0,
        );
        hit.dataset.handle = h;
        parts.push(hit);
      }
      const box = this.#preview.get(single.id) ?? single;
      this.#sizeLabel.textContent = `${fmt(box.w)} × ${fmt(box.h)}`;
      this.#sizeLabel.hidden = false;
      // Centred by its own width in CSS, so drawing never reads layout.
      this.#sizeLabel.style.transform = `translate(${b.x + b.w / 2}px, ${b.y + b.h + 7}px) translateX(-50%)`;
    } else this.#sizeLabel.hidden = true;
    for (const g of this.#guides) {
      const a = toScreen(v, g.axis === "x" ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
      const b = toScreen(v, g.axis === "x" ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
      const line = document.createElementNS(SVG, "line");
      line.classList.add("sq-board__guide");
      const px = (n: number) => String(Math.round(n) + 0.5);
      line.setAttribute("x1", g.axis === "x" ? px(a.x) : String(a.x));
      line.setAttribute("x2", g.axis === "x" ? px(b.x) : String(b.x));
      line.setAttribute("y1", g.axis === "y" ? px(a.y) : String(a.y));
      line.setAttribute("y2", g.axis === "y" ? px(b.y) : String(b.y));
      parts.push(line);
    }
    const gst = this.#gesture;
    if (gst?.kind === "marquee") {
      const m = boxFromPoints(toScreen(v, gst.start), toScreen(v, gst.current));
      const r = rect("sq-board__marquee", m, 0);
      r.dataset.marquee = "";
      parts.push(r);
    }
    this.#overlay.replaceChildren(...parts);
    this.root.dataset.selected = String(selected.length);
  }

  // --- pointer ---

  #local(e: { clientX: number; clientY: number }): Point {
    const r = this.root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  #onPointerDown = (e: PointerEvent): void => {
    const target = e.target as Element;
    if (this.#editing?.el.contains(target)) return;
    if (this.#editing) this.#endEdit(true);
    if (this.#gesture) {
      // A second pointer: abandon the first gesture rather than mix the two.
      this.#cancelGesture();
      return;
    }
    if (e.button === 2) return;
    e.preventDefault();
    this.root.focus({ preventScroll: true });
    this.#keyboardFocus = false;
    this.#pinned = false;
    this.root.dataset.pointer = "";
    this.#stopTween();
    const p = this.#local(e);
    const id = target.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
    const handle = target.closest<SVGElement>("[data-handle]")?.dataset.handle as
      | Handle
      | undefined;
    const additive = e.shiftKey;
    if (e.button === 1 || (e.button === 0 && this.#spaceDown)) {
      this.#gesture = { kind: "pan", pointerId: e.pointerId, last: p };
      this.#spaceUsed = true;
      this.root.dataset.panning = "";
    } else if (e.button !== 0) {
      return;
    } else if (handle) {
      const sel = this.#selectedIds();
      const n = sel.length === 1 ? nodeOf(this.#engine.doc, sel[0] as NodeId) : undefined;
      if (!n) return;
      this.#gesture = {
        kind: "resize",
        pointerId: e.pointerId,
        id: n.id,
        handle,
        start: boxOf(n),
        others: this.#snapTargets(new Set([n.id])),
        box: boxOf(n),
      };
    } else if (id && nodeOf(this.#engine.doc, id)) {
      const wasSelected = this.#engine.selection.has(id);
      if (!wasSelected && !additive) this.#engine.select([id]);
      this.#focused = id;
      this.#gesture = {
        kind: "press",
        pointerId: e.pointerId,
        start: p,
        id,
        additive,
        wasSelected,
      };
    } else {
      const base = additive ? this.#selectedIds() : [];
      if (!additive) this.#engine.select([]);
      const w = toWorld(this.#viewport, p);
      this.#gesture = {
        kind: "marquee",
        pointerId: e.pointerId,
        start: w,
        current: w,
        additive,
        base,
      };
    }
    try {
      this.root.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone (synthetic events); the gesture still works.
    }
    this.#invalidate("overlay");
  };

  #onPointerMove = (e: PointerEvent): void => {
    const g = this.#gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    this.#latest = {
      p: this.#local(e),
      shift: e.shiftKey,
      mod: e.metaKey || e.ctrlKey,
      alt: e.altKey,
    };
    if (!this.#raf) this.#raf = requestAnimationFrame(this.#frame);
  };

  #onPointerUp = (e: PointerEvent): void => {
    const g = this.#gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    this.#latest = {
      p: this.#local(e),
      shift: e.shiftKey,
      mod: e.metaKey || e.ctrlKey,
      alt: e.altKey,
    };
    this.#updateGesture();
    this.#commitGesture();
  };

  #onPointerCancel = (e: PointerEvent): void => {
    if (this.#gesture && e.pointerId === this.#gesture.pointerId) this.#cancelGesture();
  };

  #onLostCapture = (e: PointerEvent): void => {
    if (this.#gesture && e.pointerId === this.#gesture.pointerId) this.#cancelGesture();
  };

  #onWindowBlur = (): void => {
    if (this.#gesture) this.#cancelGesture();
    this.#spaceDown = false;
    delete this.root.dataset.space;
  };

  #updateGesture(): void {
    const g = this.#gesture;
    const latest = this.#latest;
    if (!g || !latest) return;
    this.#latest = null;
    const v = this.#viewport;
    const { p } = latest;
    switch (g.kind) {
      case "pan": {
        this.#viewport = panBy(v, p.x - g.last.x, p.y - g.last.y);
        g.last = p;
        this.#markMoving();
        this.#invalidate("viewport");
        return;
      }
      case "press": {
        if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < DRAG_THRESHOLD) return;
        if (g.additive && !g.wasSelected) {
          this.#engine.select([...this.#engine.selection, g.id]);
        }
        const roots = this.#selectedIds();
        const ids = withChildren(this.#engine.doc, roots);
        const base = new Map(
          ids.map((id) => [id, boxOf(nodeOf(this.#engine.doc, id) as CanvasNode)] as const),
        );
        const moving: Gesture = {
          kind: "move",
          pointerId: g.pointerId,
          start: g.start,
          roots,
          ids,
          base,
          bbox: union(base.values()) as Box,
          others: this.#snapTargets(new Set(ids)),
          dx: 0,
          dy: 0,
        };
        this.#gesture = moving;
        this.root.dataset.moving = "";
        for (const id of ids) this.#mounted.get(id)?.el.setAttribute("data-lifted", "");
        this.#latest = latest;
        this.#updateGesture();
        return;
      }
      case "move": {
        let dx = Math.round((p.x - g.start.x) / v.zoom);
        let dy = Math.round((p.y - g.start.y) / v.zoom);
        this.#guides = [];
        if (!latest.mod) {
          const moved = { ...g.bbox, x: g.bbox.x + dx, y: g.bbox.y + dy };
          const s = snapBox(moved, g.others, SNAP_PX / v.zoom);
          dx += s.dx;
          dy += s.dy;
          this.#guides = s.guides;
        }
        g.dx = dx;
        g.dy = dy;
        for (const [id, b] of g.base) this.#preview.set(id, { ...b, x: b.x + dx, y: b.y + dy });
        this.#invalidate("preview");
        return;
      }
      case "resize": {
        const n = nodeOf(this.#engine.doc, g.id);
        if (!n) return;
        const w = toWorld(v, p);
        const aspect = n.kind === "image" || latest.shift ? g.start.w / g.start.h : undefined;
        let b = resizeBox(g.start, g.handle, w, aspect);
        if (!aspect) b = roundBox(b, g.handle);
        this.#guides = [];
        if (!latest.mod) {
          const snapped = snapResize(b, g, SNAP_PX / v.zoom, aspect);
          b = snapped.box;
          this.#guides = snapped.guides;
        }
        g.box = b;
        this.#preview.set(g.id, b);
        this.#invalidate("preview");
        return;
      }
      case "marquee": {
        g.current = toWorld(v, p);
        const area = boxFromPoints(g.start, g.current);
        const doc = this.#engine.doc;
        const hits: NodeId[] = [];
        for (const id of doc.order) {
          const n = nodeOf(doc, id) as CanvasNode;
          if (n.kind === "frame" ? containsBox(area, n) : intersects(area, n)) hits.push(id);
        }
        this.#engine.select(new Set([...g.base, ...hits]));
        this.#invalidate("overlay");
        return;
      }
    }
  }

  #commitGesture(): void {
    const g = this.#gesture;
    if (!g) return;
    this.#endGesture();
    const engine = this.#engine;
    switch (g.kind) {
      case "press": {
        if (g.additive) {
          const next = new Set(engine.selection);
          if (g.wasSelected) next.delete(g.id);
          else next.add(g.id);
          engine.select(next);
        } else if (g.wasSelected) engine.select([g.id]);
        this.#announceSelection();
        break;
      }
      case "move": {
        const live = g.roots.filter((id) => nodeOf(engine.doc, id));
        if (g.dx === 0 && g.dy === 0) break;
        this.#apply(
          () => moveOps(engine.doc, live, g.dx, g.dy),
          "move",
          `Moved ${count(live.length)}`,
        );
        break;
      }
      case "resize": {
        const n = nodeOf(engine.doc, g.id);
        if (!n) break;
        const b = g.box;
        if (b.x === n.x && b.y === n.y && b.w === n.w && b.h === n.h) break;
        const builder = new OpBuilder(engine.doc);
        try {
          builder.push({ op: "resize", id: g.id, to: b });
          for (const op of membershipOps(builder.doc, [g.id])) builder.push(op);
        } catch (e) {
          if (!(e instanceof OpError)) throw e;
        }
        this.#apply(builder.ops, "resize", `Resized to ${fmt(b.w)} by ${fmt(b.h)}`);
        break;
      }
      case "marquee":
        this.#announceSelection();
        break;
      case "pan":
        break;
    }
    this.#invalidate("doc");
  }

  #cancelGesture(): void {
    const g = this.#gesture;
    if (!g) return;
    this.#endGesture();
    if (g.kind === "marquee") this.#engine.select(g.base);
    this.#invalidate("doc");
  }

  #endGesture(): void {
    const g = this.#gesture;
    this.#gesture = null;
    this.#latest = null;
    this.#guides = [];
    if (g?.kind === "move") {
      for (const id of g.ids) this.#mounted.get(id)?.el.removeAttribute("data-lifted");
    }
    this.#preview.clear();
    delete this.root.dataset.panning;
    if (g?.kind === "move") delete this.root.dataset.moving;
    if (g && this.root.hasPointerCapture?.(g.pointerId)) {
      try {
        this.root.releasePointerCapture(g.pointerId);
      } catch {
        // already released
      }
    }
  }

  /** Boxes to snap against: nodes near the view, other than the ones moving. */
  #snapTargets(exclude: ReadonlySet<NodeId>): Box[] {
    const doc = this.#engine.doc;
    const view = inflate(visibleWorld(this.#viewport, this.#size), 200 / this.#viewport.zoom);
    const out: Box[] = [];
    for (const id of doc.order) {
      if (exclude.has(id)) continue;
      const n = nodeOf(doc, id) as CanvasNode;
      if (intersects(n, view)) out.push(boxOf(n));
    }
    return out;
  }

  #onDoubleClick = (e: MouseEvent): void => {
    // The press captured the pointer on the board, so the click lands on the board itself;
    // find what is under the pointer instead.
    const target =
      e.target === this.root
        ? document.elementFromPoint(e.clientX, e.clientY)
        : (e.target as Element);
    if (!target || !this.root.contains(target)) return;
    const host = target.closest<HTMLElement>("[data-node-id]");
    const id = host?.dataset.nodeId;
    if (!id) return;
    // A frame is renamed from its title; its body is for dragging.
    if (host.classList.contains("sq-node--frame") && !target.closest(".sq-node__title")) return;
    this.#startEdit(id);
  };

  // --- wheel, pinch ---

  #onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.#editing) this.#endEdit(true);
    this.#stopTween();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.#size.h : 1;
    const dx = e.deltaX * k;
    const dy = e.deltaY * k;
    if (e.ctrlKey || e.metaKey) {
      // Pinch arrives as ctrl+wheel; a mouse wheel zooms with Command or Control held.
      if (this.#pinchBase) return;
      const step = Math.max(-25, Math.min(25, dy));
      this.#viewport = zoomAt(this.#viewport, this.#local(e), Math.exp(-step * 0.01));
    } else {
      this.#viewport = panBy(this.#viewport, -dx, -dy);
    }
    this.#markMoving();
    this.#invalidate("viewport");
  };

  #onGestureStart = (e: Event & { scale?: number; clientX?: number; clientY?: number }): void => {
    e.preventDefault();
    this.#stopTween();
    const at = this.#local({ clientX: e.clientX ?? 0, clientY: e.clientY ?? 0 });
    this.#pinchBase = { zoom: this.#viewport.zoom, at };
  };

  #onGestureChange = (e: Event & { scale?: number }): void => {
    e.preventDefault();
    const base = this.#pinchBase;
    if (!base || !e.scale) return;
    const factor = (base.zoom * e.scale) / this.#viewport.zoom;
    this.#viewport = zoomAt(this.#viewport, base.at, factor);
    this.#markMoving();
    this.#invalidate("viewport");
  };

  #onGestureEnd = (e: Event): void => {
    e.preventDefault();
    this.#pinchBase = null;
  };

  /** Keeps the world layer composited while the view moves; flattens it when it settles. */
  #markMoving(): void {
    this.root.dataset.moving = "";
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => {
      if (this.#gesture?.kind !== "move") delete this.root.dataset.moving;
    }, SETTLE_MS);
  }

  // --- keyboard ---

  #onFocus = (): void => {
    this.#invalidate("overlay");
  };

  #onBlur = (): void => {
    // Focus left; the next arrival may be by Tab, which should show the ring.
    if (!this.root.contains(document.activeElement)) delete this.root.dataset.pointer;
    this.#invalidate("overlay");
  };

  #onKeyDown = (e: KeyboardEvent): void => {
    if (this.#editing) {
      // An input method owns Enter and Escape while it composes (keyCode 229 in older WebKit).
      if (e.isComposing || e.keyCode === 229) {
        e.stopPropagation();
        return;
      }
      if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        this.#endEdit(true);
      } else if (e.key === "Enter" && this.#editing.kind === "frame") {
        e.preventDefault();
        this.#endEdit(true);
      }
      e.stopPropagation();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const engine = this.#engine;
    const sel = this.#selectedIds();
    const key = e.key;
    if (this.#gesture) {
      if (key === "Escape") {
        e.preventDefault();
        this.#cancelGesture();
        this.#announce("Canceled");
      }
      return;
    }
    // A modifier on its own (Control for a zoom wheel, Shift for a click) is not keyboard use.
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
    this.#keyboardFocus = true;
    delete this.root.dataset.pointer;
    if (key === "Tab") {
      if (this.#focusStep(e.shiftKey ? -1 : 1)) e.preventDefault();
      return;
    }
    if (key === " ") {
      e.preventDefault();
      if (!e.repeat) {
        this.#spaceDown = true;
        this.#spaceUsed = false;
        this.root.dataset.space = "";
      }
      return;
    }
    let handled = true;
    if (mod && (key === "z" || key === "Z")) {
      if (e.shiftKey) this.#redo();
      else this.#undo();
    } else if (mod && (key === "y" || key === "Y")) this.#redo();
    else if (mod && (key === "a" || key === "A")) {
      engine.select(engine.doc.order);
      this.#pinned = true;
      this.#announceSelection();
    } else if (mod && (key === "d" || key === "D")) {
      if (sel.length > 0) {
        const d = this.#build(() => duplicateOps(engine.doc, sel, this.#newId, DUPLICATE_OFFSET));
        if (d && this.#apply(d.ops, "duplicate", `Duplicated ${count(sel.length)}`, d.ids)) {
          this.#focused = d.ids[0] ?? this.#focused;
        }
      }
    } else if (mod && key === "]") {
      this.#apply(() => stepOrderOps(engine.doc, sel, 1), "bring forward", "Brought forward");
    } else if (mod && key === "[") {
      this.#apply(() => stepOrderOps(engine.doc, sel, -1), "send backward", "Sent backward");
    } else if (mod && (key === "=" || key === "+")) this.#zoomStep(1);
    else if (mod && key === "-") this.#zoomStep(-1);
    else if (mod && key === "0") {
      const c = { x: this.#size.w / 2, y: this.#size.h / 2 };
      this.setViewport(zoomAt(this.#viewport, c, 1 / this.#viewport.zoom), true);
      this.#announce("Zoom 100%");
    } else if (e.shiftKey && (key === "!" || e.code === "Digit1")) {
      this.zoomToFit();
      this.#announce("Zoomed to fit");
    } else if (e.shiftKey && (key === "@" || e.code === "Digit2")) {
      this.zoomToSelection();
    } else if (key === "Escape") {
      this.#pinned = false;
      if (sel.length > 0) {
        engine.select([]);
        this.#announce("Selection cleared");
      } else handled = false;
    } else if (key === "Delete" || key === "Backspace") {
      if (sel.length > 0)
        this.#apply(() => removeOps(engine.doc, sel), "delete", `Deleted ${count(sel.length)}`, []);
    } else if (key === "Enter") {
      const id = this.#focused ?? (sel.length === 1 ? sel[0] : undefined);
      if (id) this.#startEdit(id);
    } else if (key.startsWith("Arrow")) {
      const ax = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
      const ay = key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      if (sel.length === 0) {
        const s = e.shiftKey ? KEY_PAN_BIG : KEY_PAN;
        this.#stopTween();
        this.#viewport = panBy(this.#viewport, -ax * s, -ay * s);
        this.#invalidate("viewport");
      } else if (e.altKey) this.#resizeByKey(sel, ax * step, ay * step);
      else this.#apply(() => moveOps(engine.doc, sel, ax * step, ay * step), "move", undefined);
    } else handled = false;
    if (handled) e.preventDefault();
  };

  #onKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== " " || this.#editing) return;
    this.#spaceDown = false;
    delete this.root.dataset.space;
    if (!this.#spaceUsed && this.#focused) {
      const next = new Set(this.#engine.selection);
      // The first Space keeps a node that is selected only because it has focus.
      if (!this.#pinned && next.size === 1 && next.has(this.#focused)) {
        // keep it
      } else if (next.has(this.#focused)) next.delete(this.#focused);
      else next.add(this.#focused);
      this.#pinned = true;
      this.#engine.select(next);
      this.#announceSelection();
    }
  };

  /** Moves keyboard focus to the next or previous node; false when it should leave the board. */
  #focusStep(dir: 1 | -1): boolean {
    const list = this.#reading;
    if (list.length === 0) return false;
    const at = this.#focused ? list.indexOf(this.#focused) : -1;
    const next = at === -1 ? (dir === 1 ? 0 : -1) : at + dir;
    const id = list[next];
    if (next < 0 || id === undefined) return false;
    this.#focused = id;
    if (!this.#pinned) this.#engine.select([id]);
    this.#reveal(id);
    this.#renderNow();
    return true;
  }

  /** Pans the least distance that brings a node into view. */
  #reveal(id: NodeId): void {
    const n = nodeOf(this.#engine.doc, id);
    if (!n) return;
    const pad = 48;
    const b = boxToScreen(this.#viewport, n);
    let dx = 0;
    let dy = 0;
    if (b.w + pad * 2 > this.#size.w) dx = this.#size.w / 2 - (b.x + b.w / 2);
    else if (b.x < pad) dx = pad - b.x;
    else if (b.x + b.w > this.#size.w - pad) dx = this.#size.w - pad - (b.x + b.w);
    if (b.h + pad * 2 > this.#size.h) dy = this.#size.h / 2 - (b.y + b.h / 2);
    else if (b.y < pad) dy = pad - b.y;
    else if (b.y + b.h > this.#size.h - pad) dy = this.#size.h - pad - (b.y + b.h);
    if (dx !== 0 || dy !== 0) {
      this.#stopTween();
      this.#viewport = panBy(this.#viewport, dx, dy);
      this.#dirty.viewport = true;
    }
  }

  #resizeByKey(sel: NodeId[], dw: number, dh: number): void {
    if (sel.length !== 1) return;
    const n = nodeOf(this.#engine.doc, sel[0] as NodeId);
    if (!n) return;
    let w = Math.max(MIN_SIZE, n.w + dw);
    let h = Math.max(MIN_SIZE, n.h + dh);
    if (n.kind === "image") {
      const aspect = n.w / n.h;
      if (dw !== 0) h = w / aspect;
      else w = h * aspect;
      if (h < MIN_SIZE || w < MIN_SIZE) return;
    }
    this.#apply(
      [{ op: "resize", id: n.id, to: { x: n.x, y: n.y, w, h } }],
      "resize",
      `${fmt(w)} by ${fmt(h)}`,
    );
  }

  #zoomStep(dir: 1 | -1): void {
    const z = this.#viewport.zoom;
    const next =
      dir === 1
        ? (ZOOM_STEPS.find((s) => s > z + 1e-6) ?? z)
        : ([...ZOOM_STEPS].reverse().find((s) => s < z - 1e-6) ?? z);
    this.zoomBy(next / z);
    this.#announce(`Zoom ${Math.round(next * 100)}%`);
  }

  #undo(): void {
    const label = this.#engine.undoLabel;
    if (!this.#engine.canUndo) return;
    const entry = this.#engine.undo();
    this.#announce(entry ? `Undid ${label}` : "Could not undo: the board changed since");
  }

  #redo(): void {
    const label = this.#engine.redoLabel;
    if (!this.#engine.canRedo) return;
    const entry = this.#engine.redo();
    this.#announce(entry ? `Redid ${label}` : "Could not redo: the board changed since");
  }

  // --- text editing ---

  #startEdit(id: NodeId): void {
    const n = nodeOf(this.#engine.doc, id);
    if (!n || n.kind === "image") return;
    if (this.#editing) this.#endEdit(true);
    this.#engine.select([id]);
    this.#focused = id;
    this.#reveal(id);
    this.#renderNow();
    const m = this.#mounted.get(id);
    if (!m) return;
    const el = m.el.firstElementChild as HTMLElement;
    try {
      el.contentEditable = "plaintext-only";
    } catch {
      el.contentEditable = "true";
    }
    el.dataset.editing = "";
    m.el.dataset.editing = "";
    // Grow with the text while editing; the box is written again when editing ends.
    if (n.kind === "text") m.el.style.height = "auto";
    el.spellcheck = false;
    el.setAttribute("role", "textbox");
    el.setAttribute("aria-label", n.kind === "text" ? "Text" : "Frame title");
    if (n.kind === "text") el.setAttribute("aria-multiline", "true");
    this.#editing = { id, el, host: m.el, kind: n.kind };
    el.addEventListener("blur", this.#onEditorBlur);
    el.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(el);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(range);
    this.#invalidate("overlay");
  }

  #onEditorBlur = (): void => {
    if (this.#editing) this.#endEdit(true, false);
  };

  #endEdit(commit: boolean, refocus = true): void {
    const ed = this.#editing;
    if (!ed) return;
    this.#editing = null;
    const { el, id, kind, host } = ed;
    el.removeEventListener("blur", this.#onEditorBlur);
    // innerText, because WebKit's editor ends lines with <br> or <div>, not "\n".
    // biome-ignore lint/performance/useDomNodeTextContent: line breaks need rendered text
    const text = kind === "text" ? el.innerText.replace(/\n$/, "") : (el.textContent ?? "");
    const height = kind === "text" ? Math.max(MIN_SIZE, Math.ceil(el.offsetHeight)) : 0;
    el.removeAttribute("contenteditable");
    el.removeAttribute("role");
    el.removeAttribute("aria-label");
    el.removeAttribute("aria-multiline");
    delete el.dataset.editing;
    delete host.dataset.editing;
    window.getSelection()?.removeAllRanges();
    if (refocus) this.root.focus({ preventScroll: true });
    const n = nodeOf(this.#engine.doc, id);
    if (commit && n) {
      const current = n.kind === "text" ? n.text : n.kind === "frame" ? n.title : "";
      const ops: Op[] = [];
      if (text !== current) ops.push({ op: "edit", id, to: text, from: current });
      if (kind === "text" && height !== n.h && (text !== current || height > n.h)) {
        ops.push({ op: "resize", id, to: { x: n.x, y: n.y, w: n.w, h: height } });
      }
      this.#apply(
        ops,
        kind === "text" ? "edit text" : "rename frame",
        ops.length ? "Saved" : undefined,
      );
    }
    const m = this.#mounted.get(id);
    if (m) {
      m.node = null;
      m.box = null;
    }
    this.#invalidate("doc");
  }

  // --- helpers ---

  /**
   * Builds (when given a function) and applies one undo step. Building can be refused too (a move
   * past the board's range, an id that is taken), so both happen under the same catch.
   */
  #apply(
    build: Op[] | (() => Op[]),
    label: string,
    announce?: string,
    select?: Iterable<NodeId>,
  ): boolean {
    const ops = typeof build === "function" ? this.#build(build) : build;
    if (!ops || ops.length === 0) return false;
    return (
      this.#build(() => {
        this.#engine.apply(ops, select === undefined ? { label } : { label, select });
        if (announce) this.#announce(announce);
        return true;
      }) ?? false
    );
  }

  /** Runs `fn`; a refused op (OpError) is announced and gives null instead of throwing. */
  #build<T>(fn: () => T): T | null {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      this.#announce("That change no longer fits the board");
      return null;
    }
  }

  #selectedIds(): NodeId[] {
    const sel = this.#engine.selection;
    return this.#engine.doc.order.filter((id) => sel.has(id));
  }

  #announceSelection(): void {
    const n = this.#engine.selection.size;
    this.#announce(n === 0 ? "Nothing selected" : `${count(n)} selected`);
  }

  #announce(text: string): void {
    this.#live.textContent = "";
    this.#live.textContent = text;
  }

  #newId = (): NodeId => {
    if (this.#opts.newId) return this.#opts.newId();
    const c = globalThis.crypto;
    return c?.randomUUID ? c.randomUUID() : `n-${Math.random().toString(36).slice(2)}`;
  };

  #measure(): void {
    const r = this.root.getBoundingClientRect();
    if (r.width === this.#size.w && r.height === this.#size.h) return;
    this.#size = { w: r.width, h: r.height };
    this.#invalidate("viewport");
  }

  #fitAll(): Viewport {
    const doc = this.#engine.doc;
    const boxes = doc.order.map((id) => {
      const n = nodeOf(doc, id) as CanvasNode;
      return n.kind === "frame" ? { ...n, y: n.y - 32, h: n.h + 32 } : n;
    });
    const b = union(boxes);
    if (!b) return { x: this.#size.w / 2, y: this.#size.h / 2, zoom: 1 };
    return fitBox(b, this.#size, 64, 1);
  }

  #animateTo(target: Viewport): void {
    this.#stopTween();
    if (prefersReducedMotion(document.documentElement)) {
      this.#viewport = target;
      this.#invalidate("viewport");
      return;
    }
    const from = this.#viewport;
    const curve = easingFromToken(ease.travel);
    const total = duration.focusOpen;
    let t0 = -1;
    // Interpolate in log-zoom around the fixed screen point so the motion feels even.
    const tick = (now: number) => {
      if (t0 < 0) t0 = now;
      const k = curve(Math.min(1, (now - t0) / total));
      const zoom = Math.exp(
        Math.log(from.zoom) + (Math.log(target.zoom) - Math.log(from.zoom)) * k,
      );
      const lin = (a: number, b: number) => a + (b - a) * k;
      // Keep the world point that ends at the view centre moving in a straight line on screen.
      const c = { x: this.#size.w / 2, y: this.#size.h / 2 };
      const wFrom = toWorld(from, c);
      const wTo = toWorld(target, c);
      const w = { x: lin(wFrom.x, wTo.x), y: lin(wFrom.y, wTo.y) };
      this.#viewport = { zoom, x: c.x - w.x * zoom, y: c.y - w.y * zoom };
      this.#markMoving();
      this.#invalidate("viewport");
      if (k < 1) this.#tween = requestAnimationFrame(tick);
      else {
        this.#tween = 0;
        this.#viewport = target;
      }
    };
    this.#tween = requestAnimationFrame(tick);
  }

  #stopTween(): void {
    if (this.#tween) cancelAnimationFrame(this.#tween);
    this.#tween = 0;
  }
}

// --- free helpers ---

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function rect(cls: string, b: Box, r: number): SVGRectElement {
  const el = document.createElementNS(SVG, "rect");
  el.classList.add(cls);
  el.setAttribute("x", String(b.x));
  el.setAttribute("y", String(b.y));
  el.setAttribute("width", String(Math.max(0, b.w)));
  el.setAttribute("height", String(Math.max(0, b.h)));
  if (r > 0) {
    el.setAttribute("rx", String(r));
    el.setAttribute("ry", String(r));
  }
  return el;
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

function fmt(n: number): string {
  return String(Math.round(n));
}

function count(n: number): string {
  return n === 1 ? "1 item" : `${n} items`;
}

function paintOrderOf(ids: NodeId[], paint: ReadonlyMap<NodeId, number>): NodeId[] {
  return ids.sort((a, b) => (paint.get(a) ?? 0) - (paint.get(b) ?? 0));
}

/** Reading order for the keyboard: top to bottom, left to right; a frame's children follow it. */
export function readingOrder(doc: BoardDoc): NodeId[] {
  const byPos = (a: CanvasNode, b: CanvasNode) =>
    Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x || (a.id < b.id ? -1 : 1);
  const all = doc.order.map((id) => nodeOf(doc, id) as CanvasNode);
  const top = all.filter((n) => n.parent === null).sort(byPos);
  const out: NodeId[] = [];
  for (const n of top) {
    out.push(n.id);
    if (n.kind === "frame") {
      for (const c of all.filter((c) => c.parent === n.id).sort(byPos)) out.push(c.id);
    }
  }
  return out;
}

/** Rounds a free resize to whole px, keeping the fixed corner exactly where it was. */
function roundBox(b: Box, h: Handle): Box {
  const w = Math.max(MIN_SIZE, Math.round(b.w));
  const hh = Math.max(MIN_SIZE, Math.round(b.h));
  const x = h === "nw" || h === "sw" ? b.x + b.w - w : b.x;
  const y = h === "nw" || h === "ne" ? b.y + b.h - hh : b.y;
  return { x, y, w, h: hh };
}

/** Snaps the moving corner of a resize; with a ratio, one axis snaps and the other follows. */
function snapResize(
  b: Box,
  g: { handle: Handle; start: Box; others: Box[] },
  threshold: number,
  aspect: number | undefined,
): { box: Box; guides: Guide[] } {
  const east = g.handle === "ne" || g.handle === "se";
  const south = g.handle === "sw" || g.handle === "se";
  const ex = east ? b.x + b.w : b.x;
  const ey = south ? b.y + b.h : b.y;
  const s = snapBox(b, g.others, threshold, { movingStops: { x: [ex], y: [ey] } });
  if (s.dx === 0 && s.dy === 0) return { box: b, guides: [] };
  if (!aspect) {
    const p = { x: ex + s.dx, y: ey + s.dy };
    const out = resizeBox(g.start, g.handle, p);
    return { box: out, guides: s.guides };
  }
  // Keep the ratio: follow the axis that snapped (the closer one if both did).
  const useX = s.dx !== 0 && (s.dy === 0 || Math.abs(s.dx) <= Math.abs(s.dy));
  let w: number;
  let hh: number;
  if (useX) {
    w = b.w + (east ? s.dx : -s.dx);
    hh = w / aspect;
  } else {
    hh = b.h + (south ? s.dy : -s.dy);
    w = hh * aspect;
  }
  if (w < MIN_SIZE || hh < MIN_SIZE) return { box: b, guides: [] };
  const fixedX = east ? g.start.x : g.start.x + g.start.w;
  const fixedY = south ? g.start.y : g.start.y + g.start.h;
  const box = { x: east ? fixedX : fixedX - w, y: south ? fixedY : fixedY - hh, w, h: hh };
  return { box, guides: s.guides.filter((gd) => gd.axis === (useX ? "x" : "y")) };
}
