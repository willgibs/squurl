import { expect, it } from "vitest";
import { isMenuKey, isSliderStep, sliderKey } from "./keys.ts";

const target = (inSlider: boolean) =>
  ({
    closest: (s: string) => (inSlider && s === "[role='slider']" ? {} : null),
  }) as unknown as Element;
const arrow = (key: string, code: string, inSlider = true) => ({
  key,
  code,
  target: target(inSlider),
});

it("opens a menu by Control Return, Shift F10 and the menu key, and by no other Return", () => {
  const key = (k: string, over = {}) => ({ key: k, shiftKey: false, ctrlKey: false, ...over });
  expect(isMenuKey(key("Enter", { ctrlKey: true }))).toBe(true);
  expect(isMenuKey(key("F10", { shiftKey: true }))).toBe(true);
  expect(isMenuKey(key("ContextMenu"))).toBe(true);
  expect(isMenuKey(key("Enter"))).toBe(false);
  expect(isMenuKey(key("F10"))).toBe(false);
});

it("tells a screen reader's step on a slider from a key: it comes from no key", () => {
  expect(sliderKey(arrow("ArrowRight", ""))).toBe("ArrowUp");
  expect(sliderKey(arrow("ArrowLeft", ""))).toBe("ArrowDown");
  expect(sliderKey(arrow("ArrowRight", "ArrowRight"))).toBe("ArrowRight");
  expect(isSliderStep(arrow("ArrowRight", "", false))).toBe(false);
  expect(isSliderStep(arrow("Home", ""))).toBe(false);
});
