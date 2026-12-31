import { describe, expect, it } from "vitest";
import { arrowOf, boxOfArrow } from "./arrow.ts";
import {
  Grounds,
  groundsOf,
  hexInk,
  type Ink,
  inkAlong,
  inkOn,
  inkOnColor,
  judge,
  PLAIN,
  runOf,
  SAMPLE,
  WHOLE,
} from "./ink.ts";
import { BoardDoc, type BoardItem, type BoardNode, type NodeID } from "./model.ts";

const node = (id: string, z: number, more: Partial<BoardNode>): BoardNode =>
  ({ id, x: 0, y: 0, w: 400, h: 300, z, ...more }) as BoardNode;
const words = (text: string, more: Partial<BoardNode> = {}): BoardNode =>
  node("words", 9, {
    x: 20,
    y: 20,
    w: 200,
    h: 50,
    text: { text, size: "l", face: "sans", bold: false, muted: false, align: "left" },
    ...more,
  });
const picture = (id: string, z: number, more: Partial<BoardNode> = {}): BoardNode =>
  node(id, z, { item: { itemId: `item-${id}` }, ...more } as Partial<BoardNode>);
const item = (id: string, more: Partial<BoardItem> = {}): BoardItem =>
  ({
    id: `item-${id}`,
    kind: "image",
    width: 800,
    height: 600,
    color: 0x808080,
    ...more,
  }) as BoardItem;
/** A picture so light at each of its places, across and down from 0 to 1. */
const sampled = (light: (x: number, y: number) => number) =>
  Uint8Array.from({ length: SAMPLE * SAMPLE }, (_, i) =>
    Math.round(light((i % SAMPLE) / SAMPLE, Math.floor(i / SAMPLE) / SAMPLE) * 255),
  );
const look = (
  nodes: BoardNode[],
  items: BoardItem[],
  light: ((x: number, y: number) => number) | null = null,
  own: Ink = "light",
) => {
  const doc = BoardDoc.of(nodes, items);
  const n = doc.get("words" as NodeID) as BoardNode;
  const box = runOf(n, n.h);
  const under = new Grounds(doc).under(n.id, box);
  const sample = light && sampled(light);
  return inkOn(
    box,
    44,
    under.flatMap((g) => groundsOf(g, doc, () => sample)),
    own,
  );
};

// How light real pictures are at the places under a title, row by row.
/** Pale lavender, with the edge of a darker stone under one corner of the word. */
const STAIRS = [
  0.81, 0.81, 0.82, 0.81, 0.8, 0.78, 0.68, 0.58, 0.5, 0.46, 0.53, 0.81, 0.8, 0.82, 0.77, 0.8, 0.78,
  0.76, 0.65, 0.51, 0.39, 0.27, 0.81, 0.8, 0.8, 0.75, 0.7, 0.73, 0.78, 0.77, 0.77, 0.76, 0.73, 0.8,
  0.8, 0.8, 0.6, 0.65, 0.72, 0.78, 0.78, 0.78, 0.77, 0.77, 0.8, 0.8, 0.8, 0.79, 0.79, 0.79, 0.79,
  0.78, 0.78, 0.78, 0.77,
];
const WOOD = [
  0.44, 0.29, 0.31, 0.29, 0.57, 0.41, 0.85, 0.84, 0.83, 0.84, 0.84, 0.42, 0.39, 0.28, 0.64, 0.67,
  0.69, 0.84, 0.83, 0.82, 0.82, 0.81, 0.31, 0.33, 0.35, 0.62, 0.63, 0.77, 0.8, 0.78, 0.78, 0.77,
  0.76, 0.26, 0.25, 0.31, 0.3, 0.42, 0.63, 0.77, 0.77, 0.76, 0.77, 0.76,
];
const CLOTH = [
  0.35, 0.42, 0.41, 0.62, 0.85, 0.34, 0.26, 0.41, 0.28, 0.55, 0.79, 0.71, 0.55, 0.53, 0.41, 0.69,
  0.35, 0.42, 0.41, 0.62, 0.85, 0.34, 0.26, 0.41, 0.28, 0.55, 0.79, 0.71, 0.55, 0.53, 0.41, 0.69,
  0.36, 0.42, 0.78, 0.88, 0.85, 0.75, 0.47, 0.3, 0.33, 0.54, 0.76, 0.86, 0.77, 0.7, 0.78, 0.83,
  0.66, 0.81, 0.86, 0.77, 0.49, 0.86, 0.86, 0.71, 0.33, 0.31, 0.36, 0.6, 0.59, 0.52, 0.72, 0.62,
  0.79, 0.69, 0.47, 0.45, 0.34, 0.51, 0.7, 0.79, 0.72, 0.52, 0.35, 0.4, 0.55, 0.53, 0.59, 0.52,
];
const FLOOR = [
  0.56, 0.48, 0.45, 0.46, 0.47, 0.49, 0.5, 0.51, 0.32, 0.34, 0.35, 0.35, 0.34, 0.37, 0.37, 0.23,
  0.63, 0.5, 0.51, 0.51, 0.52, 0.52, 0.5, 0.48, 0.22, 0.45, 0.54, 0.5, 0.47, 0.49, 0.44, 0.3, 0.53,
  0.51, 0.51, 0.53, 0.54, 0.54, 0.54, 0.44, 0.25, 0.46, 0.51, 0.54, 0.54, 0.51, 0.23, 0.41, 0.62,
  0.61, 0.62, 0.65, 0.66, 0.68, 0.69, 0.67, 0.58, 0.72, 0.73, 0.76, 0.77, 0.78, 0.33, 0.63, 0.68,
  0.71, 0.72, 0.74, 0.75, 0.77, 0.78, 0.8, 0.82, 0.82, 0.83, 0.84, 0.84, 0.85, 0.82, 0.84,
];

describe("the ink of words", () => {
  it("sees the tile beside a logo that is whole on it, and the logo in its own place", () => {
    // A white square on a dark tile, in a box twice as wide as it is high.
    const doc = BoardDoc.of(
      [picture("a", 1, { w: 400, h: 200 })],
      [item("a", { width: 100, height: 100, color: 0x202020 })],
    );
    const n = doc.get("a" as NodeID) as BoardNode;
    const light = (whole: boolean, x: number) =>
      groundsOf(
        n,
        doc,
        () => sampled(() => 1),
        () => whole,
      )[0]?.at(x, 100) ?? null;
    expect(light(false, 20)).toBe(1);
    expect(light(true, 20)).toBeLessThan(0.3);
    expect(light(true, 200)).toBe(1);
    expect(light(true, 380)).toBeLessThan(0.3);
  });

  it.each<[string, number, Ink]>([
    ["white", 1, "dark"],
    ["a light picture", 0.85, "dark"],
    ["a dark picture", 0.3, "light"],
    ["black", 0, "light"],
  ])("on %s is the same in both appearances", (_, light, ink) => {
    for (const own of ["light", "dark"] as const)
      expect(judge([light, light], own, 0.12)).toEqual({ ink, soft: false });
  });

  it("stays the appearance's own where the two are about as good", () => {
    expect(judge([0.62], "light", 0.12).ink).toBe("light");
    expect(judge([0.62], "dark", 0.12).ink).toBe("dark");
  });

  it("is light with a soft shade where neither reads everywhere, unless most of it is white", () => {
    expect(judge([0.95, 0.2, 0.9, 0.25], "dark", 0.12)).toEqual({ ink: "light", soft: true });
    const threeQuarters = [0.98, 0.98, 0.98, 0.3];
    expect(judge(threeQuarters, "light", 0.12)).toEqual({ ink: "dark", soft: true });
  });

  it("is dark without a shade where four fifths of the ground are pale", () => {
    for (const own of ["light", "dark"] as const) {
      expect(judge([0.7, 0.7, 0.7, 0.7, 0.2], own, 0.12)).toEqual({ ink: "dark", soft: false });
      expect(judge(STAIRS, own, 0.12)).toEqual({ ink: "dark", soft: false });
    }
  });

  it.each([
    ["a wood against the sky", WOOD],
    ["a patterned cloth", CLOTH],
    ["a gray floor with a shadow on it", FLOOR],
  ])("is light with a shade on %s", (_, places) => {
    for (const own of ["light", "dark"] as const)
      expect(judge(places, own, 0.12)).toEqual({ ink: "light", soft: true });
  });

  it("is the appearance's on the bare board, a frame, a card of words and in the Trash", () => {
    expect(look([words("Title")], [])).toBe(PLAIN);
    expect(look([node("f", 1, { frame: { title: "" } }), words("Title")], [])).toBe(PLAIN);
    const note = item("p", { kind: "note", width: 0, height: 0 });
    expect(look([picture("p", 1), words("Title")], [note])).toBe(PLAIN);
    const gone = item("p", { trashedAt: "2026-01-01T00:00:00.000Z" });
    expect(look([picture("p", 1), words("Title")], [gone], () => 1)).toBe(PLAIN);
  });

  it("goes by the part of the picture under them, not by its recorded color", () => {
    const top = (_: number, y: number) => (y < 0.5 ? 0.95 : 0.1);
    const dark = item("p", { color: 0x101010 });
    expect(look([picture("p", 1), words("Title")], [dark], top).ink).toBe("dark");
    expect(look([picture("p", 1), words("Title", { y: 230 })], [dark], top).ink).toBe("light");
    expect(look([picture("p", 1), words("Title")], [dark]).ink).toBe("light");
  });

  it("follows a crop to the part that shows", () => {
    const right = (x: number) => (x > 0.5 ? 0.95 : 0.1);
    const crop = { x: 0.5, y: 0, w: 0.5, h: 1 };
    const cropped = picture("p", 1, {
      item: { itemId: "item-p", crop } as BoardNode["item"] & object,
    });
    expect(look([cropped, words("Title")], [item("p")], right).ink).toBe("dark");
    expect(look([picture("p", 1), words("Title")], [item("p")], right).ink).toBe("light");
  });

  it("goes by what is in front, and not by what lies over the words", () => {
    const under = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const front = node("b", 2, { color: { color: "#101010" } } as Partial<BoardNode>);
    const over = node("c", 20, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    expect(look([under, front, over, words("Title")], [])).toMatchObject({
      ink: "light",
      parts: [],
    });
  });

  it("changes at the edge of what they lie half on, each part in its own", () => {
    const half = words("Living room", { x: 300 });
    const said = look([picture("p", 1), half], [item("p")], () => 0.95);
    expect(said.parts).toEqual([{ x: -300, y: -20, w: 400, h: 300, ink: "dark", soft: false }]);
    const white = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const black = node("b", 2, { x: 400, color: { color: "#000000" } } as Partial<BoardNode>);
    expect(look([white, black, half], []).parts.map((p) => p.ink)).toEqual(["light", "dark"]);
  });

  it("is one across two things on which the same reads", () => {
    const half = words("Living room", { x: 300 });
    const white = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const cream = node("b", 2, { x: 400, color: { color: "#f0e6c8" } } as Partial<BoardNode>);
    expect(look([white, cream, half], [])).toEqual({ ink: "dark", parts: [], soft: [] });
  });

  it("on a saved page is the picture's above its foot and the appearance's on it", () => {
    const page = item("p", { kind: "url" });
    const at = (y: number) =>
      look([picture("p", 1), words("Title", { y })], [page], () => 0.95, "light");
    expect(at(20).ink).toBe("dark");
    expect(at(252)).toBe(PLAIN);
  });

  it("is not asked of the empty part of a wide box", () => {
    const wide = words("Hi", { x: 300, w: 600 });
    const color = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    expect(look([color, wide], [])).toMatchObject({ ink: "dark", parts: [] });
  });
});

describe("the ink of an arrow", () => {
  /** The inks along an arrow over these things, each as "ink from-to" in its x, "~" for a shade. */
  const along = (
    from: [number, number],
    to: [number, number],
    things: BoardNode[],
    own: Ink = "dark",
    light?: (x: number, y: number) => number,
    bend = 0,
  ) => {
    const { box, start } = boxOfArrow({ x: from[0], y: from[1] }, { x: to[0], y: to[1] });
    const n = node("arrow", 9, { ...box, arrow: { start, bend } });
    const items = things.flatMap((t) => (t.item ? [item(t.id)] : []));
    const doc = BoardDoc.of([...things, n], items);
    const sample = light && sampled(light);
    const under = new Grounds(doc)
      .under(n.id, box)
      .flatMap((g) => groundsOf(g, doc, () => sample ?? null));
    const strokes = inkAlong(arrowOf(n, { start, bend }), under, own);
    const x = (t: number) => Math.round(from[0] + (to[0] - from[0]) * t);
    return strokes.map(
      (s) => `${s.ink ?? "own"}${s.soft ? "~" : ""} ${x(s.t0)}-${x(s.t1)}${s.head ? " head" : ""}`,
    );
  };
  const blue = (more: Partial<BoardNode>) =>
    node("blue", 1, { color: { color: "#1b3c6e" }, ...more });
  const pale = (more: Partial<BoardNode>) =>
    node("pale", 2, { color: { color: "#f0e6c8" }, ...more });

  it("is the appearance's on the bare board and on a frame", () => {
    const frame = node("frame", 1, { frame: { title: "" } });
    expect(along([20, 100], [380, 100], [frame])).toEqual(["own 20-380 head"]);
    expect(inkAlong({ from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, bend: 0 }, [], "dark")).toBe(WHOLE);
  });

  it("changes where its line goes from one thing to another, and is whole again on one", () => {
    expect(along([-200, 100], [900, 100], [blue({})])).toEqual([
      "own -200-0",
      "light 0-400",
      "own 400-900 head",
    ]);
    expect(along([20, 100], [380, 100], [blue({})])).toEqual(["light 20-380 head"]);
    expect(along([100, 100], [700, 100], [blue({}), pale({ x: 400 })], "light")).toEqual([
      "light 100-400",
      "dark 400-700 head",
    ]);
  });

  it("has its head in one ink, that of what most of it lies on", () => {
    // Its tip is only just on the blue.
    expect(along([-300, 100], [2, 100], [blue({})])).toEqual(["own -300-2 head"]);
    expect(along([-300, 100], [20, 100], [blue({})]).at(-1)).toMatch(/^light \d+-20 head$/);
  });

  it("does not change for a corner it only cuts", () => {
    expect(along([-300, 100], [300, 100], [blue({ w: 8 })])).toEqual(["own -300-300 head"]);
  });

  it("goes by the places under the line, not by those in its box", () => {
    const left = (x: number) => (x < 0.5 ? 0.9 : 0.1);
    const down = along([60, 20], [70, 280], [picture("photo", 1)], "dark", left);
    expect(down).toEqual(["dark 60-70 head"]);
    // Bowed far enough, it runs over the dark half.
    const bowed = along([150, 20], [150, 280], [picture("photo", 1)], "dark", left, -0.9);
    expect(bowed.join()).toContain("light");
  });

  it("has a soft shade where the picture is light and dark by turns", () => {
    const checks = (x: number, y: number) =>
      (Math.floor(x * 16) + Math.floor(y * 16)) % 2 ? 0.95 : 0.1;
    // Its head lies over a corner where four of them meet.
    const on = along([-100, 30], [355, 249], [picture("photo", 1)], "dark", checks);
    expect(on[0]).toMatch(/^own -100/);
    expect(on.slice(1).every((s) => s.startsWith("light~"))).toBe(true);
  });

  it("keeps its head in the ink of its line on one thing, unless it would be lost there", () => {
    const lamp = (at: number) => (x: number) => (x > at ? 0.97 : 0.1);
    const photo = [picture("photo", 1)];
    expect(along([20, 100], [300, 100], photo, "dark", lamp(0.76))).toEqual(["light 20-300 head"]);
    const lost = along([20, 100], [340, 100], photo, "dark", lamp(0.76));
    expect(lost.map((s) => s.split(" ")[0])).toEqual(["light", "dark"]);
  });

  it("survives an arrow without a length", () => {
    expect(along([50, 50], [50, 50], [blue({})]).at(-1)).toMatch(/^light .*head$/);
  });
});

describe("on a color that was chosen", () => {
  const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const light = (rgb: number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((v) => channel(v / 255));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const hexOf = (rgb: number[]) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  /** The contrast of the hex as it is drawn, its ink let through by so much. */
  const reads = (rgb: number[], more: boolean) => {
    const [v = 0, , , share = 1] =
      hexInk(hexOf(rgb), more)
        .match(/[\d.]+/g)
        ?.map(Number) ?? [];
    const [a, b] = [light(rgb.map((c) => c + (v - c) * share)), light(rgb)].sort((x, y) => y - x);
    return ((a ?? 0) + 0.05) / ((b ?? 0) + 0.05);
  };
  const colors: number[][] = Array.from({ length: 256 }, (_, v) => [v, v, v]);
  for (let r = 0; r < 256; r += 15)
    for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) colors.push([r, g, b]);
  const least = (more: boolean) => Math.min(...colors.map((c) => reads(c, more)));

  it("white is the ink as long as it has 4 to 1, though black has more by then", () => {
    for (const hex of ["#2f5d8c", "#407396", "#a35e33", "#777777", "#6d7e5d", "#c8562f"])
      expect(inkOnColor(hex, false), hex).toBe("light");
    for (const hex of ["#e5531a", "#6d9dc0", "#91a5a2", "#db9010"])
      expect(inkOnColor(hex, false), hex).toBe("dark");
    expect(least(false)).toBeGreaterThanOrEqual(4);
  });

  it("with Increase Contrast it is the one that has more: 4.5 to 1 on every color", () => {
    for (const hex of ["#777777", "#6d7e5d", "#c8562f"])
      expect(inkOnColor(hex, true), hex).toBe("dark");
    expect(inkOnColor("#407396", true)).toBe("light");
    expect(least(true)).toBeGreaterThanOrEqual(4.5);
  });

  it("the hex is soft where that reads well, and full where it would not", () => {
    expect(hexInk("#2f5d8c", false)).toBe("rgb(255 255 255 / 0.88)");
    expect(hexInk("#777777", false)).toBe("rgb(255 255 255 / 1)");
    expect(hexInk("#91a5a2", false)).toBe("rgb(0 0 0 / 0.72)");
    expect(hexInk("#91a5a2", true)).toBe("rgb(0 0 0 / 1)");
  });

  it("words and arrows on a color have the ink its hex has", () => {
    for (const hex of ["#777777", "#c8562f", "#339944", "#778844", "#dd3388", "#e5531a"])
      for (const more of [false, true]) {
        const card = node("a", 1, { color: { color: hex } } as Partial<BoardNode>);
        const doc = BoardDoc.of([card], []);
        const under = groundsOf(card, doc, () => null, undefined, more);
        const ink = inkOnColor(hex, more);
        const box = { x: 20, y: 20, w: 200, h: 50 };
        expect(inkOn(box, 14, under, "dark"), hex).toEqual({ ink, parts: [], soft: [] });
        const arrow = { from: { x: 20, y: 20 }, to: { x: 220, y: 120 }, bend: 0 };
        expect(inkAlong(arrow, under, "dark"), hex).toEqual([
          { t0: 0, t1: 1, head: true, ink, soft: false },
        ]);
      }
  });
});

it("words beside what is lifted out of a picture stand on what lies behind it", () => {
  const dark = picture("dark", 1, {
    item: { itemId: "item-dark", lift: {} },
  } as Partial<BoardNode>);
  const doc = BoardDoc.of([dark], [item("dark", { color: 0x000000 })]);
  // It takes the left half of its box.
  const solid = (n: BoardNode, p: { x: number }) => p.x < n.x + n.w / 2;
  const [ground] = groundsOf(dark, doc, () => null, undefined, false, solid);
  expect([ground?.holds?.(100, 100), ground?.holds?.(300, 100)]).toEqual([true, false]);
  const grounds = ground ? [ground] : [];
  const ink = (x: number) => inkOn({ x, y: 20, w: 100, h: 50 }, 44, grounds, "dark");
  expect(ink(250)).toEqual(PLAIN);
  expect(ink(20)).not.toEqual(PLAIN);
});
