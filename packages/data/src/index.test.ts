import { expect, test } from "vitest";
import { queryKey } from "./index.ts";

test("builds query keys", () => {
  expect(queryKey("items.query")).toEqual(["items.query"]);
  expect(queryKey("items.query", { q: "x" })).toEqual(["items.query", { q: "x" }]);
});
