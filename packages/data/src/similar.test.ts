import type { Item, ItemID, LayoutRow } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  addCondition,
  type Condition,
  conditionsFilter,
  likeOf,
  remember,
  removeCondition,
  removeLabel,
} from "./conditions.ts";
import { hasPicture, likeEnd, SimilarQuery, sortRows } from "./similar.ts";

const clock = { now: new Date(2026, 11, 13), timeZone: "UTC" };
const signal = new AbortController().signal;
const a = { type: "like", id: "itm_a" as ItemID } as const;
const b = { type: "like", id: "itm_b" as ItemID } as const;
const tag: Condition = { type: "tag", id: "tag_1" as never };

describe("the Like condition", () => {
  it("is added first, replaced by a second, and removed", () => {
    const one = addCondition([tag], a);
    expect(one).toEqual([a, tag]);
    expect(likeOf(one)).toBe("itm_a");
    const two = addCondition(one, b);
    expect(two).toEqual([b, tag]);
    expect(removeCondition(two, b)).toEqual([tag]);
    expect(likeOf([tag])).toBeNull();
    expect(removeLabel(a, "Like Harbor poster")).toBe("Like Harbor poster. Remove");
  });

  it("is the call's id, not part of its filter", () => {
    expect(conditionsFilter([a, tag], clock)).toEqual({ tagIds: ["tag_1"] });
  });

  it("is not kept in recent searches", () => {
    const kept = [{ words: "red", conditions: [] }];
    expect(remember(kept, { words: "", conditions: [a] })).toEqual(kept);
    expect(remember(kept, { words: "blue", conditions: [a, tag] })).toEqual(kept);
  });
});

describe("the end line", () => {
  it("says the number that came, and offers 50 more only when the core had more", () => {
    expect(likeEnd(50, 50, "ready", null)).toEqual({
      text: "These are the 50 pictures that look most like it.",
      more: 100,
    });
    expect(likeEnd(50, 12, "ready", null)).toEqual({
      text: "These are the 12 pictures that look most like it.",
      more: null,
    });
    expect(likeEnd(150, 150, "ready", null)?.more).toBe(200);
    expect(likeEnd(200, 200, "ready", null)).toEqual({
      text: "That is as far as it goes.",
      more: null,
    });
    expect(likeEnd(50, 0, "ready", null)).toBeNull();
    expect(likeEnd(50, 0, "none", null)).toBeNull();
  });

  it("says pictures are still being read, with the count when there is one", () => {
    expect(likeEnd(50, 7, "pending", 312)?.text).toBe(
      "Squurl is still reading 312 pictures. More may appear.",
    );
    expect(likeEnd(50, 7, "pending", null)?.text).toBe(
      "Squurl is still reading pictures. More may appear.",
    );
    expect(likeEnd(50, 7, "pending", 0)?.text).toBe(
      "Squurl is still reading pictures. More may appear.",
    );
  });

  it("with no rows yet while reading, gives the pending line alone (no button)", () => {
    expect(likeEnd(50, 0, "pending", null)).toEqual({
      text: "Squurl is still reading pictures. More may appear.",
      more: null,
    });
    expect(likeEnd(50, 0, "pending", 3)).toEqual({
      text: "Squurl is still reading 3 pictures. More may appear.",
      more: null,
    });
  });
});

describe("hasPicture", () => {
  const item = (over: Partial<Item>) => ({ kind: "image", mime: "image/png", ...over }) as Item;
  it("is a picture the core reads: analysis pending or done", () => {
    expect(hasPicture(item({ analysis: "done" }))).toBe(true);
    expect(hasPicture(item({ analysis: "pending" }))).toBe(true);
    expect(hasPicture(item({ kind: "video", analysis: "done" }))).toBe(true);
    expect(hasPicture(item({ analysis: "failed" }))).toBe(false);
    expect(hasPicture(undefined)).toBe(false);
  });
  it("is never a file, a note or a link without one, whatever its mime (looks pass, fault 5)", () => {
    expect(hasPicture(item({ kind: "file", mime: "application/octet-stream" }))).toBe(false);
    expect(hasPicture(item({ kind: "file", mime: "application/pdf" }))).toBe(false);
    expect(hasPicture(item({ kind: "note" }))).toBe(false);
    expect(hasPicture(item({ kind: "url" }))).toBe(false);
    // A video kept by its name that will not play has no picture of its own, so no analysis.
    expect(hasPicture(item({ kind: "video", mime: "video/x-matroska" }))).toBe(false);
  });
});

describe("sortRows", () => {
  const row = (id: string): LayoutRow => [id as ItemID, 1, 1, null];
  const rec = (id: string, addedAt: string, viewCount: number) =>
    [id as ItemID, { id, addedAt, viewCount } as unknown as Item] as const;
  const records = new Map([
    rec("x", "2026-01-02T00:00:00Z", 1),
    rec("y", "2026-01-03T00:00:00Z", 0),
    rec("z", "2026-01-01T00:00:00Z", 1),
  ]);
  const ids = (rows: LayoutRow[]) => rows.map((r) => r[0]);
  const rows = [row("x"), row("y"), row("z")];
  it("re-sorts the same set, ties keeping the nearest first", () => {
    expect(ids(sortRows(rows, records, "newest"))).toEqual(["y", "x", "z"]);
    expect(ids(sortRows(rows, records, "oldest"))).toEqual(["z", "x", "y"]);
    expect(ids(sortRows(rows, records, "most_viewed"))).toEqual(["x", "z", "y"]);
  });
});

describe("SimilarQuery", () => {
  const setup = async () => {
    const client = createCoreClient(
      inProcessTransport(new MockLibrary({ items: 24, seed: 3 }).connect()),
    );
    const first = await client.call("items.query", {
      filter: { kinds: ["image"] },
      sort: "newest",
      limit: 1,
    });
    return { client, id: first.rows[0]?.[0] as ItemID };
  };

  it("asks items.similar with the id, the limit and the window's filter, nearest first", async () => {
    const { client, id } = await setup();
    const want = await client.call("items.similar", { id, limit: 5, filter: { kinds: ["image"] } });
    const q = new SimilarQuery(
      client,
      { filter: { kinds: ["image"] }, sort: "newest" },
      { id, limit: 5, sort: null },
    );
    const page = await q.page(null, signal);
    // Before them stands the picture they are compared with.
    expect(page.rows[0]?.[0]).toBe(id);
    expect(page.rows.slice(1)).toEqual(want.rows);
    expect(page.nextCursor).toBeNull();
    expect(page.total).toBe(want.rows.length + 1);
    expect(q.got).toBe(want.rows.length);
    expect(q.state).toBe(want.state);
  });

  it("the picture asked about does not stand alone, nor where it is in the Trash", async () => {
    const { client, id } = await setup();
    const { tag } = await client.call("tags.add", { itemIds: [id], name: "only this" });
    const ask = (filter: object) =>
      new SimilarQuery(client, { filter, sort: "newest" }, { id, limit: 5, sort: "oldest" });
    expect((await ask({ tagIds: [tag.id] }).page(null, signal)).rows).toEqual([]);
    expect((await ask({}).page(null, signal)).rows[0]?.[0]).toBe(id);
    await client.call("items.trash", { ids: [id] });
    const rows = await ask({})
      .page(null, signal)
      .then(
        (page) => page.rows,
        () => [],
      );
    expect(rows.some((row) => row[0] === id)).toBe(false);
  });

  it("a picture that is not saved is asked about by its look, and its own item is named", async () => {
    const library = new MockLibrary({ items: 40, seed: 5 });
    const client = createCoreClient(inProcessTransport(library.connect()));
    const path = "/pictures/Harbor.png";
    const { outcomes } = await client.call("items.add", { inputs: [{ kind: "file", path }] });
    const asked = async (path: string, limit = 5) => {
      const got = await client.call("items.likePicture", { picture: { kind: "file", path } });
      const q = new SimilarQuery(
        client,
        { filter: { kinds: ["image"] }, sort: "newest" },
        { id: null, look: got.look ?? "", limit, sort: null },
      );
      return { q, rows: (await q.page(null, signal)).rows };
    };
    const known = await asked(path);
    const [added] = outcomes;
    expect(added?.status).toBe("added");
    expect(known.q.same).toBe(known.rows[0]?.[0]);
    expect(known.q.same).toBe(added?.status === "added" ? added.id : "");
    expect(known.q.distance).toBe(0);
    const stranger = await asked("/tmp/Kettle.png");
    expect(stranger.q.same).toBeNull();
    expect(stranger.q.distance).toBeGreaterThan(0);
    expect(stranger.rows).toHaveLength(5);
  });

  it("another order holds the same set", async () => {
    const { client, id } = await setup();
    const near = new SimilarQuery(
      client,
      { filter: {}, sort: "newest" },
      { id, limit: 8, sort: null },
    );
    const oldest = new SimilarQuery(
      client,
      { filter: {}, sort: "newest" },
      { id, limit: 8, sort: "oldest" },
    );
    const x = (await near.page(null, signal)).rows.map((r) => r[0]);
    const y = (await oldest.page(null, signal)).rows.map((r) => r[0]);
    expect([...y].sort()).toEqual([...x].sort());
    expect([x[0], y[0]]).toEqual([id, id]);
  });

  it("asks again on text in the feed only while pictures are being read", () => {
    const q = new SimilarQuery(
      createCoreClient(inProcessTransport(new MockLibrary({ items: 1 }).connect())),
      { filter: {}, sort: "newest" },
      { id: "itm_a" as ItemID, limit: 50, sort: null },
    );
    q.state = "ready";
    expect(q.affectedBy(["item_text"])).toBe(false);
    q.state = "pending";
    expect(q.affectedBy(["item_text"])).toBe(true);
    expect(q.affectedBy(["item"])).toBe(true);
  });
});
