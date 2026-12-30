import { COLOR_WORDS } from "@squurl/api/search-words";
import type { BatchID, CollectionID, ItemID, TagID } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  addCondition,
  batchOf,
  type Catalog,
  type Condition,
  choices,
  choose,
  colorBegun,
  colorOf,
  complete,
  conditionName,
  conditionsFilter,
  fitSearches,
  liveSearches,
  parseColor,
  RECENT_COLORS_MAX,
  rangeBounds,
  remember,
  rememberColor,
  removeCondition,
  removeLabel,
  type Search,
  saidColor,
  searchWords,
  sortConditions,
  typedForm,
  unreadColor,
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
  it("offers a tag written out whole first, however many hold its letters", () => {
    const names = ["guides", "guitars", "suits", "fruit", "built", "ruins", "quiet", "juice"];
    const tags = [...names, "ui kit", "ui"].map((name) => ({ id: name as TagID, name }));
    const offered = choices({ form: "tag", value: "ui", start: 0 }, { ...catalog, tags });
    expect(offered).toHaveLength(8);
    expect(offered.slice(0, 3).map((c) => c.name)).toEqual(["ui", "ui kit", "guides"]);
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
  it("sorts every type into its place, and keeps the order within one", () => {
    const list = [
      { type: "untagged" },
      { type: "color", color: 1 },
      { type: "added", range: "today" },
      { type: "kinds", kinds: ["image"] },
      { type: "batch", batchId: "b", clientName: "Cursor", items: 1, at: 0 },
      { type: "collection", id: "c" },
      { type: "tag", id: "t2" },
      { type: "tag", id: "t1" },
      { type: "like", id: "i" },
    ] as Condition[];
    expect(sortConditions(list).map((c) => ("id" in c ? c.id : c.type))).toEqual([
      "i",
      "t2",
      "t1",
      "c",
      "batch",
      "kinds",
      "added",
      "color",
      "untagged",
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

describe("a color (round 14, R14-1 A)", () => {
  const color = (c: number): Condition => ({ type: "color", color: c });
  it("is one chip: another color replaces it, and it goes into the filter as color", () => {
    let list = addCondition([tag("t1")], color(0xf05a28));
    list = addCondition(list, { type: "untagged" });
    expect(list).toEqual([tag("t1"), color(0xf05a28), { type: "untagged" }]);
    list = addCondition(list, color(0x2e3fa8));
    expect(list).toEqual([tag("t1"), color(0x2e3fa8), { type: "untagged" }]);
    expect(colorOf(list)).toBe(0x2e3fa8);
    expect(conditionsFilter(list, { now: new Date() })).toEqual({
      tagIds: ["t1"],
      color: 0x2e3fa8,
      untagged: true,
    });
    list = list.filter((c) => c.type !== "color");
    expect(colorOf(list)).toBeNull();
    expect(conditionsFilter(list, { now: new Date() }).color).toBeUndefined();
  });
  it("is named by its six upper-case digits, and its remove control says so", () => {
    expect(conditionName({ type: "color", color: 0x0a0b0c, word: "0A0B0C" }, catalog)).toBe(
      "0A0B0C",
    );
    expect(removeLabel(color(0xf05a28), "F05A28")).toBe("Color: F05A28. Remove");
  });
  it("is typed as color: with six hex digits, either case, with or without #", () => {
    for (const words of ["color:F05A28", "color:#f05a28", "Color: #F05a28 ", "red color:f05A28"]) {
      const typed = typedForm(words);
      expect(typed?.form, words).toBe("color");
      if (!typed) continue;
      expect(choices(typed, catalog), words).toEqual([
        { condition: { ...color(0xf05a28), word: "F05A28" }, name: "F05A28" },
      ]);
      expect(colorBegun(typed), words).toBe(true);
      expect(choose({ words, conditions: [] }, typed, color(0xf05a28)).conditions).toEqual([
        color(0xf05a28),
      ]);
    }
  });
  it("offers Choose a color for a beginning, and leaves other text as words", () => {
    for (const words of ["color:", "color:#", "color:f0", "color:#F05A2"]) {
      const typed = typedForm(words);
      if (!typed) throw new Error(words);
      expect(choices(typed, catalog), words).toEqual([]);
      expect(colorBegun(typed), words).toBe(true);
      expect(searchWords(`red ${words}`, catalog), words).toBe("red ");
    }
    for (const words of ["color:rouge", "color:F05A28F", "color:##F05A28", "color:F0 5A28"]) {
      const typed = typedForm(words);
      if (!typed) throw new Error(words);
      expect(choices(typed, catalog), words).toEqual([]);
      expect(colorBegun(typed), words).toBe(false);
      expect(searchWords(words, catalog), words).toBe(words);
      expect(unreadColor(words, catalog), words).toBe(words.slice("color:".length));
    }
    for (const words of ["", "red", "color:", "color: ", "color:f0", "color:gr", "tag:po"]) {
      expect(unreadColor(words, catalog), words).toBeNull();
    }
  });
  it("takes the color words people use, either case, as the color each stands for", () => {
    const red = COLOR_WORDS.find(([w]) => w === "red")?.[1] ?? -1;
    for (const words of ["color:red", "color:Red", "Color: RED ", "poster color:red"]) {
      const typed = typedForm(words);
      if (!typed) throw new Error(words);
      const condition = { ...color(red), word: "red" };
      expect(choices(typed, catalog), words).toEqual([{ condition, name: "Red" }]);
      expect(searchWords(words, catalog), words).toBe(words.slice(0, typed.start));
      expect(choose({ words, conditions: [] }, typed, color(red)).conditions).toEqual([color(red)]);
    }
    for (const w of ["red", "orange", "yellow", "green", "blue", "purple", "pink", "brown"]) {
      expect(parseColor(w), w).not.toBeNull();
    }
    for (const w of ["black", "white", "grey", "gray", "teal", "navy", "beige", "gold"]) {
      expect(parseColor(w.toUpperCase()), w).not.toBeNull();
    }
    expect(parseColor("grey")).toBe(parseColor("gray"));
    expect(parseColor("F05A28")).toBe(0xf05a28);
    expect(parseColor("reddish")).toBeNull();
    // One color per word, each a color the search can send.
    expect(new Set(COLOR_WORDS.map(([w]) => w)).size).toBe(COLOR_WORDS.length);
    for (const [w, c] of COLOR_WORDS) expect(c >= 0 && c <= 0xffffff, w).toBe(true);
  });
  it("offers the words a beginning can grow into, common ones first, beside hex digits", () => {
    const names = (words: string) => {
      const typed = typedForm(words);
      return typed ? choices(typed, catalog).map((c) => c.name) : [];
    };
    expect(names("color:gr")).toEqual(["Green", "Grey", "Gray"]);
    expect(names("color:b")).toEqual(["Blue", "Brown", "Black", "Beige"]);
    expect(names("color:B")).toEqual(names("color:b"));
    expect(names("color:")).toEqual([]);
    expect(names("color:#")).toEqual([]);
    const typed = typedForm("color:b");
    if (!typed) throw new Error("color:b");
    // Still on its way to six digits too: Choose a Color… stays offered.
    expect(colorBegun(typed)).toBe(true);
    expect(complete("poster color:gr", typedForm("poster color:gr") ?? typed, "Green")).toBe(
      "poster color:Green",
    );
  });
  it("makes no chip from hostile text: controls, direction marks, invisibles, look-alikes", () => {
    const hostile = [
      "color:\u0000f05a28",
      "color:f05a28\u0007",
      "color:\u202ef05a28",
      "color:f05a\u200b28",
      "color:\uff46\uff10\uff15\uff41\uff12\uff18",
      "color:f05\u0430\u0032\u0038",
      "color:\u0661\u0662\u0663\u0664\u0665\u0666",
      `color:${"f".repeat(500)}`,
      `color:#${"0".repeat(499)}`,
    ];
    for (const words of hostile) {
      const typed = typedForm(words);
      if (!typed) continue;
      expect(choices(typed, catalog), words).toEqual([]);
      expect(colorBegun(typed), words).toBe(false);
    }
  });
  it("is kept in recent searches", () => {
    const s: Search = { words: "", conditions: [color(0xf05a28)] };
    expect(remember([], s)).toEqual([s]);
    expect(liveSearches([s], catalog)).toEqual([s]);
  });
  it("keeps three recent colors, newest first, the same again moving up", () => {
    let list: number[] = [];
    for (const c of [1, 2, 3, 4]) list = rememberColor(list, c);
    expect(RECENT_COLORS_MAX).toBe(3);
    expect(list).toEqual([4, 3, 2]);
    expect(rememberColor(list, 2)).toEqual([2, 4, 3]);
  });

  it('the "From" chip: one at a time, in the filter as batchId, never kept, named and removed', () => {
    const a = {
      type: "batch",
      batchId: "b1" as BatchID,
      clientName: "Claude Desktop",
      items: 12,
      at: 0,
    } as const;
    const b = { ...a, batchId: "b2" as BatchID } as const;
    const tag = { type: "tag", id: "t1" as TagID } as const;
    const scope = { type: "collection", id: "c1" as CollectionID } as const;
    let list = addCondition([tag, scope], a);
    expect(list.map((c) => c.type)).toEqual(["tag", "collection", "batch"]);
    list = addCondition(list, b);
    expect(list.filter((c) => c.type === "batch")).toEqual([b]);
    expect(batchOf(list)).toBe("b2");
    expect(conditionsFilter(list, { now: new Date(0) })).toMatchObject({
      batchId: "b2",
      tagIds: ["t1"],
      collectionIds: ["c1"],
    });
    expect(remember([], { words: "", conditions: list })).toEqual([]);
    expect(conditionName(a, { tags: [], collections: [], kinds: [] } as never)).toBe(
      "Claude Desktop",
    );
    expect(removeLabel(a, "Claude Desktop")).toBe("From: Claude Desktop. Remove");
    expect(removeCondition(list, b).map((c) => c.type)).toEqual(["tag", "collection"]);
    expect(batchOf([tag])).toBeNull();
  });
});

describe("a color said in plain words", () => {
  const said = (words: string) => saidColor(words, []);
  it("finds the first, and what is left without it", () => {
    expect(said("Teal")).toEqual({
      color: 0x128c84,
      word: "teal",
      name: "Teal",
      words: "",
    });
    expect(said("old  green packaging red")).toEqual({
      color: 0x43a047,
      word: "green",
      name: "Green",
      words: "old packaging red",
    });
    expect(said("#2f7d4f poster")).toEqual({
      color: 0x2f7d4f,
      word: "2F7D4F",
      name: "2F7D4F",
      words: "poster",
    });
  });
  it("names a chip by what it was asked for, and a color that was picked by the nearest word", () => {
    const name = (color: number, word?: string) =>
      conditionName({ type: "color", color, ...(word ? { word } : {}) }, catalog);
    const gray = parseColor("gray") ?? 0;
    expect([name(gray, "gray"), name(gray, "grey"), name(gray, "8A8A8A"), name(gray)]).toEqual([
      "Gray",
      "Grey",
      "8A8A8A",
      "Gray",
    ]);
    const picked = [0x499130, 0xf05a28, 0x16d85e, 0x1d3a8f, 0xf7e7c6];
    expect(picked.map((c) => name(c))).toEqual(["Green", "Orange", "Green", "Indigo", "Cream"]);
    // Paper, ink and stone have a tint nobody would name them by.
    expect([0xf0ebe0, 0x2b2b35, 0x000000, 0x7d8285, 0xffffff].map((c) => name(c))).toEqual([
      "White",
      "Black",
      "Black",
      "Gray",
      "White",
    ]);
  });
  it("takes no part of a word, and no digits without #", () => {
    for (const words of ["", "greenhouse", "facade", "2F7D4F", "#2f7d4", "#teal", "te al"])
      expect(said(words), words).toBeNull();
  });
  it("leaves the words alone when the search has a color", () => {
    expect(saidColor("teal", [{ type: "color", color: 1 }])).toBeNull();
    expect(saidColor("teal", [{ type: "untagged" }])).not.toBeNull();
  });
});

describe("a picture that is not saved", () => {
  const picture = (id: string): Condition => ({
    type: "picture",
    id,
    look: "bG9vaw==",
    src: `blob:${id}`,
  });
  const like: Condition = { type: "like", id: "itm_a" as ItemID };
  it("is one at a time with the item others are to be like, and stands before the rest", () => {
    expect(addCondition([tag("t1"), like], picture("a"))).toEqual([picture("a"), tag("t1")]);
    expect(addCondition([picture("a")], picture("b"))).toEqual([picture("b")]);
    expect(addCondition([picture("b")], like)).toEqual([like]);
  });
  it("is no part of the filter, and never remembered", () => {
    expect(conditionsFilter([picture("a")], { now: new Date() })).toEqual({});
    expect(remember([], { words: "jar", conditions: [picture("a")] })).toEqual([]);
  });
  it("is named and removed as the picture it is", () => {
    expect(conditionName(picture("a"), catalog)).toBe("this picture");
    expect(removeLabel(picture("a"), "this picture")).toBe("this picture. Remove");
  });
});
