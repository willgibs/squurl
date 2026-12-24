import { ItemKind, ItemSort } from "@squurl/api";
import type { CollectionID, ItemID, ItemKind as Kind, TagID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  collectionView,
  columnsFor,
  FIXED_VIEWS,
  FOOT_VIEWS,
  KINDS,
  kindsChip,
  noKindsTitle,
  ORDER_LABELS,
  ORDERS,
  placeName,
  queryFor,
  searchOrder,
  searchOrders,
  tagView,
  type ViewId,
  viewLine,
} from "./views.ts";

const TYPOGRAPHY = collectionView("col_typography" as CollectionID);
const SERIF = tagView("tag_serif" as TagID);

describe("the View menu's choices", () => {
  it("are three of the contract's orders, and its kinds, each once", () => {
    // nearest_color and best_match order only a search that brings them, never the whole window;
    // most_viewed waits until views are counted (no command of 1.0.0 records one).
    expect([...ORDERS]).toEqual(["newest", "oldest", "by_color"]);
    expect(ORDERS.every((o) => ItemSort.options.includes(o))).toBe(true);
    expect(ORDER_LABELS).toEqual({
      nearest_color: "Closest Color",
      best_match: "Best Match",
      newest: "Newest First",
      oldest: "Oldest First",
      by_color: "By Color",
    });
    expect(KINDS.map((k) => k.id)).toEqual(ItemKind.options);
  });

  it("put All and Inbox at the top and the two bins at the foot", () => {
    expect(FIXED_VIEWS.map((v) => v.label)).toEqual(["All", "Inbox"]);
    expect(FOOT_VIEWS.map((v) => v.label)).toEqual(["Hidden", "Trash"]);
  });
});

describe("the query a view builds", () => {
  it.each<[ViewId, object]>([
    ["all", {}],
    ["inbox", { scope: "unsorted" }],
    ["hidden", { scope: "hidden" }],
    ["trash", { scope: "trash" }],
    [TYPOGRAPHY, { collectionIds: ["col_typography"] }],
    [SERIF, { tagIds: ["tag_serif"] }],
  ])("%s: its scope, the window's order and kinds", (view, scope) => {
    expect(queryFor(view, "")).toEqual({ filter: scope, sort: "newest" });
    expect(queryFor(view, "", "oldest", ["video", "gif"])).toEqual({
      filter: { ...scope, kinds: ["video", "gif"] },
      sort: "oldest",
    });
    expect(queryFor(view, "  poster  ", "oldest").filter.text).toBe("poster");
  });

  it("puts the view's collection or tag among the chips' ids, never beside them", () => {
    const chips = { tagIds: ["tag_a"], collectionIds: ["col_b"] } as never;
    expect(queryFor(TYPOGRAPHY, "", "newest", [], chips).filter).toEqual({
      tagIds: ["tag_a"],
      collectionIds: ["col_b", "col_typography"],
    });
    expect(queryFor(SERIF, "", "newest", [], chips).filter).toEqual({
      tagIds: ["tag_a", "tag_serif"],
      collectionIds: ["col_b"],
    });
    const same = { collectionIds: ["col_typography"] } as never;
    expect(queryFor(TYPOGRAPHY, "", "newest", [], same).filter).toEqual({
      collectionIds: ["col_typography"],
    });
  });

  it("sends a copy of the kinds, and none when every kind shows", () => {
    const kinds: Kind[] = ["image"];
    const q = queryFor("all", "", "newest", kinds);
    kinds.push("file");
    expect(q.filter.kinds).toEqual(["image"]);
    expect("kinds" in queryFor("all", "", "newest", []).filter).toBe(false);
  });
});

describe("the empty result's title", () => {
  it.each<[ViewId, string]>([
    ["all", "No videos in the library"],
    ["inbox", "No videos in the Inbox"],
    ["hidden", "No videos in Hidden"],
    ["trash", "No videos in the Trash"],
    [TYPOGRAPHY, "No videos in Typography"],
    [SERIF, "No videos in the library"],
  ])("names the place: %s", (view, title) => {
    expect(noKindsTitle(["video"], placeName(view, "Typography"))).toBe(title);
  });

  it("joins one, two and three kinds in lower case with “or”, in the order chosen", () => {
    expect(noKindsTitle(["gif"], "Typography")).toBe("No GIFs in Typography");
    expect(noKindsTitle(["video", "gif"], "Typography")).toBe("No videos or GIFs in Typography");
    expect(noKindsTitle(["video", "gif", "image"], "the library")).toBe(
      "No videos, GIFs, or images in the library",
    );
  });
});

describe("what the window says", () => {
  it("lists the chosen kinds in the chip, in the order chosen", () => {
    expect(kindsChip(["video", "gif"])).toBe("Videos, GIFs");
    expect(kindsChip(["url"])).toBe("Links");
  });

  it("gives the Inbox, and only the Inbox, a line under the toolbar", () => {
    expect(viewLine("inbox")).toBe("Items that are in no collection yet.");
    for (const v of ["all", "hidden", "trash", TYPOGRAPHY, SERIF] as ViewId[]) {
      expect(viewLine(v)).toBeNull();
    }
  });
});

describe("the order a search brings", () => {
  const color = { type: "color", color: 0xf05a28 } as const;
  const like = { type: "like", id: "it_1" as ItemID } as const;
  const tagged = { type: "untagged" } as const;

  it("is the closest color with a Color chip, the best match with words, and none without", () => {
    expect(searchOrder([color], "", null)).toBe("nearest_color");
    expect(searchOrder([], "poster", null)).toBe("best_match");
    expect(searchOrder([tagged], "poster", null)).toBe("best_match");
    expect(searchOrder([tagged], "", null)).toBeNull();
    // White space is no words: the core would refuse to order by it.
    for (const text of ["", " ", "\u0085", "\ufeff"]) expect(searchOrders([], text)).toEqual([]);
  });

  it("starts in the closest color with both, and offers the best match after it", () => {
    expect(searchOrders([color], "poster")).toEqual(["nearest_color", "best_match"]);
    expect(searchOrder([color], "poster", null)).toBe("nearest_color");
    expect(searchOrder([color], "poster", { color: 0xf05a28, sort: "best_match" })).toBe(
      "best_match",
    );
  });

  it("goes back to the closest color when the words that brought the best match are gone", () => {
    const chosen = { color: 0xf05a28, sort: "best_match" } as const;
    expect(searchOrder([color], "poster", chosen)).toBe("best_match");
    expect(searchOrder([color], "", chosen)).toBe("nearest_color");
  });

  it("keeps another order chosen under that color, or while there are words, and no longer", () => {
    expect(searchOrder([color], "", { color: 0xf05a28, sort: "oldest" })).toBe("oldest");
    expect(searchOrder([color], "", { color: 0x2e3fa8, sort: "oldest" })).toBe("nearest_color");
    expect(searchOrder([], "poster", { color: null, sort: "newest" })).toBe("newest");
    expect(searchOrder([color], "poster", { color: null, sort: "newest" })).toBe("nearest_color");
    expect(searchOrder([], "", { color: null, sort: "oldest" })).toBeNull();
  });

  it("leaves the order to Most alike under a Like chip", () => {
    expect(searchOrders([like, color], "poster")).toEqual([]);
  });
});

describe("the columns for a card size", () => {
  const GAP = 16;
  const at = (width: number) =>
    (["small", "medium", "large"] as const).map((size) => columnsFor(width, size, GAP));
  it("Large is one column in the narrowest window's grid, Medium two, Small three", () => {
    // 720 less the sidebar and the grid's padding.
    expect(at(476)).toEqual([3, 2, 1]);
  });
  it("is the same as before where the sizes already differed", () => {
    expect(at(956)).toEqual([5, 4, 2]);
    expect(at(1436)).toEqual([7, 5, 4]);
  });
  it("a larger size has fewer columns at every width, within 1 to 8", () => {
    for (let w = 200; w <= 4000; w += 4) {
      const [small, medium, large] = at(w);
      expect(large).toBeGreaterThanOrEqual(1);
      expect(small).toBeLessThanOrEqual(8);
      expect(small).toBeGreaterThan(medium as number);
      expect(medium).toBeGreaterThan(large as number);
    }
  });
});
