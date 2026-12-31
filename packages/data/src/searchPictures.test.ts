import type { Item, ItemID, KeptSearch, SearchID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { LibraryStore, type SearchPicks, SearchPictures } from "./index.ts";

const settled = () => new Promise((r) => setTimeout(r, 30));
const BLUE = 0x1e6fd9;

let n = 0;
/** A picture whose main color is clear, unless it is said to be gray. */
function item(over: Partial<Item> = {}): Item {
  n++;
  return {
    id: `itm_${String(n).padStart(4, "0")}`,
    kind: "image",
    color: 0xc02a2a,
    rev: 1,
    ...over,
  } as unknown as Item;
}
const gray = () => item({ color: 0x8a8a88 });
const kept = (id: string, over: Partial<KeptSearch> = {}): KeptSearch =>
  ({ id, name: id, conditions: [], filter: { text: id }, position: 1, rev: 1, ...over }) as never;

/** The pictures over a core that holds `items`, and what it was asked. */
function setup(items: Item[], searches: KeptSearch[], picks: SearchPicks = []) {
  const asked: string[] = [];
  const client = {
    subscribe: () => () => {},
    call: async (command: string, params: { ids?: ItemID[] }) => {
      asked.push(command);
      if (command === "items.get") {
        return { items: items.filter((x) => params.ids?.includes(x.id)), missing: [] };
      }
      const rows = items.filter((x) => !x.trashedAt && !x.hiddenAt);
      return { total: rows.length, cursor: null, rows: rows.map((x) => [x.id, 1, 1, x.color]) };
    },
  } as unknown as CoreClient;
  let now = 0;
  const due: { at: number; fn: () => void }[] = [];
  const pictures = new SearchPictures(client, () => 0, {
    now: () => now,
    after: (ms, fn) => {
      const entry = { at: now + ms, fn };
      due.push(entry);
      return () => void (due.includes(entry) && due.splice(due.indexOf(entry), 1));
    },
  });
  const saved: SearchPicks[] = [];
  pictures.remember(picks, (p) => saved.push(p));
  pictures.follow(searches);
  const pass = async (ms = 0) => {
    now += ms;
    for (const d of due.filter((x) => x.at <= now)) {
      due.splice(due.indexOf(d), 1);
      d.fn();
    }
    await settled();
  };
  const shown = (id: string) => {
    const p = pictures.get(id as SearchID);
    return typeof p === "object" ? p.id : p;
  };
  return {
    items,
    pictures,
    asked,
    saved,
    pass,
    shown,
    want: (id: string) => pictures.want(id as SearchID),
  };
}
const changed = (...ids: ItemID[]) => ({
  itemIds: ids,
  truncated: false,
  entities: ["item" as const],
  atOnce: true,
});

describe("the picture of a kept search", () => {
  it("costs one items.get for all that were kept, and no search", async () => {
    const items = Array.from({ length: 20 }, () => item());
    const searches = items.map((_, i) => kept(`sch_${i}`));
    const picks = searches.map((s, i) => [s.id, (items[i] as Item).id] as const);
    const t = setup(items, searches, picks);
    for (const s of searches) t.want(s.id);
    await t.pass();
    expect(t.asked).toEqual(["items.get"]);
    expect(searches.map((s) => t.shown(s.id))).toEqual(items.map((x) => x.id));
  });

  it("is taken from what is found where it is opened, with no search", async () => {
    const items = [gray(), item(), item()];
    const t = setup(items, [kept("sch_a")]);
    t.pictures.found(
      "sch_a" as SearchID,
      items.map((x) => x.id),
      true,
    );
    await settled();
    // The first with clear color, and it is kept for the next launch.
    expect(t.shown("sch_a")).toBe(items[1]?.id);
    expect(t.saved.at(-1)).toEqual([["sch_a", items[1]?.id]]);
    expect(t.asked).toEqual(["items.get"]);
  });

  it("is there from the first for one that nobody has opened, after one search", async () => {
    const items = [gray(), item(), item()];
    const t = setup(items, [kept("sch_a"), kept("sch_b")], [["sch_b" as SearchID, item().id]]);
    const seen: unknown[] = [];
    t.pictures.subscribe(() => seen.push(t.shown("sch_a")));
    t.want("sch_a");
    // Until it is known nothing is claimed: no magnifier that gives way to a picture.
    expect(t.shown("sch_a")).toBeUndefined();
    await t.pass();
    expect(seen).toEqual([items[1]?.id]);
    expect(t.saved.at(-1)).toContainEqual(["sch_a", items[1]?.id]);
    // Opened after that, it stays.
    t.pictures.found("sch_a" as SearchID, [items[2]?.id as ItemID, items[1]?.id as ItemID], true);
    await t.pass(2000);
    expect(t.shown("sch_a")).toBe(items[1]?.id);
    expect(t.asked).toEqual(["items.query", "items.get"]);
  });

  it("is there also for one that comes into sight while others are looked for, or after one that fails", async () => {
    const one = item();
    const client = {
      call: async (command: string, params: { ids?: ItemID[]; filter?: { text?: string } }) => {
        await new Promise((r) => setTimeout(r, 5));
        if (command === "items.get") return { items: params.ids?.length ? [one] : [], missing: [] };
        if (params.filter?.text === "sch_a") throw new Error("INVALID");
        return { total: 1, cursor: null, rows: [[one.id, 1, 1, one.color]] };
      },
    } as unknown as CoreClient;
    const pictures = new SearchPictures(client);
    pictures.remember([], () => {});
    pictures.follow([kept("sch_a", { words: "sch_a" }), kept("sch_b"), kept("sch_c")]);
    pictures.want("sch_a" as SearchID);
    pictures.want("sch_b" as SearchID);
    await new Promise((r) => setTimeout(r, 8));
    pictures.want("sch_c" as SearchID);
    // The last of them: every answer takes a timer, which a busy Mac lets go late.
    await expect.poll(() => pictures.get("sch_c" as SearchID), { timeout: 10_000 }).toBeDefined();
    expect(pictures.get("sch_a" as SearchID)).toBe("none");
    expect(pictures.get("sch_b" as SearchID)).toMatchObject({ id: one.id });
    expect(pictures.get("sch_c" as SearchID)).toMatchObject({ id: one.id });
    pictures.dispose();
  });

  it("is looked for once where there is none", async () => {
    const t = setup([], [kept("sch_a")]);
    t.want("sch_a")();
    t.want("sch_a");
    await t.pass();
    expect(t.shown("sch_a")).toBe("none");
    t.want("sch_a");
    t.pictures.changed(changed("itm_other" as ItemID));
    await t.pass(5000);
    expect(t.asked).toEqual(["items.query"]);
  });

  it("is not looked for before it is known what earlier launches chose", async () => {
    const items = [item(), item()];
    const asked: string[] = [];
    const client = {
      call: async (command: string, params: { ids?: ItemID[] }) => {
        asked.push(command);
        return { items: items.filter((x) => params.ids?.includes(x.id)), missing: [] };
      },
    } as unknown as CoreClient;
    const pictures = new SearchPictures(client);
    pictures.follow([kept("sch_a")]);
    pictures.want("sch_a" as SearchID);
    await settled();
    expect([asked, pictures.get("sch_a" as SearchID)]).toEqual([[], undefined]);
    pictures.remember([["sch_a" as SearchID, (items[1] as Item).id]], () => {});
    await settled();
    expect(asked).toEqual(["items.get"]);
    expect(pictures.get("sch_a" as SearchID)).toMatchObject({ id: items[1]?.id });
    pictures.dispose();
  });

  it("stays while the search still finds it", async () => {
    const items = [item(), item(), item()];
    const [a, b, c] = items as [Item, Item, Item];
    const t = setup(items, [kept("sch_a")], [["sch_a" as SearchID, b.id]]);
    t.want("sch_a");
    await t.pass();
    t.pictures.found("sch_a" as SearchID, [c.id, a.id, b.id], true);
    // Not among the first of many: it can be further on.
    t.pictures.found("sch_a" as SearchID, [c.id, a.id], false);
    await settled();
    expect(t.shown("sch_a")).toBe(b.id);
    t.pictures.found("sch_a" as SearchID, [c.id, a.id], true);
    await settled();
    expect(t.shown("sch_a")).toBe(c.id);
    t.pictures.found("sch_a" as SearchID, [], true);
    expect(t.shown("sch_a")).toBe("none");
  });

  it("follows one rule, and does not wander as more is found nor at the next launch", async () => {
    const pale = item({ palette: [{ color: BLUE, share: 80 }] });
    const blue = item({ palette: [{ color: BLUE, share: 600 }] });
    const search = kept("sch_1", { filter: { color: BLUE } });
    const s = setup([pale, blue], [search]);
    s.pictures.want("sch_1" as SearchID);
    await s.pass();
    // As it is kept: found in the grid, the closest color first.
    s.pictures.found("sch_1" as SearchID, [pale.id, blue.id], true);
    await s.pass();
    expect(s.pictures.get("sch_1" as SearchID)).toMatchObject({ id: blue.id });
    // One with more of the color comes, stands first, and a shelf finds them in another order.
    const bluer = item({ palette: [{ color: BLUE, share: 900 }] });
    s.items.push(bluer);
    s.pictures.found("sch_1" as SearchID, [bluer.id, blue.id, pale.id], true);
    s.pictures.found("sch_1" as SearchID, [pale.id, bluer.id, blue.id], true);
    await s.pass();
    expect(s.pictures.get("sch_1" as SearchID)).toMatchObject({ id: blue.id });
    // The next launch begins with what this one kept.
    const next = setup(s.items, [search], s.saved.at(-1));
    next.pictures.want("sch_1" as SearchID);
    await next.pass();
    next.pictures.found("sch_1" as SearchID, [bluer.id, blue.id, pale.id], true);
    await next.pass();
    expect(next.pictures.get("sch_1" as SearchID)).toMatchObject({ id: blue.id });
    // With nothing kept, the rule comes to the same picture for the same finds.
    const again = setup([pale, blue], [search]);
    again.pictures.want("sch_1" as SearchID);
    again.pictures.found("sch_1" as SearchID, [pale.id, blue.id], true);
    await again.pass();
    expect(again.pictures.get("sch_1" as SearchID)).toMatchObject({ id: blue.id });
  });

  it("stays through a change of the search it still fits, and gives way to one it does not", async () => {
    const [red, blue, other] = [item(), item({ color: BLUE }), item()];
    const search = kept("sch_1", { words: "a" });
    const s = setup([red, blue, other], [search]);
    s.want("sch_1");
    s.pictures.found("sch_1" as SearchID, [red.id, blue.id], true);
    await s.pass();
    expect(s.shown("sch_1")).toBe(red.id);
    s.pictures.follow([{ ...search, words: "b" }]);
    // The first of many are loaded, and it is among them.
    s.pictures.found("sch_1" as SearchID, [blue.id, red.id], false);
    await s.pass();
    expect(s.shown("sch_1")).toBe(red.id);
    s.pictures.follow([{ ...search, words: "c" }]);
    s.pictures.found("sch_1" as SearchID, [blue.id, other.id], false);
    await s.pass();
    expect(s.shown("sch_1")).toBe(blue.id);
  });

  it("is looked for once when it has left the library", async () => {
    const items = [item(), item()];
    const [a, b] = items as [Item, Item];
    const t = setup(items, [kept("sch_a")], [["sch_a" as SearchID, a.id]]);
    t.want("sch_a");
    await t.pass();
    a.hiddenAt = "2026-12-25T00:00:00.000Z";
    t.pictures.changed(changed(b.id));
    await t.pass(2000);
    expect(t.asked).toEqual(["items.get"]);
    t.pictures.changed(changed(a.id));
    await t.pass(2000);
    expect(t.asked).toEqual(["items.get", "items.get", "items.query", "items.get"]);
    expect(t.shown("sch_a")).toBe(b.id);
  });

  it("stays when nothing is known of its colors", async () => {
    const bare = item({ analysis: "done" });
    delete bare.color;
    const t = setup([bare], [kept("sch_a")], [["sch_a" as SearchID, bare.id]]);
    t.want("sch_a");
    await t.pass();
    expect(t.shown("sch_a")).toBe(bare.id);
    expect(t.asked).toEqual(["items.get"]);
  });

  it("is for a color the one with the most of it", async () => {
    const some = item({ palette: [{ color: BLUE, share: 80 }] });
    const most = item({ palette: [{ color: 0x2a72d0, share: 600 }] });
    const other = item({ palette: [{ color: 0xc02a2a, share: 900 }] });
    const t = setup([some, other, most], [kept("sch_a", { filter: { color: BLUE } })]);
    t.pictures.found("sch_a" as SearchID, [some.id, other.id, most.id], true);
    await settled();
    expect(t.shown("sch_a")).toBe(most.id);
  });

  it("is not the one another search shows while there is another", async () => {
    const items = [item(), item()];
    const [a, b] = items as [Item, Item];
    const t = setup(items, [kept("sch_a"), kept("sch_b")], [["sch_a" as SearchID, a.id]]);
    t.pictures.found("sch_b" as SearchID, [a.id, b.id], true);
    await settled();
    expect(t.shown("sch_b")).toBe(b.id);
  });

  it("is the picture it asks for the like of, until the search is opened after that is gone", async () => {
    const items = [item(), item()];
    const [a] = items as [Item, Item];
    const like = (gone = false) =>
      kept("sch_a", {
        likeId: a.id,
        conditions: [{ type: "like", id: a.id, ...(gone ? { gone } : {}) }],
      });
    const t = setup(items, [like()]);
    t.want("sch_a");
    await t.pass();
    a.trashedAt = "2026-12-25T00:00:00.000Z";
    t.pictures.changed(changed(a.id));
    await t.pass(2000);
    expect(t.shown("sch_a")).toBe(a.id);
    items.shift();
    t.pictures.follow([like(true)]);
    t.pictures.changed(changed(a.id));
    await t.pass(2000);
    expect(t.shown("sch_a")).toBe(a.id);
    t.pictures.found("sch_a" as SearchID, [], true);
    expect(t.shown("sch_a")).toBe("none");
    expect(t.asked).not.toContain("items.query");
  });
});

describe("a library with twenty kept searches", () => {
  it("asks no search for them as it opens but one, once, for each never opened, nor while others add to it", async () => {
    const lib = new MockLibrary({ items: 60 });
    const core = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    const { rows } = await core.call("items.query", {
      filter: { kinds: ["image"], picture: true },
      limit: 20,
    });
    expect(rows).toHaveLength(20);
    const picks: [SearchID, ItemID][] = [];
    for (const [i, row] of rows.entries()) {
      const { search } = await core.call("searches.create", {
        name: `Search ${i}`,
        words: `word ${i}`,
        conditions: [],
      });
      picks.push([search.id, row[0]]);
    }
    const count = async (more: { kept: number }) => {
      const asked: Record<string, number> = {};
      const client: CoreClient = {
        ...core,
        call: ((command: string, ...rest: unknown[]) => {
          asked[command] = (asked[command] ?? 0) + 1;
          return (core.call as (...args: unknown[]) => Promise<unknown>)(command, ...rest);
        }) as CoreClient["call"],
        subscribe: core.subscribe.bind(core),
      };
      const store = new LibraryStore(client, { debounceMs: 0 });
      const pictures = SearchPictures.over(client, store);
      pictures.remember(picks.slice(0, more.kept), () => {});
      await store.start();
      for (const [id] of picks) pictures.want(id);
      await settled();
      // One after the other they are looked for.
      for (const [id] of picks) while (pictures.get(id) === undefined) await settled();
      const opened = { ...asked };
      const browser = createCoreClient(inProcessTransport(lib.connect({ kind: "extension" })));
      for (let i = 0; i < 5; i++) {
        await browser.call("items.add", {
          inputs: [{ kind: "note", text: `More ${more.kept} ${i}` }],
        });
      }
      await settled();
      const read = asked["items.get"] ?? 0;
      const looked = (asked["items.query"] ?? 0) - (opened["items.query"] ?? 0);
      pictures.dispose();
      store.dispose();
      return { opened, read, looked };
    };
    // The one items.query counts the Inbox, with searches or without.
    const remembered = await count({ kept: 20 });
    expect(remembered.opened).toEqual({
      "library.info": 1,
      "collections.list": 1,
      "tags.list": 1,
      "searches.list": 1,
      "items.query": 1,
      "items.get": 1,
    });
    expect(remembered.read).toBe(1);
    const never = await count({ kept: 0 });
    expect(never.opened["items.query"]).toBe(1 + 20);
    expect(never.opened["items.get"]).toBeUndefined();
    // What was added counts in the Inbox, and runs none of the searches.
    expect(never.looked).toBe(remembered.looked);
  });
});
