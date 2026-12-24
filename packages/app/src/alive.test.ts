import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { cornerIn, fileAt } from "./alive.ts";
import type { MediaUse } from "./host.ts";
import { playsOf } from "./plays.ts";

const item = (over: Partial<Item>): Item => ({ id: "itm_1", ...over }) as Item;
const mediaOf = (it: Item, use: MediaUse) => `media/${it.id}/${use}`;

describe("playsOf", () => {
  it("says what plays of a video and of an animated picture, and nothing of any other item", () => {
    expect(playsOf(item({ kind: "video", mime: "video/quicktime" }), mediaOf)).toBe(
      "media/itm_1/mark media/itm_1/play video/quicktime",
    );
    expect(playsOf(item({ kind: "gif" }), mediaOf)).toBe(
      "media/itm_1/mark media/itm_1/play image/gif",
    );
    for (const kind of ["image", "file", "note", "url", "post"] as const)
      expect(playsOf(item({ kind, mime: "video/mp4" }), mediaOf)).toBeUndefined();
  });
  it("says nothing where the host has no file to play", () => {
    expect(playsOf(item({ kind: "video", mime: "video/mp4" }), () => undefined)).toBeUndefined();
  });
});

describe("cornerIn", () => {
  it("finds the sign's corner in a picture of the card's own shape, at any size", () => {
    expect(cornerIn({ w: 200, h: 100 }, { w: 200, h: 100 })).toEqual({ x: 179, y: 79, size: 13 });
    expect(cornerIn({ w: 200, h: 100 }, { w: 400, h: 200 })).toEqual({ x: 358, y: 158, size: 26 });
  });
  it("counts what the card cuts away at both sides", () => {
    // Half of the picture's width shows: 100 px are cut at each side.
    expect(cornerIn({ w: 200, h: 200 }, { w: 400, h: 200 })).toEqual({ x: 279, y: 179, size: 13 });
  });
  it("is the middle of a side too short for the sign's place", () => {
    expect(cornerIn({ w: 300, h: 21 }, { w: 300, h: 21 })).toEqual({ x: 279, y: 4, size: 13 });
  });
});

describe("fileAt", () => {
  it("is the same for every version of an address, and another for another file", () => {
    const file = "squurl-media://media/itm_1/original";
    expect(fileAt(`${file}?v=3`)).toBe(file);
    expect(fileAt(`${file}?v=12`)).toBe(fileAt(file));
    expect(fileAt("/samples/play/a.mp4?w=2&v=1")).toBe("/samples/play/a.mp4?w=2");
    expect(fileAt("squurl-media://media/itm_2/original?v=3")).not.toBe(file);
  });
});
