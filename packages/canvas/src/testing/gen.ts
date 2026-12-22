/** Seeded boards and changes for tests and the large stories (mulberry32, no dependency). */

import type { BoardNodeInput, BoardOp } from "@squurl/api/types";
import type { BoardDoc, BoardItem, BoardNode, ItemID, NodeID } from "../model.ts";

export type Rng = () => number;

export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const int = (r: Rng, min: number, max: number): number =>
  min + Math.floor(r() * (max - min + 1));
export const pick = <T>(r: Rng, xs: readonly T[]): T => xs[int(r, 0, xs.length - 1)] as T;

export const nid = (s: string) => s as NodeID;
export const iid = (s: string) => s as ItemID;

export const item = (id: string, width = 400, height = 300): BoardItem => ({
  id: iid(id),
  kind: "image",
  width,
  height,
});

type Loose = Partial<Omit<BoardNode, "id" | "frameId">> & { frameId?: string };

/** A thing with whatever is not said left at something plain. */
export function thing(id: string, over: Loose = {}): BoardNode {
  const { frameId, ...rest } = over;
  const plain = !rest.item && !rest.text && !rest.color && !rest.arrow && !rest.frame;
  return {
    id: nid(id),
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    z: 1,
    ...(plain ? { color: { color: "#336699" } } : {}),
    ...rest,
    ...(frameId ? { frameId: nid(frameId) } : {}),
  };
}

export const adding = (n: BoardNode): BoardOp => ({ op: "add", node: n as BoardNodeInput });

export const words = (text: string): NonNullable<BoardNode["text"]> => ({
  text,
  face: "sans",
  size: "m",
  bold: false,
  align: "left",
  muted: false,
});

/** A change a client could make to the board as it knows it. */
export function randomOps(r: Rng, doc: BoardDoc, newID: () => NodeID): BoardOp[] {
  const ids = [...doc.nodes.keys()];
  const frames = ids.filter((id) => doc.nodes.get(id)?.frame);
  const out: BoardOp[] = [];
  for (let i = int(r, 1, 3); i > 0; i--) {
    const roll = r();
    const id = ids.length > 0 ? pick(r, ids) : undefined;
    const box = {
      x: int(r, -500, 500),
      y: int(r, -500, 500),
      w: int(r, 8, 300),
      h: int(r, 8, 300),
    };
    if (!id || roll < 0.2) {
      const kind = r() < 0.3 ? { frame: { title: "F" } } : { color: { color: "#102030" } };
      out.push({ op: "add", node: { id: newID(), ...box, ...kind } });
    } else if (roll < 0.3) out.push({ op: "remove", id });
    else if (roll < 0.6) out.push({ op: "set", id, set: { x: box.x, y: box.y } });
    else if (roll < 0.75) out.push({ op: "set", id, set: { w: box.w, h: box.h } });
    else if (roll < 0.85) out.push({ op: "set", id, set: { z: r() * 10 } });
    else if (!doc.nodes.get(id)?.frame) {
      const frameId = frames.length > 0 && r() < 0.7 ? pick(r, frames) : null;
      out.push({ op: "set", id, set: { frameId } });
    }
  }
  return out;
}
