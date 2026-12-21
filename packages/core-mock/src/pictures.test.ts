// What the conformance scenario "pictures by kind" cannot reach: a file named by path (the mock
// reads none), an original that leaves the library and comes back, and the seeded saves.
import type { Event, ItemID } from "@squurl/api/types";
import { createApi, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore, MockLibrary } from "./index.ts";
import { probeData } from "./media.ts";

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

test("a picture's size comes from its header as ImageIO reads it, its orientation applied", () => {
  const bytes = (...parts: (string | number[])[]) =>
    Uint8Array.from(
      parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)),
    );
  const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const le32 = (n: number) => be32(n).reverse();
  const box = (type: string, ...parts: (string | number[])[]) => {
    const body = bytes(...parts);
    return [...be32(body.length + 8), ...bytes(type), ...body];
  };
  // A top-down BMP (negative height); a big-endian TIFF with a LONG width and a SHORT height.
  const bmp = bytes("BM", Array(12).fill(0), le32(40), le32(9), le32(-4 >>> 0), Array(8).fill(0));
  const tiff = bytes("MM\0*", be32(8), [0, 2], [1, 0, 0, 4], be32(1), be32(300));
  const tiffEnd = bytes([1, 1, 0, 3], be32(1), [0, 200, 0, 0], be32(0));
  // A HEIC whose primary item (2, as a photo's grid is) has its own size, turned a quarter; item 1's
  // size (a tile's) is not the picture's.
  const heic = bytes(
    box("ftyp", "heic", be32(0), "mif1", "heic"),
    box(
      "meta",
      be32(0),
      box("pitm", be32(0), [0, 2]),
      box(
        "iprp",
        box(
          "ipco",
          box("ispe", be32(0), be32(512), be32(512)),
          box("ispe", be32(0), be32(4032), be32(3024)),
          box("irot", [1]),
        ),
        box("ipma", be32(0), be32(2), [0, 1, 1, 0x81], [0, 2, 2, 0x82, 0x03]),
      ),
    ),
  );
  const sizeOf = (b: Uint8Array, mime: string) => {
    const { kind, width, height, mime: named } = probeData(b, mime);
    return [kind, width, height, named];
  };
  expect(sizeOf(bmp, "image/bmp")).toEqual(["image", 9, 4, "image/bmp"]);
  expect(sizeOf(Uint8Array.from([...tiff, ...tiffEnd]), "image/tiff")).toEqual([
    "image",
    300,
    200,
    "image/tiff",
  ]);
  expect(sizeOf(heic, "image/heic")).toEqual(["image", 3024, 4032, "image/heic"]);
});
