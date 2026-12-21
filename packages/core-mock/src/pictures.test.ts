// What the conformance scenario "pictures by kind" cannot reach: a file named by path (the mock
// reads none), an original that leaves the library and comes back, and the seeded saves.
import type { Event, ItemID } from "@squurl/api/types";
import { createApi, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore, MockLibrary } from "./index.ts";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==";

test("a file named by path gets the kind, type and preview its name gives", async () => {
  const api = createApi(createMockCore({ items: 0 }));
  const names = ["a.pdf", "b.zip", "c.mkv", "d.heic", "e"];
  const { outcomes } = await api.items.add({
    inputs: names.map((name) => ({ kind: "file" as const, path: `/tmp/${name}` })),
  });
  const ids = outcomes.map((o) => (o.status === "added" ? o.id : "")) as ItemID[];
  const { items } = await api.items.get({ ids });
  expect(items.map((i) => [i.kind, i.mime, i.width > 0])).toEqual([
    ["file", "application/pdf", true],
    ["file", "application/zip", false],
    ["video", "video/x-matroska", true],
    ["image", "image/heic", true],
    ["file", undefined, false],
  ]);
  const thumbs = await api.items.media({ ids, variant: "thumbnail" });
  expect(thumbs.media.map((m) => m.id)).toEqual([ids[0], ids[2], ids[3]]);
  expect(thumbs.media[0]).toMatchObject({ width: 198, height: 256, mime: "image/heic" });
  const originals = await api.items.media({ ids, variant: "original" });
  expect(originals.missing).toEqual([]);
});

test("an original that leaves the library is missing until it comes back; its previews stay", async () => {
  const lib = new MockLibrary({ items: 0 });
  const app = lib.connect();
  const events: Event[] = [];
  app.subscribe((e) => events.push(e));
  const add = () =>
    app.handle({
      v: 1,
      id: "add",
      command: "items.add",
      params: {
        inputs: [
          { kind: "data", mime: "image/png", base64: PNG },
          { kind: "note", text: "n" },
        ],
      },
    });
  const added = (await add()) as { result: { outcomes: { id: ItemID }[] } };
  const [id, note] = added.result.outcomes.map((o) => o.id) as [ItemID, ItemID];
  const media = async (variant: "original" | "thumbnail") =>
    (
      (await app.handle({
        v: 1,
        id: "m",
        command: "items.media",
        params: { ids: [id], variant },
      })) as {
        result: { missing: ItemID[] };
      }
    ).result.missing;
  const ready = async () => {
    await Promise.resolve();
    return events
      .filter((e) => e.event === "media.ready")
      .map((e) => (e as { variants: string[] }).variants);
  };

  lib.removeOriginals([id, note]);
  expect(await media("original")).toEqual([id]);
  expect(await media("thumbnail")).toEqual([]);
  expect((await ready()).at(-1)).toEqual([]);

  // Adding the same bytes again puts the original back, as the real core does.
  const again = (await add()) as { result: { outcomes: { status: string }[] } };
  expect(again.result.outcomes[0]?.status).toBe("duplicate");
  expect(await media("original")).toEqual([]);
  expect((await ready()).at(-1)).toEqual(["original"]);

  lib.removeOriginals([id]);
  lib.restoreOriginals([id]);
  expect(await media("original")).toEqual([]);
  expect((await ready()).slice(-2)).toEqual([[], ["original"]]);
});

test("the seeded library holds every kind the real core makes", async () => {
  const lib = new MockLibrary();
  const rows = [...lib.tables.item.values()];
  const api = createApi(createCoreClient(inProcessTransport(lib.connect())));
  const of = (pick: (r: (typeof rows)[number]) => boolean) => rows.find(pick)?.id as ItemID;
  const pdf = of((r) => r.mime === "application/pdf" && !r.originalGone);
  const gone = of((r) => r.originalGone === true);
  const zip = of((r) => r.mime === "application/zip");
  const mkv = of((r) => r.mime === "video/x-matroska");
  const link = of((r) => r.kind === "url");
  for (const kind of ["image", "gif", "video", "url", "post", "note", "file"]) {
    expect(rows.some((r) => r.kind === kind)).toBe(true);
  }
  expect(
    rows
      .filter((r) => r.kind === "url" || r.kind === "post")
      .every((r) => r.width === 0 && r.height === 0),
  ).toBe(true);
  expect(
    rows.filter((r) => r.kind === "note").every((r) => r.width === 800 && r.height === 600),
  ).toBe(true);
  const thumbs = await api.items.media({ ids: [pdf, gone, zip, mkv, link], variant: "thumbnail" });
  expect(thumbs.media.map((m) => m.id)).toEqual([pdf, gone]);
  const originals = await api.items.media({
    ids: [pdf, gone, zip, mkv, link],
    variant: "original",
  });
  expect(originals.missing).toEqual([gone, link]);
  const { items } = await api.items.get({ ids: [mkv, zip] });
  expect(items.map((i) => [i.width, i.analysis, i.color])).toEqual([
    [0, undefined, undefined],
    [0, undefined, undefined],
  ]);
});
