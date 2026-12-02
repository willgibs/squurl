// The cuts of the activity record's sentences; the Swift core has the same tests by the same
// names (native/Tests/SquurlStoreTests/ActivitySentenceTests.swift).
import { describe, expect, it } from "vitest";
import { sentence } from "./sentences.ts";

const a58 = "a".repeat(58);
const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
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
