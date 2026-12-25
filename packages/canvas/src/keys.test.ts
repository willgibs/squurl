import { describe, expect, it } from "vitest";
import { keyAction } from "./keys.ts";

const press = (key: string, over: object = {}) =>
  keyAction({
    key,
    code: "",
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    ...over,
  });

describe("the board's keys", () => {
  it("are the plan's", () => {
    for (const [key, tool] of Object.entries({
      v: "select",
      t: "text",
      l: "arrow",
      f: "frame",
      c: "color",
    })) {
      expect(press(key)).toEqual({ do: "tool", tool });
    }
    expect(press("Backspace")).toEqual({ do: "remove" });
    expect(press("Enter")).toEqual({ do: "enter", crop: false });
    expect(press("d", { metaKey: true })).toEqual({ do: "duplicate" });
    expect(press("]", { metaKey: true })).toEqual({ do: "order", step: "forward" });
    expect(press("[", { metaKey: true, altKey: true })).toEqual({ do: "order", step: "back" });
    expect(press("ArrowUp", { shiftKey: true })).toEqual({
      do: "arrow",
      by: { x: 0, y: -1 },
      far: true,
      size: false,
    });
  });

  it("open a menu as the Mac does, and by a keyboard's own key for it", () => {
    expect(press("Enter", { ctrlKey: true })).toEqual({ do: "menu" });
    expect(press("F10", { shiftKey: true })).toEqual({ do: "menu" });
    expect(press("ContextMenu")).toEqual({ do: "menu" });
    expect(press("Enter", { metaKey: true })).toBeNull();
  });

  it("find Shift 1 by its place, whatever the keyboard types there", () => {
    expect(press("!", { shiftKey: true, code: "Digit1" })).toEqual({ do: "fit" });
    expect(press("+", { shiftKey: true, code: "Digit1" })).toEqual({ do: "fit" });
  });

  it("leave everything else to the app: Undo, Find, Paste, Tidy Up, New Board", () => {
    for (const key of ["z", "f", "v", "c", "3", "n"]) {
      expect(press(key, { metaKey: true })).toBeNull();
    }
    expect(press("z", { metaKey: true, shiftKey: true })).toBeNull();
    expect(press("t", { ctrlKey: true })).toBeNull();
    expect(press("t", { altKey: true })).toBeNull();
    expect(press("q")).toBeNull();
  });
});
