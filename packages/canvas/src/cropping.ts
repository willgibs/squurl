/** Crop mode: the picture moves under its box, the edges and corners cut it, and one command ends it. */

import { cropUnder, filledPart, wholePicture, withinPicture } from "./crop.ts";
import { screenPixels } from "./density.ts";
import type { DrawItem, ItemFace } from "./faces.ts";
import { clamp, containsPoint, type Handle } from "./geometry.ts";
import { CropGesture } from "./gestures.ts";
import {
  type BoardDoc,
  type BoardItem,
  type BoardNode,
  type Box,
  boxOf,
  canCrop,
  type NodeID,
  type Point,
} from "./model.ts";
import { type BoardNodePatch, type BoardOp, MIN_SIDE } from "./ops.ts";
import { div, type Gesture, type Stage } from "./stage.ts";

/**
 * Where the whole picture of a thing lies. Null for one that cannot be cropped. `isWhole`: whether an
 * item's picture is never cut to its box (`BoardViewOptions.whole`).
 */
export function pictureUnder(
  doc: BoardDoc,
  n: BoardNode,
  isWhole: (item: BoardItem) => boolean,
): Box | null {
  const item = doc.itemOf(n);
  if (!canCrop(item)) return null;
  const [crop, ratio] = [n.item?.crop, item.width / item.height];
  return wholePicture(filledPart(boxOf(n), crop, ratio, isWhole(item)), crop, ratio);
}

export class Cropping {
  readonly id: NodeID;
  picture: Box;
  set: BoardNodePatch = {};

  constructor(id: NodeID, picture: Box) {
    this.id = id;
    this.picture = picture;
  }

  /** Whether part of the picture is cut away, as it is laid now. */
  cuts(doc: BoardDoc): boolean {
    const set = this.set.item?.crop;
    return (set === undefined ? doc.get(this.id)?.item?.crop : set) != null;
  }

  laying(): BoardOp {
    return { op: "set", id: this.id, set: this.set };
  }

  /** A drag that starts on a handle, or on the picture itself; null for one beside it. */
  press(
    stage: Stage,
    at: Point,
    on: Point,
    handle: Handle | undefined,
    changed: () => void,
  ): (() => Gesture) | null {
    if (!handle && !containsPoint(this.picture, on)) return null;
    return () =>
      new CropGesture(stage, at, this.id, handle ?? "picture", (set, picture) => {
        this.set = { ...this.set, ...set };
        this.picture = picture;
        changed();
      });
  }

  /** The arrow keys: the picture under its box, or with `edges` the box's right and bottom. */
  nudge(n: BoardNode, dx: number, dy: number, edges: boolean): void {
    let { picture } = this;
    // Of a box the picture does not fill, only what it fills can be cut.
    let box = withinPicture(boxOf(n), picture);
    if (edges) {
      const [w, h] = [Math.max(MIN_SIDE, box.w + dx), Math.max(MIN_SIDE, box.h + dy)];
      box = withinPicture({ ...box, w, h }, picture);
    } else {
      const x = clamp(picture.x + dx, box.x + box.w - picture.w, box.x);
      const y = clamp(picture.y + dy, box.y + box.h - picture.h, box.y);
      picture = { ...picture, x, y };
    }
    this.picture = picture;
    this.set = { ...box, item: { crop: cropUnder(box, picture) } };
  }
}

/** The whole of a picture being cropped, faint behind the part that stays. */
export class Behind {
  readonly root = div("sq-board__behind");
  readonly #draw: DrawItem;
  #face: { id: NodeID; face: ItemFace } | null = null;

  constructor(draw: DrawItem) {
    this.#draw = draw;
    this.root.setAttribute("aria-hidden", "true");
    this.root.hidden = true;
  }

  show(what: { id: NodeID; picture: Box } | null, doc: BoardDoc, zoom: number): void {
    const n = what && doc.get(what.id);
    const itemId = n?.item?.itemId;
    if (!what || !n || !itemId) {
      if (this.#face) this.clear();
      return;
    }
    const { x, y, w, h } = what.picture;
    const s = this.root.style;
    s.transform = `translate(${x}px, ${y}px)`;
    s.width = `${w}px`;
    s.height = `${h}px`;
    s.zIndex = String(doc.nodes.size + 1);
    if (this.#face?.id === n.id) return;
    this.clear();
    const inner = div("sq-node__face");
    this.root.append(inner);
    const pixels = Math.max(w, h) * zoom * screenPixels();
    const place = { id: n.id, itemId, item: doc.itemOf(n), crop: undefined, w, h, pixels };
    this.#face = { id: n.id, face: this.#draw(inner, place) };
    this.root.hidden = false;
  }

  clear(): void {
    this.#face?.face.remove();
    this.#face = null;
    this.root.replaceChildren();
    this.root.hidden = true;
  }
}
