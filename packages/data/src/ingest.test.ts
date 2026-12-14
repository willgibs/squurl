import type { CollectionID, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { addFiles, addLinks, addPaths, type IngestFile, joinReports } from "./ingest.ts";

const COLLECTION = "col_interiors" as CollectionID;

/** A core that marks inputs naming "dup" as duplicates ("trash" in the Trash) and records calls. */
function fakeCore() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  let n = 0;
  const client: CoreClient = {
    subscribe: () => () => {},
    call: (async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      n++;
      if (method === "collections.addItems") {
        const ids = params.itemIds as ItemID[];
        return { added: ids.length, alreadyPresent: 0, missing: [], activityId: `act_file${n}` };
      }
      const inputs = params.inputs as { path?: string; url?: string; fileName?: string }[];
      return {
        activityId: `act_add${n}`,
        outcomes: inputs.map((input, index) => {
          const text = input.path ?? input.url ?? input.fileName ?? "";
          if (text.includes("dup")) {
            return {
              index,
              status: "duplicate",
              id: `itm_dup${n}_${index}`,
              trashed: text.includes("trash"),
              hidden: false,
            };
          }
          if (text.includes("bad")) {
            return { index, status: "error", error: { code: "INVALID", message: "no" } };
          }
          return { index, status: "added", id: `itm_${n}_${index}` };
        }),
      };
    }) as CoreClient["call"],
  };
  return { client, calls };
}

const png = (name: string): IngestFile => ({
  name,
  type: "image/png",
  size: 4,
  arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
});

describe("adding into a collection", () => {
  it("sends the collection with each call, files the duplicates not in the Trash, and returns every activity", async () => {
    const { client, calls } = fakeCore();
    const r = await addPaths(client, ["/a/new.png", "/a/dup.png", "/a/dup-trash.png"], {
      collectionId: COLLECTION,
    });
    expect(calls[0]?.params.collectionId).toBe(COLLECTION);
    expect(calls[1]).toEqual({
      method: "collections.addItems",
      params: { id: COLLECTION, itemIds: ["itm_dup1_1"] },
    });
    expect(r.filed).toBe(1);
    expect(r.activityIds).toEqual(["act_add1", "act_file2"]);
  });

  it("does the same for files read in the page, in groups of 200", async () => {
    const { client, calls } = fakeCore();
    const files = Array.from({ length: 201 }, (_, i) => png(i === 0 ? "dup.png" : `f${i}.png`));
    const r = await addFiles(client, files, { collectionId: COLLECTION });
    expect(calls.map((c) => c.method)).toEqual(["items.add", "items.add", "collections.addItems"]);
    expect(calls.slice(0, 2).every((c) => c.params.collectionId === COLLECTION)).toBe(true);
    expect(r.added).toHaveLength(200);
    expect(r.activityIds).toHaveLength(3);
  });

  it("files nothing and sends no collection without one", async () => {
    const { client, calls } = fakeCore();
    const r = await addPaths(client, ["/a/dup.png"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).not.toHaveProperty("collectionId");
    expect(r.filed).toBeUndefined();
  });

  it("gives every file the address it came from", async () => {
    const { client, calls } = fakeCore();
    await addPaths(client, ["/a/x.png"], {
      source: { url: "https://example.com/p", title: "A page" },
    });
    expect((calls[0]?.params.inputs as unknown[] | undefined)?.[0]).toEqual({
      kind: "file",
      path: "/a/x.png",
      sourceUrl: "https://example.com/p",
      sourceTitle: "A page",
    });
  });
});

describe("addLinks", () => {
  it("saves addresses as links with their names, one call per 200", async () => {
    const { client, calls } = fakeCore();
    const links = Array.from({ length: 201 }, (_, i) => ({ url: `https://e.com/${i}` }));
    links[0] = { url: "https://e.com/0", title: "Zero" } as never;
    const r = await addLinks(client, links);
    expect(calls.map((c) => (c.params.inputs as unknown[]).length)).toEqual([200, 1]);
    expect((calls[0]?.params.inputs as unknown[] | undefined)?.[0]).toEqual({
      kind: "url",
      url: "https://e.com/0",
      title: "Zero",
    });
    expect(r.added).toHaveLength(201);
  });

  it("names a duplicate or a refusal by its title, else its address", async () => {
    const { client } = fakeCore();
    const r = await addLinks(client, [
      { url: "https://e.com/dup", title: "Seen" },
      { url: "https://bad.com/" },
    ]);
    expect(r.duplicates[0]).toMatchObject({ name: "Seen", trashed: false });
    expect(r.failed).toEqual([{ name: "https://bad.com/", reason: "refused", message: "no" }]);
  });

  it("joins two reports, counting what was filed", async () => {
    const { client } = fakeCore();
    const a = await addLinks(client, [{ url: "https://e.com/dup" }], { collectionId: COLLECTION });
    const b = await addPaths(client, ["/a/n.png"], { collectionId: COLLECTION });
    const j = joinReports(a, b);
    expect(j.filed).toBe(1);
    expect(j.activityIds).toHaveLength(3);
    expect(j.added).toHaveLength(1);
  });
});
