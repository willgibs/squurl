import type { DetailID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  type CaptionPart,
  captionParts,
  pictureCaption,
  snippetText,
  textDirection,
} from "./matchCaption.ts";

describe("the picture-text caption", () => {
  it("quotes the snippet in the board's words", () => {
    expect(pictureCaption({ snippet: "HARBOR 26" })).toBe("Text in the picture: “HARBOR 26”");
  });
  it("says that what it quotes was said of a detail", () => {
    const detail = "det_1" as DetailID;
    expect(pictureCaption({ snippet: "One warm line", detail })).toBe("Detail: “One warm line”");
  });
  it("removes direction overrides, controls and invisible characters", () => {
    expect(snippetText("\u202Eevil\u202C har\u200Bbor\u0007 \u2066x\u2069")).toBe("evil harbor x");
  });
  it("makes one line of several", () => {
    expect(snippetText("Harbor\nFestival\r\n2026\u2028end")).toBe("Harbor Festival 2026 end");
  });
  it("cuts a long snippet with an ellipsis, never inside an emoji", () => {
    const out = snippetText(`${"a".repeat(119)}👍🏽 more`);
    expect(out.endsWith("…")).toBe(true);
    expect(Array.from(out).length).toBeLessThanOrEqual(121);
  });
  it("cuts a 5,000-character snippet to one short line", () => {
    const out = snippetText(`harbor ${"x".repeat(4993)}`);
    expect(out.startsWith("harbor x")).toBe(true);
    expect(out.endsWith("…")).toBe(true);
    expect(Array.from(out).length).toBeLessThanOrEqual(121);
  });
  it("keeps look-alike letters as they are (isolated where shown, never mistaken for markup)", () => {
    expect(snippetText("НАRBOR <b>26</b>")).toBe("НАRBOR <b>26</b>");
  });
  it("draws nothing for an empty snippet", () => {
    expect(pictureCaption({ snippet: "" })).toBeNull();
  });
  it("draws nothing for a snippet with nothing to show", () => {
    expect(pictureCaption({ snippet: "\u200B\u202E " })).toBeNull();
  });
});

// A line that holds `room` characters, standing in for the canvas's measure.
const line = (snippet: string, search: string, room: number) =>
  captionParts(snippet, search, (parts) => parts.map((p) => p.text).join("").length <= room);
const said = (parts: readonly CaptionPart[]) =>
  parts.map((p) => (p.found ? `[${p.text}]` : p.text)).join("");

describe("the caption cut to its card", () => {
  const long = "Three aspherical elements and a coating tuned by hand, so night streets stay sharp";

  it("keeps the found word, with what stands around it, and marks it", () => {
    expect(said(line(long, "night", 26))).toBe("…hand, so [night] streets…");
  });
  it("shows a snippet that fits whole", () => {
    expect(said(line("Night Botany", "night", 40))).toBe("[Night] Botany");
  });
  it("finds a word at the very end of a long text", () => {
    expect(said(line(`${"word ".repeat(16)}glass`, "glass", 18))).toBe("…word word [glass]");
  });
  it("marks every found word in view, matched as the search matches", () => {
    expect(said(line("Green glass, Glassware and a night light", "glass night", 60))).toBe(
      "Green [glass], [Glassware] and a [night] light",
    );
    expect(said(line("Le café fermé", "cafe ferme", 40))).toBe("Le [café] [fermé]");
  });
  it("starts with a found word wider than the line", () => {
    const word = `Donaudampfschifffahrtsgesellschaft${"s".repeat(40)}`;
    expect(said(line(`Die alte ${word} liegt`, "donau", 12))).toBe(`…[${word}]`);
  });
  it("works in scripts written without spaces", () => {
    expect(
      said(line("本日は閉店しました。またのご来店をお待ちしております。", "来店", 14)),
    ).toMatch(/^…\S*\[来店\]\S*…$/);
  });
  it("keeps right-to-left text in its own order", () => {
    const text = "نفتح كل يوم من الصباح حتى المساء في السوق القديم";
    expect(said(line(text, "السوق", 22))).toContain("[السوق]");
    expect(textDirection(text)).toBe("rtl");
    expect(textDirection("12 שלום")).toBe("rtl");
    expect(textDirection("12 Harbor")).toBe("ltr");
  });
  it("never cuts inside an emoji or between a letter and its accent", () => {
    for (let room = 6; room < 30; room++)
      for (const part of line(
        "👨\u200D👩\u200D👧 night 👨\u200D👩\u200D👧 e\u0301e\u0301e\u0301e\u0301 done",
        "night",
        room,
      ))
        expect(part.text).not.toMatch(/^[\u200D\u0301]|\u200D$|[\uD800-\uDBFF]$/);
  });
});
