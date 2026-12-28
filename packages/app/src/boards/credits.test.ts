import type { Item, ItemID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { creditsOf } from "./credits.ts";
import { withoutMaker } from "./openWords.ts";

const id = (n: number) => `itm_01JD3V000000000000000000${String(n).padStart(2, "0")}` as ItemID;
const items = new Map<ItemID, Item>();
const add = (n: number, item: Partial<Item>) =>
  items.set(id(n), { id: id(n), kind: "image", width: 400, height: 300, ...item } as Item);
add(1, { title: "Plate 7", author: "Lena Orsund", sourceUrl: "https://example.org/plates/7" });
add(2, { fileName: "IMG_0042.JPG" } as Partial<Item>);
add(3, { sourceUrl: "https://example.org/plates/8", sourceTitle: "Plate 8" });
add(4, { kind: "note", note: "Call the printer" } as Partial<Item>);
add(5, { author: "Ada\u202e Lind" });
const pages = (...of: number[][]) =>
  of.map((list) => ({ nodes: list.map((n) => ({ id: "n", item: { itemId: id(n) } }) as never) }));
const credits = (...of: number[][]) => creditsOf(pages(...of), (one) => items.get(one));

test("each is there once, in the order of the pages, with what it says", () => {
  const { list } = credits([5, 1], [1, 3, 5]);
  expect(list.map(({ title, maker, site }) => [title, maker, site])).toEqual([
    ["", "Ada Lind", ""],
    ["Plate 7", "Lena Orsund", "example.org"],
    ["Plate 8", "", "example.org"],
  ]);
  expect(list[1]?.url).toBe("https://example.org/plates/7");
});

test("one that says neither is counted and not listed, and never by the name of its file", () => {
  expect(credits([1, 2, 3])).toMatchObject({ of: 3, without: 2 });
  expect(credits([1, 2, 3]).list.map((one) => one.id)).toEqual([id(1), id(3)]);
});

test("a person's own note asks for no maker, nor does what is gone", () => {
  expect(credits([4, 77])).toEqual({ list: [], of: 0, without: 0 });
});

test("the panel says how many have no maker", () => {
  expect(withoutMaker(2, 3, 2)).toBe("2 of 3 items have no maker.");
  expect(withoutMaker(1, 3, 2)).toBe("1 of 3 items has no maker.");
  expect(withoutMaker(0, 3, 3)).toBe("");
  expect(withoutMaker(3, 3, 1)).toBe("Nothing on these pages has a maker.");
  expect(withoutMaker(3, 3, 0)).toBe("Nothing on these pages has a maker or a site.");
});
