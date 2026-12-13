import type { Item, ItemID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { DRAG_OUT_MARGIN, dragOutSaves, pastViewport } from "./drop.ts";

describe("pastViewport", () => {
  const W = 800;
  const H = 600;
  it("is 24 px", () => expect(DRAG_OUT_MARGIN).toBe(24));

  it("hands off at 24 px past each edge, not at 23", () => {
    const sides: [string, (d: number) => [number, number]][] = [
      ["left", (d) => [-d, 300]],
      ["top", (d) => [400, -d]],
      ["right", (d) => [W + d, 300]],
      ["bottom", (d) => [400, H + d]],
    ];
    for (const [side, at] of sides) {
      expect(pastViewport(...at(23), W, H), `${side} 23`).toBe(false);
      expect(pastViewport(...at(24), W, H), `${side} 24`).toBe(true);
      expect(pastViewport(...at(80), W, H), `${side} 80`).toBe(true);
    }
  });

  it("never inside the viewport or at its edge", () => {
    for (const [x, y] of [
      [0, 0],
      [W, H],
      [400, 300],
      [-1, 300],
    ] as const)
      expect(pastViewport(x, y, W, H)).toBe(false);
  });
});

describe("dragOutSaves", () => {
  const rec = (id: string, fields: Partial<Item>) => ({ id, ...fields }) as Item;
  const records = new Map<string, Item>([
    ["a", rec("a", { kind: "image", fileName: "Grid study.jpg", title: "Grid" })],
    ["b", rec("b", { kind: "url", url: "https://example.com/", title: "Example" })],
    ["c", rec("c", { kind: "post", url: "https://example.com/p" })],
    ["d", rec("d", { kind: "note", note: "Notes on poster type" })],
    ["e", rec("e", { kind: "video" })],
    ["f", rec("f", { kind: "file" })],
  ]);

  it("carries each save as its own kind, in order", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "unloaded"] as ItemID[];
    expect(dragOutSaves(ids, (id) => records.get(id))).toEqual({
      items: [
        { id: "a", fileName: "Grid study.jpg", title: "Grid" },
        { id: "e" },
        { id: "f" },
        { id: "unloaded" },
      ],
      links: [{ url: "https://example.com/", title: "Example" }, { url: "https://example.com/p" }],
      notes: ["Notes on poster type"],
    });
  });

  it("says which entry was pressed, a link in a mixed drag too", () => {
    const ids = ["a", "b", "d", "e", "c"] as ItemID[];
    const of = (pressed?: string) =>
      dragOutSaves(ids, (id) => records.get(id), pressed as ItemID | undefined).pressed;
    expect(of("c")).toEqual({ kind: "links", index: 1 });
    expect(of("b")).toEqual({ kind: "links", index: 0 });
    expect(of("e")).toEqual({ kind: "items", index: 1 });
    expect(of("d")).toEqual({ kind: "notes", index: 0 });
    expect(of()).toBeUndefined();
    expect(of("missing")).toBeUndefined();
  });
});
