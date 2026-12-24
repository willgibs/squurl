/** What a pressed pointer does. Each works on the board as it is now, not as it was at the press. */

import { type Arrow, arrowOf, bendThrough, boxOfArrow, eighths } from "./arrow.ts";
import { cropUnder, filledPart, wholePicture, withinPicture } from "./crop.ts";
import {
  boxOps,
  chosen,
  copyOps,
  drawnFrameOps,
  frameUnder,
  keepsShape,
  moveOps,
  setOps,
} from "./edit.ts";
import {
  boxFromPoints,
  containsBox,
  edgesOf,
  type Handle,
  intersects,
  scaledWith,
  toBoard,
  union,
} from "./geometry.ts";
import {
  type BoardDoc,
  type BoardNode,
  type Box,
  boxOf,
  type NodeID,
  type Point,
} from "./model.ts";
import { type BoardNodePatch, type BoardOp, MIN_SIDE } from "./ops.ts";
import type { ArrowHandle } from "./overlay.ts";
import { NO_SNAP, type Snapped, type Snapper, snappedResize } from "./snap.ts";
import { count, type Gesture, type Input, SNAP_PX, type Stage, step } from "./stage.ts";

/** Eases out the last few px a stop adds, so a thing is drawn to it rather than jumps. */
class Magnet {
  readonly #still: boolean;
  /** The correction the stop asked for last. */
  #to: Point = { x: 0, y: 0 };
  /** What is left of the way there. */
  #rest: Point = { x: 0, y: 0 };
  #at = 0;
  constructor(still: boolean) {
    this.#still = still;
  }

  /** How far from the stop the thing is drawn now; nothing at all once that is under `least`. */
  toward(to: Point, least: number): Point {
    const now = performance.now();
    const keep = this.#still ? 0 : Math.exp(-Math.min(64, now - this.#at) / 22);
    const x = (this.#rest.x + this.#to.x - to.x) * keep;
    const y = (this.#rest.y + this.#to.y - to.y) * keep;
    this.#rest = Math.hypot(x, y) < least ? { x: 0, y: 0 } : { x, y };
    this.#to = to;
    this.#at = now;
    return this.#rest;
  }
  get moving(): boolean {
    return this.#rest.x !== 0 || this.#rest.y !== 0;
  }
}

const ALL = { x: ["start", "middle", "end"], y: ["start", "middle", "end"] } as const;

/** Moves what is chosen, or with Option copies of it. */
export class MoveGesture implements Gesture {
  readonly moves = true;
  readonly #stage: Stage;
  readonly #start: Point;
  readonly #roots: NodeID[];
  readonly #copies: { ops: BoardOp[]; ids: NodeID[] } | null;
  /** Where the chosen things were when they were picked up. */
  readonly #from = new Map<NodeID, Point>();
  readonly #magnet: Magnet;
  #around: Box;
  #snapper: Snapper | null = null;
  #zoom = 0;
  #d: Point = { x: 0, y: 0 };

  constructor(stage: Stage, start: Point, copy: boolean, still: boolean) {
    this.#stage = stage;
    this.#start = toBoard(stage.viewport, start);
    this.#magnet = new Magnet(still);
    const { doc, engine } = stage;
    this.#copies = copy ? copyOps(doc, engine.selection, () => stage.newID(), 0, 0) : null;
    this.#roots = this.#copies?.ids ?? chosen(doc, engine.selection);
    const things = (this.#copies ? chosen(doc, engine.selection) : this.#roots).map(
      (id) => doc.get(id) as BoardNode,
    );
    this.#around = union(things.map((n) => stage.seen(n))) ?? { ...this.#start, w: 0, h: 0 };
    if (this.#copies) return;
    for (const n of things) {
      const { x, y } = stage.seen(n);
      this.#from.set(n.id, { x, y });
    }
  }

  #carried: { doc: BoardDoc; from: Map<NodeID, Point> } | null = null;

  /** The things that move now: what was picked up and is still there, and what its frames hold. */
  #lifted(): Map<NodeID, Point> {
    const { doc } = this.#stage.engine;
    if (this.#carried?.doc === doc) return this.#carried.from;
    const out = new Map<NodeID, Point>();
    this.#carried = { doc, from: out };
    if (this.#copies) {
      for (const op of this.#copies.ops) {
        if (op.op === "add") out.set(op.node.id as NodeID, { x: op.node.x, y: op.node.y });
      }
      return out;
    }
    for (const id of this.#roots) {
      const n = doc.get(id);
      if (!n) continue;
      out.set(id, this.#from.get(id) as Point);
      // Someone may move or add a thing in a frame while it is carried: it comes along from there.
      for (const held of doc.heldBy(id)) {
        const h = doc.get(held) as BoardNode;
        if (!out.has(held)) out.set(held, this.#from.get(held) ?? { x: h.x, y: h.y });
      }
    }
    return out;
  }

  update({ at, shift, free }: Input): void {
    const { viewport: v, doc } = this.#stage;
    const p = toBoard(v, at);
    let dx = step(p.x - this.#start.x, v.zoom);
    let dy = step(p.y - this.#start.y, v.zoom);
    // Shift holds it to one direction, the one it has gone further in.
    if (shift) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const from = this.#lifted();
    if (from.size === 0) return;
    let snap: Snapped = NO_SNAP;
    const place = { ...this.#around, x: this.#around.x + dx, y: this.#around.y + dy };
    if (!free) {
      if (!this.#snapper || this.#zoom !== v.zoom) {
        this.#snapper = this.#stage.snapper(new Set(this.#copies ? [] : from.keys()), place);
        this.#zoom = v.zoom;
      }
      const axes = shift ? (dy === 0 ? { x: ALL.x } : { y: ALL.y }) : ALL;
      snap = this.#snapper.snap(place, SNAP_PX / v.zoom, axes);
    }
    this.#d = { x: dx + snap.dx, y: dy + snap.dy };
    const rest = this.#magnet.toward({ x: snap.dx, y: snap.dy }, 0.2 / v.zoom);
    const frames = new Set(this.#roots.filter((id) => doc.get(id)?.frame));
    const box = { ...place, x: place.x + snap.dx, y: place.y + snap.dy };
    const into = frames.size === this.#roots.length ? undefined : frameUnder(doc, box, frames);
    const home = doc.get(this.#roots[0] as NodeID)?.frameId;
    this.#stage.show({
      ...(this.#copies ? { ops: this.#copies.ops } : {}),
      lift: { from, dx: this.#d.x + rest.x, dy: this.#d.y + rest.y },
      guides: snap,
      into: into !== undefined && into !== home ? into : null,
      raise: into !== home && frames.size === 0,
    });
  }

  get settling(): boolean {
    return this.#magnet.moving;
  }

  commit(): void {
    const { engine } = this.#stage;
    const { x, y } = this.#d;
    if (x === 0 && y === 0) return;
    if (this.#copies) {
      const { ops, ids } = this.#copies;
      const placed = ops.map(
        (op): BoardOp =>
          op.op === "add"
            ? { op: "add", node: { ...op.node, x: op.node.x + x, y: op.node.y + y } }
            : op,
      );
      this.#stage.change("duplicate", placed, `Copied ${count(ids.length)}`, ids);
      return;
    }
    const moves = new Map<NodeID, { dx: number; dy: number }>();
    for (const id of this.#roots) {
      const n = engine.doc.get(id);
      const from = this.#from.get(id);
      if (n && from) moves.set(id, { dx: from.x + x - n.x, dy: from.y + y - n.y });
    }
    this.#stage.change("move", moveOps(engine.doc, moves), `Moved ${count(moves.size)}`);
  }

  cancel(): void {}
}

/** Pulls a corner or an edge of one thing, or a corner of several. */
export class ResizeGesture implements Gesture {
  readonly moves = true;
  readonly #stage: Stage;
  readonly #handle: Handle;
  readonly #ids: NodeID[];
  readonly #start: Point;
  readonly #from: Box;
  readonly #boxes: Map<NodeID, Box>;
  readonly #ratio: number | undefined;
  readonly #snapper: Snapper;
  #ops: BoardOp[] = [];
  #to: Box;

  constructor(stage: Stage, start: Point, handle: Handle) {
    this.#stage = stage;
    this.#handle = handle;
    this.#start = toBoard(stage.viewport, start);
    const { doc, engine } = stage;
    const roots = chosen(doc, engine.selection);
    const single = roots.length === 1 ? (doc.get(roots[0] as NodeID) as BoardNode) : null;
    // Several take what their frames hold along; a frame alone changes only itself.
    this.#ids = single ? roots : chosen(doc, roots, true);
    this.#boxes = new Map(this.#ids.map((id) => [id, stage.boxOf(doc.get(id) as BoardNode)]));
    this.#from = union(roots.map((id) => stage.boxOf(doc.get(id) as BoardNode))) as Box;
    this.#to = this.#from;
    const shaped = !single || keepsShape(single, doc);
    this.#ratio = shaped ? this.#from.w / this.#from.h : undefined;
    this.#snapper = stage.snapper(new Set(chosen(doc, roots, true)), this.#from);
  }

  update({ at, shift, alt, free }: Input): void {
    const { viewport: v } = this.#stage;
    // Against the board itself: what the stage shows has the last frame's change in it.
    const { doc } = this.#stage.engine;
    const p = toBoard(v, at);
    const ratio = this.#ratio ?? (shift ? this.#from.w / this.#from.h : undefined);
    const { box, snap } = snappedResize(
      this.#from,
      this.#handle,
      step(p.x - this.#start.x, v.zoom),
      step(p.y - this.#start.y, v.zoom),
      { ratio, fromCenter: alt },
      this.#snapper,
      free ? 0 : SNAP_PX / v.zoom,
    );
    this.#to = box;
    const sets = new Map<NodeID, BoardNodePatch>();
    for (const id of this.#ids) {
      const n = doc.get(id);
      const b = this.#boxes.get(id);
      if (!n || !b) continue;
      const to = scaledWith(b, this.#from, box);
      // Words keep their size; only the width they run to changes, and their height follows.
      sets.set(id, n.text ? { x: to.x, y: to.y, w: Math.max(MIN_SIDE, to.w) } : to);
    }
    this.#ops = setOps(doc, sets);
    this.#stage.show({ ops: this.#ops, guides: free ? null : snap });
  }

  commit(): void {
    const { engine } = this.#stage;
    const sets = new Map<NodeID, BoardNodePatch>();
    for (const op of this.#ops) {
      if (op.op !== "set") continue;
      const n = engine.doc.get(op.id);
      // As tall as the words came out at their new width.
      const h = n?.text ? this.#stage.boxOf(this.#stage.doc.get(op.id) ?? n).h : undefined;
      sets.set(op.id, h === undefined ? op.set : { ...op.set, h });
    }
    const ops = this.#ids.length === 1 ? boxOps(engine.doc, sets) : setOps(engine.doc, sets);
    const { w, h } = this.#to;
    this.#stage.change("resize", ops, `${Math.round(w)} by ${Math.round(h)}`);
  }

  cancel(): void {}
}

/** Pulls an edge (or in crop mode a corner) of a picture's box while the picture stays still. */
export class CropGesture implements Gesture {
  readonly moves = true;
  readonly #stage: Stage;
  readonly #id: NodeID;
  readonly #handle: Handle | "picture";
  readonly #start: Point;
  readonly #from: Box;
  readonly #picture: Box;
  readonly #snapper: Snapper;
  /** Where the change goes: to the board, or to the crop that is still being made. */
  readonly #done: (set: BoardNodePatch, picture: Box) => void;
  #set: BoardNodePatch = {};
  #at: Box;

  constructor(
    stage: Stage,
    start: Point,
    id: NodeID,
    handle: Handle | "picture",
    done: (set: BoardNodePatch, picture: Box) => void,
  ) {
    this.#stage = stage;
    this.#id = id;
    this.#handle = handle;
    this.#start = toBoard(stage.viewport, start);
    const n = stage.doc.get(id) as BoardNode;
    const item = stage.doc.itemOf(n);
    const ratio = item && item.height > 0 ? item.width / item.height : n.w / n.h;
    const isWhole = item !== undefined && stage.whole(item);
    this.#from = filledPart(boxOf(n), n.item?.crop, ratio, isWhole);
    this.#picture = wholePicture(this.#from, n.item?.crop, ratio);
    this.#at = this.#picture;
    this.#snapper = stage.snapper(new Set([id]), this.#from);
    this.#done = done;
  }

  update({ at, free }: Input): void {
    const { viewport: v } = this.#stage;
    const p = toBoard(v, at);
    const [dx, dy] = [p.x - this.#start.x, p.y - this.#start.y];
    let guides: Snapped | null = null;
    if (this.#handle === "picture") {
      // The picture moves under its box and always covers it.
      const [b, pic] = [this.#from, this.#picture];
      const x = Math.min(b.x, Math.max(b.x + b.w - pic.w, pic.x + dx));
      const y = Math.min(b.y, Math.max(b.y + b.h - pic.h, pic.y + dy));
      this.#at = { ...pic, x, y };
      this.#set = { item: { crop: cropUnder(b, this.#at) } };
    } else {
      const within = free ? 0 : SNAP_PX / v.zoom;
      const d = [step(dx, v.zoom), step(dy, v.zoom)] as const;
      const { box, snap } = snappedResize(
        this.#from,
        this.#handle,
        ...d,
        {},
        this.#snapper,
        within,
      );
      const to = withinPicture(box, this.#picture);
      const e = edgesOf(this.#handle);
      // Only the edge that is pulled moves, whatever a hundredth of a pixel says of the others.
      const x = e.x === -1 ? to.x : this.#from.x;
      const y = e.y === -1 ? to.y : this.#from.y;
      const right = e.x === 1 ? to.x + to.w : this.#from.x + this.#from.w;
      const bottom = e.y === 1 ? to.y + to.h : this.#from.y + this.#from.h;
      const b = { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
      this.#set = { ...b, item: { crop: cropUnder(b, this.#picture) } };
      guides = free ? null : snap;
    }
    const ops: BoardOp[] = [{ op: "set", id: this.#id, set: this.#set }];
    this.#stage.show({ ops, guides, behind: { id: this.#id, picture: this.#at } });
  }

  commit(): void {
    if (Object.keys(this.#set).length > 0) this.#done(this.#set, this.#at);
  }

  cancel(): void {}
}

/** Selects what a box drawn over the board touches; a frame only when it is wholly in it. */
export class MarqueeGesture implements Gesture {
  readonly moves = false;
  readonly #stage: Stage;
  readonly #start: Point;
  readonly #had: ReadonlySet<NodeID>;
  readonly #keep: ReadonlySet<NodeID>;

  constructor(stage: Stage, start: Point, add: boolean) {
    this.#stage = stage;
    this.#start = toBoard(stage.viewport, start);
    this.#had = new Set(stage.engine.selection);
    this.#keep = add ? this.#had : new Set();
  }

  update({ at }: Input): void {
    const { engine, viewport } = this.#stage;
    const area = boxFromPoints(this.#start, toBoard(viewport, at));
    const hits: NodeID[] = [];
    for (const n of engine.doc.nodes.values()) {
      const b = this.#stage.boxOf(n);
      // A level or upright arrow has no area to touch.
      const box = n.arrow ? { x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 } : b;
      if (n.frame ? containsBox(area, b) : intersects(area, box)) hits.push(n.id);
    }
    engine.select(new Set([...this.#keep, ...hits]));
    this.#stage.show({ marquee: area });
  }

  commit(): void {
    this.#stage.say(`${count(this.#stage.engine.selection.size)} selected`);
  }

  cancel(): void {
    this.#stage.engine.select(this.#had);
  }
}

/** The bow a new arrow has: enough to see that it was drawn, away from the straight. */
export const NEW_BEND = 0.12;

/** Pulls one end of an arrow, or the middle of its line; a new arrow is pulled by its head. */
export class ArrowGesture implements Gesture {
  readonly cursor?: string;
  readonly moves = true;
  readonly #stage: Stage;
  readonly #id: NodeID;
  readonly #handle: ArrowHandle;
  readonly #is: Arrow;
  readonly #isNew: boolean;
  #ops: BoardOp[] = [];

  constructor(stage: Stage, at: { id: NodeID; handle: ArrowHandle } | { start: Point }) {
    this.#stage = stage;
    if ("start" in at) {
      const p = toBoard(stage.viewport, at.start);
      this.#isNew = true;
      this.#id = stage.newID();
      this.#handle = "to";
      this.#is = { from: p, to: p, bend: NEW_BEND };
      this.cursor = "crosshair";
    } else {
      const n = stage.doc.get(at.id) as BoardNode;
      this.#isNew = false;
      this.#id = at.id;
      this.#handle = at.handle;
      this.#is = arrowOf(n, n.arrow as NonNullable<BoardNode["arrow"]>);
    }
  }

  update({ at, shift }: Input): void {
    const { viewport: v } = this.#stage;
    const hand = toBoard(v, at);
    const p = { x: step(hand.x, v.zoom), y: step(hand.y, v.zoom) };
    let { from, to, bend } = this.#is;
    if (this.#handle === "bend") bend = shift ? 0 : bendThrough(from, to, hand, 5 / v.zoom);
    else if (this.#handle === "from") from = shift ? eighths(to, p) : p;
    else {
      to = shift ? eighths(from, p) : p;
      // Away from the side it is drawn toward, so that new arrows bow the way a hand does.
      if (this.#isNew) bend = shift ? 0 : to.x >= from.x ? -NEW_BEND : NEW_BEND;
    }
    const { box, start } = boxOfArrow(from, to);
    const arrow = { start, bend };
    this.#ops = this.#isNew
      ? [{ op: "add", node: { id: this.#id, ...box, arrow } }]
      : setOps(this.#stage.engine.doc, new Map([[this.#id, { ...box, arrow }]]));
    this.#stage.show({ ops: this.#ops });
  }

  commit(): void {
    const [op] = this.#ops;
    if (op?.op === "add") {
      const { w = 0, h = 0 } = op.node;
      if (Math.hypot(w, h) * this.#stage.viewport.zoom < 8) return;
      const middle = { x: op.node.x, y: op.node.y, w, h };
      const frameId = frameUnder(this.#stage.engine.doc, middle);
      const node = frameId ? { ...op.node, frameId } : op.node;
      this.#stage.change("add", [{ op: "add", node }], "Added an arrow", [this.#id]);
    } else this.#stage.change("resize", this.#ops, "Changed the arrow");
  }

  cancel(): void {}
}

/** Draws the box of a new frame or color. A press without a drag makes one of a usual size. */
export class DrawBoxGesture implements Gesture {
  readonly cursor = "crosshair";
  readonly moves = true;
  readonly id: NodeID;
  readonly #stage: Stage;
  readonly #start: Point;
  readonly #color: string | null;
  readonly #usual: { w: number; h: number };
  readonly #snapper: Snapper;
  readonly #made: (id: NodeID) => void;
  #box: Box | null = null;

  constructor(
    stage: Stage,
    start: Point,
    what: { color: string | null; usual: { w: number; h: number } },
    made: (id: NodeID) => void,
  ) {
    this.#stage = stage;
    this.id = stage.newID();
    this.#start = toBoard(stage.viewport, start);
    this.#color = what.color;
    this.#usual = what.usual;
    this.#made = made;
    this.#snapper = stage.snapper(new Set(), { ...this.#start, w: 1, h: 1 });
  }

  update({ at, shift, free }: Input): void {
    const { viewport: v, engine } = this.#stage;
    const p = toBoard(v, at);
    const [dx, dy] = [p.x - this.#start.x, p.y - this.#start.y];
    if (Math.hypot(dx, dy) * v.zoom < 6) return;
    const handle = `${dy < 0 ? "n" : "s"}${dx < 0 ? "w" : "e"}` as Handle;
    const from = { x: step(this.#start.x, v.zoom), y: step(this.#start.y, v.zoom), w: 0, h: 0 };
    const within = free ? 0 : SNAP_PX / v.zoom;
    const opts = shift ? { ratio: 1 } : {};
    const { box, snap } = shift
      ? { box: boxFromPoints(from, square(from, p)), snap: NO_SNAP }
      : snappedResize(
          from,
          handle,
          step(dx, v.zoom),
          step(dy, v.zoom),
          opts,
          this.#snapper,
          within,
        );
    this.#box = box;
    this.#stage.show({ ops: this.#make(box, engine.doc), guides: free ? null : snap });
  }

  #make(box: Box, doc: Stage["doc"]): BoardOp[] {
    if (this.#color === null) return drawnFrameOps(doc, this.id, box);
    const frameId = frameUnder(doc, box);
    const node = { id: this.id, ...box, color: { color: this.#color } };
    return [{ op: "add", node: frameId ? { ...node, frameId } : node }];
  }

  commit(): void {
    const { w, h } = this.#usual;
    // Pressed, not drawn: a frame hangs from the point, a color sits around it.
    const at = this.#start;
    const usual =
      this.#color === null ? { ...at, w, h } : { x: at.x - w / 2, y: at.y - h / 2, w, h };
    const box = this.#box ?? { ...usual, x: Math.round(usual.x), y: Math.round(usual.y) };
    const made = {
      ...box,
      w: Math.max(MIN_SIDE, box.w),
      h: Math.max(MIN_SIDE, box.h),
    };
    const say = this.#color === null ? "Added a frame" : "Added a color";
    this.#stage.change(
      this.#color === null ? "frame" : "color",
      this.#make(made, this.#stage.engine.doc),
      say,
      [this.id],
    );
    this.#made(this.id);
  }

  cancel(): void {}
}

function square(from: Point, p: Point): Point {
  const side = Math.max(Math.abs(p.x - from.x), Math.abs(p.y - from.y));
  return {
    x: from.x + side * Math.sign(p.x - from.x || 1),
    y: from.y + side * Math.sign(p.y - from.y || 1),
  };
}
