/** What a hand means, as operations. Pure functions: what they return is shown, then sent. */

import { BOARD_COORD_MAX } from "@squurl/api/limits";
import type { BoardNodeInput, BoardNodePatch, BoardOp, BoardTextPatch } from "@squurl/api/types";
import { arrowOf, boxOfArrow } from "./arrow.ts";
import { center, containsBox, containsPoint, scaledWith, union } from "./geometry.ts";
import {
  type BoardDoc,
  type BoardNode,
  type Box,
  boxOf,
  hasPicture,
  kindOf,
  type NodeID,
  type Point,
} from "./model.ts";
import { applied, frontZ, MIN_SIDE, setOp } from "./ops.ts";

export type NewID = () => NodeID;

const at = (doc: BoardDoc, id: NodeID) => doc.nodes.get(id) as BoardNode;

/** The things that exist, in paint order, and with `held` what the frames among them hold. */
export function chosen(doc: BoardDoc, ids: Iterable<NodeID>, held = false): NodeID[] {
  const set = new Set<NodeID>();
  for (const id of ids) {
    if (!doc.nodes.has(id)) continue;
    set.add(id);
    if (held) for (const inside of doc.heldBy(id)) set.add(inside);
  }
  return doc.paint.filter((id) => set.has(id));
}

/** `set` operations for the things a map gives new fields, leaving out what stays the same. */
export function setOps(doc: BoardDoc, sets: ReadonlyMap<NodeID, BoardNodePatch>): BoardOp[] {
  const out: BoardOp[] = [];
  for (const [id, set] of sets) {
    const n = doc.nodes.get(id);
    const op = n && setOp(n, set);
    if (op) out.push(op);
  }
  return out;
}

/** The frame in front that holds a box's middle. */
export function frameUnder(
  doc: BoardDoc,
  box: Box,
  except: ReadonlySet<NodeID> = new Set(),
): NodeID | undefined {
  const c = center(box);
  let found: NodeID | undefined;
  for (const id of doc.paint) {
    const n = at(doc, id);
    if (n.frame && !except.has(id) && containsPoint(n, c)) found = id;
  }
  return found;
}

/**
 * Puts each thing in the frame its middle now lies in, or on the board itself, in front of what is
 * there: what is dropped lands on top. Frames, and what `carried` frames hold, stay as they are.
 */
export function settleInFrames(
  doc: BoardDoc,
  sets: Map<NodeID, BoardNodePatch>,
  ids: Iterable<NodeID>,
  carried: ReadonlySet<NodeID> = new Set(),
): void {
  const after = applied(doc, setOps(doc, sets));
  const front = new Map<NodeID | undefined, number>();
  for (const id of chosen(after, ids)) {
    const n = at(after, id);
    if (n.frame || (n.frameId && carried.has(n.frameId))) continue;
    const frame = frameUnder(after, n);
    if (frame === n.frameId) continue;
    const z = front.get(frame) ?? frontZ(after, frame);
    front.set(frame, Math.min(z + 1, BOARD_COORD_MAX));
    sets.set(id, { ...sets.get(id), frameId: frame ?? null, z });
  }
}

/** Moves things, frames with what they hold, each by its own distance; then settles them. */
export function moveOps(
  doc: BoardDoc,
  moves: ReadonlyMap<NodeID, { dx: number; dy: number }>,
): BoardOp[] {
  const sets = new Map<NodeID, BoardNodePatch>();
  const frames = new Set<NodeID>();
  for (const id of chosen(doc, moves.keys())) {
    const { dx, dy } = moves.get(id) as { dx: number; dy: number };
    const n = at(doc, id);
    if (n.frame) frames.add(id);
    for (const inside of n.frame ? [id, ...doc.heldBy(id)] : [id]) {
      // A thing chosen together with its frame is carried by it, once.
      if (sets.has(inside)) continue;
      const m = at(doc, inside);
      sets.set(inside, { x: m.x + dx, y: m.y + dy });
    }
  }
  settleInFrames(doc, sets, sets.keys(), frames);
  return setOps(doc, sets);
}

export const moveAll = (doc: BoardDoc, ids: Iterable<NodeID>, dx: number, dy: number) =>
  moveOps(doc, new Map([...ids].map((id) => [id, { dx, dy }])));

/**
 * Gives things new boxes. A frame then holds what lies wholly inside it, and lets go of what has
 * its middle outside.
 */
export function boxOps(doc: BoardDoc, boxes: ReadonlyMap<NodeID, BoardNodePatch>): BoardOp[] {
  const sets = new Map(boxes);
  settleInFrames(doc, sets, boxes.keys(), new Set(boxes.keys()));
  const after = applied(doc, setOps(doc, sets));
  for (const id of boxes.keys()) {
    const frame = after.nodes.get(id);
    if (!frame?.frame) continue;
    for (const n of after.nodes.values()) {
      if (n.frame || sets.has(n.id)) continue;
      if (n.frameId === id && !containsPoint(frame, center(n))) sets.set(n.id, { frameId: null });
      else if (n.frameId === undefined && containsBox(frame, n)) sets.set(n.id, { frameId: id });
    }
  }
  return setOps(doc, sets);
}

/** Takes things off the board. What a removed frame held stays (ADR 0014). */
export function removeOps(doc: BoardDoc, ids: Iterable<NodeID>): BoardOp[] {
  return chosen(doc, ids).map((id) => ({ op: "remove", id }));
}

/** Whether a copy can be made: not of an empty place, nor of a kind made after this version. */
export function canCopy(n: BoardNode): boolean {
  const kind = kindOf(n);
  return kind !== "unknown" && (kind !== "item" || n.item?.itemId !== undefined);
}

/**
 * Copies of things, frames with what they hold, as `add` operations in front of the others.
 * `ids` are the copies of what was asked for.
 */
export function copyOps(
  doc: BoardDoc,
  ids: Iterable<NodeID>,
  newID: NewID,
  dx: number,
  dy: number,
): { ops: BoardOp[]; ids: NodeID[] } {
  const asked = new Set(ids);
  const all = chosen(doc, asked, true).filter((id) => canCopy(at(doc, id)));
  const copies = new Map(all.map((id) => [id, newID()]));
  const front = new Map<NodeID | undefined, number>();
  const ops = all.map((id): BoardOp => {
    const n = at(doc, id);
    const frameId = n.frameId && (copies.get(n.frameId) ?? n.frameId);
    const z = frameId && n.frameId !== frameId ? n.z : (front.get(frameId) ?? frontZ(doc, frameId));
    front.set(frameId, z + 1);
    const { frameId: _, item, ...rest } = n;
    const node = { ...rest, id: copies.get(id), x: n.x + dx, y: n.y + dy, z } as BoardNodeInput;
    if (item?.itemId) node.item = { ...item, itemId: item.itemId };
    if (frameId) node.frameId = frameId;
    return { op: "add", node };
  });
  return { ops, ids: all.filter((id) => asked.has(id)).map((id) => copies.get(id) as NodeID) };
}

export type OrderStep = "forward" | "backward" | "front" | "back";

/**
 * Moves things nearer or further among what shares their frame, those chosen keeping their own
 * order. One step passes the next thing they lie over or under, so that every press shows.
 */
export function orderOps(doc: BoardDoc, ids: Iterable<NodeID>, step: OrderStep): BoardOp[] {
  const sets = new Map<NodeID, BoardNodePatch>();
  const groups = new Map<NodeID | undefined, Set<NodeID>>();
  for (const id of chosen(doc, ids)) {
    const frame = at(doc, id).frameId;
    groups.set(frame, (groups.get(frame) ?? new Set()).add(id));
  }
  const inFrame = new Set(doc.paint.flatMap((id) => [...doc.heldBy(id)]));
  for (const [frame, mine] of groups) {
    const row = frame ? [...doc.heldBy(frame)] : doc.paint.filter((id) => !inFrame.has(id));
    const next = reordered(doc, row, mine, step);
    if (next) renumber(doc, next, mine, sets);
  }
  return setOps(doc, sets);
}

/** The row with `mine` moved, or null when nothing moves. */
function reordered(
  doc: BoardDoc,
  row: readonly NodeID[],
  mine: ReadonlySet<NodeID>,
  step: OrderStep,
): NodeID[] | null {
  const moving = row.filter((id) => mine.has(id));
  const rest = row.filter((id) => !mine.has(id));
  const up = step === "forward" || step === "front";
  let place: number;
  if (step === "front") place = rest.length;
  else if (step === "back") place = 0;
  else {
    const area = union(moving.map((id) => at(doc, id))) as Box;
    const touches = (id: NodeID) => {
      const b = at(doc, id);
      return (
        b.x < area.x + area.w && area.x < b.x + b.w && b.y < area.y + area.h && area.y < b.y + b.h
      );
    };
    // Past the outermost of the chosen on that side, then to the first one that touches them.
    const outer = row.indexOf((up ? moving[0] : moving.at(-1)) as NodeID);
    const beyond = rest.filter((id) => (up ? row.indexOf(id) > outer : row.indexOf(id) < outer));
    const passed = up
      ? (beyond.find(touches) ?? beyond[0])
      : (beyond.findLast(touches) ?? beyond.at(-1));
    if (passed === undefined) return null;
    place = rest.indexOf(passed) + (up ? 1 : 0);
  }
  const next = [...rest.slice(0, place), ...moving, ...rest.slice(place)];
  return next.every((id, i) => id === row[i]) ? null : next;
}

/** Numbers for the moved things between their new neighbors; for the whole row when none is left. */
function renumber(
  doc: BoardDoc,
  row: readonly NodeID[],
  mine: ReadonlySet<NodeID>,
  sets: Map<NodeID, BoardNodePatch>,
): void {
  const first = row.findIndex((id) => mine.has(id));
  const count = mine.size;
  const under = row[first - 1];
  const over = row[first + count];
  const lo = under === undefined ? undefined : at(doc, under).z;
  const hi = over === undefined ? undefined : at(doc, over).z;
  let numbers: number[];
  if (lo === undefined && hi === undefined) return;
  if (hi === undefined) numbers = row.slice(first).map((_, i) => Math.floor(lo as number) + 1 + i);
  else if (lo === undefined) numbers = row.slice(0, count).map((_, i) => Math.ceil(hi) - count + i);
  else numbers = Array.from({ length: count }, (_, i) => lo + ((hi - lo) * (i + 1)) / (count + 1));
  const all = [lo ?? -Infinity, ...numbers, hi ?? Infinity];
  const holds =
    all.every((z, i) => i === 0 || z > (all[i - 1] as number)) &&
    numbers.every((z) => Math.abs(z) <= BOARD_COORD_MAX);
  if (holds) for (const [i, z] of numbers.entries()) sets.set(row[first + i] as NodeID, { z });
  else for (const [i, id] of row.entries()) sets.set(id, { z: i + 1 });
}

export type AlignEdge = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** What Align and Distribute move: a thing in a chosen frame goes with it. */
function movable(doc: BoardDoc, ids: Iterable<NodeID>): BoardNode[] {
  const all = new Set(chosen(doc, ids));
  return [...all].map((id) => at(doc, id)).filter((n) => !n.frameId || !all.has(n.frameId));
}

/** Lines things up with the outermost of them; a single one, with the frame it is in. */
export function alignOps(doc: BoardDoc, ids: Iterable<NodeID>, edge: AlignEdge): BoardOp[] {
  const things = movable(doc, ids);
  const only = things.length === 1 ? things[0] : undefined;
  const frame = only?.frameId ? doc.nodes.get(only.frameId) : undefined;
  const area = only ? (frame ? boxOf(frame) : null) : union(things);
  if (!area) return [];
  const moves = new Map<NodeID, { dx: number; dy: number }>();
  for (const n of things) {
    const spare = { x: area.w - n.w, y: area.h - n.h };
    const share =
      edge === "left" || edge === "top" ? 0 : edge === "right" || edge === "bottom" ? 1 : 0.5;
    const across = edge === "left" || edge === "center" || edge === "right";
    moves.set(n.id, {
      dx: across ? area.x + spare.x * share - n.x : 0,
      dy: across ? 0 : area.y + spare.y * share - n.y,
    });
  }
  return moveOps(doc, moves);
}

/** Evens the spaces between three or more things, the first and the last staying where they are. */
export function distributeOps(doc: BoardDoc, ids: Iterable<NodeID>, axis: "x" | "y"): BoardOp[] {
  const side = axis === "x" ? "w" : "h";
  const things = movable(doc, ids).sort(
    (a, b) => a[axis] + a[side] / 2 - b[axis] - b[side] / 2 || (a.id < b.id ? -1 : 1),
  );
  const [first, last] = [things[0], things.at(-1)];
  if (!first || !last || things.length < 3) return [];
  const between = things.slice(1, -1);
  const room =
    last[axis] - (first[axis] + first[side]) - between.reduce((sum, n) => sum + n[side], 0);
  const gap = room / (things.length - 1);
  const moves = new Map<NodeID, { dx: number; dy: number }>();
  let next = first[axis] + first[side] + gap;
  for (const n of between) {
    const d = next - n[axis];
    moves.set(n.id, { dx: axis === "x" ? d : 0, dy: axis === "y" ? d : 0 });
    next += n[side] + gap;
  }
  return moveOps(doc, moves);
}

/** The space a frame keeps around what it is put around, and between its things (a tidy board's). */
export const FRAME_PADDING = 16;

/** A new frame around things. A frame is never in a frame, so frames among them stay as they are. */
export function frameOps(doc: BoardDoc, ids: Iterable<NodeID>, id: NodeID, title = ""): BoardOp[] {
  const things = chosen(doc, ids)
    .map((i) => at(doc, i))
    .filter((n) => !n.frame);
  const area = union(things);
  if (!area) return [];
  const pad = FRAME_PADDING;
  // Where the things stood, so that what was in front of them still is.
  const z = Math.max(...things.map((n) => (n.frameId ? at(doc, n.frameId) : n).z));
  const node: BoardNodeInput = {
    id,
    x: area.x - pad,
    y: area.y - pad,
    w: area.w + pad * 2,
    h: area.h + pad * 2,
    z,
    frame: { title },
  };
  return [
    { op: "add", node },
    ...things.map((n): BoardOp => ({ op: "set", id: n.id, set: { frameId: id } })),
  ];
}

/** A frame drawn by hand: it holds what lies wholly inside it and is in no frame yet. */
export function drawnFrameOps(doc: BoardDoc, id: NodeID, box: Box, title = ""): BoardOp[] {
  const inside = doc.paint
    .map((i) => at(doc, i))
    .filter((n) => !n.frame && n.frameId === undefined && containsBox(box, n));
  const z = inside.length > 0 ? Math.min(...inside.map((n) => n.z)) : undefined;
  return [
    { op: "add", node: { id, ...boxOf(box), ...(z === undefined ? {} : { z }), frame: { title } } },
    ...inside.map((n): BoardOp => ({ op: "set", id: n.id, set: { frameId: id } })),
  ];
}

/** Face, size, weight, alignment and ink of every text among the things. */
export function styleOps(doc: BoardDoc, ids: Iterable<NodeID>, text: BoardTextPatch): BoardOp[] {
  const sets = new Map<NodeID, BoardNodePatch>();
  for (const id of chosen(doc, ids)) if (at(doc, id).text) sets.set(id, { text });
  return setOps(doc, sets);
}

/** A color as large as a new one is, and the row a picture's own colors make under it. */
export const NEW_COLOR = { w: 74, h: 102 };
export function swatchBoxes(count: number, at: Point | Box): Box[] {
  const gap = FRAME_PADDING;
  const under = "w" in at ? at : undefined;
  const room = under ? (under.w - gap * (count - 1)) / count : NEW_COLOR.w;
  const w = Math.min(NEW_COLOR.w, Math.max(24, room));
  const { h } = NEW_COLOR;
  const wide = count * (w + gap) - gap;
  const x = under ? under.x : Math.round(at.x - wide / 2);
  const y = under ? under.y + under.h + gap : Math.round(at.y - h / 2);
  return Array.from({ length: count }, (_, i) => ({ x: x + i * (w + gap), y, w, h }));
}

/**
 * A size changed with the keys: the right or the bottom edge of one thing, an arrow's head, or
 * several in step from their top left. `boxOf` is the box a thing really takes.
 */
export function sizeOps(
  doc: BoardDoc,
  ids: Iterable<NodeID>,
  dx: number,
  dy: number,
  boxOf: (n: BoardNode) => Box,
): BoardOp[] {
  const things = chosen(doc, ids).map((id) => at(doc, id));
  const area = union(things.map(boxOf));
  const [only] = things;
  if (!area || !only) return [];
  const sets = new Map<NodeID, BoardNodePatch>();
  if (things.length === 1 && only.arrow) {
    const { from, to } = arrowOf(only, only.arrow);
    const { box, start } = boxOfArrow(from, { x: to.x + dx, y: to.y + dy });
    sets.set(only.id, { ...box, arrow: { start } });
    return setOps(doc, sets);
  }
  let w = Math.max(MIN_SIDE, area.w + dx);
  let h = Math.max(MIN_SIDE, area.h + dy);
  if (things.length > 1 || keepsShape(only, doc)) {
    const k = dx !== 0 ? w / area.w : h / area.h;
    [w, h] = [area.w * k, area.h * k];
    if (Math.min(w, h) < MIN_SIDE) return [];
  }
  for (const id of chosen(doc, ids, things.length > 1)) {
    const n = at(doc, id);
    const b = scaledWith(boxOf(n), area, { ...area, w, h });
    sets.set(id, n.text ? { x: b.x, y: b.y, w: b.w } : b);
  }
  return setOps(doc, sets);
}

/** Whether a thing keeps its shape when a corner is pulled. */
export const keepsShape = (n: BoardNode, doc: BoardDoc) =>
  n.item !== undefined && (n.item.itemId === undefined || hasPicture(doc.itemOf(n)));
