import { describe, expect, it } from "vitest";
import { inspectorShown, pictureRoom, turned } from "./inspectorPlace.ts";

describe("whether the Inspector's label is there", () => {
  it("goes by the view's width until the person chooses", () => {
    expect(inspectorShown(1280, null)).toBe(true);
    expect(inspectorShown(832, null)).toBe(true);
    expect(inspectorShown(831.5, null)).toBe(false);
    expect(inspectorShown(720, null)).toBe(false);
  });

  it("stays hidden at every width once it was hidden where there is room", () => {
    for (const width of [720, 832, 1680]) expect(inspectorShown(width, "hidden")).toBe(false);
  });

  it("keeps a wide view's choice, and none made in a narrow one", () => {
    expect(turned(1280, null, false)).toEqual({ choice: "hidden", once: false });
    expect(turned(1280, "hidden", false)).toEqual({ choice: null, once: false });
    for (const choice of [null, "hidden"] as const) {
      expect(turned(720, choice, false)).toEqual({ choice, once: true });
      expect(turned(720, choice, true)).toEqual({ choice, once: false });
    }
  });

  it("always leaves the other state than the one on screen", () => {
    for (const width of [720, 831.5, 832, 1280])
      for (const choice of [null, "hidden"] as const)
        for (const once of [false, true]) {
          const next = turned(width, choice, once);
          expect(next.once || inspectorShown(width, next.choice)).toBe(
            !(once || inspectorShown(width, choice)),
          );
        }
  });

  it("leaves the label's 304 to the picture only while it is not there", () => {
    expect(pictureRoom(true)).toBe(304);
    expect(pictureRoom(false)).toBe(0);
  });
});
