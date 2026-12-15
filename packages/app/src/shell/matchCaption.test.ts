import { describe, expect, it } from "vitest";
import { pictureCaption, snippetText } from "./matchCaption.ts";

describe("the picture-text caption", () => {
  it("quotes the snippet in the board's words", () => {
    expect(pictureCaption("HARBOR 26")).toBe("Text in the picture: “HARBOR 26”");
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
    expect(pictureCaption("")).toBeNull();
  });
  it("draws nothing for a snippet with nothing to show", () => {
    expect(pictureCaption("\u200B\u202E ")).toBeNull();
  });
});
