import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { expect, it } from "vitest";
import { setAuthor } from "./index.ts";

it("names the maker of many at once, taken back by one Undo", async () => {
  const lib = new MockLibrary({ items: 45, seed: 1 });
  const client = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const ids = (await client.call("items.query", {})).rows.map((r) => r[0]).slice(0, 40);
  const authors = async () =>
    (await client.call("items.get", { ids })).items.map((item) => item.author);
  const before = await authors();
  const { undo } = await setAuthor(client, ids, "Lena Orsund");
  expect(await authors()).toEqual(ids.map(() => "Lena Orsund"));
  if (!undo) throw new Error("nothing to undo");
  await client.call("history.undo", { target: undo });
  expect(await authors()).toEqual(before);
  await setAuthor(client, ids, null);
  expect(await authors()).toEqual(ids.map(() => undefined));
});
