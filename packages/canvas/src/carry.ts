/** Things brought in from outside the board: from the library beside it, the Finder, a browser. */

import {
  arriving,
  BOARD_GAP_DEFAULT,
  layoutBoxes,
  newItem,
  sizeOf,
} from "@squurl/api/board-layout";
import { frameUnder } from "./edit.ts";
import { center, inflate, intersects, toBoard, union } from "./geometry.ts";
import type { BoardItem, Box, ItemID, NodeID, Point } from "./model.ts";
import type { BoardNodeInput, BoardOp } from "./ops.ts";
import { type AlignLine, Snapper, type SnapTarget } from "./snap.ts";
import { type Gesture, type Guides, type Input, SNAP_PX, type Stage, step } from "./stage.ts";

/** A saved item, or something not saved yet of which at most the shape is known. */
export type Carried = BoardItem | { width: number; height: number };

/** Where a drop would put things. */
export interface Landing {
  boxes: Box[];
  frameId?: NodeID;
}

const isItem = (c: Carried): c is BoardItem => "id" in c;

/** The boxes of things new to a board, from (0, 0): one as it comes, several in tidy rows. */
export function newBoxes(things: readonly Carried[]): Box[] {
  const shapes = things.map((t) =>
    isItem(t) ? arriving(t.kind, t.width, t.height) : newItem(t.width, t.height),
  );
  const [only] = shapes;
  if (only && shapes.length === 1) return [{ x: 0, y: 0, ...sizeOf(only) }];
  return layoutBoxes("rows", shapes, BOARD_GAP_DEFAULT);
}

/** The same, together around a point. */
export function boxesAround(things: readonly Carried[], at: Point): Box[] {
  const boxes = newBoxes(things);
  const o = center(union(boxes) ?? { x: 0, y: 0, w: 0, h: 0 });
  return boxes.map((b) => ({
    ...b,
    x: Math.round(b.x + at.x - o.x),
    y: Math.round(b.y + at.y - o.y),
  }));
}

/** How near, in screen px, a thing brought along a row or a column takes its place in it. */
const SLOT_PX = 34;
/** It may take on a neighbor's width or height, but not when that would change its size this much. */
const LEAST_GROWTH = 0.6;

/** A place in a column or a row, and the lines it keeps to. */
export interface Beside {
  box: Box;
  lines: AlignLine[];
}

/**
 * The place beside a thing that `box` is being held over: right under, over or next to it, as
 * wide (or as high) as it is, so that a column stays a column.
 */
export function placeBeside(
  box: Box,
  targets: readonly SnapTarget[],
  gap: number,
  within: number,
): Beside | null {
  const ratio = box.w / box.h;
  let best: Beside | null = null;
  let least = within;
  const free = (b: Box) => !targets.some((t) => !t.frame && intersects(t, inflate(b, -1)));
  const middle = center(box);
  for (const t of targets) {
    if (t.frame) continue;
    const [h, w] = [t.w / ratio, t.h * ratio];
    const inColumn = t.w / box.w > LEAST_GROWTH && t.w / box.w < 1 / LEAST_GROWTH;
    const inRow = t.h / box.h > LEAST_GROWTH && t.h / box.h < 1 / LEAST_GROWTH;
    const under = { x: t.x, y: t.y + t.h + gap, w: t.w, h };
    const over = { ...under, y: t.y - gap - h };
    const after = { x: t.x + t.w + gap, y: t.y, w, h: t.h };
    const before = { ...after, x: t.x - gap - w };
    // By the edge that faces the neighbor, and by the middle across it.
    const places: [Box, "x" | "y", number][] = [];
    const [c, r] = [center(under), center(after)];
    if (inColumn) {
      places.push([under, "x", Math.hypot(c.x - middle.x, under.y - box.y)]);
      places.push([over, "x", Math.hypot(c.x - middle.x, over.y + h - box.y - box.h)]);
    }
    if (inRow) {
      // A little less than a column, which is what a board mostly is made of.
      const less = 1.25;
      places.push([after, "y", less * Math.hypot(after.x - box.x, r.y - middle.y)]);
      places.push([before, "y", less * Math.hypot(before.x + w - box.x - box.w, r.y - middle.y)]);
    }
    for (const [b, axis, d] of places) {
      if (d >= least || !free(b)) continue;
      least = d;
      const both = union([t, b]) as Box;
      const line = (at: number): AlignLine =>
        axis === "x"
          ? { axis, at, from: both.y, to: both.y + both.h }
          : { axis, at, from: both.x, to: both.x + both.w };
      const lines = axis === "x" ? [line(t.x), line(t.x + t.w)] : [line(t.y), line(t.y + t.h)];
      best = { box: b, lines };
    }
  }
  return best;
}

export class CarryGesture implements Gesture {
  readonly moves = true;
  readonly things: readonly Carried[];
  readonly #stage: Stage;
  readonly #targets: (around: Box) => SnapTarget[];
  readonly #boxes: Box[];
  readonly #size: Box;
  readonly #ids: NodeID[];
  readonly #grip: Point;
  landing: Landing | null = null;

  constructor(
    stage: Stage,
    things: readonly Carried[],
    targets: (around: Box) => SnapTarget[],
    grip: Point,
  ) {
    this.#stage = stage;
    this.things = things;
    this.#targets = targets;
    this.#grip = grip;
    this.#boxes = newBoxes(things);
    this.#size = union(this.#boxes) ?? { x: 0, y: 0, w: 1, h: 1 };
    this.#ids = things.map(() => stage.newID());
    stage.engine.introduce(things.filter(isItem));
  }

  update({ at, free }: Input): void {
    const { viewport: v, doc } = this.#stage;
    const p = toBoard(v, at);
    const { w, h } = this.#size;
    let box = {
      x: step(p.x - w * this.#grip.x, v.zoom),
      y: step(p.y - h * this.#grip.y, v.zoom),
      w,
      h,
    };
    let guides: Guides | null = null;
    if (!free) {
      const targets = this.#targets(box);
      const snapper = new Snapper(targets);
      const beside =
        this.things.length === 1
          ? placeBeside(box, targets, snapper.usual, SLOT_PX / v.zoom)
          : null;
      if (beside) {
        box = beside.box;
        guides = { lines: beside.lines, gaps: [] };
      } else {
        const all = ["start", "middle", "end"] as const;
        const snap = snapper.snap(box, SNAP_PX / v.zoom, { x: all, y: all });
        box = { ...box, x: box.x + snap.dx, y: box.y + snap.dy };
        guides = snap;
      }
    }
    const k = box.w / w;
    const boxes = this.#boxes.map((b) => ({
      x: box.x + b.x * k,
      y: box.y + b.y * k,
      w: b.w * k,
      h: b.h * k,
    }));
    const frameId = frameUnder(doc, box);
    this.landing = { boxes, ...(frameId ? { frameId } : {}) };
    this.#stage.show({ ops: this.ops(true), guides, into: frameId ?? null, raise: true });
  }

  /** The places as `add` operations; what is not saved yet shows as a place and cannot be sent. */
  ops(shown = false): BoardOp[] {
    const { boxes = [], frameId } = this.landing ?? {};
    return this.things.flatMap((thing, i): BoardOp[] => {
      const id = this.#ids[i] as NodeID;
      const node: BoardNodeInput = {
        id,
        ...(boxes[i] as Box),
        ...(frameId && !shown ? { frameId } : {}),
      };
      if (isItem(thing)) node.item = { itemId: thing.id };
      else if (shown) node.item = {} as { itemId: ItemID };
      else return [];
      return [{ op: "add", node }];
    });
  }

  commit(): void {
    const ops = this.ops();
    const ids = ops.flatMap((op) => (op.op === "add" ? [op.node.id as NodeID] : []));
    this.#stage.change(
      "add",
      ops,
      `Added ${ids.length === 1 ? "1 item" : `${ids.length} items`}`,
      ids,
    );
  }

  cancel(): void {}
}
