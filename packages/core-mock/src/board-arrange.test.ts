// What boards.arrange promises about what stands around the things it lays out, on boards of any
// shape, read from the board alone: nothing it lays out comes to lie over anything that stays; the
// words on a thing go with it; a second time changes nothing; and one undo takes all of it back.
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

const on = (a: BoardNode, b: BoardNode) =>
  a.x + a.w > b.x + 0.03 &&
  b.x + b.w > a.x + 0.03 &&
  a.y + a.h > b.y + 0.03 &&
  b.y + b.h > a.y + 0.03;
const paintsAfter = (a: BoardNode, b: BoardNode) => a.z > b.z || (a.z === b.z && a.id > b.id);
const isLaid = (n: BoardNode) => n.item !== undefined || n.color !== undefined;
const within = (a: BoardNode, b: BoardNode) =>
  a.x > b.x - 0.03 &&
  a.y > b.y - 0.03 &&
  a.x + a.w < b.x + b.w + 0.03 &&
  a.y + a.h < b.y + b.h + 0.03;
/** How much of `a` lies on the others, near enough to say most or little. */
function share(a: BoardNode, others: readonly BoardNode[]): number {
  let hits = 0;
  for (let i = 0; i < 1600; i++) {
    const x = a.x + (a.w * ((i % 40) + 0.5)) / 40;
    const y = a.y + (a.h * (Math.floor(i / 40) + 0.5)) / 40;
    if (others.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) hits++;
  }
  return hits / 1600;
}

test("three hundred boards with words, arrows and frames all over them", async () => {
  const { rows } = await call<{ rows: [ItemID][] }>("items.query", { filter: {} });
  let [went, across, cleared, tooLarge, atTop] = [0, 0, 0, 0, 0];
  for (let n = 1; n <= 300; n++) {
    seed = n;
    const spread = some(300, 1600);
    const place = () => ({
      x: some(0, spread),
      y: some(0, spread * 0.7),
      z: Math.floor(some(1, 9)),
    });
    const nodes = [
      ...Array.from({ length: 1 + Math.floor(random() * 14) }, () => ({
        ...place(),
        w: some(60, random() < 0.2 ? 1200 : 420),
        item: { itemId: (rows[Math.floor(random() * rows.length)] as [ItemID])[0] },
      })),
      ...Array.from({ length: Math.floor(random() * 6) }, () => ({
        ...place(),
        w: some(40, 160),
        h: some(40, 160),
        color: { color: "#336699" },
      })),
      ...Array.from({ length: Math.floor(random() * 8) }, () => ({
        ...place(),
        // Some are larger than most pictures come out.
        w: some(20, random() < 0.3 ? 900 : 420),
        h: some(15, random() < 0.2 ? 500 : 160),
        text: { text: "words", align: (["left", "center", "right"] as const)[some(0, 2.99) | 0] },
      })),
      ...Array.from({ length: Math.floor(random() * 3) }, () => ({
        ...place(),
        w: some(0, 300),
        h: some(0, 200),
        arrow: { start: "top_left" },
      })),
      ...(random() < 0.4 ? [{ ...place(), w: 300, h: 200, frame: { title: "Kept" } }] : []),
    ];
    const { board } = await call<{ board: { id: BoardID } }>("boards.create", { name: `B${n}` });
    // Every fifth board has it all in a frame, and every tenth nothing else but what is laid out.
    const inFrame = n % 5 === 0;
    const box = {
      x: some(-60, 60),
      y: some(-120, 60),
      w: some(300, 1400),
      h: some(200, 900),
      z: 0,
    };
    const holds = inFrame
      ? await call<Changed>("boards.applyOps", {
          id: board.id,
          ops: [{ op: "add", node: { ...box, frame: { title: "" } } }],
        })
      : undefined;
    const frame = holds?.nodes[0];
    await call("boards.applyOps", {
      id: board.id,
      ops: nodes
        .filter((node) => !(frame && "frame" in node))
        .filter((node) => n % 10 !== 0 || "item" in node || "color" in node)
        .map((node) => ({ op: "add", node: { ...node, ...(frame ? { frameId: frame.id } : {}) } })),
    });
    const read = async () => (await call<{ nodes: BoardNode[] }>("boards.get", board)).nodes;
    const before = await read();
    // On every other board only some are chosen: the rest stays.
    const part = before
      .filter((b) => isLaid(b) && (n % 10 === 0 || random() < 0.6))
      .map((b) => b.id);
    const params = {
      id: board.id,
      ...((n % 2 === 0 || frame) && part.length > 0 ? { nodeIds: part } : {}),
      layout: (["rows", "columns", "grid"] as const)[n % 3],
      gap: [0, 8, 16, 40][n % 4] as number,
    };
    const first = await call<Changed>("boards.arrange", params);
    const after = await read();
    const chosen = (b: BoardNode) =>
      isLaid(b) && (params.nodeIds?.includes(b.id) ?? b.frameId === undefined);
    const laid = after.filter(chosen);
    const laidBefore = before.filter(chosen);

    // In a frame that nothing else is in, a block that began near the top begins at the edge.
    if (frame && laid.length > 0 && before.every((b) => b.id === frame.id || chosen(b))) {
      const pictures = (list: BoardNode[]) =>
        Math.min(...list.filter((b) => b.item || !list.some((o) => o.item)).map((b) => b.y));
      const began = pictures(laidBefore);
      const least = frame.y + params.gap;
      const near = began - frame.y <= 3 * params.gap;
      if (near && began > least) atTop++;
      const is = near ? least : Math.max(began, least);
      expect(Math.abs(pictures(laid) - is), `board ${n}: top`).toBeLessThan(0.6);
    }

    for (const now of after) {
      if (chosen(now) || now.id === frame?.id) continue;
      const was = before.find((b) => b.id === now.id) as BoardNode;
      expect([now.w, now.h], `board ${n}`).toEqual([was.w, was.h]);
      const over = laid.filter((t) => on(t, now));
      const stood = laid.every((t) => first.nodes.every((c) => c.id !== t.id));
      // Nothing that was laid out lies over it.
      for (const t of over) expect(paintsAfter(now, t), `board ${n}: ${now.id} covered`).toBe(true);
      if (!now.text && !now.arrow) expect(over, `board ${n}: under something`).toEqual([]);
      const moved = now.x !== was.x || now.y !== was.y;
      // Words whose topmost thing with half of them is not laid out stay on it. Near half is left
      // out: here it is counted in points.
      const top = before
        .filter((t) => isLaid(t) && paintsAfter(was, t) && share(was, [t]) > 0.49)
        .reduce<BoardNode | undefined>((a, b) => (a && paintsAfter(a, b) ? a : b), undefined);
      if (now.text && top && !chosen(top) && share(was, [top]) > 0.51)
        expect(moved, `board ${n}: words that left their own`).toBe(false);
      if (!now.text) expect(moved, `board ${n}: moved`).toBe(false);
      if (moved) {
        went++;
        // It went with a thing it was in front of, on which its middle has kept its place; where it
        // was wholly on it, it stands at the edge it would have come to lie over; and a box larger
        // than the thing keeps the edge its words are set along inside, no further than it was.
        const carrier = laidBefore.find((t) => {
          const to = laid.find((x) => x.id === t.id) as BoardNode;
          const place = (at: "x" | "y", side: "w" | "h", edge?: string) => {
            const old = (was[at] + was[side] / 2 - t[at]) / t[side];
            const off = now[at] + now[side] / 2 - (to[at] + old * to[side]);
            if (now[side] > to[side] && edge !== "center") {
              const inset = (w: BoardNode, on: BoardNode) =>
                edge === "right" ? on[at] + on[side] - w[at] - w[side] : w[at] - on[at];
              const is = inset(now, to);
              return is > -0.03 && is < Math.max(0, inset(was, t)) + 0.03;
            }
            const ends = [now[at] - to[at], to[at] + to[side] - now[at] - now[side]] as const;
            const isAtEnd = Math.min(...ends.map(Math.abs)) < 0.03;
            const isIn = Math.min(...ends) > -0.03;
            if (within(was, t) && now[side] <= to[side]) {
              return isIn && (Math.abs(off) < 0.1 || isAtEnd);
            }
            return Math.abs(off) < 0.1;
          };
          const isOn = paintsAfter(was, t) && share(was, [t]) > 0.47;
          if (!isOn || !place("x", "w", now.text?.align) || !place("y", "h", "top")) return false;
          if ((now.w > to.w && now.text?.align !== "center") || now.h > to.h) {
            tooLarge++;
            // Half of it is still on the thing, where that can be.
            const best = Math.min(1, to.w / now.w) * Math.min(1, to.h / now.h);
            if (within(was, t) && now.text?.align !== "center")
              expect(share(now, [to]), `board ${n}: on it`).toBeGreaterThan(
                Math.min(0.5, best) - 0.05,
              );
          }
          return true;
        });
        expect(carrier, `board ${n}: words that went with nothing`).toBeDefined();
      } else if (now.text && over.length > 0) {
        // It stays in front because most of it did: it lay across several, or its thing stayed.
        // Things that stood laid out already do not move for words that only touch them.
        across++;
        if (!stood) expect(share(was, laidBefore), `board ${n}: only touched`).toBeGreaterThan(0.4);
      } else if (now.text && laidBefore.some((t) => on(t, was))) cleared++;
    }

    const second = await call<Changed>("boards.arrange", params);
    expect(second.nodes, `board ${n}, ${params.layout}, a second time`).toEqual([]);
    expect(second.activityId).toBeNull();
    if (first.activityId) {
      await call("history.undo", { target: { kind: "activity", id: first.activityId } });
      expect(await read(), `board ${n}, undone`).toEqual(before);
    }
  }
  // All the cases were among them.
  expect(Math.min(went, across, cleared, tooLarge)).toBeGreaterThan(5);
  expect(atTop).toBeGreaterThan(0);
}, 60_000);
