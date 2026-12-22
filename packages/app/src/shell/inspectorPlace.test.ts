import { describe, expect, it } from "vitest";
import { inspectorShown, pictureRoom, toggledChoice } from "./inspectorPlace.ts";

describe("whether the Inspector's label is there", () => {
  it("goes by the view's width until the person chooses", () => {
    expect(inspectorShown(1280, null)).toBe(true);
    expect(inspectorShown(832, null)).toBe(true);
    expect(inspectorShown(831.5, null)).toBe(false);
    expect(inspectorShown(720, null)).toBe(false);
  });

  it("holds the person's choice at every width", () => {
    for (const width of [720, 832, 1680]) {
      expect(inspectorShown(width, "hidden")).toBe(false);
      expect(inspectorShown(width, "shown")).toBe(true);
    }
  });

  it("remembers only a choice that overrules the width", () => {
    expect(toggledChoice(1280, null)).toBe("hidden");
    expect(toggledChoice(1280, "hidden")).toBe(null);
    expect(toggledChoice(720, null)).toBe("shown");
    expect(toggledChoice(720, "shown")).toBe(null);
    // Chosen at one width, pressed at the other: always the other state than the one on screen.
    expect(toggledChoice(720, "hidden")).toBe("shown");
    expect(toggledChoice(1280, "shown")).toBe("hidden");
  });

  it("leaves the label's 304 to the picture only while it is not there", () => {
    expect(pictureRoom(true)).toBe(304);
    expect(pictureRoom(false)).toBe(0);
  });
});
