import type { ChangeEntity, DetailID, ItemID, ItemMatch } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { CALM_MS } from "./calm.ts";
import { LIMITS } from "./limits.ts";
import { foundWords, PictureTextMatches, pictureTextOnly } from "./matches.ts";
import { REFRESH_RETRY_MS } from "./query.ts";
import type { Clock } from "./reading.ts";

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
  it("quotes a detail before the words that merely stand in the picture", () => {
    const detail = { id: "det_1" as DetailID, snippet: "One warm line" };
    const said = { snippet: "One warm line", detail: "det_1" };
    expect(foundWords({ fields: ["detail"], detail })).toEqual(said);
    expect(
      foundWords({
        fields: ["imageText", "pageText", "detail"],
        imageTextSnippet: "k",
        page,
        detail,
      }),
    ).toEqual(said);
  });
  it("is nothing where another text explains the match", () => {
    expect(foundWords({ fields: ["title", "pageText"], page })).toBeNull();
    const detail = { id: "det_1" as DetailID, snippet: "One warm line" };
    expect(foundWords({ fields: ["note", "detail"], detail })).toBeNull();
    expect(foundWords({ fields: [] })).toBeNull();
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
  const calls: {
    text: string;
    ids: ItemID[];
    resolve: (fields: string[]) => void;
    refuse: () => void;
  }[] = [];
  const client = {
    subscribe: () => () => {},
    call: (_: string, p: { text: string; ids: ItemID[] }) =>
      new Promise((resolve, reject) =>
        calls.push({
          ...p,
          refuse: () => reject(new Error("busy")),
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
    expect(calls.map((c) => c.ids.length)).toEqual([LIMITS.matchIds, 50]);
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

describe("after a change", () => {
  const words = (itemIds: ItemID[], entities: ChangeEntity[] = ["item"], truncated = false) => ({
    itemIds,
    entities,
    truncated,
    atOnce: false,
  });
  /** Timers that run when told to, all that are due by then. */
  function manualClock() {
    let now = 0;
    const due: { at: number; fn: () => void }[] = [];
    const clock: Clock = {
      now: () => now,
      after(ms, fn) {
        const entry = { at: now + ms, fn };
        due.push(entry);
        return () => void due.splice(due.indexOf(entry), 1);
      },
    };
    const pass = async (ms: number) => {
      now += ms;
      for (const e of due.splice(0)) e.at <= now ? e.fn() : due.push(e);
      await tick();
    };
    return { clock, pass };
  }
  async function found(n: number) {
    const { client, calls } = heldClient();
    const { clock, pass } = manualClock();
    const s = new PictureTextMatches(client, clock);
    s.setText("harbor");
    s.want(ids(n));
    calls.shift()?.resolve(["imageText"]);
    await tick();
    expect(s.getSnapshot().size).toBe(n);
    return { s, calls, pass };
  }

  it("asks again about what changed, once for all changes, and the caption goes or stays", async () => {
    const { s, calls, pass } = await found(3);
    const [a, b, c] = ids(3) as [ItemID, ItemID, ItemID];
    s.follow(words([a]));
    s.follow(words([b], ["item_tag"]));
    s.follow(words(["itm_other" as ItemID]));
    await pass(CALM_MS);
    expect(calls.map((x) => x.ids)).toEqual([[a, b]]);
    // The captions stand until the answer.
    expect(s.getSnapshot().size).toBe(3);
    calls.shift()?.resolve(["title", "imageText"]);
    await tick();
    expect([...s.getSnapshot().keys()]).toEqual([c]);
    s.follow(words([a]));
    await pass(CALM_MS);
    calls.shift()?.resolve(["imageText"]);
    await tick();
    expect([...s.getSnapshot().keys()]).toEqual([c, a]);
  });

  it("asks about every card on screen when a tag was renamed, and about none when only media came", async () => {
    const { s, calls, pass } = await found(3);
    // Two of them have gone out of view: they are asked about when they are back.
    s.want(ids(1));
    s.follow(words(ids(3), ["item_media"]));
    await pass(CALM_MS);
    expect(calls).toEqual([]);
    s.follow(words([], ["tag"], true));
    await pass(CALM_MS);
    expect(calls.map((x) => x.ids)).toEqual([ids(1)]);
    s.want(ids(3));
    expect(calls[1]?.ids).toEqual(ids(3).slice(1));
  });

  it("asks at once after what the person did", async () => {
    const { s, calls } = await found(2);
    s.follow({ ...words(ids(1)), atOnce: true });
    expect(calls.map((x) => x.ids)).toEqual([ids(1)]);
  });

  it("drops an answer from before the change", async () => {
    const { s, calls, pass } = await found(1);
    s.follow(words(ids(1)));
    await pass(CALM_MS);
    s.follow(words(ids(1)));
    await pass(CALM_MS);
    const [older, newer] = calls;
    newer?.resolve(["title"]);
    await tick();
    older?.resolve(["imageText"]);
    await tick();
    expect(s.getSnapshot().size).toBe(0);
  });

  it("tries a refused question again", async () => {
    const { s, calls, pass } = await found(1);
    s.follow(words(ids(1)));
    await pass(CALM_MS);
    calls.shift()?.refuse();
    await tick();
    expect(s.getSnapshot().size).toBe(1);
    await pass(REFRESH_RETRY_MS);
    calls.shift()?.resolve(["title"]);
    await tick();
    expect(s.getSnapshot().size).toBe(0);
  });
});
