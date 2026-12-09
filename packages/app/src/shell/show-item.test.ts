import type { CollectionID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { showItemView } from "./show-item.ts";

const filed = ["col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as CollectionID];

test("Show in Squurl: the Inbox, All once filed, nowhere when trashed, hidden or gone", () => {
  expect(showItemView({ collectionIds: [] })).toBe("inbox");
  expect(showItemView({ collectionIds: filed })).toBe("all");
  expect(showItemView({ collectionIds: [], trashedAt: "2026-12-09T10:00:00.000Z" })).toBeNull();
  expect(showItemView({ collectionIds: [], hiddenAt: "2026-12-09T10:00:00.000Z" })).toBeNull();
  expect(showItemView(undefined)).toBeNull();
});
