// The text read in a picture as the data layer keeps it: read on request, kept for the last 20
// items, read again on analysis.ready, and answers outside the contract counted as no text.
import { IMAGE_TEXT_MAX } from "@squurl/api/limits";
import type { ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { expect, it } from "vitest";
import {
  IMAGE_TEXTS_KEPT,
  ImageTextStore,
  imageTextState,
  imageTextsOf,
  LibraryStore,
  toBase64,
} from "./index.ts";

const id = (n: number) => `itm_${String(n).padStart(2, "0")}` as ItemID;

/** A client whose `items.imageText` answers come from `answer`; every call is logged. */
function fake(answer: (ids: ItemID[]) => unknown | Promise<unknown>) {
  const calls: ItemID[][] = [];
  const client = {
    subscribe: () => () => {},
    call: async (command: string, params: { ids: ItemID[] }) => {
      if (command !== "items.imageText") throw new Error(command);
      calls.push(params.ids);
      return answer(params.ids);
    },
  } as unknown as CoreClient;
  return { client, calls };
}

const text = (i: ItemID, t: string, languages = ["en"]) => ({
  texts: [{ id: i, text: t, truncated: false, languages }],
  pending: [],
  none: [],
  missing: [],
});

it("reads an item's text and keeps it until asked again", async () => {
  const { client, calls } = fake((ids) => text(ids[0] as ItemID, "OPEN STUDIO\nDoors at ten"));
  const store = new ImageTextStore(client);
  let told = 0;
  store.subscribe(() => told++);
  expect(store.get(id(1))).toBeUndefined();
  await store.load([id(1)]);
  expect(store.get(id(1))).toEqual({
    status: "text",
    value: { text: "OPEN STUDIO\nDoors at ten", truncated: false, languages: ["en"] },
  });
  expect(calls).toEqual([[id(1)]]);
  // The same answer again changes nothing that is shown.
  const kept = store.get(id(1));
  await store.load([id(1)]);
  expect(store.get(id(1))).toBe(kept);
  expect(told).toBe(1);
});

it("says pending and none as the contract does", () => {
  const answer = { texts: [], pending: [id(1)], none: [id(2)], missing: [id(3)] };
  expect(imageTextState(answer, id(1))).toEqual({ status: "pending" });
  expect(imageTextState(answer, id(2))).toEqual({ status: "none" });
  expect(imageTextState(answer, id(3))).toEqual({ status: "none" });
});

it("counts an answer outside the contract as no text, and never keeps more than the limit", () => {
  for (const answer of [
    null,
    "text",
    { texts: "OPEN" },
    { texts: [null, 7] },
    { texts: [{ id: id(1), text: 42 }] },
    { texts: [{ id: id(1), text: "" }] },
    { texts: [{ id: id(2), text: "another item's" }] },
  ])
    expect(imageTextState(answer, id(1))).toEqual({ status: "none" });
  const odd = imageTextState(
    { texts: [{ id: id(1), text: "a", languages: ["ja", 3, null] }] },
    id(1),
  );
  expect(odd).toEqual({
    status: "text",
    value: { text: "a", truncated: false, languages: ["ja"] },
  });
  const long = imageTextState(
    { texts: [{ id: id(1), text: "😀".repeat(IMAGE_TEXT_MAX + 5), truncated: false }] },
    id(1),
  );
  expect(long.status === "text" && Array.from(long.value.text).length).toBe(IMAGE_TEXT_MAX);
  expect(long.status === "text" && long.value.truncated).toBe(true);
});

it("drops an older answer that arrives after a newer one, and keeps the text when a read fails", async () => {
  const waiting: ((v: unknown) => void)[] = [];
  let fail = false;
  const { client } = fake(
    () =>
      new Promise((done, refuse) => {
        if (fail) refuse(new Error("The library is busy"));
        else waiting.push(done);
      }),
  );
  const store = new ImageTextStore(client);
  const first = store.load([id(1)]);
  const second = store.load([id(1)]);
  waiting[1]?.(text(id(1), "newer"));
  await second;
  waiting[0]?.(text(id(1), "older"));
  await first;
  const shown = () => {
    const s = store.get(id(1));
    return s?.status === "text" ? s.value.text : s?.status;
  };
  expect(shown()).toBe("newer");
  fail = true;
  await store.load([id(1)]);
  expect(shown()).toBe("newer");
});

it(`keeps the last ${IMAGE_TEXTS_KEPT} items read`, async () => {
  const { client } = fake((ids) => text(ids[0] as ItemID, "text"));
  const store = new ImageTextStore(client);
  for (let n = 0; n <= IMAGE_TEXTS_KEPT; n++) await store.load([id(n)]);
  expect(store.get(id(0))).toBeUndefined();
  expect(store.get(id(1))?.status).toBe("text");
  expect(store.get(id(IMAGE_TEXTS_KEPT))?.status).toBe("text");
});

// A PNG of 4 by 2 whose `Squurl text` tEXt chunk the mock reads as the picture's text.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
function withText(words: string): string {
  const data = Uint8Array.from(`Squurl text\0${words}`, (c) => c.charCodeAt(0));
  const chunk = new Uint8Array(12 + data.length);
  new DataView(chunk.buffer).setUint32(0, data.length);
  chunk.set(
    Uint8Array.from("tEXt", (c) => c.charCodeAt(0)),
    4,
  );
  chunk.set(data, 8);
  const end = PNG.length - 12;
  const out = new Uint8Array(PNG.length + chunk.length);
  out.set(PNG.subarray(0, end));
  out.set(chunk, end);
  out.set(PNG.subarray(end), end + chunk.length);
  return toBase64(out);
}

it("reads a kept text again when analysis.ready names the item", async () => {
  const library = new MockLibrary({ items: 0, seed: 1, analysis: "manual" });
  const client = createCoreClient(inProcessTransport(library.connect()));
  const store = new LibraryStore(client, { debounceMs: 0 });
  await store.start();
  const added = await client.call("items.add", {
    inputs: [{ kind: "data", mime: "image/png", base64: withText("LANTERN FERRY\nLast crossing") }],
  });
  const first = added.outcomes[0];
  const item = (first && "id" in first ? first.id : "") as ItemID;
  const texts = imageTextsOf(store);
  await texts.load([item]);
  expect(texts.get(item)).toEqual({ status: "pending" });
  const told = new Promise<void>((done) => texts.subscribe(done));
  library.finishAnalysis();
  await told;
  expect(texts.get(item)).toEqual({
    status: "text",
    value: { text: "LANTERN FERRY\nLast crossing", truncated: false, languages: ["en"] },
  });
  store.dispose();
});
