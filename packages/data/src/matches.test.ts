import type { ItemID, ItemMatch } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { foundWords, MATCHES_MAX_IDS, PictureTextMatches, pictureTextOnly } from "./matches.ts";

const m = (fields: string[], imageTextSnippet?: string) =>
  ({ id: "itm_1", fields, ...(imageTextSnippet ? { imageTextSnippet } : {}) }) as ItemMatch;

describe("foundWords", () => {
  const page = { page: 9, snippet: "named for the kelp" };
  it("names the page of a PDF found by its pages, its picture's text included", () => {
    expect(foundWords({ fields: ["pageText"], page })).toEqual(page);
    expect(foundWords({ fields: ["imageText", "pageText"], imageTextSnippet: "k", page })).toEqual(
      page,
    );
    expect(foundWords({ fields: ["imageText"], imageTextSnippet: "k" })).toEqual({ snippet: "k" });
  });
  it("is nothing where another text explains the match", () => {
    expect(foundWords({ fields: ["title", "pageText"], page })).toBeNull();
  });
});

describe("pictureTextOnly", () => {
  it("gives the snippet when the picture's text is the only field", () => {
    expect(pictureTextOnly(m(["imageText"], "HARBOR 26"))).toBe("HARBOR 26");
  });
  it("gives nothing when any other field matched too", () => {
    for (const f of ["title", "note", "author", "fileName", "source", "url", "tag"]) {
      expect(pictureTextOnly(m([f, "imageText"], "harbor"))).toBeNull();
    }
  });
  it("counts a field it does not know as another field", () => {
    expect(pictureTextOnly(m(["imageText", "label"], "harbor"))).toBeNull();
    expect(pictureTextOnly(m(["label"]))).toBeNull();
  });
  it("gives nothing for no fields or a missing snippet", () => {
    expect(pictureTextOnly(m([]))).toBeNull();
    expect(pictureTextOnly(m(["imageText"]))).toBeNull();
  });
});

/** A client that answers `items.matches` when told to. */
function heldClient() {
  const calls: { text: string; ids: ItemID[]; resolve: (fields: string[]) => void }[] = [];
  const client = {
    subscribe: () => () => {},
    call: (_: string, p: { text: string; ids: ItemID[] }) =>
      new Promise((resolve) =>
        calls.push({
          ...p,
          resolve: (fields) =>
            resolve({
              matches: p.ids.map((id) => ({ id, fields, imageTextSnippet: `${p.text} in ${id}` })),
              missing: [],
            }),
        }),
      ),
  } as unknown as CoreClient;
  return { client, calls };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const ids = (n: number) => Array.from({ length: n }, (_, i) => `itm_${i}` as ItemID);

describe("PictureTextMatches", () => {
  it("asks each id once per words, in groups of at most 200", () => {
    const { client, calls } = heldClient();
    const s = new PictureTextMatches(client);
    s.want(ids(3));
    expect(calls).toHaveLength(0);
    s.setText("harbor");
    s.want(ids(250));
    s.want(ids(250));
    expect(calls.map((c) => c.ids.length)).toEqual([MATCHES_MAX_IDS, 50]);
    s.setText("ferry");
    s.want(ids(1));
    expect(calls[2]?.text).toBe("ferry");
  });
  it("keeps snippets of picture-only matches and drops an answer for old words", async () => {
    const { client, calls } = heldClient();
    const s = new PictureTextMatches(client);
    s.setText("harbor");
    s.want(ids(2));
    s.setText("ferry");
    s.want(ids(1));
    calls[0]?.resolve(["imageText"]);
    await tick();
    expect(s.getSnapshot().size).toBe(0);
    calls[1]?.resolve(["imageText"]);
    await tick();
    expect([...s.getSnapshot()]).toEqual([["itm_0", { snippet: "ferry in itm_0" }]]);
    s.setText("");
    expect(s.getSnapshot().size).toBe(0);
  });
  it("shows no caption for a match in another field", async () => {
    const { client, calls } = heldClient();
    const s = new PictureTextMatches(client);
    s.setText("harbor");
    s.want(ids(1));
    calls[0]?.resolve(["title", "imageText"]);
    await tick();
    expect(s.getSnapshot().size).toBe(0);
  });
});
