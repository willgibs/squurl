import { ItemKind, ItemSort } from "@squurl/api";
import type { CollectionID, ItemKind as Kind, TagID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  collectionView,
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
    expect([...ORDERS]).toEqual(ItemSort.options);
    expect(Object.keys(ORDER_LABELS).sort()).toEqual([...ItemSort.options].sort());
    expect(KINDS.map((k) => k.id)).toEqual(ItemKind.options);
  });

  it("put Unsorted after Inbox and the two bins at the foot", () => {
    expect(FIXED_VIEWS.map((v) => v.label)).toEqual(["All", "Inbox", "Unsorted", "Rediscover"]);
    expect(FOOT_VIEWS.map((v) => v.label)).toEqual(["Hidden", "Trash"]);
  });
});

describe("the query a view builds", () => {
  it.each<[ViewId, object]>([
    ["all", {}],
    ["inbox", { scope: "unsorted" }],
    ["unsorted", { scope: "unsorted" }],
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

  it("keeps Rediscover's own order and applies the kinds there", () => {
    expect(queryFor("rediscover", "", "most_viewed", ["note"])).toEqual({
      filter: { kinds: ["note"] },
      sort: "oldest",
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
    ["unsorted", "No videos in Unsorted"],
    ["rediscover", "No videos in Rediscover"],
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

  it("gives Unsorted, and only Unsorted, a line under the toolbar", () => {
    expect(viewLine("unsorted")).toBe("Saves that are in no collection yet.");
    for (const v of ["all", "inbox", "rediscover", "hidden", "trash", TYPOGRAPHY] as ViewId[]) {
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
