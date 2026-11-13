import { expect, test } from "vitest";
import { type CoreClient, isCoreClient } from "./index.ts";

test("recognises a CoreClient", async () => {
  const client: CoreClient = { call: async (command) => command };
  expect(isCoreClient(client)).toBe(true);
  expect(isCoreClient({})).toBe(false);
  expect(await client.call("library.info")).toBe("library.info");
});
