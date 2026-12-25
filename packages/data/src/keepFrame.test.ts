import type { CollectionID, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { undo } from "./actions.ts";
import { type FramePicture, keepFrame } from "./keepFrame.ts";

/** A PNG's head, which is all the mock reads; `n` makes each a file of its own. */
function png(n: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, 1920);
  new DataView(b.buffer).setUint32(20, 1080);
  b[32] = n;
  return b;
}
const picture = (n = 1): FramePicture => ({
  bytes: png(n),
  mime: "image/png",
  title: "Radio, 0:01.25",
  fileName: "radio 0.01.25.png",
});

let client: CoreClient;
beforeEach(() => {
  const library = new MockLibrary({ items: 0, seed: 5 });
  client = createCoreClient(inProcessTransport(library.connect()));
});

async function video(more: object = {}, collections: readonly CollectionID[] = []): Promise<Item> {
  const { outcomes } = await client.call("items.add", {
    inputs: [
      { kind: "data", mime: "image/png", base64: btoa(String.fromCharCode(...png(200))), ...more },
    ],
  });
  const { id } = outcomes[0] as { id: ItemID };
  for (const c of collections) await client.call("collections.addItems", { id: c, itemIds: [id] });
  return get(id);
}
const get = async (id: ItemID): Promise<Item> =>
  (await client.call("items.get", { ids: [id] })).items[0] as Item;
const collection = async (name: string): Promise<CollectionID> =>
  (await client.call("collections.create", { name })).collection.id;

describe("a frame that is kept", () => {
  it("says where it is from, stands in the video's collections, and goes with one undo", async () => {
    const [a, b] = [await collection("Motion"), await collection("Radios")];
    const source = { sourceUrl: "https://example.com/radio", sourceTitle: "Radio", author: "Ada" };
    const from = await video(source, [a, b]);
    await client.call("tags.add", { name: "easing", itemIds: [from.id] });
    const kept = await keepFrame(client, await get(from.id), picture());
    if (kept.status !== "added") throw new Error(kept.status);
    const item = await get(kept.id);
    expect(item).toMatchObject({ ...source, title: "Radio, 0:01.25", kind: "image" });
    expect(item.fileName).toBe("radio 0.01.25.png");
    expect(new Set(item.collectionIds)).toEqual(new Set([a, b]));
    expect(item.tags).toEqual([]);
    if (!kept.undo) throw new Error("no undo");
    await undo(client, kept.undo);
    expect((await client.call("items.get", { ids: [kept.id] })).missing).toEqual([kept.id]);
    expect((await get(from.id)).collectionIds.length).toBe(2);
  });

  it("is hidden where the video is, in the same undo", async () => {
    const from = await video();
    await client.call("items.hide", { ids: [from.id] });
    const kept = await keepFrame(client, await get(from.id), picture());
    expect((await get(kept.id)).hiddenAt).toBeDefined();
    if (kept.status !== "added" || !kept.undo) throw new Error("no undo");
    await undo(client, kept.undo);
    expect((await client.call("items.get", { ids: [kept.id] })).missing).toEqual([kept.id]);
  });

  it("does not stay in sight when a hidden video's cannot be hidden", async () => {
    const from = await video();
    await client.call("items.hide", { ids: [from.id] });
    const hidden = await get(from.id);
    const refusing: CoreClient = {
      ...client,
      call: ((command: string, ...rest: unknown[]) =>
        command === "items.hide"
          ? Promise.reject(new Error("no"))
          : (client.call as (...a: unknown[]) => unknown)(command, ...rest)) as CoreClient["call"],
    };
    await expect(keepFrame(refusing, hidden, picture())).rejects.toThrow("no");
    const { total } = await client.call("items.query", { filter: { scope: "library" } });
    expect(total).toBe(0);
  });

  it("is told from one that is there already, and where that one is", async () => {
    const from = await video();
    const first = await keepFrame(client, from, picture());
    const again = await keepFrame(client, from, picture());
    expect(again).toEqual({ status: "duplicate", id: first.id, trashed: false, hidden: false });
    await client.call("items.trash", { ids: [first.id] });
    expect(await keepFrame(client, from, picture())).toMatchObject({ trashed: true });
    expect((await keepFrame(client, from, picture(2))).status).toBe("added");
  });

  it("is kept all the same when one of the collections is gone meanwhile", async () => {
    const [a, b] = [await collection("Motion"), await collection("Radios")];
    const from = await video({}, [a, b]);
    const [, second] = from.collectionIds;
    await client.call("collections.delete", { id: second as CollectionID });
    const kept = await keepFrame(client, from, picture());
    expect((await get(kept.id)).collectionIds).toEqual([from.collectionIds[0]]);
  });
});
