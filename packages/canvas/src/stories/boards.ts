/** Sample board documents for stories and interaction tests. */

import type { BoardDoc, CanvasNode, NodeId } from "../model.ts";
import { int, rng } from "../testing/gen.ts";
import { artFor } from "./art.ts";

function image(
  id: NodeId,
  item: number,
  box: [x: number, y: number, w: number, h?: number],
  parent: NodeId | null,
) {
  const a = artFor(item);
  const [x, y, w] = box;
  const h = box[3] ?? Math.round((w * a.h) / a.w);
  return {
    id,
    kind: "image",
    itemId: `item-${item}`,
    naturalWidth: w * 4,
    naturalHeight: h * 4,
    x,
    y,
    w,
    h,
    rotation: 0,
    parent,
  } satisfies CanvasNode;
}

function doc(nodes: CanvasNode[]): BoardDoc {
  return {
    version: 1,
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    order: nodes.map((n) => n.id),
  };
}

/**
 * The reference layout: a frame holding a few items and two lines of text, with loose items
 * beside it. Laid out for a 1280 x 800 view at 100%.
 */
export function sampleBoard(): BoardDoc {
  return doc([
    {
      id: "frame",
      kind: "frame",
      title: "Spring identity · v1",
      x: 96,
      y: 96,
      w: 720,
      h: 480,
      rotation: 0,
      parent: null,
    },
    image("poster", 0, [128, 128, 200, 248], "frame"),
    image("type", 1, [352, 128, 200, 184], "frame"),
    image("stripes", 2, [576, 128, 208, 184], "frame"),
    image("palette", 6, [352, 336, 432, 120], "frame"),
    {
      id: "heading",
      kind: "text",
      text: "Modules, not motifs",
      style: "title",
      x: 128,
      y: 408,
      w: 200,
      h: 24,
      rotation: 0,
      parent: "frame",
    },
    {
      id: "body",
      kind: "text",
      text: "Every mark sits on a 64 px module. A display serif for headlines, a quiet grotesk for the rest.",
      style: "body",
      x: 128,
      y: 440,
      w: 200,
      h: 100,
      rotation: 0,
      parent: "frame",
    },
    image("sign", 3, [880, 112, 240, 150], null),
    image("facade", 4, [880, 320, 200, 250], null),
    image("tile", 5, [1104, 360, 120, 120], null),
    {
      id: "note",
      kind: "text",
      text: "Loose references",
      style: "body",
      x: 880,
      y: 600,
      w: 200,
      h: 20,
      rotation: 0,
      parent: null,
    },
  ]);
}

/**
 * A board of `count` images in a loose grid (cells of 280 x 330, sizes and offsets jittered)
 * with four frames, each owning the images in a 4 x 3 block of cells.
 */
export function largeBoard(count = 300): BoardDoc {
  const r = rng(20261113);
  const cols = Math.max(4, Math.ceil(Math.sqrt(count * 1.3)));
  const blocks = [
    [0, 0],
    [5, 0],
    [0, 4],
    [5, 4],
  ] as const;
  const frames: CanvasNode[] = blocks.map(([c, row], f) => ({
    id: `frame-${f}`,
    kind: "frame",
    title: `Group ${f + 1}`,
    x: c * 280 - 24,
    y: row * 330 - 24,
    w: 4 * 280 + 8,
    h: 3 * 330 + 8,
    rotation: 0,
    parent: null,
  }));
  const nodes: CanvasNode[] = [...frames];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const a = artFor(i);
    const w = int(r, 170, 240);
    const h = Math.min(290, Math.round((w * a.h) / a.w));
    const x = col * 280 + int(r, 0, 240 - w);
    const y = row * 330 + int(r, 0, 290 - h);
    const f = blocks.findIndex(([c, rw]) => col >= c && col < c + 4 && row >= rw && row < rw + 3);
    nodes.push(image(`img-${i}`, i, [x, y, w, h], f >= 0 ? `frame-${f}` : null));
  }
  return doc(nodes);
}
