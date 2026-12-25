import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cleanUntrustedText,
  INVISIBLE_REMOVED,
  JOINER_ENDS,
  JOINER_SCRIPTS,
  removeInvisible,
  SELECTORS_AFTER,
  TAG_FLAGS,
  tileLetter,
  UNTRUSTED_NAME_MAX,
} from "./untrusted.ts";

// The rule for text nobody can see; the Swift command line's tests read the same file.
type HexRange = [string, string];
const table = JSON.parse(
  readFileSync(new URL("../../../api/conformance/invisible-pairs.json", import.meta.url), "utf8"),
) as {
  removed: HexRange[];
  joinerScripts: [string, HexRange[]][];
  selectorsAfter: [HexRange[], HexRange[]][];
  joinerEnds: HexRange[];
  tagFlags: string[];
  pairs: [string, string][];
};
const ranges = (list: HexRange[]) => list.map(([lo, hi]) => [parseInt(lo, 16), parseInt(hi, 16)]);
const codes = (s: string) => Array.from(s, (c) => c.codePointAt(0)?.toString(16));

describe("removeInvisible", () => {
  it("holds the ranges of the shared file", () => {
    expect(INVISIBLE_REMOVED).toEqual(ranges(table.removed));
    expect(JOINER_SCRIPTS).toEqual(table.joinerScripts.map(([name, r]) => [name, ranges(r)]));
    expect(SELECTORS_AFTER).toEqual(table.selectorsAfter.map(([s, b]) => [ranges(s), ranges(b)]));
    expect(JOINER_ENDS).toEqual(ranges(table.joinerEnds));
    expect(TAG_FLAGS).toEqual(table.tagFlags);
  });

  it("leaves what the shared pairs say", () => {
    expect(table.pairs.length).toBeGreaterThan(40);
    for (const [text, left] of table.pairs) {
      expect(codes(removeInvisible(text)), codes(text).join(" ")).toEqual(codes(left));
    }
  });

  it("passes over a long run of what it removes at once", () => {
    // By reading the run again from each of its characters this would take an hour.
    const run = "\u{E0041}".repeat(500_000);
    expect(removeInvisible(`a${run}b`)).toBe("ab");
    expect(removeInvisible(`\u{1F3F4}${run}b`)).toBe("\u{1F3F4}b");
    expect(removeInvisible(`a\u{E007F}\u{E0041}\u{E007F}b`)).toBe("ab");
  });

  // Each character is harmless alone; a long run of them holds a text that nobody sees.
  it("leaves one invisible character in a place, and none among Latin letters", () => {
    const unseen = /\p{Default_Ignorable_Code_Point}/u;
    const all = Array.from({ length: 0xe1000 }, (_, cp) => cp)
      .filter((cp) => cp < 0xd800 || cp > 0xdfff)
      .map((cp) => String.fromCodePoint(cp))
      .filter((c) => unseen.test(c));
    expect(all.length).toBeGreaterThan(4000);
    const wrong: string[] = [];
    for (const c of all) {
      if (removeInvisible(`a${c.repeat(60)}b`) !== "ab") wrong.push(`a ${codes(c)}`);
      for (const at of [
        "\u{1F600}",
        "\u{1F3F4}",
        "\u4E00",
        "\u1820",
        "\u0628",
        "\u0915\u094D",
        "1",
      ]) {
        const left = Array.from(removeInvisible(at + c.repeat(60) + at));
        if (left.filter((one) => unseen.test(one)).length > 1)
          wrong.push(`${codes(at)} ${codes(c)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("cleanUntrustedText", () => {
  it("keeps an ordinary name", () => {
    expect(cleanUntrustedText("Claude Desktop")).toBe("Claude Desktop");
  });

  it("strips direction overrides, isolates and marks", () => {
    // "Evil\u202Eeganam ytiruces" would read as "Evil security manage" reversed.
    expect(cleanUntrustedText("Evil\u202Eeganam\u202C \u2067x\u2069\u200F")).toBe("Evileganam x");
  });

  it("strips control characters and collapses white space", () => {
    expect(cleanUntrustedText("A\u0000B\u0007\nC\t\tD\u0085E\u2028F")).toBe("AB C D E F");
  });

  it("caps the length in code points with an ellipsis", () => {
    const long = "W".repeat(200);
    const out = cleanUntrustedText(long);
    expect(Array.from(out)).toHaveLength(UNTRUSTED_NAME_MAX);
    expect(out.endsWith("…")).toBe(true);
    // Astral characters count once and are never split.
    const emoji = cleanUntrustedText("😀".repeat(50), 10);
    expect(Array.from(emoji)).toEqual([..."😀".repeat(9), "…"]);
  });

  it("strips invisible characters, so a name cannot be blank or hide letters", () => {
    expect(cleanUntrustedText("\u200B\u200C\u200D\u2060\u3164\u115F\uFFA0\u00AD\u2800")).toBe("");
    expect(cleanUntrustedText("Cl\u200Baude\u00AD Desk\u2060top\u{E0041}")).toBe("Claude Desktop");
    expect(cleanUntrustedText("A \u200B B\uE000\uF8FF")).toBe("A B");
  });

  it("keeps emoji whole: joiners between pictographs and their variation selectors", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(cleanUntrustedText(`${family} Fox \u2764\uFE0F 1\uFE0F\u20E3`)).toBe(
      `${family} Fox \u2764\uFE0F 1\uFE0F\u20E3`,
    );
    // A joiner between two letters is dropped, and a selector after one, which it cannot change.
    expect(cleanUntrustedText("a\u200Db\uFE0Fc")).toBe("abc");
    // The cap counts what the person sees, so a sequence is never cut in half.
    expect(cleanUntrustedText(`${family.repeat(5)}`, 3)).toBe(`${family}${family}…`);
  });

  it("cuts stacks of combining marks short", () => {
    const zalgo = `Z${"\u0336\u0301\u0310\u0352\u0353".repeat(6)}`;
    expect(Array.from(cleanUntrustedText(zalgo))).toHaveLength(4);
    // Ordinary accents survive.
    expect(cleanUntrustedText("Tie\u0302\u0301ng Vie\u0323\u0302t")).toBe("Ti\u1EBFng Vi\u1EC7t");
  });

  it("keeps right-to-left names as they are, minus their overrides", () => {
    expect(cleanUntrustedText("\u05E9\u05DC\u05D5\u05DD \u202Babc\u202C")).toBe(
      "\u05E9\u05DC\u05D5\u05DD abc",
    );
  });

  it("leaves markup as text", () => {
    expect(cleanUntrustedText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("tileLetter", () => {
  it("is the first letter or digit, upper-cased", () => {
    expect(tileLetter("claude Desktop")).toBe("C");
    expect(tileLetter("  \u202E 9lives")).toBe("9");
    expect(tileLetter("ébène")).toBe("É");
    expect(tileLetter("!!!", "x")).toBe("x");
  });
});
