/**
 * Ops as hostile input: what an agent could send once `applyOps` is a Core API command. Every
 * case must be refused with an OpError (never a TypeError, never a coerced value) and leave the
 * document untouched, or apply and keep every invariant.
 */

import { describe, expect, test } from "vitest";
import { CanvasEngine } from "./engine.ts";
import { type BoardDoc, type CanvasNode, emptyDoc, MAX_NODES } from "./model.ts";
import { applyOps, checkDoc, type Op, OpError, parseOp } from "./ops.ts";

const RESERVED = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];

function image(id: string, extra: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id,
    kind: "image",
    itemId: "item-1",
    naturalWidth: 400,
    naturalHeight: 300,
    x: 0,
    y: 0,
    w: 40,
    h: 30,
    rotation: 0,
    parent: null,
    ...extra,
  } as CanvasNode;
}

function frame(id: string): CanvasNode {
  return { id, kind: "frame", title: "F", x: 0, y: 0, w: 400, h: 300, rotation: 0, parent: null };
}

/** Applies and expects an OpError with the document left exactly as it was. */
function refused(doc: BoardDoc, ops: unknown[], code?: string): OpError {
  const before = JSON.stringify(doc);
  let err: unknown;
  try {
    applyOps(doc, ops as Op[]);
  } catch (e) {
    err = e;
  }
  expect(err, JSON.stringify(ops).slice(0, 200)).toBeInstanceOf(OpError);
  if (code) expect((err as OpError).code).toBe(code);
  expect(JSON.stringify(doc)).toBe(before);
  return err as OpError;
}

describe("ids that are also Object.prototype keys", () => {
  for (const id of RESERVED) {
    test(`"${id}" is not found on an empty board`, () => {
      const doc = emptyDoc();
      refused(doc, [{ op: "move", id, to: { x: 1, y: 1 } }], "not_found");
      refused(doc, [{ op: "resize", id, to: { x: 0, y: 0, w: 9, h: 9 } }], "not_found");
      refused(doc, [{ op: "edit", id, to: "x" }], "not_found");
      refused(doc, [{ op: "remove", id }], "not_found");
      refused(doc, [{ op: "reorder", id, to: 0 }], "not_found");
      refused(doc, [{ op: "parent", id, to: null }], "not_found");
      refused(doc, [{ op: "add", node: image("a", { parent: id }) }], "not_found");
    });

    test(`"${id}" works as an ordinary node id`, () => {
      const start = applyOps(emptyDoc(), [{ op: "add", node: frame("f") }]).doc;
      const r = applyOps(start, [
        { op: "add", node: image(id) },
        { op: "move", id, to: { x: 50, y: 60 } },
        { op: "parent", id, to: "f" },
        { op: "reorder", id, to: 0 },
      ]);
      expect(checkDoc(r.doc)).toEqual([]);
      expect(Object.hasOwn(r.doc.nodes, id)).toBe(true);
      expect(r.doc.order).toEqual([id, "f"]);
      // Survives JSON (where "__proto__" is an own key) and back.
      const wire = JSON.parse(JSON.stringify(r.doc)) as BoardDoc;
      expect(checkDoc(wire)).toEqual([]);
      const engine = new CanvasEngine(wire);
      engine.apply([
        { op: "parent", id, to: null },
        { op: "remove", id },
      ]);
      expect(checkDoc(engine.doc)).toEqual([]);
      expect(engine.doc.order).toEqual(["f"]);
      expect(Object.keys(engine.doc.nodes)).toEqual(["f"]);
      engine.undo();
      expect(JSON.stringify(engine.doc)).toBe(JSON.stringify(wire));
      expect(applyOps(r.doc, r.inverse).doc).toStrictEqual(start);
    });

    test(`a document naming "${id}" without such a node is malformed`, () => {
      expect(checkDoc({ version: 1, nodes: {}, order: [id] })).not.toEqual([]);
      const a = image("a");
      expect(checkDoc({ version: 1, nodes: { a, b: image("b") }, order: ["a", id] })).not.toEqual(
        [],
      );
      expect(
        checkDoc({ version: 1, nodes: { a: image("a", { parent: id }) }, order: ["a"] }),
      ).not.toEqual([]);
    });
  }
});

describe("numbers", () => {
  const doc = applyOps(emptyDoc(), [{ op: "add", node: image("a") }]).doc;
  const bad = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    1e300,
    -1e300,
    Number.MAX_SAFE_INTEGER,
    "5",
    true,
    null,
    [],
    {},
  ];
  test("positions and sizes must be finite numbers within the board's range", () => {
    for (const v of bad) {
      refused(doc, [{ op: "move", id: "a", to: { x: v, y: 0 } }], "invalid");
      refused(doc, [{ op: "resize", id: "a", to: { x: 0, y: 0, w: v, h: 10 } }], "invalid");
      refused(doc, [{ op: "add", node: image("b", { x: v as number }) }], "invalid");
      refused(doc, [{ op: "add", node: image("b", { naturalWidth: v as number }) }], "invalid");
    }
  });

  test("sizes below the minimum, negative or zero are refused, not clamped", () => {
    for (const w of [0, -1, -100, 7.99]) {
      refused(doc, [{ op: "resize", id: "a", to: { x: 0, y: 0, w, h: 10 } }], "invalid");
    }
    refused(doc, [{ op: "add", node: image("b", { naturalHeight: 0 }) }], "invalid");
  });

  test("indices must be whole and in range", () => {
    for (const to of [-1, 1, 2 ** 53, 0.5, Number.NaN, "0", null]) {
      refused(doc, [{ op: "reorder", id: "a", to }], "invalid");
    }
    for (const index of [-1, 2, 1e9, 0.5, "1"]) {
      refused(doc, [{ op: "add", node: image("b"), index }], "invalid");
    }
  });
});

describe("shapes applyOp is handed directly", () => {
  const doc = applyOps(emptyDoc(), [
    { op: "add", node: frame("f") },
    { op: "add", node: image("a") },
  ]).doc;
  const long = "x".repeat(10_001);
  test("are checked as strictly as parseOp checks JSON", () => {
    const cases: unknown[] = [
      null,
      "move",
      { op: "move" },
      { op: "move", id: "a" },
      { op: "move", id: "a", to: null },
      { op: "move", id: 7, to: { x: 0, y: 0 } },
      { op: "move", id: "a", to: { x: 0, y: 0 }, from: "here" },
      { op: "resize", id: "a", to: [0, 0, 10, 10] },
      { op: "edit", id: "f", to: long },
      { op: "edit", id: "f", to: 5 },
      { op: "edit", id: "f", to: "ok", from: 5 },
      { op: "parent", id: "a", to: { id: "f" } },
      { op: "parent", id: "a", to: 0 },
      { op: "remove", id: "a", node: "a" },
      { op: "remove", id: "a", index: "0" },
      { op: "add", node: { ...image("b"), kind: "video" } },
      { op: "add", node: { ...image("b"), id: "" } },
      { op: "add", node: { ...image("b"), id: "y".repeat(129) } },
      { op: "add", node: { ...image("b"), itemId: 5 } },
      { op: "add", node: { ...image("b"), rotation: 90 } },
      { op: "add", node: { ...frame("g"), title: long } },
      { op: "add", node: { id: "t", kind: "text", text: 5, x: 0, y: 0, w: 10, h: 10 } },
      {
        op: "add",
        node: { id: "t", kind: "text", text: "", style: "huge", x: 0, y: 0, w: 9, h: 9 },
      },
    ];
    for (const op of cases) {
      refused(doc, [op], "invalid");
      expect(() => parseOp(op)).toThrow(OpError);
    }
  });

  test("a parent must exist, be a frame, and frames never get one", () => {
    refused(doc, [{ op: "parent", id: "a", to: "missing" }], "not_found");
    refused(doc, [{ op: "parent", id: "a", to: "a" }], "invalid");
    refused(doc, [{ op: "parent", id: "f", to: "f" }], "invalid");
    refused(doc, [{ op: "add", node: { ...frame("g"), parent: "f" } }], "invalid");
    refused(doc, [{ op: "add", node: image("b", { parent: "a" }) }], "invalid");
    refused(doc, [{ op: "add", node: image("a") }], "exists");
  });

  test("a frame that still owns nodes is not removed, so nothing is orphaned", () => {
    const owned = applyOps(doc, [{ op: "parent", id: "a", to: "f" }]).doc;
    refused(owned, [{ op: "remove", id: "f" }], "has_children");
    // Even later in a batch, after the child moved in.
    refused(
      doc,
      [
        { op: "parent", id: "a", to: "f" },
        { op: "remove", id: "f" },
      ],
      "has_children",
    );
  });
});

describe("limits", () => {
  test("a board holds at most MAX_NODES nodes", () => {
    const nodes: Record<string, CanvasNode> = {};
    const order: string[] = [];
    for (let i = 0; i < MAX_NODES; i++) {
      const id = `n${i}`;
      nodes[id] = image(id);
      order.push(id);
    }
    const full: BoardDoc = { version: 1, nodes, order };
    expect(checkDoc(full)).toEqual([]);
    refused(full, [{ op: "add", node: image("one-more") }], "invalid");
    // Removing one makes room again.
    const r = applyOps(full, [
      { op: "remove", id: "n0" },
      { op: "add", node: image("one-more") },
    ]);
    expect(r.doc.order.length).toBe(MAX_NODES);
    expect(
      checkDoc({ ...full, nodes: { ...nodes, x: image("x") }, order: [...order, "x"] }),
    ).not.toEqual([]);
  });

  test("a document with a malformed node is refused on load", () => {
    const a = { ...image("a"), text: 1, kind: "text" } as unknown as CanvasNode;
    expect(checkDoc({ version: 1, nodes: { a }, order: ["a"] })).not.toEqual([]);
    expect(() => new CanvasEngine({ version: 1, nodes: { a }, order: ["a"] })).toThrow(OpError);
  });
});
