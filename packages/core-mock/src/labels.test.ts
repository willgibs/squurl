// Labels (contract 0.19.0): what a picture shows, derived like the palette, read by search like
// the picture's text, and never tags.
import type { Event, ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { pngLabels } from "./analysis.ts";
import { createMockCore } from "./index.ts";

// The 4 by 2 PNG of conformance scenario 25, with no text of its own.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==",
  "base64",
);

/** The PNG with tEXt chunks (a CRC the mock does not check) placed before its IEND. */
function withText(...texts: [keyword: string, text: string][]): Uint8Array {
  const chunks = texts.map(([keyword, text]) => {
    const data = Buffer.from(`${keyword}\0${text}`, "latin1");
    const chunk = new Uint8Array(12 + data.length);
    new DataView(chunk.buffer).setUint32(0, data.length);
    chunk.set(Buffer.from("tEXt", "latin1"), 4);
    chunk.set(data, 8);
    return chunk;
  });
  const iend = PNG.length - 12;
  return Buffer.concat([PNG.subarray(0, iend), ...chunks, PNG.subarray(iend)]);
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

test("a labels chunk: trimmed, cut to 64 code points, empty ones dropped, 12 kept in order", () => {
  expect(pngLabels(PNG)).toEqual([]);
  expect(pngLabels(withText(["Squurl labels", " stained glass , ,textile"]))).toEqual([
    "stained glass",
    "textile",
  ]);
  expect(pngLabels(withText(["Squurl text", "sign"]))).toEqual([]);
  const many = Array.from({ length: 14 }, (_, i) => `label ${i}`).join(",");
  expect(pngLabels(withText(["Squurl labels", many]))).toHaveLength(12);
  expect(pngLabels(withText(["Squurl labels", many]))[11]).toBe("label 11");
  expect(pngLabels(withText(["Squurl labels", "x".repeat(70)]))).toEqual(["x".repeat(64)]);
});

test("a label loses the characters nobody can see, by the one rule, before its cut and trim", () => {
  const labels = (text: string) => pngLabels(withText(["Squurl labels", text]));
  // A control character and a lone soft hyphen go wherever they stand.
  expect(labels("tex\u0007tile,soft\u00AD hyphen")).toEqual(["textile", "soft hyphen"]);
  // A space the cut leaves at the 64th code point is trimmed away.
  expect(labels(`${"x".repeat(63)} yz`)).toEqual(["x".repeat(63)]);
  // A label made only of invisible characters is dropped.
  expect(labels("\u00AD\u0001\u009F,glass")).toEqual(["glass"]);
});

test("the sample pictures with invented text carry hand-chosen labels; the others carry none", async () => {
  const api = createApi(createMockCore({}));
  const label = async (text: string) => {
    const found = await api.items.query({ filter: { text, scope: "all" } });
    expect(found.total).toBe(1);
    const [item] = (await api.items.get({ ids: [found.rows[0]?.[0] as ItemID] })).items;
    return item?.labels;
  };
  expect(await label("open studio")).toEqual(["sign"]);
  expect(await label("marche soir")).toEqual(["sign"]);
  expect(await label("catalogue quiet")).toEqual(["book", "textile"]);
  expect(await label("signal noise")).toEqual(["printed page"]);
  expect(await label("last crossing")).toEqual(["printed page"]);
  // Every other seeded item: an empty array once read, absent otherwise.
  const all = await api.items.query({ filter: { scope: "all" }, limit: 2000 });
  expect(all.rows.length).toBe(all.total);
  const ids = all.rows.map((row) => row[0] as ItemID);
  const items = [];
  for (let at = 0; at < ids.length; at += 500) {
    items.push(...(await api.items.get({ ids: ids.slice(at, at + 500) })).items);
  }
  for (const item of items) {
    if (item.analysis === "done") expect(item.labels).toBeInstanceOf(Array);
    else expect(item.labels).toBeUndefined();
  }
  expect(items.filter((item) => item.labels?.length)).toHaveLength(5);
  // A note is never read, so it has no labels.
  const notes = await api.items.query({ filter: { kinds: ["note"], scope: "all" } });
  const [note] = (await api.items.get({ ids: [notes.rows[0]?.[0] as ItemID] })).items;
  expect(note?.labels).toBeUndefined();
});

test("an added picture's labels arrive with the reading, are searched, and are never tags", async () => {
  const core = createMockCore({ items: 0, analysis: "manual" });
  const api = createApi(core);
  const events: Event[] = [];
  core.library.connect().subscribe((e) => events.push(e));
  const png = withText(["Squurl labels", "stained glass,textile"]);
  const added = await api.items.add({
    inputs: [{ kind: "data", mime: "image/png", base64: base64(png) }],
  });
  const id = (added.outcomes[0] as { id: ItemID }).id;
  const [before] = (await api.items.get({ ids: [id] })).items;
  expect(before?.labels).toBeUndefined();
  // Not found by its labels while the reading is pending.
  expect((await api.items.query({ filter: { text: "glass" } })).total).toBe(0);

  expect(core.library.finishAnalysis()).toEqual([id]);
  await Promise.resolve();
  expect(events.filter((e) => e.event === "analysis.ready")).toHaveLength(1);
  const [after] = (await api.items.get({ ids: [id] })).items;
  expect(after?.labels).toEqual(["stained glass", "textile"]);
  expect(after?.rev).toBe(before?.rev);
  expect(after?.updatedAt).toBe(before?.updatedAt);

  const found = await api.items.query({ filter: { text: "stain" } });
  expect(found.rows.map((row) => row[0])).toEqual([id]);
  expect((await api.items.query({ filter: { text: "glass textile" } })).total).toBe(1);
  expect((await api.items.query({ filter: { text: "lass" } })).total).toBe(0);
  const matches = await api.items.matches({ text: "glass", ids: [id] });
  expect(matches.matches).toEqual([{ id, fields: ["label"] }]);

  // Never tags: tags.list does not list them and the item is still untagged.
  expect((await api.tags.list({})).tags).toEqual([]);
  const untagged = await api.items.query({ filter: { untagged: true } });
  expect(untagged.rows.map((row) => row[0])).toEqual([id]);
});

test("label comes last in items.matches, after imageText and its snippet", async () => {
  const core = createMockCore({ items: 0 });
  const api = createApi(core);
  const both = withText(["Squurl text", "Glass works"], ["Squurl labels", "stained glass"]);
  const added = await api.items.add({
    inputs: [{ kind: "data", mime: "image/png", base64: base64(both), title: "Glass" }],
  });
  const id = (added.outcomes[0] as { id: ItemID }).id;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { matches } = await api.items.matches({ text: "glass", ids: [id] });
  expect(matches).toEqual([
    { id, fields: ["title", "imageText", "label"], imageTextSnippet: "Glass works" },
  ]);
});
