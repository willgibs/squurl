import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { tileOf } from "./clearGround.ts";
import { blank, recognized } from "./markPick.ts";

const core = readFileSync(
  new URL("../../../native/Sources/SquurlModels/ClearGround.swift", import.meta.url),
  "utf8",
);
const tiles = [...core.matchAll(/case \.(\w+): 0x([0-9A-F_]+)/g)].map(
  ([, name, hex]) => [name, Number.parseInt((hex ?? "").replaceAll("_", ""), 16)] as const,
);

test("the tiles are the core's", () => {
  expect(tiles.map(([name]) => name)).toEqual(["light", "dark", "gray"]);
  for (const [, color] of tiles) {
    const css = `#${color.toString(16).padStart(6, "0")}`;
    expect(tileOf(color)).toBe(css);
    expect(tileOf(css)).toBe(css);
  }
});

test("any other color is a picture's own", () => {
  for (const color of [0, 0xffffff, 0xf0f0ef, 0x2c2c2d, 0x9e826d, null, undefined, "", "#ffffff"])
    expect(tileOf(color)).toBeUndefined();
});

test("a logo is recognized by its own colors, never by its tile", () => {
  for (const [name, color] of tiles) {
    expect(blank(color), name).toBe(true);
    const blue = recognized({ color, palette: [{ color: 0x1f4fff, share: 1000 }] });
    const black = recognized({ color, palette: [{ color: 0x0b0b0c, share: 1000 }] });
    expect(blue, name).toBeGreaterThan(black);
    expect(blue, name).toBeGreaterThan(0.02);
  }
});
