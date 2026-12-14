import { ItemKind, ItemSort } from "@squurl/api";
import type { CollectionID, ItemID, ItemKind as Kind, TagID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  collectionView,
  colorOrder,
  FIXED_VIEWS,
  FOOT_VIEWS,
  KINDS,
  kindsChip,
  noKindsTitle,
  ORDER_LABELS,
  ORDERS,
  placeName,
  queryFor,
  tagView,
  type ViewId,
  viewedCaption,
  viewLine,
} from "./views.ts";

const TYPOGRAPHY = collectionView("col_typography" as CollectionID);
const SERIF = tagView("tag_serif" as TagID);

describe("the View menu's choices", () => {
  it("are the contract's orders and kinds, each once", () => {
    // nearest_color orders only a search by color (the color chip), never the whole window.
    const window = ItemSort.options.filter((o) => o !== "nearest_color");
    expect([...ORDERS]).toEqual(window);
    expect(Object.keys(ORDER_LABELS).sort()).toEqual([...window].sort());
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
    expect(queryFor(view, "", "most_viewed", ["video", "gif"])).toEqual({
      filter: { ...scope, kinds: ["video", "gif"] },
      sort: "most_viewed",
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
    expect(viewLine("inbox")).toBe("Saves that are in no collection yet.");
    for (const v of ["all", "hidden", "trash", TYPOGRAPHY, SERIF] as ViewId[]) {
      expect(viewLine(v)).toBeNull();
    }
  });

  it("captions a view count, and nothing for none", () => {
    expect(viewedCaption(0)).toBeNull();
    expect(viewedCaption(1)).toBe("Viewed once");
    expect(viewedCaption(2)).toBe("Viewed 2 times");
    expect(viewedCaption(11)).toBe("Viewed 11 times");
  });
});

describe("the order under a Color chip", () => {
  const color = { type: "color", color: 0xf05a28 } as const;
  const like = { type: "like", id: "it_1" as ItemID } as const;
  it("sends nearest_color with a Color chip and nothing without one", () => {
    expect(colorOrder([color], null)).toBe("nearest_color");
    expect(colorOrder([{ type: "untagged" }], null)).toBeNull();
    expect(colorOrder([], { color: 0xf05a28, sort: "oldest" })).toBeNull();
  });
  it("keeps another order chosen under that color, and only that color", () => {
    expect(colorOrder([color], { color: 0xf05a28, sort: "oldest" })).toBe("oldest");
    expect(colorOrder([color], { color: 0x2e3fa8, sort: "oldest" })).toBe("nearest_color");
  });
  it("leaves the order to Most alike under a Like chip", () => {
    expect(colorOrder([like, color], null)).toBeNull();
  });
});
