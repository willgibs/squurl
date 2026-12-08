import type { CollectionID, ItemID, TagID } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  addCondition,
  type Catalog,
  type Condition,
  choices,
  choose,
  complete,
  conditionName,
  conditionsFilter,
  fitSearches,
  liveSearches,
  rangeBounds,
  remember,
  removeLabel,
  type Search,
  searchWords,
  typedForm,
} from "./conditions.ts";

const tag = (id: string): Condition => ({ type: "tag", id: id as TagID });
const col = (id: string): Condition => ({ type: "collection", id: id as CollectionID });
const catalog: Catalog = {
  tags: [
    { id: "t1" as TagID, name: "poster", count: 212 },
    { id: "t2" as TagID, name: "post-war", count: 9 },
    { id: "t3" as TagID, name: "typography", count: 41 },
  ],
  collections: [{ id: "c1" as CollectionID, name: "Typography", count: 30 }],
  kinds: [
    { id: "image", name: "Images" },
    { id: "video", name: "Videos" },
  ],
};

describe("typedForm", () => {
  it("reads each form at the start of a word, the last one winning", () => {
    expect(typedForm("tag:po")).toEqual({ form: "tag", value: "po", start: 0 });
    expect(typedForm("grid in:Typ")).toEqual({ form: "in", value: "Typ", start: 5 });
    expect(typedForm("KIND:im")).toEqual({ form: "kind", value: "im", start: 0 });
    expect(typedForm("added: ")).toEqual({ form: "added", value: " ", start: 0 });
    expect(typedForm("tag:a tag:street art")).toEqual({
      form: "tag",
      value: "street art",
      start: 6,
    });
    expect(typedForm("grid untagged")).toEqual({ form: "untagged", value: "", start: 5 });
  });
  it("leaves forms in the middle of a word, and plain words, as words", () => {
    expect(typedForm("retag:x")).toBeNull();
    expect(typedForm("main:po")).toBeNull();
    expect(typedForm("untaggedness")).toBeNull();
    expect(typedForm("grid")).toBeNull();
    expect(typedForm("")).toBeNull();
  });
});

describe("choices", () => {
  it("offers matching values with their counts", () => {
    const tags = choices({ form: "tag", value: "po", start: 0 }, catalog);
    expect(tags.map((c) => [c.name, c.count])).toEqual([
      ["poster", 212],
      ["post-war", 9],
      ["typography", 41],
    ]);
    expect(choices({ form: "in", value: "typ", start: 0 }, catalog)[0]?.condition).toEqual(
      col("c1"),
    );
    expect(choices({ form: "kind", value: "vid", start: 0 }, catalog)).toEqual([
      { condition: { type: "kinds", kinds: ["video"] }, name: "Videos" },
    ]);
    expect(choices({ form: "added", value: "", start: 0 }, catalog).map((c) => c.name)).toEqual([
      "Today",
      "Last 7 days",
      "Last 30 days",
      "This year",
      "Before this year",
    ]);
  });
  it("offers nothing for an unknown value, so the form stays words", () => {
    expect(choices({ form: "tag", value: "zzz", start: 0 }, catalog)).toEqual([]);
    expect(choices({ form: "added", value: "tomorrow", start: 0 }, catalog)).toEqual([]);
  });
});

describe("searchWords", () => {
  it("leaves out a typed form being written, but searches one that matches nothing", () => {
    expect(searchWords("grid tag:po", catalog)).toBe("grid ");
    expect(searchWords("grid tag:zzz", catalog)).toBe("grid tag:zzz");
    expect(searchWords("grid", catalog)).toBe("grid");
  });
});

describe("choosing and completing", () => {
  it("turns the typed form into a condition and keeps the words before it", () => {
    const typed = typedForm("grid tag:po");
    if (!typed) throw new Error("no form");
    expect(choose({ words: "grid tag:po", conditions: [] }, typed, tag("t1"))).toEqual({
      words: "grid",
      conditions: [tag("t1")],
    });
    expect(complete("grid tag:po", typed, "poster")).toBe("grid tag:poster");
  });
  it("keeps one of each tag, one kinds condition, one date range, in a fixed order", () => {
    let list: Condition[] = [];
    list = addCondition(list, { type: "untagged" });
    list = addCondition(list, { type: "added", range: "today" });
    list = addCondition(list, { type: "kinds", kinds: ["image"] });
    list = addCondition(list, tag("t1"));
    list = addCondition(list, tag("t1"));
    list = addCondition(list, col("c1"));
    list = addCondition(list, { type: "kinds", kinds: ["video", "image"] });
    list = addCondition(list, { type: "added", range: "last7" });
    expect(list).toEqual([
      tag("t1"),
      col("c1"),
      { type: "kinds", kinds: ["image", "video"] },
      { type: "added", range: "last7" },
      { type: "untagged" },
    ]);
  });
  it("names a chip and its remove control", () => {
    expect(conditionName(tag("t3"), catalog)).toBe("typography");
    expect(conditionName(tag("gone"), catalog)).toBeNull();
    expect(removeLabel(tag("t1"), "poster")).toBe("Tag: poster. Remove");
    expect(removeLabel(col("c1"), "Typography")).toBe("Collection: Typography. Remove");
    expect(removeLabel({ type: "untagged" }, "Untagged")).toBe("Untagged. Remove");
  });
});

describe("dates", () => {
  const at = (iso: string, timeZone: string) => ({ now: new Date(iso), timeZone });
  it("counts whole days from midnight in the person's time zone", () => {
    // 00:30 on 2 March in New York is still 1 March's evening in Los Angeles.
    const ny = at("2026-03-02T05:30:00.000Z", "America/New_York");
    expect(rangeBounds("today", ny)).toEqual({ addedAfter: "2026-03-02T04:59:59.999Z" });
    expect(rangeBounds("last7", ny)).toEqual({ addedAfter: "2026-02-24T04:59:59.999Z" });
    expect(rangeBounds("last30", ny)).toEqual({ addedAfter: "2026-02-01T04:59:59.999Z" });
    const la = at("2026-03-02T05:30:00.000Z", "America/Los_Angeles");
    expect(rangeBounds("today", la)).toEqual({ addedAfter: "2026-03-01T07:59:59.999Z" });
  });
  it("works a range out again after midnight and across a year's end", () => {
    const before = at("2026-12-31T22:59:00.000Z", "Europe/Berlin");
    const after = at("2026-12-31T23:01:00.000Z", "Europe/Berlin");
    expect(rangeBounds("today", before)).toEqual({ addedAfter: "2026-12-30T22:59:59.999Z" });
    expect(rangeBounds("today", after)).toEqual({ addedAfter: "2026-12-31T22:59:59.999Z" });
    expect(rangeBounds("thisYear", before)).toEqual({ addedAfter: "2025-12-31T22:59:59.999Z" });
    expect(rangeBounds("thisYear", after)).toEqual({ addedAfter: "2026-12-31T22:59:59.999Z" });
    expect(rangeBounds("beforeThisYear", after)).toEqual({
      addedBefore: "2026-12-31T23:00:00.000Z",
    });
    expect(rangeBounds("last7", after)).toEqual({ addedAfter: "2026-12-25T22:59:59.999Z" });
  });
  it("keeps whole days across a change of the clocks", () => {
    // Summer time starts in New York on 8 March 2026.
    const ny = at("2026-03-09T12:00:00.000Z", "America/New_York");
    expect(rangeBounds("today", ny)).toEqual({ addedAfter: "2026-03-09T03:59:59.999Z" });
    expect(rangeBounds("last7", ny)).toEqual({ addedAfter: "2026-03-03T04:59:59.999Z" });
  });
});

describe("conditionsFilter", () => {
  it("makes the contract's filter: every condition must hold", () => {
    const clock = { now: new Date("2026-06-15T12:00:00.000Z"), timeZone: "UTC" };
    expect(
      conditionsFilter(
        [
          tag("t1"),
          tag("t2"),
          col("c1"),
          { type: "kinds", kinds: ["image", "video"] },
          { type: "added", range: "today" },
          { type: "untagged" },
        ],
        clock,
      ),
    ).toEqual({
      tagIds: ["t1", "t2"],
      collectionIds: ["c1"],
      kinds: ["image", "video"],
      addedAfter: "2026-06-14T23:59:59.999Z",
      untagged: true,
    });
    expect(conditionsFilter([], clock)).toEqual({});
  });
});

describe("the filter on the mock core", () => {
  it("narrows by two tags and a collection: every one must hold", async () => {
    const client = createCoreClient(
      inProcessTransport(new MockLibrary({ items: 12, seed: 5 }).connect()),
    );
    const ids = (await client.call("items.query", { limit: 12 })).rows.map((r) => r[0] as ItemID);
    const a = (await client.call("tags.add", { itemIds: ids.slice(0, 8), name: "ta" })).tag;
    const b = (await client.call("tags.add", { itemIds: ids.slice(4, 12), name: "tb" })).tag;
    const { collection } = await client.call("collections.create", { name: "C" });
    await client.call("collections.addItems", {
      id: collection.id,
      itemIds: ids.slice(5, 7),
    });
    const clock = { now: new Date() };
    const run = async (list: Condition[]) =>
      (await client.call("items.query", { filter: conditionsFilter(list, clock), limit: 50 })).rows
        .map((r) => r[0])
        .sort();
    const both = await run([tag(a.id), tag(b.id)]);
    expect(both).toEqual(ids.slice(4, 8).sort());
    expect(await run([tag(a.id), tag(b.id), col(collection.id)])).toEqual(ids.slice(5, 7).sort());
  });
});

describe("recent searches", () => {
  const s = (words: string, ...conditions: Condition[]): Search => ({ words, conditions });
  it("puts the newest first, moves a repeat to the top and keeps five", () => {
    let list: Search[] = [];
    for (const w of ["a", "b", "c", "d", "e", "f"]) list = remember(list, s(w));
    expect(list.map((x) => x.words)).toEqual(["f", "e", "d", "c", "b"]);
    list = remember(list, s(" c "));
    expect(list.map((x) => x.words)).toEqual(["c", "f", "e", "d", "b"]);
    expect(remember(list, s("  "))).toEqual(list);
  });
  it("drops a search whose tag or collection is gone", () => {
    const list = [s("a", tag("t1")), s("b", tag("gone")), s("c", col("c1"))];
    expect(liveSearches(list, catalog).map((x) => x.words)).toEqual(["a", "c"]);
  });
  it("fits the store: the oldest go first, and one too long is not kept", () => {
    const list = [s("x".repeat(40)), s("b"), s("c")];
    expect(fitSearches(list, 40).map((x) => x.words)).toEqual(["b"]);
    expect(fitSearches(list, 1000)).toEqual(list);
  });
});
