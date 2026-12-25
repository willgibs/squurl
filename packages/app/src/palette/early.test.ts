import { expect, test } from "vitest";
import { type Early, NOTHING_YET, typedEarly } from "./early.ts";

const typed = (...keys: string[]) =>
  keys.reduce<Early | null>((early, key) => early && typedEarly(early, key), NOTHING_YET);

test("letters, spaces and signs are kept in their order", () => {
  expect(typed("b", "r", "i", "n", "g", " ", "É", "#")).toEqual({
    text: "bring É#",
    chosen: false,
  });
});

test("backspace takes back the last sign, also one of two halves, and nothing from nothing", () => {
  expect(typed("a", "🪑", "Backspace")?.text).toBe("a");
  expect(typed("Backspace", "a")?.text).toBe("a");
});

test("keys with a name of their own add nothing", () => {
  expect(typed("a", "ArrowDown", "Tab", "Shift", "F5", "Dead", "b")?.text).toBe("ab");
});

test("Return comes after what was typed before it, and what is typed later is not part of it", () => {
  expect(typed("a", "b", "Enter", "c", "Backspace", "Enter")).toEqual({ text: "ab", chosen: true });
  expect(typed("Enter")).toEqual({ text: "", chosen: true });
});

test("Escape takes the opening back, also after Return", () => {
  expect(typed("a", "Escape")).toBeNull();
  expect(typed("a", "Enter", "Escape")).toBeNull();
});
