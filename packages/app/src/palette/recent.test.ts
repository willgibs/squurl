import { describe, expect, it } from "vitest";
import { RECENT_OPENED_MAX } from "../preferences.ts";
import { hereFirst } from "./here.ts";
import { openedLast } from "./recent.ts";
import type { PaletteCommand } from "./registry.ts";

describe("what was opened last", () => {
  it("comes first, once, and few are kept", () => {
    expect(openedLast(["brd_a", "col_b"], "col_b")).toEqual(["col_b", "brd_a"]);
    let list: readonly string[] = [];
    for (let i = 0; i < 20; i++) list = openedLast(list, `brd_${i}`);
    expect(list).toHaveLength(RECENT_OPENED_MAX);
    expect(list[0]).toBe("brd_19");
    // The same list when nothing changes, so nothing is written.
    expect(openedLast(list, "brd_19")).toBe(list);
  });

  it("keeps the last item alone of those stepped through", () => {
    let list: readonly string[] = ["itm_1", "brd_a"];
    for (let i = 2; i < 20; i++) list = openedLast(list, `itm_${i}`, true);
    expect(list).toEqual(["itm_19", "brd_a"]);
    // From an item to a board nothing was stepped through.
    expect(openedLast(list, "brd_b", true)).toEqual(["brd_b", "itm_19", "brd_a"]);
  });
});

describe("the commands of the page that shows", () => {
  const command = (id: string): PaletteCommand => ({ id, label: id, run: () => {} });
  const all = ["library.add", "view.search", "collection.new", "inbox.sort"].map(command);
  const ids = (list: readonly PaletteCommand[]) => list.map((c) => c.id);

  it("come first, and every other one after them in its own order", () => {
    expect(ids(hereFirst(all, "inbox"))).toEqual([
      "inbox.sort",
      "library.add",
      "view.search",
      "collection.new",
    ]);
    expect(ids(hereFirst(all, "collections"))[0]).toBe("collection.new");
    for (const place of ["board", "item", "selection"] as const)
      expect(hereFirst(all, place)).toHaveLength(all.length);
  });
});
