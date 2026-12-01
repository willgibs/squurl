import type { CollectionID, TagID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  collectionView,
  FIXED_VIEWS,
  FOOT_VIEWS,
  queryFor,
  tagView,
  type ViewId,
  viewLine,
} from "./views.ts";

const TYPOGRAPHY = collectionView("col_typography" as CollectionID);
const SERIF = tagView("tag_serif" as TagID);

describe("the rail's views", () => {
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
    [TYPOGRAPHY, { collectionId: "col_typography" }],
    [SERIF, { tagId: "tag_serif" }],
  ])("%s: its scope", (view, scope) => {
    expect(queryFor(view, "")).toEqual({ filter: scope, sort: "newest" });
    expect(queryFor(view, "  poster  ").filter.text).toBe("poster");
  });
});

describe("what the window says", () => {
  it("gives Unsorted, and only Unsorted, a line under the toolbar", () => {
    expect(viewLine("unsorted")).toBe("Saves that are in no collection yet.");
    for (const v of ["all", "inbox", "rediscover", "hidden", "trash", TYPOGRAPHY] as ViewId[]) {
      expect(viewLine(v)).toBeNull();
    }
  });
});
