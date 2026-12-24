import { describe, expect, it } from "vitest";
import { BoardDoc, type BoardNode, boxOf } from "./model.ts";
import { canPresent, stopOf, stopsOf, titleOf } from "./stops.ts";
import { iid, item, nid, thing, words } from "./testing/gen.ts";

const frame = (id: string, x: number, y: number, w = 400, h = 300, title = id): BoardNode =>
  thing(id, { x, y, w, h, frame: { title } });
const held = (id: string, by: BoardNode): BoardNode =>
  thing(id, { x: by.x + 10, y: by.y + 10, w: 50, h: 50, frameId: by.id });
/** A frame with one thing in it. */
const page = (id: string, x: number, y: number, w?: number, h?: number) => {
  const f = frame(id, x, y, w, h);
  return [f, held(`${id}-in`, f)];
};
const picture = (id: string, x: number, y: number) =>
  thing(id, { x, y, w: 200, h: 150, item: { itemId: iid(`i-${id}`) } });
const ids = (
  nodes: BoardNode[],
  o = {},
  items = nodes.flatMap((n) => (n.item ? [item(`i-${n.id}`)] : [])),
) => stopsOf(BoardDoc.of(nodes, items), boxOf, o).stops.map((s) => s.id);

describe("the stops of a board with frames", () => {
  it("are its frames as they lie: rows from the top, each from the left", () => {
    // Set down by hand: hardly two of them quite level.
    const nodes = [
      ...page("f", 900, 420),
      ...page("b", 450, -30),
      ...page("d", 0, 400),
      ...page("a", 0, 20),
      ...page("e", 450, 390),
      ...page("c", 900, 0),
    ];
    expect(ids(nodes)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(ids([...nodes].reverse())).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("go another way round when a frame is moved", () => {
    expect(ids([...page("a", 0, 0), ...page("b", 450, 0)])).toEqual(["a", "b"]);
    expect(ids([...page("a", 900, 0), ...page("b", 450, 0)])).toEqual(["b", "a"]);
  });

  it("leave out a frame with nothing in it, unless it is the one that is looked at", () => {
    const nodes = [...page("a", 0, 0), frame("empty", 450, 0), ...page("c", 900, 0)];
    expect(ids(nodes)).toEqual(["a", "c"]);
    expect(ids(nodes, { keep: "empty" })).toEqual(["a", "empty", "c"]);
  });

  it("count what lies in a frame though another holds it, or none", () => {
    const nodes = [frame("a", 0, 0), thing("loose", { x: 100, y: 100 })];
    const [stop] = stopsOf(BoardDoc.of(nodes), boxOf).stops;
    expect(stop?.things).toEqual(["loose"]);
  });

  it("have what is theirs, and say what of others reaches into them", () => {
    const [a, b] = [frame("a", 0, 0), frame("b", 450, 0)];
    const nodes = [
      a,
      b,
      held("in-a", a),
      thing("hangs-over", { x: 300, y: 50, w: 200, h: 100, frameId: "a" }),
      thing("note", { x: 380, y: 200, w: 60, h: 40 }),
      held("in-b", b),
    ];
    const [first, second] = stopsOf(BoardDoc.of(nodes), boxOf).stops;
    expect(first?.things).toEqual(["in-a", "hangs-over"]);
    expect(first?.besides).toEqual(["note"]);
    expect(second?.things).toEqual(["in-b"]);
    expect(second?.besides).toEqual(["hangs-over"]);
    // It runs on to the window's edge, where nothing of the frame's is cut.
    expect(first?.over).toEqual(["hangs-over"]);
    expect(second?.over).toEqual([]);
  });

  it("come to a frame that lies in another right after that one", () => {
    const nodes = [
      ...page("outer", 0, 0, 1000, 800),
      ...page("second", 500, 60, 200, 100),
      ...page("first", 50, 50, 200, 100),
      ...page("within", 60, 70, 60, 60),
      ...page("beside", 1100, 0),
    ];
    expect(ids(nodes)).toEqual(["outer", "first", "within", "second", "beside"]);
  });

  it("hold two frames of one size on one spot, each once", () => {
    expect(ids([...page("a", 0, 0), ...page("b", 0, 0)])).toEqual(["a", "b"]);
  });
});

describe("what stands along a very long frame", () => {
  const long = frame("long", 0, 0, 4000, 300);
  const own = (over: Partial<BoardNode>, id: string) =>
    thing(id, { y: 20, w: 200, h: 200, ...over, frameId: "long" });
  const along = (nodes: BoardNode[], o = {}) =>
    stopsOf(BoardDoc.of(nodes, [item("i-a")]), boxOf, o).stops[0]?.along?.map((s) => [
      s.id,
      s.kind,
      s.box.x,
      s.box.w,
    ]);

  it("is said of no other frame", () => {
    expect(along(page("a", 0, 0, 1000, 400))).toBeUndefined();
  });
  it("tells pictures and colors from words and arrows", () => {
    const nodes = [
      long,
      own({ x: 0, item: { itemId: iid("i-a") } }, "a"),
      own({ x: 300 }, "color"),
      own({ x: 600, text: words("Said") }, "said"),
      own({ x: 900, h: 40, arrow: { start: "top_left", bend: 0 } }, "arrow"),
      // The place of an item that was deleted.
      own({ x: 1200, item: { itemId: iid("i-gone") } }, "gone"),
    ];
    expect(along(nodes)?.map(([id, kind]) => [id, kind])).toEqual([
      ["a", "picture"],
      ["color", "picture"],
      ["said", "other"],
      ["arrow", "line"],
    ]);
  });
  it("takes words for as wide as they are, on their side of a wider box", () => {
    const said = (id: string, x: number, align: "left" | "center" | "right") =>
      own({ x, w: 900, text: { ...words("Said"), align } }, id);
    const nodes = [
      long,
      own({ x: 0 }, "color"),
      said("l", 1000, "left"),
      said("c", 2000, "center"),
      said("r", 3000, "right"),
    ];
    const wide = (texts: readonly BoardNode[]) => new Map(texts.map((n) => [n.id, 100]));
    expect(along(nodes, { wide })?.slice(1)).toEqual([
      ["l", "other", 1000, 100],
      ["c", "other", 2400, 100],
      ["r", "other", 3800, 100],
    ]);
  });
  it("leaves out what a frame in it holds, and all of it where that is everything", () => {
    const inner = [0, 1000].flatMap((x, i) => page(`f${i}`, x, 20, 400, 200));
    expect(along([long, ...inner])).toBeUndefined();
    expect(along([long, ...inner, own({ x: 2000, text: words("Said") }, "said")])).toBeUndefined();
    expect(along([long, ...inner, own({ x: 2000 }, "color")])?.map(([id]) => id)).toEqual([
      "color",
      "f0",
      "f1",
    ]);
  });
});

describe("the stops of a board without frames", () => {
  const nodes = [
    picture("low", 0, 400),
    picture("right", 300, 0),
    picture("left", 0, 0),
    thing("said", { x: 0, y: 700, text: words("Hello") }),
  ];
  it("are all of it, then its pictures in the same order", () => {
    expect(ids(nodes)).toEqual([null, "left", "right", "low"]);
  });
  it("are the picture alone where there is nothing else", () => {
    expect(ids([picture("a", 0, 0)])).toEqual(["a"]);
  });
  it("show a picture with the words on it, without the pictures over it", () => {
    const heap = [
      picture("a", 0, 0),
      picture("b", 100, 20),
      thing("on-a", { x: 10, y: 60, w: 60, h: 20, text: words("This one") }),
    ];
    const { stops } = stopsOf(BoardDoc.of(heap, [item("i-a"), item("i-b")]), boxOf);
    expect(stops[1]).toMatchObject({ id: "a", things: ["a", "on-a"], besides: ["b"] });
  });
  it("pass over a place whose item was deleted", () => {
    expect(ids(nodes, {}, [item("i-left")])).toEqual([null, "left"]);
  });
  it("stay its pictures when a frame comes while they are shown", () => {
    expect(ids([...nodes, ...page("f", 2000, 0)], { by: "items" })).toEqual([
      null,
      "left",
      "right",
      "low",
    ]);
  });
});

it("offers nothing where there is nothing: no thing at all, or only empty frames", () => {
  expect(canPresent(BoardDoc.of([]))).toBe(false);
  expect(canPresent(BoardDoc.of([frame("a", 0, 0)]))).toBe(false);
  expect(stopsOf(BoardDoc.of([frame("a", 0, 0)]), boxOf).stops).toEqual([]);
  expect(canPresent(BoardDoc.of([thing("a")]))).toBe(true);
});

it("begins at the frame a thing is in, the smallest of several", () => {
  const nodes = [...page("outer", 0, 0, 1000, 800), ...page("inner", 50, 50, 200, 100)];
  const { stops } = stopsOf(BoardDoc.of(nodes), boxOf);
  const at = (id: string) => {
    const n = nodes.find((o) => o.id === id) as BoardNode;
    return stops[stopOf(stops, n)]?.id;
  };
  expect(at("outer")).toBe("outer");
  expect(at("inner-in")).toBe("inner");
  expect(stopOf(stops, thing("away", { x: 5000 }))).toBe(-1);
});

it("calls a stop what it is called on the board, and one without a title nothing", () => {
  const f = frame("a", 0, 0, 400, 300, "  Cover ");
  const doc = BoardDoc.of([f, held("in", f), frame("b", 500, 0, 400, 300, "")]);
  const stop = (id: string | null) =>
    ({
      id: id === null ? null : nid(id),
      kind: "frame",
      box: f,
      things: [],
      besides: [],
      over: [],
    }) as const;
  expect(titleOf(stop("a"), doc, () => undefined)).toBe("Cover");
  expect(titleOf(stop("b"), doc, () => undefined)).toBeNull();
  expect(titleOf(stop(null), doc, () => undefined)).toBe("Whole board");
});
