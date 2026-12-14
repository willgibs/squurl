import { expect, it } from "vitest";
import { MENU_BAR, menuItems, menuTitle } from "./menuBar.ts";

it("names View › Hide Sidebar for both states of the rail, as round 15 gives it", () => {
  expect(menuTitle("rail.toggle")).toBe("Hide Sidebar");
  expect(menuTitle("rail.toggle", false)).toBe("Hide Sidebar");
  expect(menuTitle("rail.toggle", true)).toBe("Show Sidebar");
  expect(() => menuTitle("rail.nope")).toThrow();
});

it("describes every item, an item without a state disabled with its first title", () => {
  expect(Object.keys(MENU_BAR)).toEqual(["rail.toggle"]);
  expect(menuItems({})).toEqual([
    { command: "rail.toggle", title: "Hide Sidebar", enabled: false },
  ]);
  expect(menuItems({ "rail.toggle": { on: true, enabled: true } })).toEqual([
    { command: "rail.toggle", title: "Show Sidebar", enabled: true },
  ]);
});
