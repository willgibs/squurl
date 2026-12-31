/**
 * A board on screen, and everything a hand or the keyboard does to it. No framework.
 *
 * - The things are DOM in one world layer, moved and scaled by CSS transforms; what is drawn over
 *   them (rings, handles, guides, titles) keeps its size in a layer of its own.
 * - Input is gathered into one animation frame. A gesture shows what it would do without touching
 *   the board; it lands as one command when it ends, or not at all.
 * - The document is the engine's. What changes there by any other hand finds its place with the
 *   app's springs, and an agent's work is played under its cursor.
 */

import { BOARD_GAP_DEFAULT } from "@squurl/api/board-layout";
import type {
  BoardCrop,
  BoardNodeText,
  BoardTake,
  BoardTextPatch,
  PictureSubject,
} from "@squurl/api/types";
import { onColors, prefersReducedMotion } from "@squurl/tokens";
import { arrowOf, boxOfArrow, distanceTo } from "./arrow.ts";
import { Camera, sameView } from "./camera.ts";
import { type Carried, CarryGesture, type Landing, newBoxes } from "./carry.ts";
import { filledPart } from "./crop.ts";
import { Behind, Cropping, pictureUnder } from "./cropping.ts";
import { onScreenPixels } from "./density.ts";
import {
  type AlignEdge,
  alignOps,
  boxOps,
  chosen,
  copyOps,
  distributeOps,
  drawnFrameOps,
  frameOps,
  keepsShape,
  moveAll,
  NEW_COLOR,
  type OrderStep,
  orderOps,
  removeOps,
  setOps,
  sizeOps,
  styleOps,
  swatchBoxes,
} from "./edit.ts";
import { type BoardEngine, type CommandKind, type EngineChange, GATHER_MS } from "./engine.ts";
import type { DrawItem } from "./faces.ts";
import { FAR, FarLayer, NEAR } from "./far.ts";
import { freePlace, TITLE_ROOM, takenOn } from "./free.ts";
import {
  boxToScreen,
  center,
  clamp,
  clampZoom,
  clearArea,
  containsPoint,
  fitBox,
  type Handle,
  type Insets,
  inflate,
  intersects,
  MIN_ZOOM,
  panBy,
  sameBox,
  toBoard,
  union,
  type Viewport,
  visible,
  zoomTo,
} from "./geometry.ts";
import {
  ArrowGesture,
  CropGesture,
  DrawBoxGesture,
  MarqueeGesture,
  MoveGesture,
  NEW_BEND,
  ResizeGesture,
} from "./gestures.ts";
import { arrive, leave } from "./glide.ts";
import { AgentHand } from "./hand.ts";
import { type Kept, Places } from "./keep.ts";
import { type KeyAction, keyAction } from "./keys.ts";
import { lifted, putBack, seenPart } from "./lift.ts";
import { comeBack, fallAway, Light } from "./lifting.ts";
import {
  type BoardDoc,
  type BoardItem,
  type BoardNode,
  type Box,
  boxOf,
  canCrop,
  hasPicture,
  type NodeID,
  type Point,
  readingOrder,
} from "./model.ts";
import { drawnBox, type Has, NodeLayer, type NodeScene } from "./nodes.ts";
import { applied, type BoardNodePatch, type BoardOp } from "./ops.ts";
import { type AnyHandle, type ArrowHandle, Labels, Overlay } from "./overlay.ts";
import { Presenting, type PresentingState } from "./present.ts";
import { Snapper, type SnapTarget } from "./snap.ts";
import type { LiftedOf } from "./solids.ts";
import {
  count,
  div,
  type Gesture,
  type Input,
  type Showing,
  type Stage,
  type Tool,
} from "./stage.ts";
import { wordWidths } from "./still.ts";
import { takeBox } from "./take.ts";
import { SIZES } from "./text.ts";
import { inFrame, Typing, type TypingHost } from "./typing.ts";

export type WordsStyle = Omit<BoardNodeText, "text">;

/** What the controls around a board show. A new object whenever any of it changes. */
export interface BoardViewState {
  zoom: number;
  tool: Tool;
  /** The thing whose words, or the frame whose title, is being typed. */
  editing: NodeID | null;
  cropping: NodeID | null;
  /** The picture being cropped does not show whole: `uncrop` has something to do. */
  cropped: boolean;
  /** A picture that things are being lifted out of: how many there are to choose from, and are chosen. */
  lifting: { id: NodeID; things: number; chosen: number } | null;
  /** A hand is on the board: something is dragged, drawn, chosen or carried in. */
  busy: boolean;
  /** How the words being typed look, those chosen (the first of several), or the next ones. */
  words: WordsStyle;
  /** In what several texts that are chosen differ. */
  mixed: readonly (keyof WordsStyle)[];
  /** The color the color tool puts down, or the one the only thing chosen has. */
  color: string;
  /** The board is shown to someone, a stop at a time; null while it is worked on. */
  presenting: PresentingState | null;
}

export interface BoardViewOptions {
  engine: BoardEngine;
  /** The board's name: what a screen reader calls it. */
  label: string;
  /** Draws an item in its place. */
  draw: DrawItem;
  /**
   * The address of the smallest picture of an item, for a board seen from far: past about a
   * hundred things in view the board draws pictures itself. Without it they show as their color.
   */
  small?(item: BoardItem): string | null;
  /** Whether a picture is never cut to its box, unless a person cropped it (`PictureOptions.tile`). */
  whole?(item: BoardItem): boolean;
  /** The address of what is lifted out of a picture (`PictureOptions.lifted`). */
  lifted?: LiftedOf;
  /** An item's name, for a screen reader. */
  name?(item: BoardItem): string | undefined;
  /** What floats over the board's edges, which Fit and the keyboard keep clear of. */
  insets?: Insets;
  /** Where to look first; `fit` shows everything. */
  viewport?: Viewport | "fit";
  /**
   * Whether new words, arrows, frames and colors can be made here: their keys, and a double click
   * on the bare board. Default true. What is there already can be worked on either way.
   */
  tools?: boolean;
  /** What the host's own keys do, for a screen reader: sentences, with a space after the last. */
  help?: string;
  /** The color the color tool puts down first. */
  color?: string;
  /** Return on an item, or a double click. */
  open?(id: NodeID): void;
  /** What a picture is for is to be said: its key, or a double click on its caption. */
  take?(id: NodeID): void;
  /** A picture's thing is to be lifted out of it, or put back: its key. */
  lift?(id: NodeID): void;
  /** What was to be lifted could not be, after all; the picture is as it was. */
  notLifted?(): void;
  /** The secondary click, or Shift F10: what was under it is chosen by now. */
  menu?(at: { clientX: number; clientY: number }): void;
  /**
   * A text would have been `length` characters long, and one holds `room`: what a text can, or what
   * is left of what all on the board can together. Nothing was put down.
   */
  tooLong?(length: number, room: number): void;
  /** Most things put in the page in one frame. */
  budget?: number;
  /** After each frame drawn, how long the board's own work in it took. */
  onFrame?(ms: number): void;
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** How far a press travels, in screen px, before it is a drag. */
const DRAG_PX = 3;
const NUDGE = 1;
const NUDGE_FAR = 10;
const PAN = 48;
const PAN_FAR = 240;
/** A copy lands this far down and right. */
const COPY_OFFSET = 16;
/** The dots stand this far apart, twice as far while they would be closer than DOTS_LEAST. */
const DOTS = 24;
const DOTS_LEAST = 14;
const ZOOMS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
/** With more rings than this on a board seen from far, the far drawing has them. */
const MOST_RINGS = 60;
/** How far from an arrow's line, in screen px, a press still takes it. */
const ARROW_REACH = 7;
/** A click this soon after the pointer belongs to it. */
const PRESS_QUIET_MS = 1000;
/** The least of a thing's longer side, in screen px, for `showThing` to leave the whole board in view. */
const MADE_OUT = 140;

/** How many things near a gesture can be lined up with, the nearest ones. */
const MOST_TARGETS = 160;
export const NEW_FRAME = { w: 420, h: 300 };
const NEW_ARROW = { w: 120, h: 60 };
const TOOL_WORDS: Record<Tool, string> = {
  select: "Select",
  text: "Text. Return puts it near the middle",
  arrow: "Arrow. Return puts one near the middle",
  frame: "Frame. Return puts one around what is chosen, or near the middle",
  color: "Color. Return puts it near the middle",
};
const HELP =
  "Tab goes from thing to thing and chooses each; Space keeps one chosen while you go on. " +
  "Arrow keys move what is chosen, with Option they resize it. Return opens it. " +
  "Control Shift Tab goes to the bar, which has the rest. ";
const HELP_TOOLS =
  "T, L, F and C are the tools for text, an arrow, a frame and a color, V goes back. ";
const HELP_VIEW = "With nothing chosen the arrow keys move the view. Shift 1 shows everything.";

/** Things are being lifted out of a picture, which must stay the thing it was. */
interface Lifting {
  id: NodeID;
  n: BoardNode;
  picture: Box;
  subjects: readonly PictureSubject[];
  light: Light;
  /** Those that are to be lifted, and the one under the pointer or that a key went to. */
  chosen: Set<number>;
  at: number | null;
  /** The light runs: what is to be lifted is decided. */
  going: boolean;
}

/** From the end of the light until a lifted thing has landed (canvas.css). */
const STANDS_MS = 620;
/** `--sq-radius-card` on a thing (canvas.css). */
const CARD_RADIUS = 10;
/** The cut-out a press is judged by (solids.ts). */
const SMALL_PIXELS = 160;

/** Whether a picture came. The page shows it at once from then on. */
async function arrives(src: string | null | undefined): Promise<boolean> {
  if (!src) return false;
  const img = new Image();
  img.src = src;
  return img.decode().then(
    () => true,
    () => false,
  );
}

type Press = {
  pointer: number;
  at: Point;
  shift: boolean;
  alt: boolean;
  drag(): Gesture | null;
  click?(): void;
};

export class BoardView {
  readonly root: HTMLDivElement;
  readonly #engine: BoardEngine;
  readonly #opts: BoardViewOptions;
  readonly #dots = div("sq-board__dots");
  readonly #far: FarLayer;
  readonly #layer: NodeLayer;
  readonly #behind: Behind;
  readonly #labels = new Labels();
  readonly #overlay = new Overlay();
  readonly #hand = new AgentHand();
  readonly #live = div("sq-board__sr");
  readonly #uid = `sq-board-${Math.random().toString(36).slice(2, 8)}`;
  readonly #stage: Stage;
  readonly #isWhole: (item: BoardItem) => boolean;
  readonly #resize: ResizeObserver;
  readonly #zoomed: () => void;
  readonly #colored: () => void;
  readonly #off: () => void;
  readonly #listeners = new Set<() => void>();

  readonly #camera: Camera;
  readonly #typing: Typing;
  /** Showing the board to someone. The board takes no key and no pointer meanwhile. */
  readonly presenting: Presenting;
  /** How far the words of texts go that were asked about. */
  readonly #wide = new WeakMap<BoardNode, number>();

  // What is drawn: the engine's board, with what a gesture, typing or cropping lays over it.
  #shown: BoardDoc;
  #base: BoardDoc | null = null;
  #laid: readonly BoardOp[] = [];
  #showing: Showing = {};
  /** Places for what is being saved. */
  readonly #kept = new Set<Places>();
  #reading: readonly NodeID[] = [];
  #places: ReadonlyMap<NodeID, number> = new Map();
  #readOf: BoardDoc | null = null;

  /** The board is drawn from far (far.ts), or was until this moment and elements take over. */
  #isFar = false;
  #underUntil = 0;

  #raf = 0;
  #lastFrame = 0;
  #dirty = { view: true, all: true, over: true, rest: true, waiting: false };
  #touched = new Set<NodeID>();
  #glideNext = false;
  /** Set while everything is to be shown again: where the view was, or was going, when it did. */
  #fitFrom: Viewport | null = null;
  /** What an agent moves is over the rest, as what a person lifts is. */
  #carried: ReadonlySet<NodeID> = new Set();
  /** The element that has the outline of what an agent has in hand. */
  #outlined: HTMLElement | undefined;

  #press: Press | null = null;
  #gesture: Gesture | null = null;
  #pointer: number | null = null;
  #input: Input | null = null;
  #moved = false;

  #tool: Tool = "select";
  #color: string;
  #style: WordsStyle = { face: "sans", size: "m", bold: false, align: "left", muted: false };
  #cropping: Cropping | null = null;
  #lifting: Lifting | null = null;
  #focused: NodeID | null = null;
  /** When the pointer was last pressed or let go. */
  #pointerAt = Number.NEGATIVE_INFINITY;
  #byKeys = false;
  #space = { down: false, used: false };
  /** Space was pressed: what is chosen was put together by hand, and Tab leaves it be. */
  #pinned = false;
  #told = false;
  #nudged: { x: number; y: number; timer: ReturnType<typeof setTimeout> | undefined } | null = null;
  #pinch: { zoom: number; at: Point } | null = null;
  #state: BoardViewState;
  #closed = false;
  #hidden: NodeID | null = null;

  constructor(host: HTMLElement, opts: BoardViewOptions) {
    this.#opts = opts;
    this.#engine = opts.engine;
    this.#camera = new Camera(opts.insets ?? NO_INSETS, {
      bounds: () => this.#bounds(),
      moved: () => {
        this.root.dataset.moving = "";
        this.#redraw("view");
      },
      rested: () => {
        delete this.root.dataset.moving;
        this.#redraw("rest");
      },
    });
    this.#color = opts.color ?? "#407396";
    this.#shown = opts.engine.doc;
    const root = div("sq-board");
    this.root = root;
    root.tabIndex = 0;
    root.setAttribute("role", "listbox");
    root.setAttribute("aria-multiselectable", "true");
    root.setAttribute("aria-roledescription", "board");
    root.setAttribute("aria-label", opts.label);
    root.setAttribute("aria-describedby", `${this.#uid}-help`);
    const help = div("sq-board__sr");
    help.id = `${this.#uid}-help`;
    help.textContent =
      HELP + (opts.tools === false ? "" : HELP_TOOLS) + (opts.help ?? "") + HELP_VIEW;
    this.#live.setAttribute("aria-live", "polite");
    this.#dots.setAttribute("aria-hidden", "true");
    this.#behind = new Behind(opts.draw);
    this.#isWhole = (item) => opts.whole?.(item) ?? false;

    root.toggleAttribute("data-flattens", !CSS.supports("font", "-apple-system-body"));
    this.#far = new FarLayer(
      (item) => opts.small?.(item) ?? null,
      () => {
        // An element that waited for its picture there may go.
        this.#dirty.waiting ||= this.#isFar;
        this.#redraw("over");
      },
      this.#isWhole,
      opts.lifted,
    );
    this.#layer = new NodeLayer({
      uid: this.#uid,
      draw: opts.draw,
      name: opts.name && ((item) => opts.name?.(item)),
      budget: opts.budget ?? 60,
      measured: () => this.#redraw("over"),
      small: opts.small && ((item) => opts.small?.(item) ?? null),
      whole: this.#isWhole,
      lifted: opts.lifted,
    });
    this.#layer.world.append(this.#behind.root);
    root.append(
      this.#dots,
      this.#far.canvas,
      this.#layer.world,
      this.#labels.root,
      this.#overlay.root,
    );
    this.presenting = new Presenting({
      root,
      camera: this.#camera,
      doc: () => this.#engine.doc,
      boxOf: (n) => this.#layer.boxOf(n),
      nameOf: (n) => {
        const item = this.#engine.doc.itemOf(n);
        return item && opts.name?.(item);
      },
      wide: (texts) => {
        // Asked again with each change to the board: a text is another one when it changes.
        const fresh = texts.filter((n) => !this.#wide.has(n));
        const found = fresh.length > 0 ? wordWidths(root, fresh) : null;
        for (const n of fresh) this.#wide.set(n, found?.get(n.id) ?? n.w);
        return new Map(texts.map((n) => [n.id, this.#wide.get(n) ?? n.w]));
      },
      elementOf: (id) => this.#layer.mounted.get(id)?.el,
      wake: () => this.#wake(),
      changed: () => this.#stateChanged(),
    });
    root.append(this.#hand.root, this.presenting.mat, help, this.#live);
    host.append(root);
    this.#typing = new Typing(this.#makeTypingHost());
    this.#stage = this.#makeStage();
    this.#state = this.#readState();

    root.addEventListener("pointerdown", this.#onDown);
    root.addEventListener("pointermove", this.#onMove);
    root.addEventListener("pointerup", this.#onUp);
    root.addEventListener("pointerleave", () => {
      this.#overlay.hover(null);
      this.#lightUp(null);
    });
    root.addEventListener("pointercancel", this.#onLost);
    root.addEventListener("lostpointercapture", this.#onLost);
    root.addEventListener("dblclick", this.#onDouble);
    root.addEventListener("contextmenu", this.#onMenu);
    root.addEventListener("click", this.#onBareClick);
    root.addEventListener("wheel", this.#onWheel, { passive: false });
    root.addEventListener("gesturestart", this.#onPinch as EventListener);
    root.addEventListener("gesturechange", this.#onPinch as EventListener);
    root.addEventListener("gestureend", this.#onPinch as EventListener);
    root.addEventListener("keydown", this.#onKeyDown);
    root.addEventListener("keyup", this.#onKeyUp);
    root.addEventListener("focus", this.#onFocus);
    root.addEventListener("blur", this.#onFocus);
    window.addEventListener("blur", this.#onWindowBlur);
    window.addEventListener("click", this.#onAnyClick, true);

    this.#colored = onColors(this.#onColors);
    this.#off = opts.engine.subscribe(this.#onChange);
    this.#resize = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry?.contentRect ?? { width: 0, height: 0 };
      // Observers run after the frame's own work: waiting for the next would show the new size
      // once with the board drawn for the old one.
      if (!this.#camera.resize({ w, h })) return;
      this.presenting.resized();
      cancelAnimationFrame(this.#raf);
      this.#frame(performance.now());
    });
    this.#resize.observe(root);
    this.#zoomed = onScreenPixels(() => {
      this.#redraw("all");
      this.#redraw("rest");
    });
    const box = root.getBoundingClientRect();
    this.#camera.resize({ w: box.width, h: box.height });
    if (opts.viewport === "fit") this.#camera.fit(false);
    else if (opts.viewport) this.#camera.look(opts.viewport, false);
    delete root.dataset.moving;
    this.#render(performance.now());
  }

  destroy(): void {
    this.#typing.end(true, false);
    this.#closed = true;
    cancelAnimationFrame(this.#raf);
    this.#camera.destroy();
    clearTimeout(this.#nudged?.timer);
    this.#off();
    this.#resize.disconnect();
    this.#zoomed();
    this.#colored();
    this.#far.hide();
    this.#behind.clear();
    this.#layer.destroy();
    this.#listeners.clear();
    window.removeEventListener("blur", this.#onWindowBlur);
    window.removeEventListener("click", this.#onAnyClick, true);
    this.root.remove();
  }

  // --- for the controls around the board ---

  get engine(): BoardEngine {
    return this.#engine;
  }
  get state(): BoardViewState {
    return this.#state;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  get viewport(): Viewport {
    return { ...this.#camera.at };
  }
  setViewport(v: Viewport, animate = false): void {
    this.#camera.look(v, animate);
  }

  /** Everything is in view, and is kept so. */
  get fitted(): boolean {
    return this.#camera.fitted;
  }

  /** Where a thing is seen in the window now; null when it is not in view. */
  rectOf(id: NodeID): Box | null {
    const n = this.#engine.doc.get(id);
    if (!n) return null;
    const { at, size } = this.#camera;
    const b = boxToScreen(at, this.#seen(n));
    if (!intersects(b, { x: 0, y: 0, ...size })) return null;
    const r = this.root.getBoundingClientRect();
    return { ...b, x: b.x + r.left, y: b.y + r.top };
  }

  /** Leaves one thing's place empty while something else shows it (it flies to a larger view). */
  setHidden(id: NodeID | null): void {
    if (id === this.#hidden) return;
    const { mounted } = this.#layer;
    const was = this.#hidden && mounted.get(this.#hidden);
    if (was) was.el.style.visibility = "";
    this.#hidden = id;
    const now = id && mounted.get(id);
    if (now) now.el.style.visibility = "hidden";
  }

  /**
   * Things come from where they were seen outside the board (`places`, in the window) and find
   * their places with the app's springs. Whatever has no such place fades in where it is. Call it
   * in the same turn that made the view, before anything of it has been drawn.
   */
  comeFrom(places: ReadonlyMap<NodeID, Box>): void {
    if (prefersReducedMotion()) return;
    const r = this.root.getBoundingClientRect();
    const { at } = this.#camera;
    for (const [id, m] of this.#layer.mounted) {
      const n = this.#engine.doc.get(id);
      if (!n) continue;
      const box = this.#layer.boxOf(n);
      const from = places.get(id);
      if (!from) {
        arrive(m.el, box, 0, false);
        continue;
      }
      const p = toBoard(at, { x: from.x - r.left, y: from.y - r.top });
      const seen = { ...p, w: from.w / at.zoom, h: from.h / at.zoom };
      this.#layer.glides.start(id, m.el, seen, box);
    }
    this.#redraw("over");
  }

  /** Brings things into the part of the view that the controls leave clear. */
  reveal(ids: Iterable<NodeID>): void {
    const boxes = [...ids].flatMap((id) => {
      const n = this.#engine.doc.get(id);
      return n ? [n.item ? drawnBox(n) : this.#layer.boxOf(n)] : [];
    });
    const all = union(boxes);
    if (all) this.#camera.reveal(all);
  }
  /** Moves a thing out from under what opened over the board's foot, when it lies there. */
  uncover(id: NodeID, cover: { x: number; y: number; width: number; height: number }): void {
    const n = this.#engine.doc.get(id);
    if (!n) return;
    const host = this.root.getBoundingClientRect();
    const over = { x: cover.x - host.x, y: cover.y - host.y, w: cover.width, h: cover.height };
    const box = drawnBox(n);
    if (intersects(boxToScreen(this.#camera.at, box), inflate(over, 12))) {
      this.#camera.reveal(box, host.height - over.y);
    }
  }
  /** What has the keys while the board is worked on: the words being typed, else the board. */
  get keysAt(): HTMLElement {
    return this.#typing.el ?? this.root;
  }
  /** Puts words on the board as they come, in the free place nearest the middle of what is seen. */
  write(text: string): void {
    this.#finish();
    const was = this.#engine.selection;
    this.#typing.paste(this.#camera.middle, this.#style, text);
    if (this.#engine.selection !== was) this.reveal(this.#engine.selection);
  }
  /** The free place nearest to a point for something of this size. */
  #free(size: { w: number; h: number }, at: Point = this.#camera.middle): Box {
    const taken = takenOn(this.#compose(), (n) => this.#layer.boxOf(n));
    return freePlace(taken, size, at, BOARD_GAP_DEFAULT);
  }
  /** Where things that come without a place of their own go: together, near the middle. */
  #landing(things: readonly Carried[], at?: Point): Landing {
    const boxes = newBoxes(things);
    const all = union(boxes) ?? { x: 0, y: 0, w: 1, h: 1 };
    const place = this.#free(all, at);
    const [dx, dy] = [place.x - all.x, place.y - all.y];
    return { boxes: boxes.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })) };
  }
  /** The controls moved, or a panel opened. A board that was fitted is fitted again. */
  setInsets(insets: Insets): void {
    this.#camera.refit(insets);
  }
  /**
   * What `draw`, `small` or `name` says of an item changed while the board did not, as when its
   * file goes missing: marks and names are read again.
   */
  refresh(): void {
    this.#layer.inkAgain();
    this.#layer.nameAgain();
    this.#redraw("all");
    this.#redraw("rest");
  }
  setLabel(label: string): void {
    this.root.setAttribute("aria-label", label);
  }

  /** Shows everything, at most at 100%. */
  fit(animate = true): void {
    this.#camera.fit(animate);
  }
  /** Shows what is chosen, larger than life when it is small. */
  fitSelection(animate = true): void {
    const area = union(this.#chosen().map((n) => this.#layer.boxOf(n)));
    const { size, insets } = this.#camera;
    if (area) this.#camera.look(fitBox(inflate(area, 24), size, insets, 2), animate);
  }
  /**
   * Shows one thing where it stands: with all of the board while it is large enough to make out in
   * that, else close to, with what is around it.
   */
  showThing(id: NodeID, animate = true): void {
    const n = this.#engine.doc.get(id);
    const all = this.#bounds();
    if (!n || !all) return;
    const box = n.item ? drawnBox(n) : this.#layer.boxOf(n);
    const { size, insets } = this.#camera;
    const long = Math.max(box.w, box.h);
    if (long * fitBox(all, size, insets).zoom >= MADE_OUT) this.fit(animate);
    else this.#camera.look(fitBox(inflate(box, long * 0.75), size, insets), animate);
  }
  zoom(to: number, animate = true): void {
    const { at, size, insets } = this.#camera;
    this.#camera.look(zoomTo(at, center(clearArea(size, insets)), to), animate);
  }
  /** The next step in (1) or out (-1). */
  zoomStep(dir: 1 | -1): void {
    const z = this.#camera.soon.zoom;
    const next = dir === 1 ? ZOOMS.find((s) => s > z * 1.02) : ZOOMS.findLast((s) => s < z / 1.02);
    const to = clampZoom(next ?? (dir === 1 ? z : MIN_ZOOM));
    this.zoom(to);
    this.#say(`${Math.round(to * 100)}%`);
  }

  setTool(tool: Tool): void {
    if (tool === this.#tool) return;
    this.#finish();
    this.#tool = tool;
    this.root.dataset.tool = tool;
    // Its button was pressed: Return and Escape are the board's from here.
    this.root.focus({ preventScroll: true });
    this.#say(TOOL_WORDS[tool]);
    this.#stateChanged();
  }
  /** The color the color tool puts down; what is chosen and is a color takes it at once. */
  setColor(color: string): void {
    this.#color = color;
    const sets = new Map<NodeID, BoardNodePatch>();
    for (const n of this.#chosen()) if (n.color) sets.set(n.id, { color: { color } });
    this.#change("color", setOps(this.#engine.doc, sets), "Changed the color");
  }

  /**
   * What a picture on the board is for; null for nothing. It shows at once, and is one gesture with
   * what is said of the same picture next, until the engine's `flush`.
   */
  setTake(id: NodeID, take: BoardTake | null): void {
    const sets = new Map<NodeID, BoardNodePatch>([[id, { item: { take } }]]);
    this.#change("take", setOps(this.#engine.doc, sets), undefined, undefined, "held");
  }

  /** The style of the words being typed, those chosen, and the next ones. */
  style(patch: BoardTextPatch): void {
    const { color, text: _, ...rest } = patch;
    this.#style = { ...this.#style, ...rest } as WordsStyle;
    if (color === null) delete this.#style.color;
    else if (color !== undefined) this.#style.color = color;
    const { id } = this.#typing;
    // Words that are not on the board yet keep their style with them.
    if (!id || !this.#typing.restyle(patch)) {
      const ids = id ? [id] : this.#engine.selection;
      this.#change("style", styleOps(this.#engine.doc, ids, patch), "Changed the style");
    }
    this.#typing.restyled();
    this.#stateChanged();
  }

  remove(): void {
    const ops = removeOps(this.#engine.doc, this.#engine.selection);
    this.#change("remove", ops, `Removed ${count(ops.length)} from the board`, []);
  }
  duplicate(): void {
    const { doc, selection } = this.#engine;
    const copy = copyOps(doc, selection, () => this.#engine.newID(), COPY_OFFSET, COPY_OFFSET);
    if (!this.#change("duplicate", copy.ops, `Copied ${count(copy.ids.length)}`, copy.ids)) return;
    this.#focused = copy.ids[0] ?? this.#focused;
  }
  order(step: OrderStep): void {
    const words = {
      forward: "Forward",
      backward: "Backward",
      front: "In front",
      back: "At the back",
    };
    this.#change("order", orderOps(this.#engine.doc, this.#engine.selection, step), words[step]);
  }
  align(edge: AlignEdge): void {
    this.#glideNext = true;
    this.#change("align", alignOps(this.#engine.doc, this.#engine.selection, edge), "Aligned");
  }
  distribute(axis: "x" | "y"): void {
    this.#glideNext = true;
    this.#change(
      "align",
      distributeOps(this.#engine.doc, this.#engine.selection, axis),
      "Spaced evenly",
    );
  }
  /** A frame around what is chosen, its title ready to type. */
  frameSelection(): void {
    const id = this.#engine.newID();
    const ops = frameOps(this.#engine.doc, this.#engine.selection, id);
    if (this.#change("frame", ops, "Added a frame", [id])) this.edit(id);
  }

  /**
   * Colors as swatches in a row: under a thing (a picture's own colors) where there is room, else in
   * the free place nearest to that; without one, near the middle.
   */
  addColors(colors: readonly string[], near?: NodeID): void {
    const by = near && this.#engine.doc.get(near);
    const under = by && (by.item ? drawnBox(by) : this.#layer.boxOf(by));
    const row = swatchBoxes(colors.length, under || { x: 0, y: 0 });
    const all = union(row);
    if (!all) return;
    const place = this.#free(all, under ? center(all) : undefined);
    const ids = colors.map(() => this.#engine.newID());
    const ops = colors.map((color, i): BoardOp => {
      const b = row[i] as Box;
      const box = { ...b, x: b.x + place.x - all.x, y: b.y + place.y - all.y };
      const node = { id: ids[i] as NodeID, ...box, color: { color } };
      return { op: "add", node: inFrame(this.#engine.doc, node) };
    });
    const say = colors.length === 1 ? "Added a color" : `Added ${colors.length} colors`;
    if (!this.#change("color", ops, say, ids)) return;
    this.#focused = ids[0] ?? this.#focused;
    this.reveal(ids);
  }
  /** Puts one color down near the middle, and the color tool with it. */
  putColor(color: string): void {
    this.#color = color;
    this.setTool("select");
    this.addColors([color]);
  }

  /** Puts saved items on the board, where `carry` was dropped or in a free place, and chooses them. */
  place(items: readonly BoardItem[], landing?: Landing | null): NodeID[] {
    const at = union(landing?.boxes ?? []);
    const { boxes } =
      landing?.boxes.length === items.length
        ? landing
        : this.#landing(items, at ? center(at) : undefined);
    return this.#add(
      items.map((item, i) => ({ id: this.#engine.newID(), box: boxes[i] as Box, item })),
    );
  }

  /**
   * Keeps a place for each of some things that are being saved, where `carry` was dropped or else
   * in the free place nearest the middle, which is brought into view. Only this view shows them,
   * and nothing can be done with them until they are filled.
   */
  keep(things: readonly Carried[], landing: Landing | null = null): Kept {
    const { boxes } = landing ?? this.#landing(things);
    const places = new Places(things, () => this.#engine.newID(), boxes);
    this.#kept.add(places);
    const all = landing ? null : union(boxes);
    if (all) this.#camera.reveal(all);
    this.#redraw("all");
    const leave = (): boolean => {
      if (!this.#kept.delete(places)) return false;
      if (!this.#closed) this.#redraw("all");
      return true;
    };
    return {
      fill: (items) => (leave() && !this.#closed ? this.#add(places.filled(items)) : []),
      leave,
    };
  }

  #add(things: readonly { id: NodeID; box: Box; item: BoardItem }[]): NodeID[] {
    if (things.length === 0) return [];
    this.#engine.introduce(things.map((t) => t.item));
    const ids = things.map((t) => t.id);
    const ops = things.map(({ id, box, item }): BoardOp => {
      const node = { id, ...box, item: { itemId: item.id } };
      return { op: "add", node: inFrame(this.#engine.doc, node) };
    });
    this.#change(
      "add",
      ops,
      `Added ${things.length === 1 ? "1 item" : `${things.length} items`}`,
      ids,
    );
    return ids;
  }

  /**
   * Things held over the board by a drag that began elsewhere. Call it for every move, with the
   * same list; `grip` is where in them the hand is, from 0 to 1. Nothing is on the board yet.
   */
  carry(
    things: readonly Carried[],
    at: { clientX: number; clientY: number; metaKey?: boolean },
    grip: Point = { x: 0.5, y: 0.5 },
  ): void {
    if (this.#closed) return;
    const g = this.#gesture;
    if (!(g instanceof CarryGesture) || g.things !== things) {
      this.#cancel();
      this.#gesture = new CarryGesture(
        this.#stage,
        things,
        (b) => this.#targets(new Set(), b),
        grip,
      );
      this.#pointer = null;
      // It came over an edge: the board waits until the hand has been inside before it scrolls.
      this.#camera.edgeArmed = false;
      this.#stateChanged();
    }
    this.#take({ at: this.#local(at), shift: false, alt: false, free: at.metaKey ?? false });
  }
  /**
   * Lets go of what is carried. Saved items are on the board now; for anything else the landing
   * says where `place` should put it once it is saved.
   */
  dropCarried(): Landing | null {
    const g = this.#gesture;
    if (!(g instanceof CarryGesture)) return null;
    this.#runGesture();
    const { landing } = g;
    this.#gesture = null;
    this.#stopShowing();
    g.commit();
    this.root.focus({ preventScroll: true });
    return landing;
  }
  cancelCarry(): void {
    if (this.#gesture instanceof CarryGesture) this.#cancel();
  }

  /** Types into a text or a frame's title. */
  edit(id: NodeID): void {
    this.#finish();
    const n = this.#engine.doc.get(id);
    if (!n?.text && !n?.frame) return;
    this.#engine.select([id]);
    this.#focused = id;
    if (n.text) this.#camera.reveal(n);
    this.#typing.edit(n);
  }
  /** Ends typing or cropping, keeping what was done. */
  finish(): void {
    this.#finish();
  }

  /** Crop mode: the picture moves under its box, the edges and corners cut it. */
  startCrop(id: NodeID | undefined = [...this.#engine.selection][0]): void {
    this.#finish();
    const n = id && this.#engine.doc.get(id);
    const picture = n && pictureUnder(this.#engine.doc, n, this.#stage.whole);
    if (!n || !picture) return;
    this.#engine.select([n.id]);
    this.#focused = n.id;
    this.root.focus({ preventScroll: true });
    this.#cropping = new Cropping(n.id, picture);
    this.#say(
      "Cropping. Arrow keys move the picture, with Option they move its edges. Return is done",
    );
    this.#redraw("all");
    this.#stateChanged();
  }
  /** The part of its picture that a thing shows; absent when that is all of it, or it has none. */
  seenPart(id: NodeID): BoardCrop | undefined {
    const { doc } = this.#engine;
    const n = doc.get(id);
    const picture = n && pictureUnder(doc, n, this.#stage.whole);
    return n && picture ? seenPart(n, picture) : undefined;
  }

  /**
   * Lifts things out of a picture: the one there is, after a light has run round it, or those a
   * person chooses. `subjects` is what the core found in the part of it that shows.
   */
  startLift(id: NodeID, subjects: readonly PictureSubject[]): void {
    this.#finish();
    const { doc } = this.#engine;
    const n = doc.get(id);
    const picture = n && pictureUnder(doc, n, this.#stage.whole);
    if (!n || !picture || subjects.length === 0) return;
    this.#engine.select([id]);
    this.#focused = id;
    const item = doc.itemOf(n) as BoardItem;
    const ratio = item.width / item.height;
    const box = filledPart(boxOf(n), n.item?.crop, ratio, this.#isWhole(item));
    const light = new Light(box, picture, subjects, CARD_RADIUS);
    light.zoom(this.#camera.at.zoom);
    light.root.style.zIndex = String(doc.nodes.size + 1);
    this.#layer.world.append(light.root);
    this.#lifting = { id, n, picture, subjects, light, chosen: new Set(), at: null, going: false };
    if (subjects.length === 1) {
      void this.#lift([0]);
      return;
    }
    this.root.focus({ preventScroll: true });
    light.choose(new Set());
    this.#say(
      `${subjects.length} things in this picture. Arrow keys go from one to the next, ` +
        "Space takes more than one, Return lifts",
    );
    this.#stateChanged();
  }
  /** Lifts those chosen, or everything there is to choose from. */
  liftChosen(): void {
    const l = this.#lifting;
    if (!l || l.going) return;
    void this.#lift(l.chosen.size > 0 ? [...l.chosen] : [...l.subjects.keys()]);
  }
  /** Puts a picture back around what was lifted out of it. */
  putBack(id: NodeID): void {
    this.#finish();
    const { doc } = this.#engine;
    const n = doc.get(id);
    const picture = n && pictureUnder(doc, n, this.#stage.whole);
    if (!n?.item?.lift || !picture) return;
    const back = new Map([[id, putBack(n, picture)]]);
    this.#change("lift", boxOps(doc, back), "The picture is whole again");
  }

  async #lift(which: readonly number[]): Promise<void> {
    const l = this.#lifting;
    if (!l) return;
    l.going = true;
    this.root.removeAttribute("data-lights");
    this.root.dataset.lifts = "";
    this.#stateChanged();
    const set = lifted(
      l.n,
      l.picture,
      which.map((i) => l.subjects[i] as PictureSubject),
    );
    const item = this.#engine.doc.itemOf(l.n);
    const src = (pixels: number) =>
      item && set.item?.lift ? this.#opts.lifted?.(item, set.item.lift, pixels) : null;
    const pixels = this.#layer.mounted.get(l.id)?.pixels ?? 512;
    const still = prefersReducedMotion();
    if (still) l.light.leave();
    const [there] = await Promise.all([
      Promise.all([...new Set([src(pixels), src(SMALL_PIXELS)])].map(arrives)),
      still ? null : l.light.run(which, this.#camera.at.zoom),
    ]);
    // What says that it is chosen is back once it stands.
    setTimeout(() => delete this.root.dataset.lifts, still ? 0 : STANDS_MS);
    if (this.#lifting !== l) return;
    this.#lifting = null;
    // Someone else may have changed the picture meanwhile: then what was found is no longer there.
    const isSame = this.#engine.doc.get(l.id) === l.n;
    if (isSame && there.every(Boolean)) {
      this.#change("lift", boxOps(this.#engine.doc, new Map([[l.id, set]])), "Lifted");
      if (!still) l.light.rise(boxOf(this.#engine.doc.get(l.id) ?? l.n));
    } else {
      l.light.leave();
      if (isSame) this.#opts.notLifted?.();
    }
    this.#stateChanged();
  }

  /** What was being chosen from stays as it is. */
  #stopLifting(): void {
    const l = this.#lifting;
    if (!l) return;
    this.#lifting = null;
    this.root.removeAttribute("data-lights");
    l.light.leave();
    this.#stateChanged();
  }

  /** Lights up what the pointer or a key is at, beside what is chosen. */
  #lightUp(at: number | null): void {
    const l = this.#lifting;
    if (!l || l.going || l.at === at) return;
    l.at = at;
    l.light.choose(at === null ? l.chosen : new Set([...l.chosen, at]));
    this.root.toggleAttribute("data-lights", at !== null);
  }

  /** The board changed: pictures that lost their ground let it fall, and others get it back. */
  #playLifts(from: BoardDoc): void {
    const { doc } = this.#engine;
    const changed = [...doc.nodes.values()].flatMap((n) => {
      const was = n.item?.itemId ? from.get(n.id) : undefined;
      return was?.item && !was.item.lift !== !n.item?.lift ? [{ n, was }] : [];
    });
    if (changed.length === 0 || this.#isFar) return;
    this.#dirty.all = true;
    this.#render(performance.now());
    for (const { n, was } of changed) {
      const m = this.#layer.mounted.get(n.id);
      const item = doc.itemOf(n);
      if (!m || !item) continue;
      const { x, y, w, h } = was;
      const place = {
        ...{ id: n.id, itemId: item.id, item, crop: was.item?.crop, lift: was.item?.lift },
        ...{ w, h, pixels: m.pixels },
      };
      const standing = {
        ...{ el: m.el, now: boxOf(n), z: m.z, draw: this.#opts.draw, place },
        ...{ was: { x, y, w, h }, still: prefersReducedMotion() },
      };
      const lift = n.item?.lift;
      if (lift) fallAway(standing, this.#opts.lifted?.(item, lift, m.pixels) ?? null);
      else comeBack(standing);
    }
  }

  /** Shows the whole picture again, at the size it has. */
  uncrop(): void {
    const id = this.#cropping?.id ?? [...this.#engine.selection][0];
    const n = id && this.#engine.doc.get(id);
    const whole =
      this.#cropping?.picture ?? (n && pictureUnder(this.#engine.doc, n, this.#stage.whole));
    if (!n || !whole) return;
    this.#cropping = null;
    const sets = new Map([[n.id, { ...whole, item: { crop: null, lift: null } }]]);
    this.#glideNext = true;
    this.#change("crop", setOps(this.#engine.doc, sets), "The whole picture shows");
    this.#redraw("all");
    this.#stateChanged();
  }

  /**
   * Shows the board to someone: from what is chosen, or from its first stop (present.ts). What is
   * being typed or cropped is kept, and what is chosen still is afterwards. False with nothing to
   * show.
   */
  present(): boolean {
    this.#cancel();
    this.#finish();
    this.setTool("select");
    return this.presenting.start(this.#engine.selection);
  }

  /** How many things are in the page now. */
  get mounted(): number {
    return this.#layer.mounted.size;
  }

  // --- what is drawn ---

  #onColors = (): void => {
    this.#far.refresh();
    this.#layer.inkAgain();
    this.#redraw("over");
  };

  /** Chooses between elements and the far drawing by how many things are in view. */
  #chooseFar(now: number): void {
    const { at, size, passes } = this.#camera;
    const still = this.root.dataset.moving === undefined;
    const inView = (v: Viewport): number => {
      const view = visible(v, size);
      let count = 0;
      for (const n of this.#engine.doc.nodes.values()) if (intersects(n, view)) count += 1;
      return count;
    };
    if (this.#isFar) {
      if (!still || inView(at) >= NEAR) return;
    } else if (inView(at) <= FAR) {
      // On a flight that will see many it is from far as it sets off, not in the middle of it.
      if (still || !passes.some((v) => inView(v) > FAR)) return;
    }
    this.#isFar = !this.#isFar;
    // Its pictures stay under the elements until those have theirs.
    if (!this.#isFar) this.#underUntil = now + 1500;
    this.#dirty.all = true;
  }

  #drawFar(scene: NodeScene, now: number): void {
    const under = !this.#isFar && now < this.#underUntil;
    if (under && !this.#dirty.waiting && !this.#layer.loading)
      this.#underUntil = Math.min(this.#underUntil, now + 300);
    this.root.toggleAttribute("data-far", this.#isFar);
    this.root.toggleAttribute("data-under", under);
    if (!this.#isFar && !under) {
      this.#underUntil = 0;
      this.#far.hide();
      return;
    }
    const { doc, viewport, size, selection } = scene;
    const rings = this.#isFar && selection.size > MOST_RINGS ? selection : null;
    const still = !this.#gesture && !this.#camera.moving;
    this.#far.draw({
      doc,
      viewport,
      size,
      seen: this.#seen,
      strokes: this.#layer.strokesOf,
      still,
      without: this.presenting.unseen,
      rings,
    });
    if (under) this.#wake();
  }

  #makeStage(): Stage {
    const view = this;
    return {
      get engine() {
        return view.#engine;
      },
      get doc() {
        return view.#compose();
      },
      get viewport() {
        return view.#camera.at;
      },
      get size() {
        return view.#camera.size;
      },
      get insets() {
        return view.#camera.insets;
      },
      newID: () => view.#engine.newID(),
      boxOf: (n) => view.#layer.boxOf(n),
      seen: (n) => view.#seen(n),
      whole: (item) => view.#isWhole(item),
      snapper: (except, around) => new Snapper(view.#targets(except, around)),
      show: (what) => view.#show(what),
      change: (kind, ops, say, select) => view.#change(kind, ops, say, select),
      say: (text) => view.#say(text),
    };
  }

  #makeTypingHost(): TypingHost {
    const view = this;
    return {
      engine: this.#engine,
      layer: this.#layer,
      labels: this.#labels,
      get zoom() {
        return view.#camera.at.zoom;
      },
      render: () => {
        this.#dirty.all = true;
        this.#dirty.over = true;
        this.#render(performance.now());
      },
      change: (kind, ops, say, select) => this.#change(kind, ops, say, select),
      free: (size, at) => this.#free(size, at),
      tooLong: (length, room) => this.#opts.tooLong?.(length, room),
      grown: (n) => {
        const b = this.#layer.boxOf(n);
        const room = clearArea(this.#camera.size, this.#camera.insets);
        const { zoom } = this.#camera.at;
        if (b.w * zoom < room.w - 32 && b.h * zoom < room.h - 32) this.#camera.reveal(b);
      },
      bold: () => this.#bold(),
      ended: (id, refocus) => {
        this.#focused = [...this.#engine.selection][0] ?? id;
        if (refocus) this.root.focus({ preventScroll: true });
        this.#redraw("all");
        this.#stateChanged();
      },
    };
  }

  /** Everything laid over the engine's board now. */
  #laying(): BoardOp[] {
    const out = this.#typing.laying(this.#engine.doc);
    if (this.#cropping) out.push(this.#cropping.laying());
    for (const places of this.#kept) out.push(...places.shown());
    return this.#showing.ops ? [...out, ...this.#showing.ops] : out;
  }

  /** The board as it is drawn. Notes what differs from what was drawn before. */
  #compose(): BoardDoc {
    const ops = this.#laying();
    const same = this.#base === this.#engine.doc;
    if (same && ops.length === 0 && this.#laid.length === 0) return this.#shown;
    const before = this.#shown;
    const next = applied(this.#engine.doc, ops);
    if (!same || next.paint !== before.paint) this.#dirty.all = true;
    else {
      for (const op of [...this.#laid, ...ops]) {
        const id = op.op === "add" ? op.node.id : op.id;
        if (id) this.#touched.add(id);
      }
    }
    this.#base = this.#engine.doc;
    this.#laid = ops;
    this.#shown = next;
    return next;
  }

  #show(what: Showing): void {
    const before = this.#showing;
    this.#showing = what;
    const lifts = new Set([before.lift?.from, what.lift?.from]);
    if (before.lift?.from !== what.lift?.from) {
      // In the hand from here on, wherever it was going.
      for (const id of what.lift?.from.keys() ?? []) this.#layer.glides.drop(id);
    }
    if (!this.#isFar || lifts.size > 1) {
      for (const from of lifts) for (const id of from?.keys() ?? []) this.#touched.add(id);
    } else {
      // Seen from far, only words and what is pinned are elements that move.
      for (const id of this.#layer.mounted.keys())
        if (what.lift?.from.has(id)) this.#touched.add(id);
    }
    if (before.raise !== what.raise) this.#dirty.all = true;
    this.#redraw("over");
  }
  #stopShowing(): void {
    this.#show({});
    delete this.root.dataset.moves;
    this.#stateChanged();
  }

  /** What a gesture near `around` can line things up with. */
  #targets(except: ReadonlySet<NodeID>, around: Box): SnapTarget[] {
    const view = inflate(visible(this.#camera.at, this.#camera.size), 40 / this.#camera.at.zoom);
    const c = center(around);
    const near: { t: SnapTarget; d: number }[] = [];
    for (const n of this.#engine.doc.nodes.values()) {
      if (n.arrow || except.has(n.id)) continue;
      const b = this.#layer.boxOf(n);
      // Too small to see, or out of sight: nothing a hand could mean to line up with.
      if (Math.max(b.w, b.h) * this.#camera.at.zoom < 8 || !intersects(b, view)) continue;
      const m = center(b);
      near.push({ t: { ...b, frame: n.frame !== undefined }, d: Math.hypot(m.x - c.x, m.y - c.y) });
    }
    if (near.length > MOST_TARGETS) near.sort((p, q) => p.d - q.d).length = MOST_TARGETS;
    return near.map(({ t }) => t);
  }

  #redraw(what: "view" | "all" | "over" | "rest"): void {
    this.#dirty[what] = true;
    this.#dirty.over = true;
    this.#wake();
  }
  #wake(): void {
    if (!this.#raf && !this.#closed) this.#raf = requestAnimationFrame(this.#frame);
  }

  #frame = (now: number): void => {
    this.#raf = 0;
    const t0 = this.#opts.onFrame ? performance.now() : 0;
    const dt = Math.min(50, now - this.#lastFrame);
    this.#lastFrame = now;
    this.#fitAgain(now);
    this.#camera.travel(now);
    this.presenting.frame(now);
    // A drag held near the edge scrolls the board under what it holds.
    const g = this.#gesture;
    const held = g && (g.moves || g instanceof MarqueeGesture) ? this.#input?.at : null;
    if (this.#camera.pull(held ?? null, now, dt)) this.#moved = true;
    if (this.#gesture && (this.#moved || this.#gesture.settling)) this.#runGesture();
    this.#render(now);
    this.presenting.drawn();
    if (this.#gesture?.settling) this.#wake();
    this.#opts.onFrame?.(performance.now() - t0);
  };

  /**
   * A board that showed everything shows everything again once what came from elsewhere has found
   * its place. It waits while a person is in the middle of something, and is given up when they
   * have moved the view.
   */
  #fitAgain(now: number): void {
    const from = this.#fitFrom;
    if (!from) return;
    const { at, fitted } = this.#camera;
    if (this.presenting.on || (!fitted && !sameView(at, from))) {
      this.#fitFrom = null;
      return;
    }
    if (this.#press || this.#gesture || this.#pinch || this.#typing.id || this.#cropping) return;
    if (!prefersReducedMotion() && (this.#hand.busy(now) || this.#layer.glides.active)) {
      this.#wake();
      return;
    }
    this.#fitFrom = null;
    // A view the person chose is good for as long as everything is in it.
    if (fitted || !this.#camera.sees(this.#bounds())) this.#camera.fit(true);
  }

  #scene(): NodeScene {
    const doc = this.#compose();
    const { selection } = this.#engine;
    const pinned = new Set<NodeID>();
    for (const id of [this.#focused, this.#typing.id, this.#cropping?.id]) if (id) pinned.add(id);
    const { ahead } = this.presenting;
    for (const id of ahead?.ids ?? []) pinned.add(id);
    const lift = this.#showing.lift ?? null;
    let held: Has = lift?.from ?? NONE;
    if (this.#gesture instanceof CarryGesture) {
      const carried = new Set<NodeID>();
      held = carried;
      for (const op of this.#showing.ops ?? []) {
        if (op.op === "add" && op.node.id) carried.add(op.node.id);
      }
    }
    const kept = this.#kept.size === 0 ? NONE : new Set([...this.#kept].flatMap((p) => p.ids));
    const behind = this.#showing.behind ?? this.#cropping;
    // What is dropped lands on top, and a picture being cropped stands before its own whole.
    const mine = behind ? new Set([behind.id]) : this.#showing.raise ? held : NONE;
    const theirs = this.#carried;
    const raised: Has = theirs.size
      ? { has: (id: NodeID) => mine.has(id) || theirs.has(id) }
      : mine;
    if (behind) pinned.add(behind.id);
    return {
      under: this.#underUntil > 0,
      moving: this.#camera.moving,
      flying: this.#camera.passes.length > 0,
      zoomOf: ahead?.zoomOf,
      far: this.#isFar ? (n) => this.#far.has(n, doc) : null,
      doc,
      viewport: this.#camera.at,
      size: this.#camera.size,
      selection,
      lift,
      pinned,
      reading: this.#places,
      raised,
      held,
      kept,
    };
  }

  #render(now: number): void {
    const d = this.#dirty;
    this.#read();
    const carried = prefersReducedMotion() ? NONE_CARRIED : this.#hand.carries(now);
    for (const id of carried) if (!this.#carried.has(id)) this.#touched.add(id);
    for (const id of this.#carried) if (!carried.has(id)) this.#touched.add(id);
    this.#carried = carried;
    if (d.view || d.all || d.rest) this.#chooseFar(now);
    const scene = this.#scene();
    if (d.view) this.#placeWorld();
    this.#lifting?.light.zoom(this.#camera.at.zoom);
    if (d.view || d.all || d.waiting || d.rest) {
      d.waiting = this.#layer.cull(scene, d.all, d.rest);
    }
    if (!d.all) {
      let missing = false;
      for (const id of this.#touched) {
        const m = this.#layer.mounted.get(id);
        const n = scene.doc.get(id);
        if (m && n) this.#layer.update(n, m, scene);
        else if (m || (n && !this.#isFar)) missing = true;
      }
      if (missing) d.waiting = this.#layer.cull(scene, false, false) || d.waiting;
    }
    this.#touched.clear();
    const { lift, ops } = this.#showing;
    const inHand = Boolean(lift || ops?.length || this.#cropping || this.#kept.size);
    this.#layer.ink(this.#engine.doc, inHand);
    this.#behind.show(this.#showing.behind ?? this.#cropping, scene.doc, scene.viewport.zoom);
    this.#drawFar(scene, now);
    const gliding = this.#layer.glides.active;
    if (d.over || d.view || d.all || gliding || this.#hand.active)
      this.#drawOver(scene, now, inHand);
    d.view = false;
    d.all = false;
    d.over = false;
    d.rest = false;
    const { root } = this;
    const m = this.#focused && this.#layer.mounted.get(this.#focused);
    if (m) root.setAttribute("aria-activedescendant", m.el.id);
    else root.removeAttribute("aria-activedescendant");
    // High over many things the far drawing is enough, and the layer of elements, which WebKit draws
    // again on so long a way, stays out of it: frames of 140 ms became 40 at the longest.
    root.toggleAttribute("data-high", this.#isFar && this.#camera.high);
    root.toggleAttribute("data-empty", scene.doc.nodes.size === 0);
    const mounting = d.waiting || this.#far.loading;
    root.toggleAttribute("data-mounting", mounting);
    this.#layer.busy = mounting || this.#camera.moving || this.#gesture !== null;
    root.dataset.mounted = String(this.#layer.mounted.size);
    root.dataset.selected = String(this.#engine.selection.size);
    if (d.waiting || gliding || this.#hand.active) this.#wake();
  }

  /** The order things are read in, worked out again only when places have changed. */
  #read(): void {
    const { doc } = this.#engine;
    if (this.#readOf === doc) return;
    this.#readOf = doc;
    this.#reading = readingOrder(doc);
    this.#places = new Map(this.#reading.map((id, i) => [id, i + 1]));
  }

  #placeWorld(): void {
    const v = this.#camera.at;
    this.#layer.world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    let cell = DOTS * v.zoom;
    while (cell < DOTS_LEAST) cell *= 2;
    const mod = (a: number) => ((a % cell) + cell) % cell;
    const s = this.#dots.style;
    s.backgroundSize = `${cell}px ${cell}px`;
    s.width = `${this.#camera.size.w + cell * 2}px`;
    s.height = `${this.#camera.size.h + cell * 2}px`;
    s.transform = `translate(${mod(v.x) - cell}px, ${mod(v.y) - cell}px)`;
    this.#stateChanged();
  }

  /** Where a thing is seen now: carried, on its way, or simply where it is. */
  #seen = (n: BoardNode): Box => {
    const b = this.#layer.boxOf(n);
    const { lift } = this.#showing;
    const from = lift?.from.get(n.id);
    if (lift && from) return { ...b, x: from.x + lift.dx, y: from.y + lift.dy };
    return this.#layer.glides.active ? this.#layer.glides.seen(n.id, b) : b;
  };

  /**
   * The outline of what an agent has in hand is the thing's own, so it cannot trail behind it: a
   * glide runs ahead of what a script draws. From far there are no elements, and it is drawn.
   */
  #outline(id: NodeID | null): NodeID | null {
    const el = id ? this.#layer.mounted.get(id)?.el : undefined;
    if (this.#outlined !== el) {
      this.#outlined?.removeAttribute("data-in-hand");
      this.#outlined = el;
      if (el) el.dataset.inHand = "";
    }
    el?.style.setProperty("--sq-board-zoom", String(this.#camera.at.zoom));
    return el ? null : id;
  }

  #drawOver(scene: NodeScene, now: number, inHand: boolean): void {
    const showing = this.#showing;
    const still = prefersReducedMotion();
    const seenByID = (id: NodeID) => {
      const n = scene.doc.get(id);
      return n ? this.#seen(n) : null;
    };
    this.#hand.draw(now, this.#camera.at, seenByID, still);
    const g = this.#gesture;
    const shaping =
      g instanceof ResizeGesture || g instanceof CropGesture || g instanceof DrawBoxGesture;
    const focusShown = this.#byKeys && document.activeElement === this.root;
    const over = {
      doc: scene.doc,
      viewport: this.#camera.at,
      size: this.#camera.size,
      selection:
        g instanceof MoveGesture && showing.ops
          ? new Set(showing.lift?.from.keys())
          : g instanceof DrawBoxGesture
            ? new Set([g.id])
            : this.#engine.selection,
      seen: this.#seen,
      focused: focusShown && this.#tool === "select" ? this.#focused : null,
      editing: this.#typing.id,
      cropping: this.#cropping?.id ?? null,
      gesture:
        !g || g instanceof ArrowGesture ? "none" : shaping ? "shape" : g.moves ? "move" : "other",
      guides: showing.guides ?? null,
      marquee: showing.marquee ?? null,
      into: showing.into ?? null,
      held: this.#outline(this.#hand.held),
      keys: focusShown,
      ringless: this.#isFar && this.#engine.selection.size > MOST_RINGS,
    } as const;
    this.#overlay.draw(over);
    const marks: [NodeID, HTMLElement][] = [];
    for (const [id, m] of this.#layer.mounted) if (m.face?.mark) marks.push([id, m.face.mark]);
    this.#labels.draw(over, marks);
    // What a hand moves keeps its ink until it lets go, as words do.
    if (!inHand) this.#labels.ink(over, this.#layer);
  }

  #stateChanged(): void {
    const next = this.#readState();
    const now = this.#state;
    // The same objects while they say the same, for controls that draw only what changed.
    if (sameStyle(next.words, now.words)) next.words = now.words;
    if (next.mixed.join() === now.mixed.join()) next.mixed = now.mixed;
    const keys = Object.keys(next) as (keyof BoardViewState)[];
    if (keys.every((k) => next[k] === now[k])) return;
    this.#state = next;
    for (const fn of [...this.#listeners]) fn();
  }
  #liftingState(): BoardViewState["lifting"] {
    const l = this.#lifting;
    // One thing is lifted as it is asked for: there is nothing to say about it.
    if (!l || l.going || l.subjects.length === 1) return null;
    const next = { id: l.id, things: l.subjects.length, chosen: l.chosen.size };
    const now = this.#state?.lifting;
    return now?.id === next.id && now.chosen === next.chosen ? now : next;
  }
  #readState(): BoardViewState {
    const { doc } = this.#engine;
    const typed = this.#typing.node?.text;
    const chosen = typed ? [] : this.#chosen();
    const texts = typed ? [typed] : chosen.flatMap((n) => n.text ?? []);
    const { text: _, ...style } = texts[0] ?? { ...this.#style, text: "" };
    return {
      zoom: this.#camera.at.zoom,
      tool: this.#tool,
      editing: this.#typing.id,
      cropping: this.#cropping?.id ?? null,
      cropped: this.#cropping?.cuts(doc) ?? false,
      lifting: this.#liftingState(),
      busy: this.#gesture !== null,
      words: style,
      mixed: STYLE_KEYS.filter((k) => texts.some((t) => t[k] !== style[k])),
      color: (chosen.length === 1 && chosen[0]?.color?.color) || this.#color,
      presenting: this.presenting.state,
    };
  }
  /** Bold, or no longer: all of it, unless all of it is. */
  #bold(): void {
    const { words, mixed } = this.#state;
    this.style({ bold: mixed.includes("bold") || !words.bold });
  }

  // --- the board changed ---

  #onChange = (e: EngineChange): void => {
    const { doc } = this.#engine;
    if (e.selection) this.#dirty.all = true;
    if (e.from !== doc) {
      // While the reading order is still the one from before.
      if (this.#focused && !doc.nodes.has(this.#focused))
        this.#focused = this.#neighbor(this.#focused);
      const camera = this.#camera;
      if (e.origin === "elsewhere" && (camera.fitted || camera.sees(this.#bounds(e.from))))
        this.#fitFrom = camera.soon;
      // Where things are seen at this moment, before anything is written.
      if (e.origin === "elsewhere" || this.#glideNext) this.#animate(e);
      this.#playLifts(e.from);
      if (this.#lifting && doc.get(this.#lifting.id) !== this.#lifting.n) this.#stopLifting();
      const crop = this.#cropping;
      if (crop && !doc.nodes.has(crop.id)) {
        this.#cropping = null;
        this.#stopShowing();
      }
      this.#typing.boardChanged(doc);
      this.presenting.boardChanged();
    }
    this.#glideNext = false;
    this.#stateChanged();
    this.#redraw("all");
  };

  /** Lets what someone else changed (or a tidy command moved) find its place, or plays it. */
  #animate(e: EngineChange): void {
    const { doc } = this.#engine;
    const reduced = prefersReducedMotion();
    const { glides, mounted } = this.#layer;
    const view = visible(this.#camera.at, this.#camera.size);
    const moved: { n: BoardNode; from: Box }[] = [];
    const added: BoardNode[] = [];
    for (const n of doc.nodes.values()) {
      const was = e.from.get(n.id);
      if (was === n) continue;
      if (!was) {
        if (intersects(n, view)) added.push(n);
        continue;
      }
      // Its box closes around what stays where it is, or opens again: nothing moves (`#playLifts`).
      if (!was.item?.lift !== !n.item?.lift) continue;
      const from = this.#seen(was);
      // What a hand holds stays in it.
      const mine = this.#showing.lift?.from.has(n.id) || this.#typing.id === n.id;
      if (mine || (!intersects(from, view) && !intersects(n, view))) continue;
      const to = this.#layer.boxOf(n);
      const far = Math.max(
        Math.abs(from.x - to.x),
        Math.abs(from.y - to.y),
        Math.abs(from.w - to.w),
      );
      if (!sameBox(from, to) && far * this.#camera.at.zoom > 0.5) moved.push({ n, from });
      else if (e.by !== undefined) moved.push({ n, from: to });
    }
    let gone = 0;
    for (const [id, m] of mounted) {
      if (doc.nodes.has(id) || !e.from.nodes.has(id) || this.#typing.id === id) continue;
      gone += 1;
      if (gone <= 60) leave(m.el);
    }
    const turns = new Map<NodeID, number>();
    if (e.by !== undefined) {
      this.#read();
      const place = (id: NodeID) => this.#places.get(id) ?? 0;
      const ids = [...moved.map((m) => m.n.id), ...added.map((n) => n.id)].sort(
        (a, b) => place(a) - place(b),
      );
      const delays = this.#hand.take(e.by, ids, performance.now());
      for (const [i, id] of ids.entries()) turns.set(id, reduced ? 0 : (delays[i] as number));
      const n = ids.length + gone;
      if (n > 0) this.#say(`${e.by} changed ${count(n)}`);
    }
    // Written now, so that each animation starts from an element that already is in its new place.
    this.#dirty.all = true;
    this.#render(performance.now());
    if (!reduced) {
      for (const { n, from } of moved) {
        const el = mounted.get(n.id)?.el;
        if (el || this.#isFar) glides.start(n.id, el, from, this.#layer.boxOf(n), turns.get(n.id));
      }
    }
    for (const n of added) {
      const m = mounted.get(n.id);
      if (m) arrive(m.el, n, turns.get(n.id) ?? 0, reduced);
    }
  }

  /** The thing after `id` in reading order that is still there, else the one before. */
  #neighbor(id: NodeID): NodeID | null {
    const { doc } = this.#engine;
    const at = this.#reading.indexOf(id);
    if (at === -1) return null;
    const there = (i: NodeID) => doc.nodes.has(i);
    return (
      this.#reading.slice(at + 1).find(there) ?? this.#reading.slice(0, at).findLast(there) ?? null
    );
  }

  /** One gesture's change. False when it changes nothing. */
  #change(
    kind: CommandKind,
    ops: readonly BoardOp[],
    say?: string,
    select?: Iterable<NodeID>,
    gather: boolean | "held" = false,
  ): boolean {
    const done = this.#engine.change(kind, ops, { ...(select ? { select } : {}), gather });
    this.#glideNext = false;
    if (done && say) this.#say(say);
    return done;
  }

  #chosen(): BoardNode[] {
    const { doc, selection } = this.#engine;
    return chosen(doc, selection).map((id) => doc.get(id) as BoardNode);
  }

  #say(text: string): void {
    this.#live.textContent = "";
    this.#live.textContent = text;
  }

  /** The smallest box around everything, with room for frame titles. */
  #bounds(doc = this.#engine.doc): Box | null {
    const boxes: Box[] = [];
    for (const n of doc.nodes.values()) {
      const b = n.item ? drawnBox(n) : this.#layer.boxOf(n);
      boxes.push(n.frame?.title ? { ...b, y: b.y - TITLE_ROOM, h: b.h + TITLE_ROOM } : b);
    }
    return union(boxes);
  }

  // --- the pointer ---

  #local(e: { clientX: number; clientY: number }): Point {
    const r = this.root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  #inputOf(e: PointerEvent): Input {
    return { at: this.#local(e), shift: e.shiftKey, alt: e.altKey, free: e.metaKey || e.ctrlKey };
  }

  /**
   * A click with no pointer just before it is a screen reader's press, which sends nothing else. It
   * puts a thing with those chosen or takes it out, as Space does and as in the library's grid.
   */
  #onBareClick = (e: MouseEvent): void => {
    if (e.timeStamp - this.#pointerAt < PRESS_QUIET_MS || this.#typing.has(e.target as Node))
      return;
    const thing = (e.target as Element).closest<HTMLElement>("[data-node-id]");
    const n = this.#engine.doc.get(thing?.dataset.nodeId as NodeID);
    if (!n) return;
    this.#finish();
    this.root.focus({ preventScroll: true });
    this.#focused = n.id;
    const next = new Set(this.#engine.selection);
    if (!next.delete(n.id)) next.add(n.id);
    this.#pinned = true;
    this.#engine.select(next);
    this.#saySelected();
  };

  #onDown = (e: PointerEvent): void => {
    this.#pointerAt = e.timeStamp;
    const target = e.target as Element;
    if (this.#typing.has(target)) return;
    if (this.#press || this.#gesture) {
      // A second pointer: give up the first gesture rather than mix the two.
      this.#cancel();
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;
    // Control click is the secondary click.
    if (e.button === 0 && e.ctrlKey) return;
    e.preventDefault();
    const at = this.#local(e);
    const pan = e.button === 1 || this.#space.down;
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle as
      | AnyHandle
      | undefined;
    if (!pan && this.#lifting) {
      const on = this.#lifting.light.at(toBoard(this.#camera.at, at));
      if (on === null || this.#lifting.going) this.#stopLifting();
      else {
        const { chosen } = this.#lifting;
        if (!chosen.delete(on)) chosen.add(on);
        if (!e.shiftKey) this.liftChosen();
        else {
          this.#lifting.at = null;
          this.#lightUp(on);
          this.#stateChanged();
        }
        return;
      }
    }
    if (!pan && this.#cropping) {
      const on = toBoard(this.#camera.at, at);
      const changed = () => this.#redraw("all");
      const drag = this.#cropping.press(this.#stage, at, on, handle as Handle | undefined, changed);
      if (drag) {
        this.#hold(e, at, drag);
        return;
      }
    }
    this.#finish();
    this.root.focus({ preventScroll: true });
    this.#byKeys = false;
    this.#pinned = false;
    this.root.dataset.pointer = "";
    this.#camera.stop();
    if (pan) {
      this.#space.used = true;
      this.#hold(e, at, () => this.#panGesture(at));
    } else if (this.#tool !== "select") this.#pressWithTool(e, at);
    else if (handle) this.#pressHandle(e, at, handle);
    else this.#pressThing(e, at, target);
  };

  #hold(e: PointerEvent, at: Point, drag: Press["drag"], click?: Press["click"]): void {
    this.#press = {
      pointer: e.pointerId,
      at,
      shift: e.shiftKey,
      alt: e.altKey,
      drag,
      ...(click ? { click } : {}),
    };
    try {
      this.root.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone (synthetic events); the gesture still works.
    }
    this.#redraw("over");
  }

  #pressThing(e: PointerEvent, at: Point, target: Element): void {
    const engine = this.#engine;
    const { n, title } = this.#under(at, target);
    const add = e.shiftKey;
    const marquee = () => new MarqueeGesture(this.#stage, at, add);
    if (!n) {
      this.#focused = null;
      this.#hold(e, at, marquee, () => {
        if (!add) engine.select([]);
      });
      return;
    }
    const was = engine.selection.has(n.id);
    const click = () => {
      if (add) {
        const next = new Set(engine.selection);
        if (was) next.delete(n.id);
        else next.add(n.id);
        engine.select(next);
      } else engine.select([n.id]);
      this.#say(`${count(engine.selection.size)} selected`);
    };
    // A frame is moved by its title, or by its body once it is chosen; until then a drag over its
    // body chooses what is in it.
    if (n.frame && !was && !title) {
      this.#hold(e, at, marquee, () => {
        this.#focused = n.id;
        click();
      });
      return;
    }
    this.#focused = n.id;
    if (!was && !add) engine.select([n.id]);
    this.#hold(
      e,
      at,
      () => {
        if (!engine.selection.has(n.id)) engine.select([...engine.selection, n.id]);
        return new MoveGesture(this.#stage, at, e.altKey, prefersReducedMotion());
      },
      click,
    );
  }

  #pressHandle(e: PointerEvent, at: Point, handle: AnyHandle): void {
    const { doc, selection } = this.#engine;
    const n = selection.size === 1 ? doc.get([...selection][0] as NodeID) : undefined;
    const isSide = handle.length === 1;
    this.#hold(e, at, () => {
      if (n?.arrow)
        return new ArrowGesture(this.#stage, { id: n.id, handle: handle as ArrowHandle });
      // The edges of a picture crop it; everything else has edges that move.
      if (n && isSide && keepsShape(n, doc)) {
        return new CropGesture(this.#stage, at, n.id, handle as Handle, (set) => {
          this.#change("crop", boxOps(this.#engine.doc, new Map([[n.id, set]])), "Cropped");
        });
      }
      return new ResizeGesture(this.#stage, at, handle as Handle);
    });
  }

  #pressWithTool(e: PointerEvent, at: Point): void {
    const tool = this.#tool;
    const stage = this.#stage;
    if (tool === "text") {
      const { n } = this.#under(at, e.target as Element);
      this.setTool("select");
      if (n?.text) this.edit(n.id);
      else this.#typeAt(toBoard(this.#camera.at, at));
      return;
    }
    const start = () => {
      if (tool === "arrow") return new ArrowGesture(stage, { start: at });
      const frame = tool === "frame";
      const what = { color: frame ? null : this.#color, usual: frame ? NEW_FRAME : NEW_COLOR };
      return new DrawBoxGesture(stage, at, what, (id) => {
        if (frame) this.edit(id);
      });
    };
    this.#hold(e, at, start, () => {
      // A press alone makes a frame or a color of the usual size; an arrow has to be drawn.
      this.setTool("select");
      if (tool !== "arrow") start().commit();
    });
  }

  #panGesture(at: Point): Gesture {
    let last = at;
    this.root.dataset.panning = "";
    return {
      cursor: "grabbing",
      moves: false,
      update: (input) => {
        this.#camera.move(panBy(this.#camera.at, input.at.x - last.x, input.at.y - last.y));
        last = input.at;
      },
      commit: () => {},
      cancel: () => {},
    };
  }

  #onMove = (e: PointerEvent): void => {
    const press = this.#press;
    if (press?.pointer === e.pointerId) {
      const input = this.#inputOf(e);
      if (Math.hypot(input.at.x - press.at.x, input.at.y - press.at.y) < DRAG_PX) return;
      this.#press = null;
      const gesture = press.drag();
      if (!gesture) return;
      this.#gesture = gesture;
      this.#pointer = e.pointerId;
      this.#camera.edgeArmed = true;
      if (gesture.cursor) this.root.style.cursor = gesture.cursor;
      this.#stateChanged();
      this.#take(input);
    } else if (this.#gesture && this.#pointer === e.pointerId) this.#take(this.#inputOf(e));
    else if (this.#lifting)
      this.#lightUp(this.#lifting.light.at(toBoard(this.#camera.at, this.#local(e))));
    else if (this.#engine.selection.size > 1) this.#overlay.hover(this.#local(e));
  };

  #take(input: Input): void {
    this.#input = input;
    this.#moved = true;
    this.#wake();
  }

  #runGesture(): void {
    this.#moved = false;
    if (!this.#gesture || !this.#input) return;
    if (this.#gesture.moves) this.root.dataset.moves = "";
    this.#gesture.update(this.#input);
  }

  #onUp = (e: PointerEvent): void => {
    this.#pointerAt = e.timeStamp;
    if (this.#press?.pointer === e.pointerId) {
      const { click } = this.#press;
      this.#press = null;
      this.#release(e.pointerId);
      click?.();
      this.#redraw("over");
      return;
    }
    const g = this.#gesture;
    if (!g || this.#pointer !== e.pointerId) return;
    this.#input = this.#inputOf(e);
    this.#runGesture();
    this.#endGesture();
    const drew =
      this.#tool !== "select" && (g instanceof ArrowGesture || g instanceof DrawBoxGesture);
    if (drew) this.setTool("select");
    // Committed before what was shown is taken away, so that nothing shows in between.
    g.commit();
    this.#stopShowing();
  };

  #endGesture(): void {
    const id = this.#pointer;
    this.#gesture = null;
    this.#pointer = null;
    this.#input = null;
    this.#moved = false;
    this.root.style.cursor = "";
    delete this.root.dataset.panning;
    if (id !== null) this.#release(id);
  }

  #release(pointer: number): void {
    if (this.root.hasPointerCapture?.(pointer)) this.root.releasePointerCapture(pointer);
  }

  #onLost = (e: PointerEvent): void => {
    // Said late, of a capture before this one: the pointer is held again by now.
    if (e.type === "lostpointercapture" && this.root.hasPointerCapture(e.pointerId)) return;
    if (this.#press?.pointer === e.pointerId || this.#pointer === e.pointerId) this.#cancel();
  };

  /** Gives up a press or a gesture: what it carried goes back to where it was. */
  #cancel(): void {
    this.#press = null;
    const g = this.#gesture;
    if (!g) return;
    const { lift } = this.#showing;
    const seen = new Map<NodeID, Box>();
    for (const id of lift?.from.keys() ?? []) {
      const n = this.#shown.get(id);
      if (n) seen.set(id, this.#seen(n));
    }
    this.#endGesture();
    g.cancel();
    this.#stopShowing();
    this.#render(performance.now());
    if (prefersReducedMotion()) return;
    for (const [id, from] of seen) {
      const n = this.#engine.doc.get(id);
      const m = this.#layer.mounted.get(id);
      if (n && m) this.#layer.glides.start(id, m.el, from, this.#layer.boxOf(n));
    }
    this.#wake();
  }

  /**
   * What is under a point: a handle, a frame's title, or the thing in front there. By where things
   * are, not by their elements: seen from far they have none.
   */
  #under(at: Point, el: Element | null): { handle?: AnyHandle; n?: BoardNode; title?: boolean } {
    const over = el?.closest<HTMLElement>("[data-handle], [data-title]");
    const { doc } = this.#engine;
    if (over?.dataset.handle) return { handle: over.dataset.handle as AnyHandle };
    const titled = over && doc.get(over.dataset.nodeId as NodeID);
    if (titled) return { n: titled, title: true };
    const p = toBoard(this.#camera.at, at);
    const n = doc.paint
      .map((id) => doc.get(id) as BoardNode)
      .findLast((n) =>
        n.arrow
          ? distanceTo(arrowOf(n, n.arrow), p) * this.#camera.at.zoom <= ARROW_REACH
          : (containsPoint(this.#seen(n), p) && this.#layer.isSolid(n, doc, p)) ||
            this.#onCaption(n, p),
      );
    return n ? { n } : {};
  }

  /** Whether a point of the board is on what stands under a picture. */
  #onCaption(n: BoardNode, p: Point): boolean {
    const box = takeBox(n);
    return box !== null && containsPoint(box, p);
  }

  /** The thing in front at a point of the window; null on the bare board, and where something of the
   * window's own lies over it. */
  thingAt(e: { clientX: number; clientY: number }): NodeID | null {
    if (!this.root.contains(document.elementFromPoint(e.clientX, e.clientY))) return null;
    return this.#under(this.#local(e), null).n?.id ?? null;
  }

  /** Whether a press there would be on the bare board, with nothing in hand to put down. */
  isBare(e: { clientX: number; clientY: number; target: EventTarget | null }): boolean {
    if (this.#tool !== "select" || this.#space.down) return false;
    const { handle, n } = this.#under(this.#local(e), e.target as Element | null);
    return !handle && !n;
  }

  /** Whether the click that began the last row of clicks was on this board. */
  #beganHere = false;
  #onAnyClick = (e: MouseEvent): void => {
    if (e.detail <= 1) this.#beganHere = this.root.contains(e.target as Node);
  };

  #onDouble = (e: MouseEvent): void => {
    if (this.#typing.id || this.#cropping) return;
    // Whoever double-clicks a board to open it has it open at the first click: the second was meant
    // for what stood there before, and leaves nothing chosen here either.
    if (!this.#beganHere) {
      this.#engine.select([]);
      return;
    }
    const at = this.#local(e);
    // A press captured the pointer, so the click was for the board: look what is there.
    const { n, handle, title } = this.#under(at, document.elementFromPoint(e.clientX, e.clientY));
    if (handle) {
      // Straight again.
      const [arrow] = this.#chosen();
      if (handle !== "bend" || !arrow?.arrow) return;
      const straight = new Map([[arrow.id, { arrow: { bend: 0 } }]]);
      this.#change("resize", setOps(this.#engine.doc, straight), "Straight");
    } else if (!n || (n.frame && !title)) {
      if (this.#opts.tools !== false) this.#typeAt(toBoard(this.#camera.at, at));
    } else if (n.text || n.frame) this.edit(n.id);
    else if (this.#opts.take && this.#onCaption(n, toBoard(this.#camera.at, at)))
      this.#opts.take(n.id);
    else if (n.item?.itemId) this.#opts.open?.(n.id);
  };

  #onMenu = (e: MouseEvent): void => {
    if (this.#typing.has(e.target as Node)) return;
    e.preventDefault();
    const { n } = this.#under(this.#local(e), e.target as Element);
    if (n && !this.#engine.selection.has(n.id)) this.#engine.select([n.id]);
    if (n) this.#focused = n.id;
    this.#opts.menu?.(e);
  };

  // --- wheel and pinch ---

  #onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.#camera.size.h : 1;
    const v = this.#camera.at;
    if (e.ctrlKey || e.metaKey) {
      // A pinch comes as Control and a wheel where there are no gesture events.
      if (this.#pinch) return;
      const by = clamp(e.deltaY * k, -25, 25);
      this.#camera.move(zoomTo(v, this.#local(e), v.zoom * Math.exp(-by * 0.01)));
    } else {
      const sideways = e.shiftKey && e.deltaX === 0;
      this.#camera.move(
        panBy(v, sideways ? -e.deltaY * k : -e.deltaX * k, sideways ? 0 : -e.deltaY * k),
      );
    }
    // What is held stays under the hand while the board moves beneath it.
    if (this.#gesture) this.#moved = true;
  };

  #onPinch = (e: Event & { scale?: number; clientX?: number; clientY?: number }): void => {
    e.preventDefault();
    if (e.type === "gestureend") this.#pinch = null;
    else if (e.type === "gesturestart") {
      const at = this.#local({ clientX: e.clientX ?? 0, clientY: e.clientY ?? 0 });
      this.#pinch = { zoom: this.#camera.at.zoom, at };
    } else if (this.#pinch && e.scale) {
      this.#camera.move(zoomTo(this.#camera.at, this.#pinch.at, this.#pinch.zoom * e.scale));
    }
  };

  // --- the keyboard ---

  #onFocus = (e: FocusEvent): void => {
    if (e.type === "blur" && !this.root.contains(document.activeElement)) {
      // The next arrival may be by Tab, which shows where it is.
      delete this.root.dataset.pointer;
      this.#engine.flush();
    }
    this.#redraw("over");
  };

  #onWindowBlur = (): void => {
    this.#cancel();
    this.#space.down = false;
    delete this.root.dataset.space;
    this.#engine.flush();
  };

  #onKeyDown = (e: KeyboardEvent): void => {
    const { key } = e;
    if (this.#gesture || this.#press) {
      if (key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.#cancel();
        this.#say("Canceled");
      } else this.#modifier(e);
      return;
    }
    // A modifier alone (Control for a zoom, Shift for a click) is not work with the keyboard.
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
    if (!this.#keys(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** Shift, Option or Command pressed or let go in the middle of a drag counts at once. */
  #modifier(e: KeyboardEvent): void {
    if (!this.#input || this.#gesture instanceof CarryGesture) return;
    const { at } = this.#input;
    this.#take({ at, shift: e.shiftKey, alt: e.altKey, free: e.metaKey || e.ctrlKey });
  }

  /** True when the key was the board's. What it is not left to the app, Command Z among it. */
  #keys(e: KeyboardEvent): boolean {
    const action = keyAction(e);
    this.#byKeys = true;
    delete this.root.dataset.pointer;
    if (this.#cropping) return this.#cropKeys(this.#cropping, action);
    if (this.#lifting) return this.#liftKeys(this.#lifting, action);
    if (!action) return false;
    const { selection, doc } = this.#engine;
    switch (action.do) {
      case "focus":
        return this.#stepFocus(action.by);
      case "space":
        if (!e.repeat) {
          this.#space = { down: true, used: false };
          this.root.dataset.space = "";
        }
        return true;
      case "all":
        this.#engine.select(doc.paint);
        this.#pinned = true;
        this.#saySelected();
        return true;
      case "tool":
        if (this.#opts.tools === false) return false;
        this.setTool(action.tool);
        return true;
      case "zoom":
        this.zoomStep(action.by);
        return true;
      case "actual":
        this.zoom(1);
        this.#say("100%");
        return true;
      case "fit":
        this.fit();
        this.#say("Everything shows");
        return true;
      case "fitSelection":
        this.fitSelection();
        return true;
      case "arrow":
        this.#arrowKey(action.by, action.far, action.size);
        return true;
      case "enter":
        return this.#enter(action.crop);
      case "take": {
        const [n, more] = this.#chosen();
        if (!this.#opts.take || !n || more || !hasPicture(doc.itemOf(n))) return false;
        if (!e.repeat) this.#opts.take(n.id);
        return true;
      }
      case "lift": {
        const [n, more] = this.#chosen();
        if (!this.#opts.lift || !n || more || !canCrop(doc.itemOf(n))) return false;
        if (!e.repeat) this.#opts.lift(n.id);
        return true;
      }
      case "menu":
        return this.#openMenu();
      case "escape":
        if (this.#tool !== "select") this.setTool("select");
        else if (selection.size > 0) {
          this.#pinned = false;
          this.#engine.select([]);
          this.#say("Nothing selected");
        } else return false;
        return true;
    }
    if (selection.size === 0) return false;
    if (action.do === "bold") {
      if (!this.#chosen().some((n) => n.text)) return false;
      this.#bold();
    } else if (action.do === "remove") this.remove();
    else if (action.do === "duplicate") this.duplicate();
    else if (action.do === "order") this.order(action.step);
    return true;
  }

  /** The menu for what has focus, at its middle. */
  #openMenu(): boolean {
    const n = this.#focused && this.#engine.doc.get(this.#focused);
    const { at, size } = this.#camera;
    const c = center(n ? boxToScreen(at, this.#layer.boxOf(n)) : { x: 0, y: 0, ...size });
    const r = this.root.getBoundingClientRect();
    this.#opts.menu?.({ clientX: r.left + c.x, clientY: r.top + c.y });
    return this.#opts.menu !== undefined;
  }

  /** Return: opens or edits what has focus; with a tool, puts its thing in the middle. */
  #enter(shift: boolean): boolean {
    const tool = this.#tool;
    if (tool !== "select") {
      this.setTool("select");
      const { doc } = this.#engine;
      const id = this.#engine.newID();
      if (tool === "text") {
        const { font, line } = SIZES[this.#style.size];
        const at = this.#free({ w: font * 8, h: line });
        this.#camera.reveal(at);
        this.#typeAt({ x: at.x, y: at.y + line / 2 });
      } else if (tool === "frame" && this.#engine.selection.size > 0) this.frameSelection();
      else if (tool === "frame") {
        const box = this.#free(NEW_FRAME);
        this.#camera.reveal(box);
        if (this.#change("frame", drawnFrameOps(doc, id, box), "Added a frame", [id]))
          this.edit(id);
      } else if (tool === "color") this.addColors([this.#color]);
      else {
        const { x, y, w, h } = this.#free(NEW_ARROW);
        const { box, start } = boxOfArrow({ x, y: y + h }, { x: x + w, y });
        const node = inFrame(this.#engine.doc, { id, ...box, arrow: { start, bend: -NEW_BEND } });
        this.#change("add", [{ op: "add", node }], "Added an arrow", [id]);
        this.reveal([id]);
      }
      this.#focused = [...this.#engine.selection][0] ?? this.#focused;
      return true;
    }
    const { selection, doc } = this.#engine;
    const id = this.#focused ?? (selection.size === 1 ? [...selection][0] : undefined);
    const n = id && doc.get(id);
    if (!n) return false;
    if (shift) this.startCrop(n.id);
    else if (n.text || n.frame) this.edit(n.id);
    else if (n.item?.itemId && this.#opts.open) this.#opts.open(n.id);
    else return false;
    return true;
  }

  #arrowKey(by: Point, shift: boolean, alt: boolean): void {
    const { doc, selection } = this.#engine;
    if (selection.size === 0) {
      const far = shift ? PAN_FAR : PAN;
      this.#camera.move(panBy(this.#camera.at, -by.x * far, -by.y * far));
      return;
    }
    const step = shift ? NUDGE_FAR : NUDGE;
    const [dx, dy] = [by.x * step, by.y * step];
    if (alt) {
      const boxOf = (n: BoardNode) => this.#layer.boxOf(n);
      const ops = sizeOps(doc, selection, dx, dy, boxOf);
      this.#change("resize", ops, undefined, undefined, true);
      const area = union(this.#chosen().map(boxOf));
      if (area) this.#say(`${Math.round(area.w)} by ${Math.round(area.h)}`);
      return;
    }
    this.#change("move", moveAll(doc, selection, dx, dy), undefined, undefined, true);
    this.#sayMoved(dx, dy);
    const first = this.#chosen()[0];
    if (first) this.#camera.reveal(this.#layer.boxOf(first));
  }

  /** How far the arrow keys have moved things, said once they are still. */
  #sayMoved(dx: number, dy: number): void {
    const by = this.#nudged ?? { x: 0, y: 0, timer: undefined };
    clearTimeout(by.timer);
    const [x, y] = [by.x + dx, by.y + dy];
    const timer = setTimeout(() => {
      this.#nudged = null;
      const across = x === 0 ? [] : [`${Math.abs(x)} ${x < 0 ? "left" : "right"}`];
      const down = y === 0 ? [] : [`${Math.abs(y)} ${y < 0 ? "up" : "down"}`];
      const said = [...across, ...down].join(", ");
      if (said) this.#say(`Moved ${said}`);
    }, GATHER_MS);
    this.#nudged = { x, y, timer };
  }

  #liftKeys(l: Lifting, action: KeyAction | null): boolean {
    if (action?.do === "escape") {
      this.#stopLifting();
      this.#say("Nothing was lifted");
    } else if (l.going) return action?.do !== "focus";
    else if (action?.do === "enter") {
      if (l.chosen.size === 0 && l.at !== null) l.chosen.add(l.at);
      this.liftChosen();
    } else if (action?.do === "arrow") {
      const by = action.by.x + action.by.y;
      const next = l.at === null ? (by > 0 ? 0 : l.subjects.length - 1) : l.at + by;
      this.#lightUp((next + l.subjects.length) % l.subjects.length);
      const chosen = l.at !== null && l.chosen.has(l.at) ? ", chosen" : "";
      this.#say(`Thing ${(l.at ?? 0) + 1} of ${l.subjects.length}${chosen}`);
    } else if (action?.do === "space" && l.at !== null) {
      const { at } = l;
      if (!l.chosen.delete(at)) l.chosen.add(at);
      this.#say(l.chosen.has(at) ? "Chosen" : "Not chosen");
      l.at = null;
      this.#lightUp(at);
      this.#stateChanged();
    } else return action?.do === "focus" || action?.do === "space";
    return true;
  }

  #cropKeys(crop: Cropping, action: KeyAction | null): boolean {
    if (action?.do === "enter") this.#finish();
    else if (action?.do === "escape") {
      this.#cropping = null;
      this.#say("Not cropped");
      this.#redraw("all");
      this.#stateChanged();
    } else if (action?.do === "arrow") {
      const n = this.#compose().get(crop.id);
      const by = action.far ? NUDGE_FAR : NUDGE;
      if (n) crop.nudge(n, action.by.x * by, action.by.y * by, action.size);
      this.#stateChanged();
      this.#redraw("all");
    } else return action?.do === "focus";
    return true;
  }

  #onKeyUp = (e: KeyboardEvent): void => {
    if (this.#gesture) this.#modifier(e);
    if (e.key !== " " || !this.#space.down) return;
    const { used } = this.#space;
    this.#space = { down: false, used: false };
    delete this.root.dataset.space;
    const id = this.#focused;
    if (used || !id) return;
    const next = new Set(this.#engine.selection);
    // The first Space keeps what is chosen only because it has focus.
    const only = !this.#pinned && next.size === 1 && next.has(id);
    if (!only && next.has(id)) next.delete(id);
    else next.add(id);
    this.#pinned = true;
    this.#engine.select(next);
    this.#saySelected();
  };

  /** How many are chosen; the first time there are several, also that they can be resized. */
  #saySelected(): void {
    const { size } = this.#engine.selection;
    const hint = size > 1 && !this.#told ? ". Option and the arrow keys resize them together" : "";
    if (hint) this.#told = true;
    this.#say(`${count(size)} selected${hint}`);
  }

  /** Goes to the next thing or the one before; false past the last, where focus leaves. */
  #stepFocus(dir: 1 | -1): boolean {
    this.#read();
    const list = this.#reading;
    const at = this.#focused ? list.indexOf(this.#focused) : -1;
    const next = at === -1 ? (dir === 1 ? 0 : list.length - 1) : at + dir;
    const id = list[next];
    if (id === undefined) return false;
    this.#focused = id;
    if (!this.#pinned) this.#engine.select([id]);
    this.#camera.reveal(this.#layer.boxOf(this.#engine.doc.get(id) as BoardNode));
    this.#render(performance.now());
    return true;
  }

  // --- words ---

  #typeAt(at: Point): void {
    this.#finish();
    this.#engine.select([]);
    this.#typing.begin(at, this.#style);
    this.#stateChanged();
  }

  /** Ends whatever is open on the board, keeping it. */
  #finish(): void {
    this.#typing.end(true);
    this.#stopLifting();
    const crop = this.#cropping;
    if (!crop) return;
    this.#cropping = null;
    const ops = boxOps(this.#engine.doc, new Map([[crop.id, crop.set]]));
    this.#change("crop", ops, "Cropped");
    this.#redraw("all");
    this.#stateChanged();
  }
}

const NONE: Has = new Set<NodeID>();
const NONE_CARRIED: ReadonlySet<NodeID> = new Set();
const STYLE_KEYS = ["face", "size", "bold", "align", "muted", "color"] as const;
const sameStyle = (a: WordsStyle, b: WordsStyle) => STYLE_KEYS.every((k) => a[k] === b[k]);
