/**
 * Undo and redo with other clients editing the same board: seeded property tests. Local batches
 * go through `apply`, an agent's through `applyRemote`, interleaved at random.
 */

import { describe, expect, test } from "vitest";
import { CanvasEngine } from "./engine.ts";
import type { BoardDoc, CanvasNode } from "./model.ts";
import { applyOp, applyOps, checkDoc, type Op, OpError } from "./ops.ts";
import { int, type Rng, randomDoc, randomNode, randomOp, rng } from "./testing/gen.ts";

/** Byte-exact form: node keys in a fixed order and nodes listed in `order`. */
function canonical(doc: BoardDoc): string {
  return JSON.stringify({ ...doc, nodes: doc.order.map((id) => doc.nodes[id]) });
}

/** A batch of 1 to `max` ops that applies to `doc`, built from generated ops that fit. */
function validBatch(r: Rng, doc: BoardDoc, max = 3): Op[] {
  const ops: Op[] = [];
  let scratch = doc;
  for (let j = 0; j < max * 3 && ops.length < max; j++) {
    const op = randomOp(r, scratch);
    try {
      scratch = applyOp(scratch, op).doc;
      ops.push(op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
    }
  }
  return ops;
}

describe("batches", () => {
  test("a refused op anywhere in a batch leaves the document and history untouched", () => {
    let checked = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed * 104729);
      const engine = new CanvasEngine(randomDoc(r, int(r, 1, 10)));
      const warm = validBatch(r, engine.doc);
      if (warm.length > 0) engine.apply(warm);
      const doc = engine.doc;
      const before = canonical(doc);
      const ops = validBatch(r, doc, 4);
      const bad: Op = { op: "move", id: "missing", to: { x: 0, y: 0 } };
      const at = int(r, 0, ops.length);
      ops.splice(at, 0, bad);
      let err: unknown;
      try {
        engine.apply(ops);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(OpError);
      expect((err as OpError).index).toBe(at);
      expect(engine.doc).toBe(doc);
      expect(canonical(engine.doc)).toBe(before);
      expect(engine.canRedo).toBe(false);
      expect(engine.undoLabel).toBe(warm.length > 0 ? "change" : undefined);
      checked++;
    }
    expect(checked).toBe(400);
  });

  test("a batch then its inverse is the identity, and so is undo then redo", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed * 6007);
      const doc = randomDoc(r);
      const ops = validBatch(r, doc, 6);
      const a = applyOps(doc, ops);
      expect(checkDoc(a.doc), `seed ${seed}`).toEqual([]);
      expect(applyOps(a.doc, a.inverse).doc, `seed ${seed}`).toStrictEqual(doc);
      if (ops.length === 0) continue;
      const engine = new CanvasEngine(doc);
      engine.apply(ops);
      const after = canonical(engine.doc);
      engine.undo();
      expect(canonical(engine.doc)).toBe(canonical(doc));
      engine.redo();
      expect(canonical(engine.doc)).toBe(after);
    }
  });
});

describe("with another client editing", () => {
  test("invariants hold, and every undo either applies exactly or is refused cleanly", () => {
    let undone = 0;
    let refusedUndo = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed * 2741);
      const engine = new CanvasEngine(randomDoc(r));
      for (let i = 0; i < 20; i++) {
        const local = r() < 0.6;
        const ops = validBatch(r, engine.doc);
        if (ops.length === 0) continue;
        if (local) engine.apply(ops);
        else engine.applyRemote(ops);
        expect(checkDoc(engine.doc), `seed ${seed}`).toEqual([]);
        if (r() < 0.25 && engine.canUndo) {
          const before = canonical(engine.doc);
          if (engine.undo()) {
            undone++;
            expect(checkDoc(engine.doc)).toEqual([]);
            // Redo straight after is exact, whatever the agent did before.
            const undoneDoc = canonical(engine.doc);
            expect(engine.redo()).not.toBeNull();
            expect(canonical(engine.doc), `seed ${seed} step ${i}`).toBe(before);
            expect(engine.undo()).not.toBeNull();
            expect(canonical(engine.doc)).toBe(undoneDoc);
          } else {
            refusedUndo++;
            expect(canonical(engine.doc)).toBe(before);
            expect(engine.canUndo).toBe(false);
          }
        }
      }
      // Undo everything that still fits; the board stays well formed throughout.
      while (engine.canUndo) {
        engine.undo();
        expect(checkDoc(engine.doc)).toEqual([]);
      }
      while (engine.canRedo) {
        engine.redo();
        expect(checkDoc(engine.doc)).toEqual([]);
      }
    }
    expect(undone).toBeGreaterThan(200);
    expect(refusedUndo).toBeGreaterThan(5);
  });

  test("an agent adding nodes never blocks undo, and its nodes survive it", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed * 499);
      const start = randomDoc(r, int(r, 2, 10));
      const engine = new CanvasEngine(start);
      const theirs: CanvasNode[] = [];
      let steps = 0;
      for (let i = 0; i < 12; i++) {
        const ops = validBatch(r, engine.doc);
        if (ops.length > 0) {
          engine.apply(ops);
          steps++;
        }
        const node = randomNode(r, "image");
        theirs.push(node);
        engine.applyRemote([{ op: "add", node, index: int(r, 0, engine.doc.order.length) }]);
      }
      for (let i = 0; i < steps; i++)
        expect(engine.undo(), `seed ${seed} undo ${i}`).not.toBeNull();
      expect(engine.canUndo).toBe(false);
      // Every original node is back exactly; the agent's nodes are still there.
      for (const id of start.order) expect(engine.doc.nodes[id]).toStrictEqual(start.nodes[id]);
      for (const n of theirs) expect(engine.doc.nodes[n.id]).toStrictEqual(n);
      expect(engine.doc.order.length).toBe(start.order.length + theirs.length);
      // Positions are absolute indices, so once the agent's nodes interleave, an undone reorder
      // lands at its old index rather than above its old neighbour: the set holds, the order may
      // not. (Relative positions in the op format would fix this.)
      expect(new Set(engine.doc.order.filter((id) => start.nodes[id]))).toEqual(
        new Set(start.order),
      );
      expect(checkDoc(engine.doc)).toEqual([]);
    }
  });

  test("undo is refused when the agent changed the same value, and redo is then cleared", () => {
    const text: CanvasNode = {
      id: "t",
      kind: "text",
      text: "a",
      style: "body",
      x: 0,
      y: 0,
      w: 100,
      h: 20,
      rotation: 0,
      parent: null,
    };
    const engine = new CanvasEngine(
      applyOps({ version: 1, nodes: {}, order: [] }, [{ op: "add", node: text }]).doc,
    );
    engine.apply([{ op: "edit", id: "t", to: "b" }], { label: "first" });
    engine.apply([{ op: "edit", id: "t", to: "c" }], { label: "second" });
    expect(engine.undo()?.label).toBe("second");
    // The agent rewrites the text the redo would replace.
    engine.applyRemote([{ op: "edit", id: "t", to: "agent" }]);
    expect(engine.redo()).toBeNull();
    expect(engine.canRedo).toBe(false);
    expect((engine.doc.nodes.t as { text: string }).text).toBe("agent");
    // And the older undo, which expects "b", is refused too: nothing clobbers the agent's text.
    expect(engine.undo()).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect((engine.doc.nodes.t as { text: string }).text).toBe("agent");
  });
});
