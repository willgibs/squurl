import type { Collection, CollectionID, Item, ItemID, ItemKind } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import {
  type Clock,
  CollectionPictures,
  LibraryStore,
  PICKS_MOST,
  PICTURES_GAP_MS,
  type Picks,
} from "./index.ts";

const POSTERS = "col_posters" as CollectionID;
const collection = (id: CollectionID, over: Partial<Collection> = {}) =>
  ({ id, name: id, position: 1, itemCount: 1, rev: 1, ...over }) as Collection;

let n = 0;
/** An item of the fake library, newer than the ones made before it. */
function item(over: Partial<Item> = {}): Item {
  n++;
  return {
    id: `itm_${String(n).padStart(4, "0")}`,
    kind: "image",
    mime: "image/png",
    width: 40,
    height: 30,
    color: 0x336699,
    rev: 1,
    collectionIds: [POSTERS],
    tags: [],
    ...over,
  } as unknown as Item;
}
/** Pictures by what is in them: clear color, none, old paper, a white page. */
const vivid = (over: Partial<Item> = {}) => item({ color: 0xc02a2a, ...over });
const gray = (over: Partial<Item> = {}) => item({ color: 0x8a8a88, ...over });
const paper = (over: Partial<Item> = {}) => item({ color: 0xe3cba5, ...over });
const white = (over: Partial<Item> = {}) => item({ color: 0xffffff, ...over });
const link = () => item({ kind: "url", mime: undefined, color: undefined, width: 0, height: 0 });
/** Saved, its thumbnail not made yet. */
const waiting = (over: Partial<Item> = {}) =>
  item({ color: undefined, analysis: "pending", ...over });

/** A core of `items.query` and `items.get` over a list the test changes, and what it was asked. */
function fakeCore(items: Item[]) {
  const asked: { command: string; params: unknown }[] = [];
  let failing = false;
  const client = {
    subscribe: () => () => {},
    call: async (command: string, params: unknown) => {
      asked.push({ command, params });
      if (failing) throw new Error("busy");
      if (command === "items.get") {
        const { ids } = params as { ids: ItemID[] };
        return { items: items.filter((x) => ids.includes(x.id)), missing: [] };
      }
      const { filter, limit, sort } = params as {
        filter: { collectionIds: CollectionID[]; kinds: ItemKind[] };
        limit: number;
        sort: "newest" | "oldest";
      };
      const rows = items
        .filter((x) => !x.trashedAt && !x.hiddenAt && filter.kinds.includes(x.kind))
        .filter((x) => filter.collectionIds.every((id) => x.collectionIds.includes(id)))
        .sort((a, b) => (a.id < b.id === (sort === "oldest") ? -1 : 1));
      return {
        total: rows.length,
        cursor: null,
        rows: rows.slice(0, limit).map((x) => [x.id, x.width, x.height, x.color ?? null]),
      };
    },
  } as unknown as CoreClient;
  const queries = () => asked.filter((a) => a.command === "items.query").length;
  return { client, items, asked, queries, fail: (on: boolean) => (failing = on) };
}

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
  const pass = (ms: number) => {
    now += ms;
    for (const e of due.splice(0)) e.at <= now ? e.fn() : due.push(e);
  };
  return { clock, pass, waiting: () => due.length };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** The picture shown for one collection of `items`. */
async function shown(items: Item[], over: Partial<Collection> = { itemCount: items.length }) {
  const core = fakeCore(items);
  const p = new CollectionPictures(core.client);
  p.follow([collection(POSTERS, over)]);
  p.want(POSTERS);
  await settle();
  return { picture: p.get(POSTERS), core };
}

/** A collection of `items` with its mark in sight; `again` reads it after a change to them. */
async function started(items: Item[], kept: Picks = []) {
  const { clock, pass } = manualClock();
  const core = fakeCore(items);
  const pictures = new CollectionPictures(core.client, undefined, clock);
  const save = vi.fn<(picks: Picks) => void>();
  pictures.remember(kept, save);
  const list = () => [collection(POSTERS, { itemCount: core.items.length })];
  pictures.follow(list());
  pictures.want(POSTERS);
  await settle();
  const again = async () => {
    pass(PICTURES_GAP_MS);
    pictures.follow(list());
    await settle();
    return pictures.get(POSTERS);
  };
  return { pictures, core, save, again, pass };
}

describe("a mark a person has learned", () => {
  const read = { analysis: "done" } as const;
  const few = () => [paper(read), gray(read), gray(read), gray(read)];

  it("follows what comes while there are few, then stays", async () => {
    const { core, again, save } = await started(few());
    const better = vivid(read);
    core.items.push(better);
    expect(await again()).toBe(better);
    expect(save).toHaveBeenLastCalledWith([[POSTERS, better.id]]);
    // Older than it, as when the Inbox is sorted from the newest on, and more colorful.
    core.items.push({ ...vivid({ ...read, color: 0xff0000 }), id: "itm_0000" as ItemID });
    const asked = core.queries();
    expect(await again()).toBe(better);
    expect(core.queries()).toBe(asked);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("changes when its picture leaves", async () => {
    const [first, next] = [vivid(read), vivid(read)];
    const { core, again, save } = await started([first, next, ...few()]);
    core.items[0] = { ...first, collectionIds: [] };
    expect(await again()).toBe(next);
    core.items[1] = { ...next, hiddenAt: "2026-12-21T12:00:00.000Z" };
    expect(await again()).toBe(core.items[2]);
    expect(save.mock.lastCall).toEqual([[[POSTERS, core.items[2]?.id]]]);
  });

  it("is the same after a launch, also when the picks come after the first reading", async () => {
    const items = [vivid(read), ...few()];
    const kept: Picks = [[POSTERS, items[2]?.id as ItemID]];
    const early = await started(items, kept);
    expect(early.pictures.get(POSTERS)).toBe(items[2]);
    expect(early.core.queries()).toBe(0);
    const late = await started(items);
    expect(late.pictures.get(POSTERS)).toBe(items[0]);
    late.pictures.remember(kept, late.save);
    await settle();
    expect(late.pictures.get(POSTERS)).toBe(items[2]);
  });

  it("waits to stay until every picture before it was read", async () => {
    const { core, again, save } = await started([gray({ analysis: "pending" }), ...few()]);
    expect(save).not.toHaveBeenCalled();
    const [first] = core.items;
    const red = [{ color: 0xc02a2a, share: 400 }];
    core.items[0] = { ...(first as Item), ...read, palette: red };
    expect(await again()).toBe(core.items[0]);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps no more than a preference holds", async () => {
    const many = Array.from({ length: PICKS_MOST + 40 }, (_, i) =>
      collection(`col_${i}` as CollectionID, { itemCount: 5 }),
    );
    const core = fakeCore(many.map((c) => vivid({ ...read, collectionIds: [c.id] })));
    const p = new CollectionPictures(core.client);
    const save = vi.fn<(picks: Picks) => void>();
    p.remember([], save);
    p.follow(many);
    for (const c of many) p.want(c.id);
    await settle();
    expect(save.mock.lastCall?.[0]).toHaveLength(PICKS_MOST);
    const id = "itm_01JD7Z0000000000000000000A";
    expect(PICKS_MOST * JSON.stringify([[id, id]]).length).toBeLessThan(16_384);
  });
});

describe("which picture stands for a collection", () => {
  it("is the first with clear color, whatever is newer or more colorful", async () => {
    const first = vivid();
    const items = [white(), gray(), first, vivid({ color: 0xff0000 }), white()];
    expect((await shown(items)).picture).toBe(first);
    // One of another collection stands for nothing here.
    expect((await shown([vivid({ collectionIds: [] }), first])).picture).toBe(first);
  });

  it("is the one with the most color where none has much", async () => {
    // A green bowl on gray: its main color says nothing of it.
    const bowl = gray({
      palette: [
        { color: 0x8a8a88, share: 800 },
        { color: 0x2f8f6b, share: 120 },
      ],
    });
    expect((await shown([white(), paper(), bowl, gray()])).picture).toBe(bowl);
    const tan = paper();
    expect((await shown([white(), gray(), tan])).picture).toBe(tan);
  });

  it("is a page only where no picture has any color", async () => {
    const page = (color: number) => vivid({ kind: "url", mime: undefined, color });
    const print = paper();
    expect((await shown([page(0xc02a2a), print, vivid()])).picture).not.toMatchObject({
      kind: "url",
    });
    const colored = page(0xc02a2a);
    expect((await shown([white(), colored])).picture).toBe(colored);
    const photograph = gray();
    expect((await shown([page(0xffffff), photograph])).picture).toBe(photograph);
  });

  it("is the cover the person chose, however old", async () => {
    const cover = item();
    expect((await shown([cover, item()], { coverItemId: cover.id })).picture).toBe(cover);
    // Also over the picture it stayed with before.
    const { pictures, core, pass } = await started([vivid(), gray(), gray(), gray(), gray()]);
    const own = core.items[1] as Item;
    pass(PICTURES_GAP_MS);
    pictures.follow([collection(POSTERS, { itemCount: 5, coverItemId: own.id })]);
    await settle();
    expect(pictures.get(POSTERS)).toBe(own);
  });

  it("passes over a cover that is hidden, in the Trash, or no longer in the collection", async () => {
    for (const gone of [
      { hiddenAt: "2026-12-21T12:00:00.000Z" },
      { trashedAt: "2026-12-21T12:00:00.000Z" },
      { collectionIds: [] },
    ]) {
      const cover = item(gone as Partial<Item>);
      const other = item();
      expect((await shown([cover, other], { coverItemId: cover.id })).picture).toBe(other);
    }
  });

  it("passes over one whose thumbnail is not made yet, for the last one that is", async () => {
    const ready = item();
    expect((await shown([ready, waiting()])).picture).toBe(ready);
  });

  it("does not say that a collection holds only words while its pictures are being read", async () => {
    expect((await shown([waiting()], { itemCount: 1 })).picture).toBe("empty");
    expect((await shown([link(), waiting(), link()], { itemCount: 3 })).picture).toBe("empty");
    const failed = waiting({ analysis: "failed", kind: "file", mime: "application/zip" });
    expect((await shown([failed], { itemCount: 1 })).picture).toBe("words");
  });

  it("finds a picture under any number of links, in one query", async () => {
    const picture = item();
    const { picture: found, core } = await shown([picture, ...Array.from({ length: 30 }, link)]);
    expect(found).toBe(picture);
    expect(core.queries()).toBe(1);
  });

  it("takes a PDF's page, and an SVG once it is drawn", async () => {
    const pdf = item({ kind: "file", mime: "application/pdf" });
    expect((await shown([pdf])).picture).toBe(pdf);
    const svg = item({ mime: "image/svg+xml" });
    expect((await shown([svg])).picture).toBe(svg);
    const undrawn = waiting({ mime: "image/svg+xml", width: 0, height: 0 });
    expect((await shown([undrawn])).picture).toBe("empty");
  });

  it("is none for an empty collection, and says so of one that holds only links and notes", async () => {
    expect((await shown([])).picture).toBe("empty");
    const note = item({ kind: "note", mime: undefined, color: undefined, width: 0, height: 0 });
    expect((await shown([link(), note], { itemCount: 2 })).picture).toBe("words");
  });
});

describe("what it costs", () => {
  const many = Array.from({ length: 200 }, (_, i) =>
    collection(`col_${i}` as CollectionID, { position: i }),
  );

  it("asks only for the collections in sight, once, whoever draws them", async () => {
    const core = fakeCore(many.map((c) => item({ collectionIds: [c.id] })));
    const p = new CollectionPictures(core.client);
    p.follow(many);
    await settle();
    expect(core.asked).toEqual([]);
    for (const c of many.slice(0, 20)) p.want(c.id);
    p.want(many[0]?.id as CollectionID);
    await settle();
    expect(core.queries()).toBe(20);
    expect(core.asked.filter((a) => a.command === "items.get")).toHaveLength(1);
    p.want(many[20]?.id as CollectionID);
    await settle();
    expect(core.queries()).toBe(21);
  });

  it("reads again at most once a second while changes keep coming, and ends on the last", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    expect(core.queries()).toBe(1);
    for (let i = 0; i < 8; i++) {
      core.items.push(item());
      p.follow([collection(POSTERS)]);
      pass(100);
      await settle();
    }
    expect(core.queries()).toBe(1);
    pass(PICTURES_GAP_MS);
    await settle();
    expect(core.queries()).toBe(2);
    expect(p.get(POSTERS)).toBe(core.items[0]);
  });

  it("says when a picture is current: not while it is read, nor while a change waits", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    expect(p.current(POSTERS)).toBe(false);
    await settle();
    expect(p.current(POSTERS)).toBe(true);
    p.follow([collection(POSTERS)]);
    expect(p.current(POSTERS)).toBe(false);
    pass(PICTURES_GAP_MS);
    await settle();
    expect(p.current(POSTERS)).toBe(true);
    // Nor between a change and the list that follows it, unless that list never comes.
    p.expect();
    expect(p.current(POSTERS)).toBe(false);
    p.expect(false);
    expect(p.current(POSTERS)).toBe(true);
  });

  it("stops asking for a mark that left the screen, and keeps its picture", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    const release = p.want(POSTERS);
    await settle();
    release();
    release();
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(1);
    expect(p.get(POSTERS)).toBe(core.items[0]);
  });

  it("tells nobody when the pictures are the same", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    const heard = vi.fn();
    p.subscribe(heard);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    expect(heard).toHaveBeenCalledTimes(1);
    pass(PICTURES_GAP_MS);
    core.items[0] = { ...(core.items[0] as Item) };
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("keeps the picture when the core refuses, and reads it with the next change", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    core.items.push(item());
    core.fail(true);
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(2);
    expect(p.get(POSTERS)).toBe(core.items[0]);
    core.items.shift();
    core.fail(false);
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(p.get(POSTERS)).toBe(core.items[0]);
  });
});

describe("in a library", () => {
  it("follows a picture added, moved to the Trash and brought back", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    const { clock, pass } = manualClock();
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false, clock });
    await store.start();
    const { collection: c } = await client.call("collections.create", { name: "Posters" });
    store.pictures.want(c.id);
    const next = async (id: ItemID | "empty") => {
      await vi.waitFor(() => {
        pass(PICTURES_GAP_MS);
        const p = store.pictures.get(c.id);
        expect(typeof p === "object" ? p.id : p).toBe(id);
      });
    };
    await next("empty");

    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const { outcomes } = await client.call("items.add", {
      inputs: [{ kind: "data", mime: "image/png", base64: png, collectionIds: [c.id] } as never],
    });
    const added = outcomes[0];
    if (added?.status !== "added") throw new Error("not added");
    await client.call("collections.addItems", { id: c.id, itemIds: [added.id] });
    await next(added.id);
    await client.call("items.trash", { ids: [added.id] });
    await next("empty");
    await client.call("items.restore", { ids: [added.id] });
    await next(added.id);
    // From the moment the change is heard, not only once the list is read again.
    await vi.waitFor(() => expect(store.pictures.current(c.id)).toBe(true));
    const heard = new Promise<boolean>((done) => {
      const off = store.onItemsChanged(() => {
        off();
        queueMicrotask(() => done(store.pictures.current(c.id)));
      });
    });
    await client.call("items.trash", { ids: [added.id] });
    expect(await heard).toBe(false);
    store.dispose();
  });
});

describe("two collections that hold the same picture", () => {
  const read = { analysis: "done" } as const;
  const [A, B, C] = ["col_a", "col_b", "col_c"] as CollectionID[] as [
    CollectionID,
    CollectionID,
    CollectionID,
  ];
  const held = (items: Item[], id: CollectionID) =>
    items.filter((x) => x.collectionIds.includes(id)).length;
  /** Marks in sight of collections in the sidebar's order, over `items`. */
  async function sidebar(
    items: Item[],
    list: [CollectionID, Partial<Collection>?][],
    kept: Picks = [],
  ) {
    const { clock, pass } = manualClock();
    const core = fakeCore(items);
    const p = new CollectionPictures(core.client, undefined, clock);
    const save = vi.fn<(picks: Picks) => void>();
    p.remember(kept, save);
    let now = list;
    const follow = () =>
      p.follow(
        now.map(([id, over], position) =>
          collection(id, { position, itemCount: held(core.items, id), ...over }),
        ),
      );
    follow();
    const again = async (next = now) => {
      now = next;
      pass(PICTURES_GAP_MS);
      follow();
      await settle();
    };
    /** The marks as drawn, in the order they came into sight. */
    const see = async (...ids: CollectionID[]) => {
      for (const id of ids) p.want(id);
      await settle();
    };
    return { p, core, save, see, again };
  }

  it("shows another good one for the later in the sidebar, whichever is drawn first", async () => {
    const both = vivid({ ...read, collectionIds: [A, B] });
    const own = vivid({ ...read, collectionIds: [B] });
    const { p, see, core } = await sidebar([both, gray({ collectionIds: [B] }), own], [[A], [B]]);
    await see(B, A);
    expect(p.get(A)).toBe(both);
    expect(p.get(B)).toBe(own);
    // As many questions as without it.
    expect(core.asked.map((a) => a.command)).toEqual(["items.query", "items.query", "items.get"]);
  });

  it("shares it where the later one has none as good", async () => {
    const both = vivid({ ...read, collectionIds: [A, B] });
    const { p, see } = await sidebar([both, gray({ collectionIds: [B] })], [[A], [B]]);
    await see(A, B);
    expect(p.get(B)).toBe(both);
  });

  it("tells apart those without clear color too, by one with some", async () => {
    // A green thing on gray, large in one and small in the other; and old paper, which has none.
    const thing = (share: number, collectionIds: CollectionID[]) =>
      gray({ ...read, palette: [{ color: 0x2f8f6b, share }], collectionIds });
    const both = thing(120, [A, B, C]);
    const own = thing(90, [B]);
    const old = paper({ ...read, collectionIds: [C] });
    const { p, see } = await sidebar([both, own, old], [[A], [B], [C]]);
    await see(A, B, C);
    expect([A, B, C].map((id) => p.get(id))).toEqual([both, own, both]);
  });

  it("leaves a cover alone, and gives its picture to no other", async () => {
    const both = vivid({ ...read, collectionIds: [A, B, C] });
    const own = vivid({ ...read, collectionIds: [A] });
    const covers = { coverItemId: both.id };
    const { p, see } = await sidebar([both, own], [[A], [B, covers], [C, covers]]);
    await see(A, B, C);
    expect([A, B, C].map((id) => p.get(id))).toEqual([own, both, both]);
  });

  it("changes no mark that is there, wherever the next one stands", async () => {
    const both = vivid({ ...read, collectionIds: [A, B] });
    const own = vivid({ ...read, collectionIds: [A] });
    const { p, see, again } = await sidebar([both, own], [[A], [B]]);
    // The later one was scrolled to first.
    await see(B);
    await see(A);
    expect([p.get(A), p.get(B)]).toEqual([own, both]);
    await again();
    expect([p.get(A), p.get(B)]).toEqual([own, both]);
  });

  it("leaves two that were kept with the same one as they are", async () => {
    const five = (id: CollectionID) =>
      Array.from({ length: 5 }, () => vivid({ ...read, collectionIds: [id] }));
    const both = vivid({ ...read, collectionIds: [A, B, C] });
    const items = [both, ...five(A), ...five(B), ...five(C)];
    const kept: Picks = [
      [A, both.id],
      [B, both.id],
    ];
    const { p, see, core, save } = await sidebar(items, [[A], [B], [C]], kept);
    await see(A, B);
    expect([p.get(A), p.get(B)]).toEqual([both, both]);
    expect(core.queries()).toBe(0);
    await see(C);
    expect(p.get(C)).toBe(items[11]);
    expect(save).toHaveBeenLastCalledWith([...kept, [C, items[11]?.id]]);
  });

  it("forgets the kept pick of a collection that is gone, and has it again after an undo", async () => {
    const items = [A, B].flatMap((id) =>
      Array.from({ length: 5 }, () => vivid({ ...read, collectionIds: [id] })),
    );
    const kept: Picks = [
      [A, items[3]?.id as ItemID],
      [B, items[8]?.id as ItemID],
      [C, "itm_gone" as ItemID],
    ];
    const { p, see, save, again } = await sidebar(items, [[A], [B]], kept);
    // Without a mark drawn or a pick made.
    expect(save).toHaveBeenLastCalledWith(kept.slice(0, 2));
    await see(A, B);
    await again([[A]]);
    expect(save).toHaveBeenLastCalledWith(kept.slice(0, 1));
    await again([[A], [B]]);
    expect(save).toHaveBeenLastCalledWith(kept.slice(0, 2));
    expect(p.get(B)).toBe(items[8]);
    expect(save).toHaveBeenCalledTimes(3);
  });
});
