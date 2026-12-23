// What a frame that grows promises about what is below it, on boards of any shape, read from the
// board alone: nothing that lay free is covered; what moves goes straight down, by no more than is
// needed, whole; what was laid over the frame stays; and one undo takes all of it back.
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
  const [moved, chained, arrows, between, carried] = cases as [
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
  ];
  for (let n = 1; n <= 9000; n++) {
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
    const others = await add([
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
    // Arrows from the middle of one thing to the middle of another.
    const middle = (b: BoardNode) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const ways = times(some(0, 4), () => [others[some(0, 5) | 0], others[some(0, 9) | 0]]);
    await add(
      ways.flatMap(([a, b]) => {
        if (!a || !b || a.arrow || b.arrow) return [];
        const [from, to] = [middle(a), middle(b)];
        const start = `${from.y <= to.y ? "top" : "bottom"}_${from.x <= to.x ? "left" : "right"}`;
        const [w, h] = [Math.abs(from.x - to.x), Math.abs(from.y - to.y)];
        const [x, y] = [Math.min(from.x, to.x), Math.min(from.y, to.y)];
        return [{ x, y, w, h, z: 20, arrow: { start } }];
      }),
    );
    // What the frames hold, some of it reaching out at the side or below.
    await add([
      ...others
        .filter((o) => o.frame)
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

    // Everything outside the frame, with how far it went.
    const now = new Map(after.map((b) => [b.id, b]));
    const own = (b: BoardNode) => b.id === frame.id || b.frameId === frame.id;
    const out = before.filter((b) => !own(b));
    const went = (b: BoardNode) => Math.round(((now.get(b.id) as BoardNode).y - b.y) * 100) / 100;
    for (const b of out) {
      expect({ ...now.get(b.id), y: 0 }, `board ${n}: only down`).toEqual({ ...b, y: 0 });
      expect(went(b), `board ${n}: up`).toBeGreaterThanOrEqual(0);
      const holder = out.find((o) => o.id === b.frameId);
      if (!holder) continue;
      expect(went(b), `board ${n}: left its frame`).toBeCloseTo(went(holder), 5);
      if (went(b) > 0) carried.add(n);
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
      if (top(b).y < edge - near && !b.arrow && !isReaching)
        expect(went(b), `board ${n}: beside`).toBe(0);

    // An arrow is judged by its ends; every other thing by its box, a frame's title being one more.
    const boxes = out
      .filter((b) => !b.arrow)
      .flatMap((b) => {
        const by = went(b);
        const title = { x: b.x, y: b.y - 34, w: b.w, h: 34 };
        return [b, ...(b.frame?.title ? [title] : [])].map((box) => ({
          of: b,
          by,
          was: box,
          is: { ...box, y: box.y + by },
        }));
      });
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
        if (isOver(a.is, b.is) && !lay())
          console.log(
            JSON.stringify({
              n,
              gap,
              edge,
              g: grown.h - old.h,
              oldw: old.w,
              a: [a.by, a.was],
              b: [b.by, b.was],
              holder: [top(a.of), top(b.of)],
            }),
          );
        if (isOver(a.is, b.is)) expect(lay(), `board ${n}: newly over`).toBe(true);
        if (isAcross(a.was, b.was) && isBelow(b.was, a.was) && b.by > 0 && !lay()) {
          const off = b.is.y - a.is.y - a.is.h;
          expect(off, `board ${n}: too near`).toBeGreaterThan(least(b.was.y - a.was.y - a.was.h));
        }
        // What stands together goes together.
        if (top(a.of).y >= edge && top(b.of).y >= edge)
          expect(isOver(a.was, b.was, 48 - near), `board ${n}: apart`).toBe(false);
      }
      if (b.by > 0) moved.add(n);
    }
    // No further than needed: what goes farther than something has been pushed by the frame, or by
    // what goes at least as far. So of all that goes one distance, one touches what pushed it.
    for (const far of new Set(boxes.filter((b) => b.by > 0).map((b) => b.by))) {
      const mine = boxes.filter((b) => b.by === far);
      const free = out.filter((b) => b.arrow && went(b) > 0);
      const pushers = [
        { was: old as Box, is: grown as Box },
        ...boxes.filter((b) => b.by > far),
        ...free.map((b) => ({ was: b as Box, is: { ...b, y: b.y + went(b) } as Box })),
      ];
      const isPushed = [...mine, ...free.map((b) => ({ was: b, is: now.get(b.id) as Box }))].some(
        (b) =>
          pushers.some((p) => {
            if (!isAcross(p.was, b.was, 0)) return false;
            const was = b.was.y - p.was.y - p.was.h;
            return Math.abs(b.is.y - p.is.y - p.is.h - Math.min(was, gap)) < near;
          }),
      );
      expect(isPushed, `board ${n}: ${far} for nothing`).toBe(true);
      if (Math.max(...boxes.map((b) => b.by)) > far) chained.add(n);
    }
    // An arrow from one thing to another goes with what its head is at, if both go.
    for (const b of out.filter((o) => o.arrow)) {
      const [from, to] = ends(b).map((e) => boxes.filter((t) => isOver(t.was, e, 0)));
      if (!from?.length || !to?.length) continue;
      if ([from, to].some((on) => on.every((t) => t.by === 0))) expect(went(b)).toBe(0);
      if (![...from, ...to].every((t) => t.by > 0)) continue;
      expect(
        to.map((t) => t.by),
        `board ${n}: arrow left`,
      ).toContain(went(b));
      arrows.add(n);
      if (from.every((t) => t.by !== went(b))) between.add(n);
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

  expect(Math.min(...cases.map((c) => c.size))).toBeGreaterThan(10);
}, 600_000);
