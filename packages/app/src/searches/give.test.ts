import type { Collection, KeptSearch, SearchCondition } from "@squurl/api/types";
import { expect, test } from "vitest";
import { givesOf, giveWords } from "./give.ts";

const col = (n: number, name: string) => ({ id: `col_${n}`, name }) as unknown as Collection;
const COLLECTIONS = [col(1, "Spaces"), col(2, "Print"), col(3, "Interfaces for tall windows")];
const tag = (name: string) => ({ type: "tag", id: `tag_${name}`, name }) as SearchCondition;
const place = (n: number) => ({ type: "collection", id: `col_${n}` }) as SearchCondition;
const kept = (conditions: SearchCondition[], over: Partial<KeptSearch> = {}) =>
  ({ id: "sch_1", name: "A", conditions, ...over }) as KeptSearch;
const says = (conditions: SearchCondition[], count = 3, done = false) => {
  const gives = givesOf(kept(conditions), COLLECTIONS);
  return gives && giveWords(gives, count, done);
};

test("each tag and collection is named while there is room, and counted after", () => {
  expect(says([tag("poster")], 1)).toBe("Tag 1 item “poster”");
  expect(says([tag("poster"), tag("teal")])).toBe("Tag 3 items “poster”, “teal”");
  expect(says([place(1)])).toBe("Add 3 items to Spaces");
  expect(says([place(1), tag("poster")])).toBe("Add 3 items to Spaces, “poster”");
  expect(says([place(1), place(3), tag("poster")])).toBe("Add 3 items to 2 collections, 1 tag");
  expect(says([tag("photographs"), tag("architecture"), tag("evening")])).toBe(
    "Tag 3 items with 3 tags",
  );
  expect(says([place(1)], 2, true)).toBe("Added 2 items to Spaces");
  expect(says([tag("poster")], 2, true)).toBe("Tagged 2 items “poster”");
});

test("a search for anything that no hand can give takes nothing", () => {
  expect(says([tag("poster"), { type: "untagged" }])).toBeNull();
  expect(says([{ type: "added", range: "this_year" }])).toBeNull();
  expect(givesOf(kept([tag("poster")], { words: "night" }), COLLECTIONS)).toBeNull();
  expect(says([{ ...tag("poster"), gone: true } as SearchCondition])).toBeNull();
});
