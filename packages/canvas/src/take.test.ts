import type { BoardOp, BoardTake } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { copyOps } from "./edit.ts";
import { keyAction } from "./keys.ts";
import { BoardDoc, type BoardNode } from "./model.ts";
import { applied, setOp } from "./ops.ts";
import { plateTo, takeBox } from "./take.ts";
import { iid, nid, thing } from "./testing/gen.ts";

const take: BoardTake = { kinds: ["type"], words: "how the numerals sit" };
const picture = (over: Partial<NonNullable<BoardNode["item"]>> = {}, box: object = {}) =>
  thing("a", { x: 10, y: 20, w: 300, h: 200, ...box, item: { itemId: iid("i"), ...over } });

describe("a caption", () => {
  it("runs under its picture, as wide, and is there only when something is said", () => {
    expect(takeBox(picture({ take }))).toEqual({ x: 10, y: 228, w: 300, h: 18 });
    expect(takeBox(picture())).toBeNull();
    // A place whose item is gone draws no picture, so it has no caption either.
    expect(takeBox(thing("a", { item: { take } }))).toBeNull();
    expect(takeBox(thing("a", { frame: { title: "Cover" } }))).toBeNull();
  });

  it("is no narrower than can be read, and as high as its words need", () => {
    const box = takeBox(picture({ take: { kinds: ["mood"], words: "x ".repeat(60) } }, { w: 40 }));
    expect(box?.w).toBe(120);
    expect((box?.h ?? 0) % 18).toBe(0);
    expect(box?.h).toBeGreaterThan(18 * 6);
  });

  it("has a plate past the words, and past its own edge where all of it needs one", () => {
    const all = { x: 0, y: 0, w: 100, h: 18 };
    expect(plateTo([all], all)).toBe('path("M0 0H116V26H0z")');
    expect(plateTo([{ x: 0, y: 0, w: 40, h: 18 }], all)).toBe('path("M0 0H48V26H0z")');
    expect(plateTo([{ x: 60, y: 0, w: 40, h: 18 }], all)).toBe('path("M68 0H116V26H68z")');
  });
});

describe("what a picture is for", () => {
  const doc = BoardDoc.of([picture({ take, crop: { x: 0, y: 0, w: 1, h: 0.5 } })]);

  it("goes with a copy of its picture, and so does its crop", () => {
    const { ops } = copyOps(doc, [nid("a")], () => nid("b"), 24, 24);
    expect(ops).toMatchObject([{ op: "add", node: { id: "b", item: { take, crop: { h: 0.5 } } } }]);
  });

  it("is replaced whole, and taken away without the crop", () => {
    const a = doc.get(nid("a")) as BoardNode;
    const ops = (take: BoardTake | null) => [setOp(a, { item: { take } }) as BoardOp];
    const said = applied(doc, ops({ kinds: ["mood"] }));
    expect(said.get(nid("a"))?.item).toEqual({
      itemId: "i",
      crop: { x: 0, y: 0, w: 1, h: 0.5 },
      take: { kinds: ["mood"] },
    });
    const none = applied(doc, ops(null));
    expect(none.get(nid("a"))?.item).toEqual({ itemId: "i", crop: { x: 0, y: 0, w: 1, h: 0.5 } });
    // Said again as it stands, there is nothing to send.
    expect(setOp(a, { item: { take: { ...take } } })).toBeNull();
  });

  it("is said with W, and not while Command is held", () => {
    const press = (over: object) =>
      keyAction({
        key: "w",
        code: "KeyW",
        shiftKey: false,
        altKey: false,
        metaKey: false,
        ctrlKey: false,
        ...over,
      });
    expect(press({})).toEqual({ do: "take" });
    expect(press({ metaKey: true })).toBeNull();
  });
});
