// What a frame that grows promises about what is below it, on boards of any shape, read from the
// board alone: nothing that lay free is covered; what moves goes straight down, by no more than is
// needed, whole; the rest goes with what it is nearest to; what was laid over the frame stays; both
// ends of an arrow keep their places; and one undo takes all of it back.
import type { ActivityID, BoardID, BoardNode, ItemID, ResponseEnvelope } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

const lib = new MockLibrary({ items: 40 });
const app = lib.connect({ kind: "app", name: "Squurl" });
async function call<T>(command: string, params: unknown): Promise<T> {
  const r = (await app.handle({ v: 1, id: "r", command, params })) as ResponseEnvelope;
  if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
  return r.result as T;
}
interface Changed {
  activityId: ActivityID | null;
  nodes: BoardNode[];
}

let seed = 0;
const random = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const some = (from: number, to: number) => Math.round((from + random() * (to - from)) * 100) / 100;
const times = <T>(n: number, make: () => T): T[] => Array.from({ length: Math.floor(n) }, make);

type Box = Pick<BoardNode, "x" | "y" | "w" | "h">;
const near = 0.03;
const isOver = (a: Box, b: Box, off = -near) =>
  a.x < b.x + b.w + off && b.x < a.x + a.w + off && a.y < b.y + b.h + off && b.y < a.y + a.h + off;
const isIn = (at: number, long: number, from: number, room: number) =>
  at >= from && at + long <= from + room;
/** How far two boxes are apart, to a whole pixel. */
const apart = (a: Box, b: Box) =>
  Math.round(
    Math.hypot(
      Math.max(b.x - a.x - a.w, a.x - b.x - b.w, 0),
      Math.max(b.y - a.y - a.h, a.y - b.y - b.h, 0),
    ),
  );
const isBelow = (a: Box, b: Box) => a.y >= b.y + b.h - near;
const isAcross = (a: Box, b: Box, off = near) => a.x < b.x + b.w - off && b.x < a.x + a.w - off;
/** Where an arrow starts, and where its head is. */
const ends = ({ x, y, w, h, arrow }: BoardNode): [Box, Box] => {
  const [left, top] = [arrow?.start.endsWith("left"), arrow?.start.startsWith("top")];
  return [
    { x: left ? x : x + w, y: top ? y : y + h, w: 0, h: 0 },
    { x: left ? x + w : x, y: top ? y + h : y, w: 0, h: 0 },
  ];
};

test("four hundred boards with a frame that grows over what is below it", async () => {
  const { rows } = await call<{ rows: [ItemID][] }>("items.query", { filter: {} });
  const item = () => ({ itemId: (rows[Math.floor(random() * rows.length)] as [ItemID])[0] });
  const cases = Array.from({ length: 5 }, () => new Set<number>());
  type Boards = Set<number>;
  const [moved, chained, stayed, stretched, held] = cases as [
    Boards,
    Boards,
    Boards,
    Boards,
    Boards,
  ];
  for (let n = 1; n <= 400; n++) {
    seed = n;
    const { board } = await call<{ board: { id: BoardID } }>("boards.create", { name: `R${n}` });
    const add = async (nodes: object[]) => {
      const ops = nodes.map((node) => ({ op: "add", node }));
      return ops.length > 0
        ? (await call<Changed>("boards.applyOps", { id: board.id, ops })).nodes
        : [];
    };
    const [wide, deep] = [some(600, 2400), some(500, 3000)];
    const place = () => ({ x: some(-500, wide), y: some(0, deep), z: Math.floor(some(1, 9)) });
    const box = { x: 0, y: 0, w: some(200, 900), h: some(120, 400), z: 0 };
    const [frame] = (await add([{ ...box, frame: { title: "Grows" } }])) as [BoardNode];
    const color = { color: "#223344" };
    const others = await add([
      // On most boards something right beside the frame, and something right below it.
      ...times(some(0, 2.5), () => ({
        ...{ x: box.w + some(8, 50), y: some(-90, box.h - 10), z: 2 },
        ...{ w: some(60, 300), h: some(60, 300), color },
      })),
      ...times(some(0, 2.5), () => ({
        ...{ x: some(0, box.w), y: box.h + some(8, 60), z: 2 },
        ...{ w: some(60, box.w), h: some(60, 300), color },
      })),
      ...times(some(0, 4), () => ({
        ...place(),
        w: some(120, 500),
        h: some(80, 400),
        frame: { title: random() < 0.5 ? "Below" : "" },
      })),
      ...times(some(0, 14), () => ({ ...place(), w: some(60, 380), item: item() })),
      ...times(some(0, 6), () => ({
        ...place(),
        w: some(20, 300),
        h: some(15, 90),
        text: { text: "words" },
      })),
      ...times(some(0, 4), () => ({
        ...place(),
        w: some(0, 400),
        h: some(0, 300),
        arrow: { start: random() < 0.5 ? "top_left" : "bottom_left" },
      })),
    ]);
    // Things close to others: captions, the next in a row or a column.
    const next = await add(
      times(some(0, 12), () => others[some(0, 19) | 0]).flatMap((o) => {
        if (!o || o.arrow) return [];
        const [w, h, off] = [some(20, 260), some(15, 200), some(3, 46)];
        const [x, y] = random() < 0.5 ? [o.x + o.w + off, o.y] : [o.x, o.y + o.h + off];
        return [{ x, y, w, h, z: 3, color: { color: "#663399" } }];
      }),
    );
    // Arrows from the middle of one thing to the middle of another, or to the open. The frame that
    // grows is one of them, and a frame may hold an arrow.
    const middle = (b: BoardNode) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const any = [frame, ...others, ...next].filter((o) => !o.arrow);
    const frames = any.filter((o) => o.frame);
    const ways = times(some(0, 7), () => [any[some(0, 6) | 0], any[some(0, 12) | 0]]);
    await add(
      ways.flatMap(([a, b]) => {
        if (!a || !b) return [];
        const [from, to] = [middle(a), random() < 0.2 ? place() : middle(b)];
        const holder = random() < 0.3 ? frames[some(0, frames.length - 0.01) | 0] : undefined;
        const start = `${from.y <= to.y ? "top" : "bottom"}_${from.x <= to.x ? "left" : "right"}`;
        const [w, h] = [Math.abs(from.x - to.x), Math.abs(from.y - to.y)];
        const [x, y] = [Math.min(from.x, to.x), Math.min(from.y, to.y)];
        const frameId = holder && { frameId: holder.id };
        return [{ x, y, w, h, z: 20, ...frameId, arrow: { start, bend: 0.2 } }];
      }),
    );
    // What the frames hold, some of it reaching out at the side or below.
    await add([
      ...frames
        .filter((o) => o !== frame)
        .flatMap((o) =>
          times(some(0, 4), () => ({
            x: some(o.x - 40, o.x + o.w),
            y: some(o.y, o.y + o.h),
            w: some(30, 160),
            h: some(30, 160),
            frameId: o.id,
            color: { color: "#336699" },
          })),
        ),
      ...times(some(1, 9), () => ({
        x: some(0, box.w * 0.7),
        y: some(0, box.h * 0.7),
        w: some(60, 300),
        frameId: frame.id,
        item: item(),
      })),
    ]);
    const read = async () => (await call<{ nodes: BoardNode[] }>("boards.get", board)).nodes;
    const before = await read();
    const gap = [16, 0, 40, 90][n % 4] as number;
    const layout = (["rows", "columns", "grid"] as const)[n % 3];
    const inside = before.filter((b) => b.frameId === frame.id).map((b) => b.id);
    const arrange = { id: board.id, nodeIds: inside, layout, gap };
    const itemIds = rows.slice(0, some(1, 12)).map(([id]) => id);
    const change = await (n % 2 === 0
      ? call<Changed>("boards.arrange", arrange)
      : call<Changed>("boards.addItems", {
          id: board.id,
          itemIds,
          frameId: frame.id,
          layout,
          gap,
        }));
    const after = await read();

    // Everything outside the frame but the arrows, with how far it went.
    const now = new Map(after.map((b) => [b.id, b]));
    const own = (b: BoardNode) => b.id === frame.id || b.frameId === frame.id;
    const out = before.filter((b) => !own(b) && !b.arrow);
    const went = (b: BoardNode) => Math.round(((now.get(b.id) as BoardNode).y - b.y) * 100) / 100;
    for (const b of out) {
      expect({ ...now.get(b.id), y: 0 }, `board ${n}: only down`).toEqual({ ...b, y: 0 });
      expect(went(b), `board ${n}: up`).toBeGreaterThanOrEqual(0);
      const holder = out.find((o) => o.id === b.frameId);
      if (!holder) continue;
      expect(went(b), `board ${n}: left its frame`).toBeCloseTo(went(holder), 5);
      if (went(b) > 0) held.add(n);
    }
    const old = before.find((b) => b.id === frame.id) as BoardNode;
    const grown = now.get(frame.id) as BoardNode;
    const edge = old.y + old.h;
    const top = (b: BoardNode) => out.find((o) => o.id === b.frameId) ?? b;
    // What began above the edge stays, but for what something that reaches out of a frame meets.
    const isReaching = out.some((o) => {
      const on = top(o);
      return !(isIn(o.x, o.w, on.x, on.w) && isIn(o.y, o.h, on.y, on.h));
    });
    for (const b of out)
      if (top(b).y < edge - near && !isReaching) expect(went(b), `board ${n}: beside`).toBe(0);

    // A frame's title is one more box.
    const boxes = out.flatMap((b) => {
      const by = went(b);
      const title = { x: b.x, y: b.y - 34, w: b.w, h: 34 };
      return [b, ...(b.frame?.title ? [title] : [])].map((box) => ({
        of: b,
        by,
        was: box as Box,
        is: { ...box, y: box.y + by } as Box,
      }));
    });
    // An arrow with neither end at anything is a thing like the others.
    const arrows = before.filter((b) => b.arrow);
    const isAtSome = (b: BoardNode) =>
      ends(b).some((e) => apart(old, e) < 50 || boxes.some((t) => apart(t.was, e) < 50));
    const alone = arrows.filter((b) => !b.frameId && !isAtSome(b));
    for (const b of alone) {
      const by = went(b);
      boxes.push({ of: b, by, was: b, is: { ...b, y: b.y + by } });
    }
    const least = (a: number) => Math.min(a, gap) - near;
    for (const b of boxes) {
      // A frame that lay on this one, or under it, stays with all that it holds.
      const lay = boxes.some((c) => top(c.of) === top(b.of) && isOver(c.was, old));
      expect(lay || !isOver(b.is, grown), `board ${n}: covered`).toBe(true);
      for (const a of boxes) {
        if (a.by === b.by) continue;
        // Did one lie on the other before, or on the frame that holds it, or on what is in that?
        const boxesOf = (n: BoardNode) => boxes.filter((c) => top(c.of) === top(n));
        const lay = () =>
          boxesOf(a.of).some((c) => boxesOf(b.of).some((d) => isOver(c.was, d.was)));
        if (isOver(a.is, b.is)) expect(lay(), `board ${n}: newly over`).toBe(true);
        if (isAcross(a.was, b.was) && isBelow(b.was, a.was) && b.by > 0 && !lay()) {
          const off = b.is.y - a.is.y - a.is.h;
          expect(off, `board ${n}: too near`).toBeGreaterThan(least(b.was.y - a.was.y - a.was.h));
        }
        // What moves and stands together goes together.
        if (a.by > 0 && b.by > 0)
          expect(apart(a.was, b.was), `board ${n}: apart`).toBeGreaterThan(47);
      }
      if (b.by > 0) moved.add(n);
    }

    // What no box pushed goes with what it is nearest to, and with what moves when as near to both.
    const loose = arrows.filter((b) => went(b) > 0 && (now.get(b.id) as BoardNode).h === b.h);
    const pushers = [
      { was: old as Box, is: grown as Box },
      ...boxes.filter((b) => b.by > 0),
      ...loose.map((b) => ({ was: b as Box, is: now.get(b.id) as Box })),
    ];
    const isPushed = (b: { was: Box; is: Box }) =>
      pushers.some((p) => {
        if (p.was === b.was || !isAcross(p.was, b.was, 0)) return false;
        const was = b.was.y - p.was.y - p.was.h;
        return Math.abs(b.is.y - p.is.y - p.is.h - Math.min(was, gap)) < near;
      });
    // Had it stayed, something would have come too near to it.
    const isInTheWay = ({ was: b }: { was: Box }) =>
      pushers.some(({ was: p, is }) => {
        const off = Math.max(0, b.y - p.y - p.h - gap);
        const far = is.y + is.h - p.y - p.h;
        return p !== b && isAcross(p, b, 0) && b.y + b.h > p.y + p.h && far - off > near;
      });
    // An arrow to nothing is one with the thing it comes from.
    const isDrawnFrom = ({ was }: { was: Box }) =>
      loose.some((b) => isInTheWay({ was: b }) && ends(b).some((e) => apart(e, was) < 48));
    for (const id of new Set(boxes.map((b) => top(b.of)))) {
      const mine = boxes.filter((b) => top(b.of) === id);
      const rest = boxes.filter((b) => top(b.of) !== id);
      const to = (some: typeof boxes) =>
        Math.min(...some.flatMap((o) => mine.map((b) => apart(o.was, b.was))));
      const [moving, staying] = [to(rest.filter((b) => b.by > 0)), to(rest.filter((b) => !b.by))];
      if (id.y < edge || Math.min(moving, staying) > 46) continue;
      if (mine[0]?.by === 0) {
        expect(staying, `board ${n}: left`).toBeLessThan(moving);
        if (moving < 47) stayed.add(n);
      } else if (!mine.some(isInTheWay) && !mine.some(isDrawnFrom)) {
        expect(moving, `board ${n}: pulled`).toBeLessThanOrEqual(staying);
      }
    }
    // No further than needed: of all that goes one distance, one touches what pushed it.
    for (const far of new Set(boxes.filter((b) => b.by > 0).map((b) => b.by))) {
      const mine = [
        ...boxes.filter((b) => b.by === far),
        ...loose.map((b) => ({ was: b as Box, is: now.get(b.id) as Box })),
      ];
      expect(mine.some(isPushed), `board ${n}: ${far} for nothing`).toBe(true);
      if (Math.max(...boxes.map((b) => b.by)) > far) chained.add(n);
    }

    // Each end of an arrow keeps its place at what it is at.
    for (const b of arrows) {
      const is = now.get(b.id) as BoardNode;
      const same = { y: 0, h: 0, z: 0, arrow: b.arrow?.bend };
      expect({ ...is, ...same, arrow: is.arrow?.bend }, `board ${n}: arrow`).toEqual({
        ...b,
        ...same,
      });
      // One the frame holds never comes to lie under what it holds: it goes in front instead.
      const isHeld = b.frameId === frame.id;
      if (!isHeld) expect(is.z, `board ${n}: order`).toBe(b.z);
      else if (is.h !== b.h) {
        const above = after.filter((o) => o.frameId === frame.id && !o.arrow && o.z > is.z);
        expect(
          above.some((o) => isOver(o, is)),
          `board ${n}: arrow hidden`,
        ).toBe(false);
      }
      const long = (a: BoardNode) => Math.hypot(a.w, a.h);
      expect(long(is), `board ${n}: short`).toBeGreaterThan(Math.min(24, long(b)) - near);
      const at = ends(b).map((e) => boxes.filter((t) => !t.of.arrow && isOver(t.was, e, near)));
      if (!ends(b).every((e, i) => at[i]?.length || isOver(old, e, 0))) continue;
      const far = ends(is).map((e, i) => e.y - (ends(b)[i] as Box).y) as [number, number];
      const keeps = far.every((f, i) =>
        (at[i]?.length ? at[i].map((t) => t.by) : [0]).some((by) => Math.abs(by - f) < near),
      );
      // But for one squeezed between two things that came together.
      if (!keeps) expect(long(is), `board ${n}: an end left its place`).toBeLessThan(long(b));
      else if (Math.abs(far[0] - far[1]) > near) stretched.add(n);
    }

    if (n % 2 === 0) {
      const second = await call<Changed>("boards.arrange", arrange);
      expect(second.nodes, `board ${n}, a second time`).toEqual([]);
    }
    if (change.activityId) {
      await call("history.undo", { target: { kind: "activity", id: change.activityId } });
      expect(await read(), `board ${n}, undone`).toEqual(before);
    }
  }
  // All the cases were among them.
  expect(Math.min(...cases.map((c) => c.size))).toBeGreaterThan(20);
}, 60_000);
