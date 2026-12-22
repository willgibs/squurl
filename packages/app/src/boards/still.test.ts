// A board's picture is drawn on a page without the shell, by the same styles. What a style says only
// inside the shell is missing there without a word: the cards of notes and links once came out
// without their white and with their words further in.
import { globSync, readFileSync } from "node:fs";
import type { Item } from "@squurl/api/types";
import { expect, test } from "vitest";
import { addressesOf } from "./still.ts";

const styles = globSync("packages/app/src/**/*.css").map((file) => ({
  file,
  css: readFileSync(file, "utf8").replace(/\/\*.*?\*\//gs, ""),
}));
/** What stands on a board, by the names of its elements' classes. */
const ON_A_BOARD = /\.sq-(?:node|picture|grid-words|card-(?!s\b)|board__(?:title|labels|world))/;

const rules = styles.flatMap(({ file, css }) =>
  [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => ({
    file,
    selector: (m[1] as string).trim().replace(/\s+/g, " "),
    body: m[2] as string,
  })),
);

test("the styles are read", () => {
  expect(styles.length).toBeGreaterThan(8);
  expect(rules.some((r) => ON_A_BOARD.test(r.selector))).toBe(true);
});

test("a rule for what is on a board holds in its picture as it does in the shell", () => {
  const onlyInShell = rules.filter(
    ({ selector }) =>
      ON_A_BOARD.test(selector) &&
      /\.sq-(?:shell|board-page|board-host)(?![\w-])/.test(selector) &&
      !selector.includes(".sq-still"),
  );
  expect(onlyInShell.map((r) => `${r.file}: ${r.selector}`)).toEqual([]);
});

test("so does every value such a rule takes from the shell", () => {
  const given = (where: RegExp) =>
    new Set(
      rules
        .filter((r) => where.test(r.selector))
        .flatMap((r) => [...r.body.matchAll(/(--sq-[\w-]+)\s*:/g)].map((m) => m[1] as string)),
    );
  const [shell, still] = [given(/\.sq-shell(?![\w-])/), given(/\.sq-still(?![\w-])/)];
  const used = new Set(
    rules
      .filter((r) => ON_A_BOARD.test(r.selector))
      .flatMap((r) => [...r.body.matchAll(/var\((--sq-[\w-]+)/g)].map((m) => m[1] as string)),
  );
  expect([...used].filter((name) => shell.has(name) && !still.has(name))).toEqual([]);
});

test("a picture is drawn from the smallest file that is large enough, else a larger, else a smaller", () => {
  const of = (pixels: number, missing = false) =>
    addressesOf({ id: "itm_a" } as Item, pixels, missing, (_, use) => use);
  expect(of(150)).toEqual(["mark", "card", "board", "focus"]);
  expect(of(800)).toEqual(["board", "focus", "card", "mark"]);
  expect(of(5000)).toEqual(["focus", "board", "card", "mark"]);
  // What is missing has its previews at most.
  expect(of(800, true)).toEqual(["board", "card", "mark"]);
  expect(of(5000, true)).toEqual(["board", "card", "mark"]);
});
