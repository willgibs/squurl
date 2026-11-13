import { expect, test } from "vitest";
import { directions, schemes } from "./index.ts";

test("lists the supported directions and schemes", () => {
  expect(directions).toHaveLength(3);
  expect(schemes).toEqual(["light", "dark"]);
});
