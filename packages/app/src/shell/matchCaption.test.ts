import { describe, expect, it } from "vitest";
import { pictureCaption, snippetText } from "./matchCaption.ts";

describe("the picture-text caption", () => {
  it("quotes the snippet in the board's words", () => {
    expect(pictureCaption("HARBOR 26")).toBe("Text in the picture: “HARBOR 26”");
  });
  it("removes direction overrides, controls and invisible characters", () => {
    expect(snippetText("‮evil‬ har​bor\u0007 ⁦x⁩")).toBe("evil harbor x");
  });
  it("makes one line of several", () => {
    expect(snippetText("Harbor\nFestival\r\n2026 end")).toBe("Harbor Festival 2026 end");
  });
  it("cuts a long snippet with an ellipsis, never inside an emoji", () => {
    const out = snippetText(`${"a".repeat(119)}👍🏽 more`);
    expect(out.endsWith("…")).toBe(true);
    expect(Array.from(out).length).toBeLessThanOrEqual(121);
  });
  it("draws nothing for a snippet with nothing to show", () => {
    expect(pictureCaption("​‮ ")).toBeNull();
  });
});
