// The cuts of the activity record's sentences; the Swift core has the same tests by the same
// names (native/Tests/SquurlStoreTests/ActivitySentenceTests.swift).
import { describe, expect, it } from "vitest";
import { sentence } from "./sentences.ts";

const a58 = "a".repeat(58);
const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
const flag = "\u{1F1E8}\u{1F1ED}";
const accented = "é";

describe("a name in a sentence is cut by characters", () => {
  it("a family emoji at the cut stays whole", () => {
    expect(sentence.createdCollection(`${a58}${family}xyz`)).toBe(
      `Created collection ${a58}${family}…`,
    );
  });
  it("a flag at the cut stays whole", () => {
    expect(sentence.createdCollection(`${a58}${flag}xyz`)).toBe(
      `Created collection ${a58}${flag}…`,
    );
  });
  it("a letter with a combining accent at the cut stays whole", () => {
    expect(sentence.createdCollection(`${a58}${accented}xyz`)).toBe(
      `Created collection ${a58}${accented}…`,
    );
  });
  it("sixty characters, joined ones included, are not cut", () => {
    const name = `${a58}${family}${flag}`;
    expect(sentence.createdCollection(name)).toBe(`Created collection ${name}`);
  });
});

describe("an undo's sentence keeps the contract's 500 UTF-16 code units", () => {
  it("a sentence of astral characters longer than the limit", () => {
    const undid = sentence.undid("\u{1F3A8}".repeat(300)) ?? "";
    expect(undid.length).toBeLessThanOrEqual(500);
    expect(undid).toBe(`Undid: ${"\u{1F3A8}".repeat(246)}…`);
  });
  it("a joined emoji at the limit is left out whole", () => {
    expect(sentence.undid(family.repeat(70))).toBe(`Undid: ${family.repeat(61)}…`);
  });
  it("a sentence of 500 code units is not cut", () => {
    const undone = "b".repeat(493);
    expect(sentence.undid(undone)).toBe(`Undid: ${undone}`);
  });
});

it("every recorded read has its sentence, one call and several", () => {
  const one = { calls: 1, items: 1 };
  const many = { calls: 3, items: 8 };
  const said = (command: string) => [sentence.read(command, one), sentence.read(command, many)];
  expect(said("items.query")).toEqual(["Searched the library", "Searched the library 3 times"]);
  expect(said("items.similar")).toEqual([
    "Looked for similar pictures",
    "Looked for similar pictures 3 times",
  ]);
  expect(said("sync.changes")).toEqual([
    "Read changes to the library",
    "Read changes to the library 3 times",
  ]);
  expect(said("items.runs")).toEqual([
    "Looked for runs of screenshots",
    "Looked for runs of screenshots 3 times",
  ]);
  expect(said("view.get")).toEqual([
    "Asked what is selected or open",
    "Asked what is selected or open 3 times",
  ]);
  expect(said("items.get")).toEqual(["Read 1 item", "Read 8 items"]);
  expect(said("items.media")).toEqual(["Looked at 1 picture", "Looked at 8 pictures"]);
  expect(said("items.partColors")).toEqual([
    "Measured the colors in 1 picture",
    "Measured the colors in 8 pictures",
  ]);
  expect(said("items.imageText")).toEqual([
    "Read the text in 1 picture",
    "Read the text in 8 pictures",
  ]);
  expect(said("items.matches")).toEqual([
    "Checked what matched in 1 item",
    "Checked what matched in 8 items",
  ]);
});
