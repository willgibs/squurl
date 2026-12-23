// The mock's PDFs: what is locked, very long or given by a story. The conformance scenario "pdf
// pages" holds what both cores answer for an ordinary one.
import { PAGE_SIZES_MAX, PAGE_TEXT_MAX, PDF_PAGES_MAX } from "@squurl/api/limits";
import type { Event, ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore } from "./index.ts";
import type { MockPdf } from "./pdf.ts";

const LOCKED = btoa("%PDF-1.4\n1 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\n/Encrypt 2 0 R");
const size = { width: 612, height: 792 };

async function saved(pdf?: MockPdf, options: Parameters<typeof createMockCore>[0] = {}) {
  const core = createMockCore({ items: 0, ...options });
  const { library } = core;
  const api = createApi(core);
  const { outcomes } = await api.items.add({
    inputs: [{ kind: "file", path: "/tmp/Catalog.pdf", title: "Catalog" }],
  });
  const id = (outcomes[0] as { id: ItemID }).id;
  if (pdf) library.pages.set(id, pdf);
  return { library, core, api, id };
}

test("a PDF behind a password is kept as a file without a preview, and says it is locked", async () => {
  const api = createApi(createMockCore({ items: 0 }));
  const { outcomes } = await api.items.add({
    inputs: [{ kind: "data", mime: "application/pdf", base64: LOCKED, fileName: "Offer.pdf" }],
  });
  const { id } = outcomes[0] as { id: ItemID };
  const { items } = await api.items.get({ ids: [id] });
  expect(items[0]).toMatchObject({ kind: "file", mime: "application/pdf", width: 0, height: 0 });
  expect(items[0]?.pageCount).toBeUndefined();
  expect(await api.items.pages({ id })).toMatchObject({ state: "locked", count: 0, sizes: [] });
  expect(await api.items.pageText({ id, pages: [1] })).toMatchObject({ texts: [], missing: [1] });
});

test("a PDF of one page says so, and one set aside has none", async () => {
  const { api, id, library } = await saved();
  expect((await api.items.get({ ids: [id] })).items[0]?.pageCount).toBe(1);
  library.pages.set(id, { state: "unreadable", pages: [] });
  expect((await api.items.get({ ids: [id] })).items[0]?.pageCount).toBeUndefined();
  expect((await api.items.pages({ id })).state).toBe("unreadable");
});

test("the words of a very long PDF are kept from its first page on, whole pages at a time", async () => {
  // 20,000 code points a page: fifty of them are the million, and the longer page is cut.
  const long = `${"a".repeat(PAGE_TEXT_MAX - 6)} kelp\nand more`;
  const pages = Array.from({ length: 60 }, (_, i) => ({
    ...size,
    text: i === 55 ? "straw" : long,
  }));
  const { api, id } = await saved({ pages });
  const answer = await api.items.pages({ id });
  expect(answer).toMatchObject({ count: 60, textPages: 50, textDone: true });
  const read = await api.items.pageText({ id, pages: [50, 51, 60, 61] });
  expect(read.texts.map((t) => [t.page, t.truncated])).toEqual([[50, true]]);
  expect(read.texts[0]?.text.endsWith(" kelp")).toBe(true);
  expect(read).toMatchObject({ beyond: [51, 60], missing: [61] });
  expect((await api.items.query({ filter: { text: "kelp" } })).total).toBe(1);
  expect((await api.items.query({ filter: { text: "straw" } })).total).toBe(0);
});

test("sizes come a thousand entries at a time, and pages past the last known are left out", async () => {
  const pages = Array.from({ length: PDF_PAGES_MAX + 5 }, (_, i) => ({
    width: i < 1500 ? 100 + i : 600,
    height: 800,
  }));
  const { api, id } = await saved({ pages });
  const first = await api.items.pages({ id });
  expect(first.count).toBe(PDF_PAGES_MAX);
  expect(first.sizes).toHaveLength(PAGE_SIZES_MAX);
  expect(first.next).toBe(PAGE_SIZES_MAX + 1);
  const rest = await api.items.pages({ id, from: first.next as number });
  expect(rest.sizes).toHaveLength(501);
  expect(rest.sizes.at(-1)).toEqual({ page: 1501, width: 600, height: 800 });
  expect(rest.next).toBeUndefined();
});

test("words still to be read are pending and found by no search, until analysis.ready", async () => {
  const { library, core, api, id } = await saved(undefined, { analysis: "manual" });
  expect(await api.items.pages({ id })).toMatchObject({ count: 1, textPages: 0, textDone: false });
  expect((await api.items.pageText({ id, pages: [1] })).pending).toEqual([1]);
  const heard: Event[] = [];
  core.subscribe((e) => heard.push(e));
  expect(library.finishAnalysis()).toEqual([id]);
  await expect.poll(() => heard.map((e) => e.event)).toContain("analysis.ready");
  expect((await api.items.pageText({ id, pages: [1] })).none).toEqual([1]);
});
