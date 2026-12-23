import { describe, expect, it } from "vitest";
import { isShownKey } from "./MenuContent.tsx";

const press = (
  key: string,
  mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>> = {},
) => ({
  key,
  metaKey: mods.meta ?? false,
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
});

describe("a key a menu row shows", () => {
  it("is that key with exactly its modifiers", () => {
    expect(isShownKey("⌘⌫", press("Backspace", { meta: true }))).toBe(true);
    expect(isShownKey("⌘⌫", press("Delete", { meta: true }))).toBe(true);
    expect(isShownKey("⌘⌫", press("Backspace"))).toBe(false);
    expect(isShownKey("⌘⌫", press("Backspace", { meta: true, shift: true }))).toBe(false);
    expect(isShownKey("⌘⌫", press("Backspace", { ctrl: true }))).toBe(false);
    expect(isShownKey("⌘C", press("c", { meta: true }))).toBe(true);
    expect(isShownKey("⌘C", press("C", { meta: true }))).toBe(true);
    expect(isShownKey("⌘C", press("v", { meta: true }))).toBe(false);
    expect(isShownKey("⌥←", press("ArrowLeft", { alt: true }))).toBe(true);
    expect(isShownKey("⌥←", press("ArrowLeft"))).toBe(false);
    expect(isShownKey("⌥→", press("ArrowRight", { alt: true }))).toBe(true);
    expect(isShownKey("F2", press("F2"))).toBe(true);
    expect(isShownKey("F2", press("F2", { meta: true }))).toBe(false);
    expect(isShownKey("⌫", press("Backspace"))).toBe(true);
    expect(isShownKey("Space", press(" "))).toBe(true);
    expect(isShownKey("⌘0", press("0", { meta: true }))).toBe(true);
    expect(isShownKey("⌘−", press("-", { meta: true }))).toBe(true);
    expect(isShownKey("⌘+", press("=", { meta: true }))).toBe(true);
    expect(isShownKey("⌘+", press("+", { meta: true, shift: true }))).toBe(true);
  });
  it("never matches keys no row shows", () => {
    expect(isShownKey("⌘⌫", press("z", { meta: true }))).toBe(false);
    expect(isShownKey("⌘⌫", press("a", { meta: true }))).toBe(false);
    expect(isShownKey("", press("a"))).toBe(false);
    expect(isShownKey("⌘", press("Meta", { meta: true }))).toBe(false);
  });
});
