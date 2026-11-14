import { describe, expect, test } from "vitest";
import {
  dropTarget,
  duplicateOps,
  moveOps,
  removeOps,
  stepOrderOps,
  withChildren,
} from "./edit.ts";
import { CanvasEngine } from "./engine.ts";
import { type BoardDoc, type CanvasNode, checkDoc, paintOrder } from "./model.ts";
import { applyOps } from "./ops.ts";
import { int, pick, randomDoc, rng } from "./testing/gen.ts";

function board(): BoardDoc {
  const nodes: CanvasNode[] = [
    { id: "f", kind: "frame", title: "F", x: 0, y: 0, w: 400, h: 300, rotation: 0, parent: null },
    {
      id: "a",
      kind: "image",
      itemId: "i1",
      naturalWidth: 4,
      naturalHeight: 3,
      x: 20,
      y: 20,
      w: 80,
      h: 60,
      rotation: 0,
      parent: "f",
    },
    {
      id: "t",
      kind: "text",
      text: "hi",
      style: "body",
      x: 20,
      y: 120,
      w: 100,
      h: 20,
      rotation: 0,
      parent: "f",
    },
    {
      id: "b",
      kind: "image",
      itemId: "i2",
      naturalWidth: 1,
      naturalHeight: 1,
      x: 600,
      y: 0,
      w: 100,
      h: 100,
      rotation: 0,
      parent: null,
    },
  ];
  return applyOps(
    { version: 1, nodes: {}, order: [] },
    nodes.map((node) => ({ op: "add", node })),
  ).doc;
}

describe("edits", () => {
  test("moving a frame carries its children and keeps them in it", () => {
    const doc = board();
    const after = applyOps(doc, moveOps(doc, ["f"], 50, 10)).doc;
    expect(after.nodes.a).toMatchObject({ x: 70, y: 30, parent: "f" });
    expect(after.nodes.t).toMatchObject({ x: 70, y: 130, parent: "f" });
    expect(after.nodes.b).toMatchObject({ x: 600 });
  });

  test("dragging a node into and out of a frame changes membership", () => {
    const doc = board();
    const inside = applyOps(doc, moveOps(doc, ["b"], -500, 50)).doc;
    expect(inside.nodes.b?.parent).toBe("f");
    expect(paintOrder(inside).indexOf("b")).toBeGreaterThan(paintOrder(inside).indexOf("f"));
    const outside = applyOps(inside, moveOps(inside, ["a"], 0, 1000)).doc;
    expect(outside.nodes.a?.parent).toBeNull();
  });

  test("removing a frame removes what it owns, and undo brings all of it back", () => {
    const doc = board();
    const engine = new CanvasEngine(doc);
    engine.apply(removeOps(doc, ["f"]));
    expect(Object.keys(engine.doc.nodes)).toEqual(["b"]);
    engine.undo();
    expect(engine.doc).toStrictEqual(doc);
  });

  test("duplicate copies a frame with its children under fresh ids", () => {
    const doc = board();
    let n = 0;
    const { ops, ids } = duplicateOps(doc, ["f", "b"], () => `c${++n}`);
    const after = applyOps(doc, ops).doc;
    expect(checkDoc(after)).toEqual([]);
    expect(ids).toEqual(["c1", "c4"]);
    expect(after.nodes.c2).toMatchObject({ parent: "c1", x: 36, y: 36 });
    expect(Object.keys(after.nodes)).toHaveLength(8);
  });

  test("bring forward and send backward step among siblings", () => {
    const doc = board();
    const fwd = applyOps(doc, stepOrderOps(doc, ["a"], 1)).doc;
    expect(paintOrder(fwd)).toEqual(["f", "t", "a", "b"]);
    const back = applyOps(doc, stepOrderOps(doc, ["b"], -1)).doc;
    expect(paintOrder(back)).toEqual(["b", "f", "a", "t"]);
    // Already at the front: nothing to do.
    expect(stepOrderOps(doc, ["b"], 1)).toEqual([]);
  });

  test("the drop target is the topmost frame under the centre", () => {
    const doc = board();
    expect(dropTarget(doc, doc.nodes.b as CanvasNode)).toBeNull();
    expect(dropTarget(doc, { ...(doc.nodes.b as CanvasNode), x: 100, y: 100 })).toBe("f");
  });

  test("generated edits keep documents valid and undo exactly", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed * 101);
      const doc = randomDoc(r, int(r, 1, 14));
      const engine = new CanvasEngine(doc);
      let n = 0;
      for (let step = 0; step < 6; step++) {
        const ids = engine.doc.order;
        if (ids.length === 0) break;
        const sel = ids.filter(() => r() < 0.4);
        if (sel.length === 0) sel.push(pick(r, ids));
        const kind = int(r, 0, 4);
        const ops =
          kind === 0
            ? moveOps(engine.doc, sel, int(r, -300, 300), int(r, -300, 300))
            : kind === 1
              ? removeOps(engine.doc, sel)
              : kind === 2
                ? duplicateOps(engine.doc, sel, () => `dup${seed}-${++n}`).ops
                : stepOrderOps(engine.doc, sel, r() < 0.5 ? 1 : -1);
        engine.apply(ops);
        expect(checkDoc(engine.doc), `seed ${seed}`).toEqual([]);
        expect(withChildren(engine.doc, engine.doc.order)).toHaveLength(engine.doc.order.length);
      }
      while (engine.undo());
      expect(engine.doc).toStrictEqual(doc);
    }
  });
});

describe("engine", () => {
  test("a resolved remove matches nodes whose keys are in any order", () => {
    const doc = board();
    const n = doc.nodes.b as CanvasNode;
    const shuffled = Object.fromEntries(Object.entries(n).reverse()) as unknown as CanvasNode;
    const loose = { ...doc, nodes: { ...doc.nodes, b: shuffled } };
    const engine = new CanvasEngine(loose);
    engine.apply(removeOps(engine.doc, ["b"]));
    expect(engine.doc.nodes.b).toBeUndefined();
    engine.undo();
    expect(engine.doc.nodes.b).toStrictEqual(shuffled);
  });

  test("undo is refused, not forced, when something else changed the node since", () => {
    const doc = board();
    const engine = new CanvasEngine(doc);
    engine.apply(moveOps(doc, ["b"], 10, 0), { label: "move" });
    engine.applyRemote([{ op: "move", id: "b", to: { x: 0, y: 900 } }]);
    expect(engine.undo()).toBeNull();
    expect(engine.doc.nodes.b).toMatchObject({ x: 0, y: 900 });
    expect(engine.canUndo).toBe(false);
  });

  test("selection follows undo and drops removed nodes", () => {
    const doc = board();
    const engine = new CanvasEngine(doc);
    engine.select(["b"]);
    engine.apply(removeOps(engine.doc, ["b"]));
    expect([...engine.selection]).toEqual([]);
    engine.undo();
    expect([...engine.selection]).toEqual(["b"]);
  });
});
