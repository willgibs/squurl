import type { Item } from "@squurl/api/types";
import { expect, test } from "vitest";
import { drawWords, firstWords, linesOf, wordsOf } from "./words.ts";

const item = (more: Partial<Item>) => ({ id: "itm_1", tags: [], ...more }) as Item;
/** Every letter is one wide. */
const letters = (text: string) => text.length;

test("a note says its first whole words, a link its site, a file its kind", () => {
  const said = (more: Partial<Item>) => wordsOf(item(more))?.words;
  expect(said({ kind: "note", note: "  Slow\n doors " })).toBe("Slow doors");
  const long = said({ kind: "note", note: "Handrails that end in a curl. ".repeat(9) }) ?? "";
  expect(long.length).toBeLessThan(75);
  expect(long).toMatch(/ (Handrails|that|end|in|a|curl)…$/);
  expect(said({ kind: "url", url: "https://www.example.com/a/b" })).toBe("example.com");
  expect(said({ kind: "file", fileName: "Mollen.otf", mime: "font/otf" })).toBe("OTF");
  expect(said({ kind: "file", fileName: "notes" })).toBe("File");
  // A picture that is still being made keeps its color.
  expect(said({ kind: "image" })).toBeUndefined();
  expect(said({ kind: "note", note: "" })).toBeUndefined();
});

test("words without a space are cut where their room ends", () => {
  expect(firstWords("木目の色を合わせる".repeat(20))).toHaveLength(73);
});

test("a line ends at a space, at a dot or a hyphen of an address, and in Japanese anywhere", () => {
  expect(linesOf("A grid is a promise", 7, letters)).toEqual(["A grid", "is a", "promise"]);
  expect(linesOf("quietchairs.example", 11, letters)).toEqual(["quietchairs", ".example"]);
  expect(linesOf("a-very-long-name.example", 9, letters)).toEqual([
    "a-very-",
    "long-name",
    ".example",
  ]);
  expect(linesOf("木目の色を合わせる", 4, letters)).toEqual(["木目の色", "を合わせ", "る"]);
  expect(linesOf("unbreakable", 4, letters)).toBeNull();
});

test.each([
  ["note", "Handrails that end in a curl. Look at the ones by the harbor stairs…"],
  ["link", "a-very-long-name-for-a-studio-by-the-sea.example"],
  ["link", "unbreakablenameofasitethatneverends.example"],
  ["file", "OTF"],
] as const)("all of a %s stands inside its tile: %s", (kind, words) => {
  let size = 0;
  const written: { text: string; x: number; y: number }[] = [];
  const at = {
    set font(face: string) {
      size = Number(/([\d.]+)px/.exec(face)?.[1]);
    },
    letterSpacing: "",
    fillStyle: "",
    globalAlpha: 1,
    textBaseline: "alphabetic" as const,
    fillRect: () => {},
    fillText: (text: string, x: number, y: number) => written.push({ text, x, y }),
    measureText: (text: string) => ({ width: text.length * size * 0.55 }),
  };
  drawWords(at as unknown as Parameters<typeof drawWords>[0], { kind, words, ground: 9 }, 120, 96);
  expect(
    written
      .map((line) => line.text)
      .join("")
      .replace(/\s/g, ""),
  ).toBe(words.replace(/\s/g, ""));
  for (const { text, x, y } of written) {
    expect(x + text.length * size * 0.55).toBeLessThanOrEqual(120);
    expect(y).toBeLessThan(96);
    expect(y - size * 0.7).toBeGreaterThan(0);
  }
});
