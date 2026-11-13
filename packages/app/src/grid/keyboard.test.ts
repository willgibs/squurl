import { describe, expect, it } from "vitest";
import { commandForKey, type KeyInput, moveFocus } from "./keyboard.ts";
import { computeLayout, type LayoutRow } from "./layout.ts";

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("commandForKey", () => {
  it("maps arrows, with Shift extending and Cmd moving focus only", () => {
    expect(commandForKey(key("ArrowDown"))).toEqual({
      type: "move",
      move: "down",
      extend: false,
      focusOnly: false,
    });
    expect(commandForKey(key("ArrowLeft", { shiftKey: true }))).toEqual({
      type: "move",
      move: "left",
      extend: true,
      focusOnly: false,
    });
    expect(commandForKey(key("ArrowUp", { metaKey: true }))).toEqual({
      type: "move",
      move: "up",
      extend: false,
      focusOnly: true,
    });
    expect(commandForKey(key("PageDown"))?.type).toBe("move");
  });

  it("maps select all, clear and open", () => {
    expect(commandForKey(key("a", { metaKey: true }))).toEqual({ type: "selectAll" });
    expect(commandForKey(key("A", { ctrlKey: true }))).toEqual({ type: "selectAll" });
    expect(commandForKey(key("Escape"))).toEqual({ type: "clear" });
    expect(commandForKey(key("Enter"))).toEqual({ type: "open" });
    expect(commandForKey(key(" "))).toEqual({ type: "open" });
  });

  it("lets other keys through", () => {
    expect(commandForKey(key("a"))).toBeNull();
    expect(commandForKey(key("ArrowDown", { altKey: true }))).toBeNull();
    expect(commandForKey(key("Tab"))).toBeNull();
  });
});

describe("moveFocus", () => {
  const rows = Array.from({ length: 30 }, (_, i): LayoutRow<number> => [i, 100, 100, 0]);
  const l = computeLayout(rows, 3, 10, 320); // a regular 3 x 10 grid

  it("moves spatially", () => {
    expect(moveFocus(l, 4, "down", 500)).toBe(7);
    expect(moveFocus(l, 4, "up", 500)).toBe(1);
    expect(moveFocus(l, 4, "left", 500)).toBe(3);
    expect(moveFocus(l, 4, "right", 500)).toBe(5);
    expect(moveFocus(l, 5, "right", 500)).toBe(5);
  });

  it("handles Home, End and paging", () => {
    expect(moveFocus(l, 4, "home", 500)).toBe(0);
    expect(moveFocus(l, 4, "end", 500)).toBe(29);
    expect(moveFocus(l, 1, "pageDown", 330)).toBe(10);
    expect(moveFocus(l, 10, "pageUp", 330)).toBe(1);
  });

  it("starts at the fallback when nothing is focused", () => {
    expect(moveFocus(l, -1, "down", 500, 12)).toBe(12);
    expect(moveFocus(computeLayout<number>([], 3, 10, 320), -1, "down", 500)).toBe(-1);
  });
});
