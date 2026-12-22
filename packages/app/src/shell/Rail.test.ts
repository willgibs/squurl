import type { Board, BoardID, Collection, CollectionID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { dropLabel, railDrop, readingFolds } from "./Rail.tsx";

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

  it("puts what is dropped on a board onto it, and takes nothing for one that went meanwhile", () => {
    const wall = { id: "brd_wall" as BoardID, name: "Poster\u202e wall" } as Board;
    const drop = railDrop("board:brd_wall", [], [wall]);
    expect(drop).toEqual({ kind: "board", id: wall.id, name: "Poster wall" });
    expect(drop && dropLabel(drop, 5)).toBe("Add 5 items to Poster wall");
    expect(railDrop("board:brd_gone", [], [wall])).toBeNull();
  });

  it("names the collection as the toast will, cleaned", () => {
    const odd = { id: "col_x" as CollectionID, name: "Sw\u202eiss" } as Collection;
    const drop = railDrop("collection:col_x", [odd]);
    expect(drop?.kind === "collection" && drop.name).toBe("Swiss");
  });

  it("keeps a hostile name from breaking the words or their order", () => {
    const words = (name: string) => {
      const d = railDrop("collection:col_x", [{ id: "col_x" as CollectionID, name } as Collection]);
      return d ? dropLabel(d, 3) : null;
    };
    // Control characters, direction overrides and isolates, and invisible characters go.
    expect(words("Inte\u0000ri\u0007ors\u001b")).toBe("Add 3 items to Interiors");
    expect(words("\u202eeliforp\u202c \u2067x\u2069")).toBe("Add 3 items to eliforp x");
    expect(words("Inte\u200bri\u2060ors\ufeff\u00ad")).toBe("Add 3 items to Interiors");
    // A look-alike stays as typed, as the rail row shows it.
    expect(words("\u0406nteriors")).toBe("Add 3 items to \u0406nteriors");
    // A long name is cut to 40 characters with an ellipsis, as the toast cuts it.
    expect(words("a".repeat(200))).toBe(`Add 3 items to ${"a".repeat(39)}\u2026`);
    expect(words("b".repeat(5000))).toBe(`Add 3 items to ${"b".repeat(39)}\u2026`);
  });
});

describe("the reading note's one-line form", () => {
  it("folds when the list would keep fewer than three rows, and not before", () => {
    // 94 px of rows and 8 px of padding is 102 px of list.
    expect(readingFolds(102, 35, false)).toBe(false);
    expect(readingFolds(101, 35, false)).toBe(true);
  });
  it("judges a folded note by the room it would leave unfolded, so it does not flap", () => {
    // Folded, the list gained 35 px: it unfolds only when it still has 102 px unfolded.
    expect(readingFolds(136, 35, true)).toBe(true);
    expect(readingFolds(137, 35, true)).toBe(false);
  });
});
