import { describe, expect, test } from "vitest";
import { CanvasEngine } from "./engine.ts";
import { type BoardDoc, emptyDoc, paintOrder } from "./model.ts";
import { applyOp, applyOps, checkDoc, type Op, OpError, parseOp } from "./ops.ts";
import { randomDoc, randomNode, randomOp, rng } from "./testing/gen.ts";

/** Byte-exact form: node keys in a fixed order and nodes listed in `order`. */
function canonical(doc: BoardDoc): string {
  return JSON.stringify({ ...doc, nodes: doc.order.map((id) => doc.nodes[id]) });
}

function snapshot(doc: BoardDoc): string {
  return JSON.stringify(doc);
}

describe("generated ops", () => {
  test("every applied op, then its inverse, restores the document exactly", () => {
    let valid = 0;
    let refused = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const r = rng(seed);
      const doc = randomDoc(r);
      const before = snapshot(doc);
      const op = randomOp(r, doc);
      let res: ReturnType<typeof applyOp>;
      try {
        res = applyOp(doc, op);
      } catch (e) {
        expect(e).toBeInstanceOf(OpError);
        // A refused op leaves the input untouched.
        expect(snapshot(doc)).toBe(before);
        refused++;
        continue;
      }
      valid++;
      expect(checkDoc(res.doc), `seed ${seed}`).toEqual([]);
      const back = applyOp(res.doc, res.inverse);
      expect(back.doc, `seed ${seed}`).toStrictEqual(doc);
      expect(canonical(back.doc), `seed ${seed}`).toBe(canonical(doc));
      // The inverse of the inverse is the applied op.
      expect(back.inverse, `seed ${seed}`).toStrictEqual(res.applied);
      expect(snapshot(doc)).toBe(before);
    }
    // The generator must exercise both paths.
    expect(valid).toBeGreaterThan(1500);
    expect(refused).toBeGreaterThan(100);
  });

  test("random batches undo and redo to exactly the same documents", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed * 7919);
      const start = randomDoc(r);
      const engine = new CanvasEngine(start);
      const states: BoardDoc[] = [start];
      for (let i = 0; i < 25; i++) {
        const ops: Op[] = [];
        let scratch = engine.doc;
        for (let j = 0; j < 1 + (i % 3); j++) {
          const op = randomOp(r, scratch);
          try {
            scratch = applyOp(scratch, op).doc;
            ops.push(op);
          } catch {
            // skip refused ops; batches are built from valid ones
          }
        }
        if (ops.length === 0) continue;
        engine.apply(ops);
        expect(checkDoc(engine.doc)).toEqual([]);
        states.push(engine.doc);
      }
      for (let i = states.length - 2; i >= 0; i--) {
        expect(engine.undo()).not.toBeNull();
        expect(canonical(engine.doc), `seed ${seed} undo to ${i}`).toBe(
          canonical(states[i] as BoardDoc),
        );
      }
      expect(engine.canUndo).toBe(false);
      for (let i = 1; i < states.length; i++) {
        expect(engine.redo()).not.toBeNull();
        expect(canonical(engine.doc)).toBe(canonical(states[i] as BoardDoc));
      }
    }
  });

  test("a batch with a bad op applies nothing", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed * 31);
      const doc = randomDoc(r, 6);
      const engine = new CanvasEngine(doc);
      const good = randomNode(r, "image");
      const bad: Op = { op: "move", id: "missing", to: { x: 0, y: 0 } };
      expect(() => engine.apply([{ op: "add", node: good }, bad])).toThrow(OpError);
      expect(engine.doc).toBe(doc);
      expect(engine.canUndo).toBe(false);
    }
  });

  test("applied ops survive JSON and parseOp unchanged", () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const r = rng(seed * 13);
      const doc = randomDoc(r);
      try {
        const { applied, inverse } = applyOp(doc, randomOp(r, doc));
        for (const op of [applied, inverse]) {
          expect(parseOp(JSON.parse(JSON.stringify(op)))).toStrictEqual(op);
        }
      } catch (e) {
        expect(e).toBeInstanceOf(OpError);
      }
    }
  });
});

describe("ops", () => {
  const frame = {
    id: "f",
    kind: "frame",
    title: "Frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    rotation: 0,
    parent: null,
  } as const;
  const img = {
    id: "a",
    kind: "image",
    itemId: "item-1",
    naturalWidth: 800,
    naturalHeight: 600,
    x: 10,
    y: 10,
    w: 80,
    h: 60,
    rotation: 0,
    parent: "f",
  } as const;

  test("add fills in the index and remove restores it", () => {
    const r = applyOps(emptyDoc(), [
      { op: "add", node: frame },
      { op: "add", node: img },
    ]);
    expect(r.applied[1]).toMatchObject({ op: "add", index: 1 });
    expect(paintOrder(r.doc)).toEqual(["f", "a"]);
    expect(r.inverse.map((o) => o.op)).toEqual(["remove", "remove"]);
    expect(applyOps(r.doc, r.inverse).doc).toStrictEqual(emptyDoc());
  });

  test("a frame that still owns nodes cannot be removed", () => {
    const doc = applyOps(emptyDoc(), [
      { op: "add", node: frame },
      { op: "add", node: img },
    ]).doc;
    expect(() => applyOp(doc, { op: "remove", id: "f" })).toThrow(/still owns/);
  });

  test("a stale `from` is a conflict", () => {
    const doc = applyOps(emptyDoc(), [{ op: "add", node: { ...img, parent: null } }]).doc;
    const e = (() => {
      try {
        applyOp(doc, { op: "move", id: "a", from: { x: 0, y: 0 }, to: { x: 5, y: 5 } });
      } catch (err) {
        return err as OpError;
      }
    })();
    expect(e?.code).toBe("conflict");
  });

  test("frames cannot nest, and parents must be frames", () => {
    const doc = applyOps(emptyDoc(), [
      { op: "add", node: frame },
      { op: "add", node: { ...frame, id: "g" } },
      { op: "add", node: { ...img, parent: null } },
    ]).doc;
    expect(() => applyOp(doc, { op: "parent", id: "g", to: "f" })).toThrow(/nested/);
    expect(() => applyOp(doc, { op: "parent", id: "f", to: "a" })).toThrow();
    expect(() => applyOp(doc, { op: "parent", id: "a", to: "a" })).toThrow(/not a frame/);
  });

  test("parseOp refuses malformed input", () => {
    for (const bad of [
      null,
      [],
      { op: "explode" },
      { op: "move", id: "a", to: { x: Number.NaN, y: 0 } },
      { op: "move", id: "", to: { x: 0, y: 0 } },
      { op: "resize", id: "a", to: { x: 0, y: 0, w: 2, h: 50 } },
      { op: "add", node: { ...img, kind: "video" } },
      { op: "add", node: { ...img, rotation: 45 } },
      { op: "reorder", id: "a", to: 1.5 },
    ]) {
      expect(() => parseOp(bad)).toThrow(OpError);
    }
  });

  test("parseOp drops unknown keys", () => {
    const op = parseOp({ op: "add", node: { ...img, extra: 1 }, junk: true });
    expect(op).toStrictEqual({ op: "add", node: img });
  });
});
