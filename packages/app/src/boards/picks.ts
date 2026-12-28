// What somebody picked while a board was presented: which part of the board each is, how they stand
// together in the window at the end, and the board that is made of them. Nothing of it is kept.
import type { ActivityID, BoardsCreateResult, NodeID } from "@squurl/api/types";
import {
  type BoardDoc,
  type BoardNode,
  type BoardOp,
  type Box,
  containsBox,
  copyOps,
  inflate,
  type PresentingState,
  type Size,
} from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";

/** A stop of the show as it filled the window: a frame, a step along a long one, or a picture. */
export interface Picked {
  key: string;
  id: NodeID | null;
  step: number;
  /** Where in the show it was. */
  at: number;
  title: string | null;
  box: Box;
  /** How large it was shown, which it is not larger than among the others. */
  zoom: number;
  framed: boolean;
  things: readonly NodeID[];
}

/** Around a step, whose box ends where its pictures do, as a share of its shorter side. */
const AROUND = 0.08;

export const pickOf = (s: PresentingState): Picked => ({
  key: `${s.id} ${s.step}`,
  id: s.id,
  step: s.step,
  at: s.at,
  title: s.title,
  box: s.step > 0 ? inflate(s.box, Math.min(s.box.w, s.box.h) * AROUND) : s.box,
  zoom: s.zoom,
  framed: s.framed,
  things: s.things,
});

/** With this one, or without it if it was there; as they are shown, whenever they were picked. */
export function toggled(picks: readonly Picked[], pick: Picked): Picked[] {
  const others = picks.filter((p) => p.key !== pick.key);
  if (others.length < picks.length) return others;
  return [...others, pick].sort((a, b) => a.at - b.at || a.step - b.step);
}

/** What of the board is seen in one, back to front; nothing once all of it is gone. */
export function seenIn(doc: BoardDoc, pick: Picked): BoardNode[] {
  const things = new Set(pick.things.filter((id) => doc.get(id)));
  if (things.size === 0) return [];
  const frame = (n: BoardNode) =>
    n.frame && (n.id === pick.id ? pick.step === 0 : containsBox(pick.box, n));
  return doc.paint.flatMap((id) => {
    const n = doc.get(id);
    return n && (things.has(id) || frame(n)) ? [n] : [];
  });
}

// ------------------------------------------------------------- standing together

interface Shape {
  w: number;
  h: number;
  /** The most px for one of its own. */
  zoom: number;
}

/**
 * Rows that fill a window as well as they can, in the order they came. A row is as high as the
 * others unless what is in it is too wide for that; none is larger than it was shown.
 */
export function standTogether(shapes: readonly Shape[], room: Size, gap: number): Box[] {
  const total = shapes.reduce((sum, s) => sum + s.w / s.h, 0);
  let best: { boxes: Box[]; score: number } = { boxes: [], score: -1 };
  for (let count = 1; count <= shapes.length; count++) {
    const rows: Shape[][] = Array.from({ length: count }, () => []);
    let before = 0;
    for (const s of shapes) {
      const wide = s.w / s.h;
      rows[Math.min(count - 1, Math.floor(((before + wide / 2) / total) * count))]?.push(s);
      before += wide;
    }
    const boxes = laidIn(
      rows.filter((r) => r.length > 0),
      room,
      gap,
    );
    const score = boxes.reduce((sum, b) => sum + Math.sqrt(b.w * b.h), 0);
    if (score > best.score) best = { boxes, score };
  }
  return best.boxes;
}

function laidIn(rows: readonly Shape[][], room: Size, gap: number): Box[] {
  const high = room.h - gap * (rows.length - 1);
  if (high <= 0) return [];
  const most = rows.map((row) => {
    const width = Math.max(1, room.w - gap * (row.length - 1));
    const wide = row.reduce((sum, s) => sum + s.w / s.h, 0);
    return Math.min(width / wide, Math.max(...row.map((s) => s.h * s.zoom)));
  });
  // The rows that are less high than an equal share leave the rest to the others.
  let left = high;
  let each = high;
  for (const [i, h] of [...most].sort((a, b) => a - b).entries()) {
    each = left / (rows.length - i);
    if (h >= each) break;
    left -= h;
    each = h;
  }
  const heights = most.map((h) => Math.min(h, Math.max(each, 0)));
  let y = (room.h - heights.reduce((a, b) => a + b, gap * (rows.length - 1))) / 2;
  return rows.flatMap((row, i) => {
    const h = heights[i] as number;
    const sizes = row.map((s) => {
      const zoom = Math.min(h / s.h, s.zoom);
      return { w: s.w * zoom, h: s.h * zoom };
    });
    let x = (room.w - sizes.reduce((sum, s) => sum + s.w, gap * (row.length - 1))) / 2;
    const top = y;
    y += h + gap;
    return sizes.map((s) => {
      const box = { x, y: top + (h - s.h) / 2, ...s };
      x += s.w + gap;
      return box;
    });
  });
}

// ------------------------------------------------------------------ a board of them

/** Between them on their own board, in its px. */
const APART = 80;

/**
 * Copies of the picks with all that was seen in them, as they stood, side by side in rows from the
 * top left. A step along a long frame gets a frame of its own, so that each is a page of the PDF.
 */
export function boardOf(
  doc: BoardDoc,
  picks: readonly Picked[],
  newID: () => NodeID,
): readonly BoardOp[] {
  const area = picks.reduce((sum, { box }) => sum + (box.w + APART) * (box.h + APART), 0);
  const across = Math.max(Math.sqrt(area * 2.2), ...picks.map((p) => p.box.w));
  let [x, y, high, front] = [0, 0, 0, 0];
  return picks.flatMap((pick): BoardOp[] => {
    const seen = seenIn(doc, pick);
    if (seen.length === 0) return [];
    const { box } = pick;
    if (x > 0 && x + box.w > across) {
      x = 0;
      y += high + APART;
      high = 0;
    }
    const [dx, dy] = [x - box.x, y - box.y];
    x += box.w + APART;
    high = Math.max(high, box.h);

    const step = pick.framed && pick.step > 0 ? newID() : null;
    const { ops } = copyOps(
      doc,
      seen.map((n) => n.id),
      newID,
      dx,
      dy,
    );
    const made = new Set(ops.flatMap((op) => (op.op === "add" ? (op.node.id ?? []) : [])));
    const copies = ops.flatMap((op): BoardOp[] => {
      if (op.op !== "add") return [];
      const { frameId, ...node } = op.node;
      // A frame that did not come along holds nothing there.
      const holds = frameId && made.has(frameId) ? frameId : step && !node.frame ? step : null;
      return [{ op: "add", node: { ...node, ...(holds ? { frameId: holds } : { z: front++ }) } }];
    });
    if (!step) return copies;
    const title = pick.title ?? "";
    const frame = { id: step, x: box.x + dx, y: box.y + dy, w: box.w, h: box.h, z: front++ };
    return [{ op: "add", node: { ...frame, frame: { title } } }, ...copies];
  });
}

/** A board that was just made, with these things on it. One that cannot take them does not stay. */
export async function withThings(
  client: CoreClient,
  made: BoardsCreateResult,
  things: readonly BoardOp[] = [],
): Promise<BoardsCreateResult & { putOn?: ActivityID | null }> {
  if (things.length === 0) return made;
  const { id } = made.board;
  try {
    const { activityId } = await client.call("boards.applyOps", { id, ops: [...things] });
    return { ...made, ...(await client.call("boards.get", { id })), putOn: activityId };
  } catch (error) {
    await client.call("boards.trash", { ids: [id] }).catch(() => {});
    throw error;
  }
}
