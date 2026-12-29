import type { ItemID, UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { addToCollection, changeState } from "./actions.ts";
import { type Given, given, held, quiet, type Save } from "./given.fixture.ts";
import { Sorting } from "./sorting.ts";
import { undo } from "./undo.ts";

/**
 * Six dark pictures in Posters and six light ones in Vessels, 6 greys apart; and a note in
 * Lettering, as nothing is offered with only two collections in use.
 */
const FILED: Record<string, Save> = {
  ...Object.fromEntries(
    Array.from({ length: 6 }, (_, i) => [
      [`dark${i}`, { look: 6 * i, days: 40 + i, in: ["Posters"] }],
      [`light${i}`, { look: 200 + 6 * i, days: 50 + i, in: ["Vessels"] }],
    ]).flat(),
  ),
  words: { kind: "note", days: 60, in: ["Lettering"] },
};
const COLLECTIONS = ["Posters", "Vessels", "Lettering"];

async function sorting(g: Given, later?: readonly ItemID[]): Promise<Sorting> {
  const s = new Sorting(g.library);
  s.start(later && { later });
  await quiet();
  return s;
}
/** The stage in short: the save, its offer, or its list in brackets. */
const stage = (g: Given, s: Sorting): string => {
  const { current, finished } = s.getSnapshot();
  if (!current) return finished ? "finished" : "looking";
  const list = current.likely.map((c) => c.name).join(", ");
  return `${g.name(current.id)}: ${current.offer?.name ?? `[${list}]`}`;
};
const ahead = (g: Given, s: Sorting) => g.names(s.getSnapshot().ahead.map((i) => i.id));
const add = (g: Given, s: Sorting, to: string) =>
  s.settle(g.collection(to), (ids) => addToCollection(g.client, g.collection(to), ids));
const trash = (g: Given, s: Sorting) =>
  s.settle(null, (ids) => changeState(g.client, "trash", ids));

describe("what is offered", () => {
  it("is where the nearest filed pictures agree, else a list, with a true heading", async () => {
    const g = await given({ dark: { look: 14 }, between: { look: 110 }, ...FILED }, COLLECTIONS);
    const s = await sorting(g);
    expect(stage(g, s)).toBe("dark: Posters");
    expect(s.getSnapshot().current).toMatchObject({ settled: true, place: "inbox" });
    s.next();
    // 80 greys from the nearest filed one: nothing similar, so nothing is said.
    expect(stage(g, s)).toBe("between: []");
    expect(s.getSnapshot().current?.likelyHeading).toBeNull();
  });

  it("is a list where they do not agree", async () => {
    const g = await given(
      {
        one: { look: 100 },
        ...Object.fromEntries(
          [90, 94, 106, 110, 114].map((look, i) => [
            `f${i}`,
            { look, in: [i % 2 ? "Posters" : "Vessels"] },
          ]),
        ),
      },
      COLLECTIONS,
    );
    const s = await sorting(g);
    expect(stage(g, s)).toBe("one: [Vessels, Posters]");
    expect(s.getSnapshot().current?.likelyHeading).toBe("Similar items are in");
  });

  it("goes by the site for a link, and is none for a note or a file", async () => {
    const link = (path: string, over: Save = {}): Save => ({
      kind: "url",
      url: `https://${path}`,
      ...over,
    });
    const g = await given(
      {
        link: link("www.type.example/new"),
        lone: link("nobody.example/a"),
        note: { kind: "note" },
        file: { kind: "file" },
        l1: link("type.example/a", { in: ["Lettering"] }),
        l2: link("type.example/b", { in: ["Lettering"] }),
        l3: link("type.example/c", { in: ["Posters"] }),
        // Its words hold the site's name, but it is another site's.
        l4: link("other.example/type.example", { in: ["Vessels"] }),
        ...FILED,
      },
      COLLECTIONS,
    );
    const s = await sorting(g);
    expect(stage(g, s)).toBe("link: Lettering");
    expect(s.getSnapshot().current?.likely.map((c) => c.name)).toEqual(["Lettering", "Posters"]);
    expect(s.getSnapshot().current?.likelyHeading).toBe("Links from type.example are in");
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      s.next();
      await quiet();
      seen.push(stage(g, s));
    }
    expect(seen).toEqual(["lone: []", "note: []", "file: []"]);
  });

  it("goes by the site for a page with a picture, and by its look where its site says nothing", async () => {
    const page = (host: string, look: number, over: Save = {}): Save => ({
      kind: "url",
      url: `https://${host}/${look}`,
      look,
      ...over,
    });
    const g = await given(
      {
        // Dark as those in Posters.
        known: page("type.example", 14),
        unknown: page("nobody.example", 14),
        l1: page("type.example", 120, { in: ["Lettering"] }),
        l2: page("type.example", 121, { in: ["Lettering"] }),
        l3: page("nobody.example", 122),
        ...FILED,
      },
      COLLECTIONS,
    );
    const s = await sorting(g);
    expect(stage(g, s)).toBe("known: Lettering");
    // It comes next by its look, though another link of the last one's site is filed already.
    s.next();
    await quiet();
    expect(stage(g, s)).toBe("unknown: Posters");
    expect(s.getSnapshot().current?.likelyHeading).toBe("Similar items are in");
    // After it another of its site.
    s.next();
    await quiet();
    expect(g.name(s.getSnapshot().current?.id)).toBe("l3");
  });

  it("counts what was just filed, before the core has answered", async () => {
    const h = held();
    const g = await given(
      { a: { look: 100 }, b: { look: 103 }, c: { look: 106 }, ...FILED },
      COLLECTIONS,
      { wrap: h.wrap },
    );
    const s = await sorting(g);
    expect(stage(g, s)).toBe("a: []");
    h.hold();
    void add(g, s, "Lettering");
    // The next one, worked out before that, already knows where its nearest went.
    expect(stage(g, s)).toBe("b: [Lettering]");
    h.release();
    await quiet();
  });

  it("finds the filed ones behind an Inbox of thousands", async () => {
    const inbox = Object.fromEntries(
      Array.from({ length: 230 }, (_, i) => [`in${i}`, { look: 20 + (i % 3) }]),
    );
    const h = held();
    const g = await given({ ...inbox, ...FILED }, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    expect(stage(g, s)).toBe("in0: Posters");
  });

  it("finds a second collection behind hundreds of the first, before it offers that", async () => {
    const posters = Object.fromEntries(
      Array.from({ length: 230 }, (_, i) => [`p${i}`, { look: 20, days: 9, in: ["Posters"] }]),
    );
    const at = async (look: number) => {
      const vessels = { v1: { look, days: 9, in: ["Vessels"] }, v2: { look, in: ["Vessels"] } };
      const words: Save = { kind: "note", days: 60, in: ["Lettering"] };
      const g = await given({ one: { look: 30 }, ...posters, ...vessels, words }, COLLECTIONS);
      return stage(g, await sorting(g));
    };
    // The Posters are 10 greys away, so many that the core's 200 nearest hold nothing else.
    expect(await at(41)).toBe("one: [Posters, Vessels]");
    expect(await at(80)).toBe("one: Posters");
  });

  it("offers nothing while only two collections are in use", async () => {
    const { words, ...pictures } = FILED;
    const g = await given({ dark: { look: 14 }, ...pictures }, COLLECTIONS);
    const s = await sorting(g);
    expect(stage(g, s)).toBe("dark: [Posters]");
  });
});

describe("what comes next", () => {
  it("is the one most like the last, pictures before links before notes", async () => {
    const g = await given({
      note: { kind: "note" },
      l1: { kind: "url", url: "https://a.example/1" },
      l2: { kind: "url", url: "https://b.example/1" },
      l3: { kind: "url", url: "https://a.example/2" },
      p1: { look: 10 },
      p2: { look: 200 },
      p3: { look: 20 },
      p4: { look: 210 },
    });
    const s = await sorting(g);
    const seen: string[] = [];
    while (s.getSnapshot().current) {
      seen.push(g.name(s.getSnapshot().current?.id));
      s.next();
      await quiet();
    }
    expect(seen).toEqual(["p1", "p3", "p2", "p4", "l1", "l3", "l2", "note"]);
    expect(s.getSnapshot()).toMatchObject({ finished: true, left: 8 });
    expect(g.names(s.getSnapshot().passed)).toEqual(seen);
  });

  it("brings those passed over again when asked, and last the next time", async () => {
    const g = await given({ p1: { look: 10 }, p2: { look: 12 }, p3: { look: 14 } });
    const s = await sorting(g);
    s.next();
    await quiet();
    await trash(g, s);
    await quiet();
    await trash(g, s);
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ finished: true, left: 1, leftText: "1 left" });
    s.again();
    await quiet();
    expect(stage(g, s)).toBe("p1: []");
    s.dispose();

    const h = await given({ p1: { look: 10 }, p2: { look: 12 }, p3: { look: 14 } });
    const next = await sorting(h, [h.id("p1"), h.id("p2")]);
    const seen: string[] = [];
    while (next.getSnapshot().current) {
      seen.push(h.name(next.getSnapshot().current?.id));
      next.next();
      await quiet();
    }
    expect(seen).toEqual(["p3", "p1", "p2"]);
  });

  it("is there at once however fast the keys come", async () => {
    const h = held();
    const saves = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i}`, { look: i }]));
    const g = await given(saves, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    h.hold();
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      seen.add(g.name(s.getSnapshot().current?.id));
      void add(g, s, "Posters");
    }
    // Not one answer came meanwhile: eight saves still stood on the stage, each once.
    expect(seen.size).toBe(8);
    expect(s.getSnapshot()).toMatchObject({ current: null, finished: false, left: 0 });
    h.release();
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ finished: true, left: 0, passed: [] });
  });
});

describe("going back", () => {
  it("steps back to the save before, and forward to what is left", async () => {
    const g = await given({ p1: { look: 10 }, p2: { look: 12 }, p3: { look: 14 } }, COLLECTIONS);
    const s = await sorting(g);
    expect(s.getSnapshot().canGoBack).toBe(false);
    s.next();
    await quiet();
    await add(g, s, "Vessels");
    await quiet();
    s.back();
    await quiet();
    expect(s.getSnapshot().current).toMatchObject({
      id: g.id("p2"),
      place: "filed",
      offer: null,
      collections: [g.collection("Vessels")],
    });
    s.back();
    await quiet();
    expect(stage(g, s)).toBe("p1: []");
    expect(s.getSnapshot().passed).toEqual([]);
    s.next();
    await quiet();
    // The one that was filed is done: on is the way to what is left.
    expect(stage(g, s)).toBe("p3: [Vessels]");
    expect(g.names(s.getSnapshot().passed)).toEqual(["p1"]);
  });

  it("undoes: the save is on the stage at once and in the Inbox again", async () => {
    const g = await given({ p1: { look: 10 }, p2: { look: 12 } }, COLLECTIONS);
    const s = await sorting(g);
    const done = await add(g, s, "Vessels");
    await quiet();
    expect(s.getSnapshot().left).toBe(1);
    const undone = s.undo([g.id("p1")], () => undo(g.client, done?.undo as UndoTarget));
    // As it was, at once and all the while: never for a moment as the save that was filed.
    const now = () => ({ left: s.getSnapshot().left, place: s.getSnapshot().current?.place });
    expect([stage(g, s), now()]).toEqual(["p1: []", { left: 2, place: "inbox" }]);
    s.subscribe(() => expect(now()).toEqual({ left: 2, place: "inbox" }));
    await undone;
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ left: 2, current: { place: "inbox" } });
    expect(ahead(g, s)).toEqual(["p2"]);
  });

  it("puts a save the core would not file next, not under the person's finger", async () => {
    const h = held();
    const g = await given({ p1: { look: 10 }, p2: { look: 12 }, p3: { look: 14 } }, COLLECTIONS, {
      wrap: h.wrap,
    });
    const s = await sorting(g);
    h.fail("collections.addItems");
    await expect(add(g, s, "Vessels")).rejects.toThrow("addItems failed");
    h.fail(null);
    await quiet();
    expect([stage(g, s), ...ahead(g, s)]).toEqual(["p2: []", "p1", "p3"]);
    expect(s.getSnapshot().left).toBe(3);
  });
});

describe("adding and staying", () => {
  it("ticks the collection at once, takes it out again, and goes on without passing over", async () => {
    const g = await given({ p1: { look: 10 }, p2: { look: 12 }, ...FILED }, COLLECTIONS);
    const s = await sorting(g);
    const [posters, lettering] = [g.collection("Posters"), g.collection("Lettering")];
    const on = s.stay(posters, true, (ids) => addToCollection(g.client, posters, ids));
    expect(s.getSnapshot().current).toMatchObject({
      place: "filed",
      collections: [posters],
      offer: null,
      settled: true,
    });
    expect(s.getSnapshot().left).toBe(1);
    await on;
    await s.stay(lettering, true, (ids) => addToCollection(g.client, lettering, ids));
    await quiet();
    expect(s.getSnapshot().current?.collections).toEqual([posters, lettering]);
    await s.stay(lettering, false, (ids) =>
      g.client.call("collections.removeItems", { id: lettering, itemIds: [...ids] }),
    );
    await quiet();
    expect(s.getSnapshot().current?.collections).toEqual([posters]);
    s.next();
    await quiet();
    expect(stage(g, s)).toBe("p2: Posters");
    expect(s.getSnapshot()).toMatchObject({ passed: [], left: 1 });
  });
});

describe("a run of screenshots", () => {
  /** Newest first, as they lie in the Inbox: three of Harbor, one by itself, two of nobody knows what. */
  const shots: Record<string, Save> = {
    h3: { look: 14, shot: ["3.09.00 PM", "Harbor"] },
    alone: { look: 90 },
    h2: { look: 12, shot: ["3.08.00 PM", "Harbor"] },
    h1: { look: 10, shot: ["3.07.00 PM", "Harbor"] },
    n2: { look: 200, shot: ["9.01.00 AM"] },
    n1: { look: 202, shot: ["9.00.00 AM"] },
    ...FILED,
  };
  const run = (g: Given, s: Sorting) => g.names(s.getSnapshot().current?.ids ?? []);
  const at = (g: Given, s: Sorting) => ({
    run: run(g, s).join(" "),
    app: s.getSnapshot().current?.app,
    left: s.getSnapshot().left,
  });
  const inboxOf = async (g: Given) =>
    g.names(
      (await g.client.call("items.query", { filter: { scope: "unsorted" } })).rows.map((r) => r[0]),
    );

  it("comes as one save, its first picture on the stage, and says which app it shows", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g);
    expect(stage(g, s)).toBe("h1: Posters");
    expect(s.getSnapshot().current?.item?.id).toBe(g.id("h1"));
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 6 });
    s.next();
    await quiet();
    expect(at(g, s)).toEqual({ run: "alone", app: undefined, left: 6 });
    s.next();
    await quiet();
    expect(at(g, s)).toEqual({ run: "n1 n2", app: undefined, left: 6 });
    s.next();
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ finished: true, left: 6 });
    expect(g.names(s.getSnapshot().passed)).toEqual(["h1", "h2", "h3", "alone", "n1", "n2"]);
  });

  it("is filed whole, in one change, and one undo brings it back whole", async () => {
    const h = held();
    const g = await given(shots, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    const done = await add(g, s, "Posters");
    expect(h.calls.filter((c) => c === "collections.addItems")).toHaveLength(1);
    await quiet();
    expect((await inboxOf(g)).sort()).toEqual(["alone", "n1", "n2"]);
    expect(s.getSnapshot().left).toBe(3);
    const undone = s.undo(["h1", "h2", "h3"].map(g.id), () =>
      undo(g.client, done?.undo as UndoTarget),
    );
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 6 });
    await undone;
    await quiet();
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 6 });
    expect(await inboxOf(g)).toHaveLength(6);
  });

  it("comes back whole by an undo while its first picture is being read by itself", async () => {
    const h = held();
    let came = () => {};
    const late = new Promise<void>((done) => {
      came = done;
    });
    let alone = 0;
    const g = await given(shots, COLLECTIONS, {
      wrap: (client) => {
        const inner = h.wrap(client);
        return {
          subscribe: inner.subscribe,
          call: (async (command: string, ...args: unknown[]) => {
            const answer = await (inner.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
              command,
              ...args,
            );
            const ids = (args[0] as { ids?: ItemID[] } | undefined)?.ids;
            // The core has answered, and the answer is on its way for long.
            if (command === "items.get" && ids?.length === 1 && filed && !undoing) {
              alone++;
              await late;
            }
            return answer;
          }) as CoreClient["call"],
        };
      },
    });
    let [filed, undoing] = [false, false];
    const s = await sorting(g);
    // Its picture is read again as something about it changes, twice, while the core is slow.
    h.hold();
    for (const title of ["One", "Two"]) {
      await g.other.call("items.update", { id: g.id("h1"), title });
      await quiet();
    }
    filed = true;
    const adding = add(g, s, "Posters");
    h.release();
    const done = await adding;
    await quiet();
    expect(alone).toBeGreaterThan(0);
    undoing = true;
    const undone = s.undo(["h1", "h2", "h3"].map(g.id), () =>
      undo(g.client, done?.undo as UndoTarget),
    );
    came();
    await undone;
    await quiet();
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 6 });
    expect(s.getSnapshot().current?.item?.title).toBe("Two");
  });

  it("goes to the Trash whole, and back is the whole of it", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g);
    await trash(g, s);
    await quiet();
    expect((await inboxOf(g)).sort()).toEqual(["alone", "n1", "n2"]);
    s.back();
    await quiet();
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 3 });
    expect(s.getSnapshot().current?.place).toBe("trashed");
  });

  it("taken apart comes one by one in the order it was taken, before anything else", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g);
    s.takeApart();
    expect(at(g, s)).toEqual({ run: "h1", app: undefined, left: 6 });
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      s.next();
      await quiet();
      seen.push(run(g, s).join(" "));
    }
    expect(seen).toEqual(["h2", "h3", "alone", "n1 n2"]);
    // Again, they are still apart.
    s.next();
    await quiet();
    s.again();
    await quiet();
    expect(run(g, s)).toHaveLength(1);
  });

  it("taken apart keeps its order also where keys outrun the core", async () => {
    const h = held();
    const many = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [
        `s${9 - i}`,
        { look: 10 * i, shot: [`3.0${9 - i}.00 PM`, "Harbor"] } satisfies Save,
      ]),
    );
    const g = await given({ other: { look: 1 }, ...many, ...FILED }, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    while (run(g, s).length < 2) {
      s.next();
      await quiet();
    }
    h.hold();
    s.takeApart();
    const seen = [run(g, s).join(" ")];
    for (let i = 0; i < 8; i++) {
      s.next();
      seen.push(run(g, s).join(" "));
    }
    h.release();
    await quiet();
    expect(seen).toEqual(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"]);
  });

  it("that was taken apart in the Inbox comes one by one", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = new Sorting(g.library);
    s.start({ apart: [g.id("h2")] });
    await quiet();
    expect(run(g, s)).toEqual(["h3"]);
  });

  it("is put next, whole, where the core would not file it", async () => {
    const h = held();
    const g = await given(shots, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    h.fail("collections.addItems");
    await expect(add(g, s, "Vessels")).rejects.toThrow("addItems failed");
    h.fail(null);
    await quiet();
    expect(run(g, s)).toEqual(["alone"]);
    expect(s.getSnapshot().left).toBe(6);
    s.next();
    await quiet();
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 6 });
  });

  it("loses what someone else files meanwhile, and stays where that is all of it", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g);
    const file = (...names: string[]) =>
      g.other.call("collections.addItems", {
        id: g.collection("Vessels"),
        itemIds: names.map(g.id),
      });
    await file("h1");
    await quiet();
    expect(at(g, s)).toEqual({ run: "h2 h3", app: "Harbor", left: 5 });
    expect(s.getSnapshot().current).toMatchObject({ id: g.id("h2"), place: "inbox" });
    await file("h2", "h3");
    await quiet();
    expect(at(g, s)).toEqual({ run: "h2 h3", app: "Harbor", left: 3 });
    expect(s.getSnapshot().current).toMatchObject({ id: g.id("h2"), place: "filed" });
  });

  it("stays whole while it is added to a second collection", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g);
    for (const name of ["Posters", "Lettering"]) {
      const to = g.collection(name);
      await s.stay(to, true, (ids) => addToCollection(g.client, to, ids));
      await quiet();
    }
    expect(at(g, s)).toEqual({ run: "h1 h2 h3", app: "Harbor", left: 3 });
    expect((await g.item("h3")).collectionIds).toHaveLength(2);
  });

  it("passed over last time comes last, together", async () => {
    const g = await given(shots, COLLECTIONS);
    const s = await sorting(g, ["h1", "h2", "h3"].map(g.id));
    expect(run(g, s)).toEqual(["alone"]);
    s.next();
    await quiet();
    expect(run(g, s)).toEqual(["n1", "n2"]);
    s.next();
    await quiet();
    expect(run(g, s)).toEqual(["h1", "h2", "h3"]);
  });

  it("is single pictures where the core cannot say which runs there are", async () => {
    const h = held();
    h.fail("items.runs");
    const g = await given(shots, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    expect(run(g, s)).toHaveLength(1);
  });
});

describe("what others change meanwhile", () => {
  const saves = { p1: { look: 14 }, p2: { look: 16 }, p3: { look: 18 }, ...FILED };

  it("keeps the save on the stage, says where it went, and offers nothing for it", async () => {
    const g = await given(saves, COLLECTIONS);
    const s = await sorting(g);
    expect(stage(g, s)).toBe("p1: Posters");
    await g.other.call("collections.addItems", {
      id: g.collection("Vessels"),
      itemIds: [g.id("p1")],
    });
    await quiet();
    expect(s.getSnapshot().current).toMatchObject({ id: g.id("p1"), place: "filed", offer: null });
    expect(s.getSnapshot().left).toBe(2);
    s.next();
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ passed: [], left: 2 });
  });

  it("says trashed, hidden and deleted too", async () => {
    const g = await given(saves, COLLECTIONS);
    const s = await sorting(g);
    const place = async (command: "items.trash" | "items.hide" | "items.deleteForever") => {
      await g.client.call(command, { ids: [g.id("p1")] });
      await quiet();
      return s.getSnapshot().current?.place;
    };
    expect(await place("items.hide")).toBe("hidden");
    expect(await place("items.trash")).toBe("trashed");
    expect(await place("items.deleteForever")).toBe("deleted");
    expect(s.getSnapshot().current).toMatchObject({ id: g.id("p1"), item: null, offer: null });
  });

  it("drops one that left the Inbox before its turn", async () => {
    const g = await given(saves, COLLECTIONS);
    const s = await sorting(g);
    expect(ahead(g, s)).toEqual(["p2", "p3"]);
    await g.other.call("items.trash", { ids: [g.id("p2")] });
    await quiet();
    expect(ahead(g, s)).toEqual(["p3"]);
  });

  it("does not change what is offered under the person's finger, but does for the next", async () => {
    const g = await given(saves, COLLECTIONS);
    const s = await sorting(g);
    // All but the lightest, which keeps Posters in use.
    const itemIds = Array.from({ length: 5 }, (_, i) => g.id(`dark${i}`));
    await g.other.call("collections.removeItems", { id: g.collection("Posters"), itemIds });
    await g.other.call("collections.addItems", { id: g.collection("Lettering"), itemIds });
    await quiet();
    expect(stage(g, s)).toBe("p1: Posters");
    s.next();
    expect(stage(g, s)).toBe("p2: Lettering");
  });

  it("follows a collection's new name, and withdraws one that is removed", async () => {
    const g = await given(saves, COLLECTIONS);
    const s = await sorting(g);
    const id = g.collection("Posters");
    await g.other.call("collections.update", { id, name: "Placards" });
    await quiet();
    expect(stage(g, s)).toBe("p1: Placards");
    await g.client.call("collections.delete", { id });
    await quiet();
    expect(stage(g, s)).toBe("p1: []");
    // Its six pictures are back in the Inbox.
    expect(s.getSnapshot().left).toBe(9);
  });

  it("sorts one again that came back to the Inbox by another hand", async () => {
    const g = await given({ p1: { look: 14 }, p2: { look: 16 } }, COLLECTIONS);
    const s = await sorting(g);
    await add(g, s, "Vessels");
    await quiet();
    await g.other.call("collections.removeItems", {
      id: g.collection("Vessels"),
      itemIds: [g.id("p1")],
    });
    await quiet();
    expect(ahead(g, s)).toEqual(["p1"]);
  });

  it("shows a save that arrives after the end", async () => {
    const g = await given({ p1: { look: 14 } }, COLLECTIONS);
    const s = await sorting(g);
    await trash(g, s);
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ finished: true, left: 0 });
    await g.other.call("items.add", { inputs: [{ kind: "note", text: "Late" }] });
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ finished: false, left: 1 });
    expect(s.getSnapshot().current?.item?.kind).toBe("note");
  });

  it("offers for a picture once it is read, not before", async () => {
    const g = await given(FILED, COLLECTIONS, { analysis: "manual" });
    // A 1 by 1 black PNG.
    const base64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgYGAAAAAEAAHI6uv5AAAAAElFTkSuQmCC";
    await g.client.call("items.add", { inputs: [{ kind: "data", mime: "image/png", base64 }] });
    const s = await sorting(g);
    expect(s.getSnapshot().current).toMatchObject({ settled: false, offer: null, likely: [] });
    g.lib.finishAnalysis();
    await quiet();
    expect(s.getSnapshot().current?.settled).toBe(true);
  });
});

describe("when the core does not answer", () => {
  it("asks again by itself at the start, and keeps the stage later", async () => {
    const h = held();
    const g = await given({ p1: { look: 14 }, p2: { look: 16 } }, COLLECTIONS, { wrap: h.wrap });
    let retry: (() => void) | null = null;
    const clock = {
      now: () => 0,
      after: (_: number, fn: () => void) => {
        retry = fn;
        return () => {};
      },
    };
    const s = new Sorting(g.library, clock);
    h.fail("items.query");
    s.start();
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ current: null, finished: false });
    h.fail(null);
    (retry as (() => void) | null)?.();
    await quiet();
    expect(stage(g, s)).toBe("p1: []");
    h.fail("items.similar");
    s.next();
    await quiet();
    expect(s.getSnapshot()).toMatchObject({ current: { id: g.id("p2") } });
  });

  it("asks a bounded number of things for each save, and tells nobody when nothing changed", async () => {
    const h = held();
    const inbox = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { look: i }]));
    const g = await given({ ...inbox, ...FILED }, COLLECTIONS, { wrap: h.wrap });
    const s = await sorting(g);
    let told = 0;
    s.subscribe(() => told++);
    h.calls.length = 0;
    const seen: ItemID[] = [];
    for (let i = 0; i < 10; i++) {
      seen.push(s.getSnapshot().current?.id as ItemID);
      await add(g, s, "Posters");
      await quiet();
    }
    const asked = (command: string) => h.calls.filter((c) => c === command).length;
    expect(new Set(seen).size).toBe(10);
    // Two a save: the nearest of all for the offer, the nearest in the Inbox for the order.
    expect(asked("items.similar")).toBeLessThanOrEqual(22);
    expect(told).toBeLessThanOrEqual(50);
  });
});
