import type { CollectionID, KeptSearch, TagID } from "@squurl/api/types";
import { type Catalog, FORMS, type Search, saidColor, typedForm } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { afterForgetting, type SearchOption, searchOptions } from "./searchOptions.ts";

const catalog: Catalog = {
  tags: [
    { id: "t1" as TagID, name: "poster", count: 212 },
    { id: "t2" as TagID, name: "post-war", count: 9 },
  ],
  collections: [{ id: "c1" as CollectionID, name: "Typography", count: 30 }],
  kinds: [{ id: "image", name: "Images" }],
};
const kept = { id: "s1", name: "Posters" } as unknown as KeptSearch;
const words = (text: string): Search => ({ words: text, conditions: [] });

const offer = (
  text: string,
  more: { managesTags?: boolean; empty?: Parameters<typeof searchOptions>[0]["empty"] } = {},
) =>
  searchOptions({
    typed: typedForm(text),
    catalog,
    managesTags: more.managesTags ?? true,
    said: saidColor(text, []),
    empty: more.empty ?? null,
  });
/** Each option as a person would read it. */
const read = (options: readonly SearchOption[]) =>
  options.map((o) => {
    if (o.type === "value") return o.choice.name;
    if (o.type === "kept") return `kept ${o.search.id}`;
    if (o.type === "recent") return `recent ${o.search.words}`;
    if (o.type === "form") return `form ${o.form}`;
    return o.type;
  });

describe("what the search offers", () => {
  it("a form's values, and after tags the way to manage them", () => {
    expect(read(offer("red tag:post"))).toEqual(["poster", "post-war", "manageTags"]);
    expect(read(offer("tag:post", { managesTags: false }))).toEqual(["poster", "post-war"]);
    expect(read(offer("in:typo"))).toEqual(["Typography"]);
  });

  it("nothing to manage where no tag matches", () => {
    expect(offer("tag:zebra")).toEqual([]);
  });

  it("a picker last: of dates while the value could be its name, of colors until six digits", () => {
    expect(read(offer("added:")).at(-1)).toBe("chooseDates");
    expect(read(offer("added:choose d"))).toEqual(["chooseDates"]);
    expect(read(offer("added:yest"))).not.toContain("chooseDates");
    expect(read(offer("color:12")).at(-1)).toBe("chooseColor");
    expect(read(offer("color:teal"))).not.toContain("chooseColor");
  });

  it("a color said in plain words, by itself", () => {
    expect(read(offer("teal posters"))).toEqual(["said"]);
    expect(offer("posters")).toEqual([]);
  });

  it("in an empty search the kept ones, the recent ones, then the conditions", () => {
    const empty = { kept: [kept], recent: [words("one"), words("two")] };
    expect(read(offer("", { empty }))).toEqual([
      "kept s1",
      "recent one",
      "recent two",
      ...FORMS.map((form) => `form ${form}`),
    ]);
    expect(offer("")).toEqual([]);
  });
});

it("after a recent search is forgotten the next one is highlighted, else the one before", () => {
  const list = (...recent: string[]) =>
    offer("", { empty: { kept: [kept], recent: recent.map(words) } });
  expect(afterForgetting(list("one", "two"), 1)).toBe(1);
  expect(afterForgetting(list("one", "two"), 2)).toBe(1);
  // The only one: what took its place, not the kept search over it.
  expect(afterForgetting(list("one"), 1)).toBe(1);
});
