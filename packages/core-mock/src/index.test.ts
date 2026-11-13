import { expect, test } from "vitest";
import { createMockCore } from "./index.ts";

test("rejects commands that are not implemented", async () => {
  await expect(createMockCore().call("items.query")).rejects.toThrow(/not implemented/);
});
