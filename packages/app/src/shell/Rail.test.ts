import type { Collection, CollectionID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { dropLabel, railDrop } from "./Rail.tsx";

const interiors = { id: "col_interiors" as CollectionID, name: "Interiors" } as Collection;

describe("dragging onto the rail (board R11-5)", () => {
  it("says what a drop on each target will do, for one item and for several", () => {
    const into = { kind: "collection", id: interiors.id, name: "Interiors" } as const;
    expect(dropLabel(into, 1)).toBe("Add 1 item to Interiors");
    expect(dropLabel(into, 12)).toBe("Add 12 items to Interiors");
    expect(dropLabel({ kind: "hide" }, 1)).toBe("Hide 1 item");
    expect(dropLabel({ kind: "hide" }, 3)).toBe("Hide 3 items");
    expect(dropLabel({ kind: "trash" }, 1)).toBe("Move 1 item to Trash");
    expect(dropLabel({ kind: "trash" }, 3)).toBe("Move 3 items to Trash");
    expect(dropLabel({ kind: "trash" }, 1200)).toBe("Move 1,200 items to Trash");
  });

  it("reads a row's mark as the built action it stands for", () => {
    const list = [interiors];
    expect(railDrop("hidden", list)).toEqual({ kind: "hide" });
    expect(railDrop("trash", list)).toEqual({ kind: "trash" });
    expect(railDrop("collection:col_interiors", list)).toEqual({
      kind: "collection",
      id: interiors.id,
      name: "Interiors",
    });
    // A collection deleted mid-drag, and anything that is not a target, take nothing.
    expect(railDrop("collection:col_gone", list)).toBeNull();
    expect(railDrop("all", list)).toBeNull();
    expect(railDrop(undefined, list)).toBeNull();
  });

  it("names the collection as the toast will, cleaned", () => {
    const odd = { id: "col_x" as CollectionID, name: "Sw\u202eiss" } as Collection;
    const drop = railDrop("collection:col_x", [odd]);
    expect(drop?.kind === "collection" && drop.name).toBe("Swiss");
  });
});
