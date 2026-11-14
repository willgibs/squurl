import { describe, expect, it } from "vitest";
import { cleanUntrustedText, tileLetter, UNTRUSTED_NAME_MAX } from "./untrusted.ts";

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
