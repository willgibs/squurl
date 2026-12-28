import type { CollectionID, ItemID, Move } from "@squurl/api/types";
import { CoreError, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MOCK_GIVEN, type MockFile, MockLibrary } from "@squurl/core-mock";
import { createToastManager } from "@squurl/ui";
import { expect, test, vi } from "vitest";
import { UndoSession } from "../shell/undoSession.ts";
import { MovesStore } from "./store.ts";

const many = (folder: string, n: number): MockFile[] =>
  Array.from({ length: n }, (_, i) => ({ path: `${folder}/${i}.jpg` }));

/** A window's store on a mock core that is told what lies on the disk; a move waits for `step`. */
function window(files: readonly MockFile[]) {
  const library = new MockLibrary({ items: 0 });
  library.give(files);
  library.moves.held = true;
  const client = createCoreClient(inProcessTransport(library.connect()));
  const undo = new UndoSession(createToastManager(), () => {});
  const failed: string[] = [];
  const added: string[] = [];
  /** What waits for its time, when a test wants to say when that is. */
  const waits: (() => void)[] = [];
  const clock = { held: false };
  const store: MovesStore = new MovesStore(client, {
    onEnded: (move) =>
      void undo.record(client, { kind: "batch", id: move.batchId }, { apart: store.undoing(move) }),
    nameOf: async ({ id }) => `named ${id}`,
    onFailed: (title) => failed.push(title),
    onAdded: (id) => added.push(id),
    after: (_ms, run) => {
      if (clock.held) waits.push(run);
      else run();
      return () => {};
    },
  });
  const stop = store.follow();
  const give = (name: string) => store.look({ paths: [`${MOCK_GIVEN}/${name}`] });
  const asked = async () => {
    await expect.poll(() => store.get().panel).not.toBeNull();
    return store.get().panel as { move: Move };
  };
  const line = (is: string) => expect.poll(() => store.get().line?.is).toBe(is);
  return { library, client, store, undo, failed, added, waits, clock, stop, give, asked, line };
}

test("folders are counted, asked about, brought in and taken back from the log", async () => {
  const w = window(many("Years", 150));
  await w.give("Years");
  expect((await w.asked()).move.progress.total).toBe(150);
  w.store.bringIn();
  await w.line("moving");
  expect(w.store.get().panel).toBeNull();
  w.library.moves.step();
  w.library.moves.step();
  await w.line("ended");
  expect(w.library.tables.item.size).toBe(150);
  // Command-Z, as from the keyboard.
  w.undo.undoLatest(w.client, null);
  await w.line("taken_back");
  expect((await w.client.call("items.query", {})).total).toBe(0);
  // A second press has nothing left to send.
  expect(w.undo.latest(w.client, null)).toBeUndefined();
  // A small one can be done again, and the line has nothing more to say of it.
  w.undo.redoLatest(w.client, null);
  await expect.poll(() => w.store.get().line).toBeNull();
  expect((await w.client.call("items.query", {})).total).toBe(150);
  w.stop();
});

test.each([
  ["a folder", ["Years"]],
  ["several folders", ["Years", "Lamps"]],
  ["an Eagle library", ["Work.library"]],
])("%s counted before the answer is here is asked about all the same", async (_, names) => {
  const w = window([
    ...many("Years", 1),
    ...many("Lamps", 1),
    ...many("Work.library/images/K1.info", 1),
  ]);
  const counted = new Promise<void>((resolve) => {
    w.client.subscribe((e) => {
      if (e.event === "move.changed" && e.move?.state === "ready") resolve();
    });
  });
  const { call } = w.client;
  vi.spyOn(w.client, "call").mockImplementation(async (command, ...params) => {
    const answer = await call(command, ...params);
    if (command === "moves.look") await counted;
    return answer;
  });
  await w.store.look({ paths: names.map((name) => `${MOCK_GIVEN}/${name}`) });
  expect((await w.asked()).move.names).toHaveLength(names.length);
  // Put away, it is not asked about again.
  w.store.dismiss();
  expect(w.store.get().panel).toBeNull();
  w.stop();
});

test("a large one is not offered again", async () => {
  const w = window(many("Years", 320));
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  for (let i = 0; i < 4; i++) w.library.moves.step();
  await w.line("ended");
  const move = w.store.get().line?.move as Move;
  w.undo.takeBack(w.client, { kind: "batch", id: move.batchId }, w.store.undoing(move));
  await w.line("taken_back");
  await expect.poll(() => w.undo.latestUndone(w.client, null)).toBeUndefined();
  w.stop();
});

test("the line says at once that it goes, whatever the core still has to look through", () => {
  const w = window([]);
  const move = { id: "mov_1", progress: { added: 9, there: 0 } } as unknown as Move;
  w.store.undoing(move).onSent();
  expect(w.store.get().line?.is).toBe("taking_back");
  w.stop();
});

test("a refused undo names what was changed since, and leaves the move as it is", async () => {
  const w = window(many("Years", 3));
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  w.library.moves.step();
  await w.line("ended");
  const [id] = w.library.tables.item.keys() as IterableIterator<ItemID>;
  await w.client.call("items.update", { id: id as ItemID, title: "Teal chair" });
  w.undo.undoLatest(w.client, null);
  await w.line("stays");
  const { line } = w.store.get();
  expect(line?.is === "stays" && line.because).toEqual({ kind: "item", id, name: `named ${id}` });
  expect(w.library.tables.item.size).toBe(3);
  w.stop();
});

test("a second folder follows the first, and a third is refused while it waits", async () => {
  const w = window([...many("One", 3), ...many("Two", 2), ...many("Three", 1)]);
  await w.give("One");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  await w.give("Two");
  await w.asked();
  expect(w.store.get().running?.names).toEqual(["One"]);
  w.store.bringIn();
  await w.give("Three");
  expect(w.failed).toEqual(["Another folder comes in next. Try again once it has begun"]);
  w.library.moves.step();
  await expect.poll(() => w.store.get().line?.move.names).toEqual(["Two"]);
  await w.line("moving");
  w.library.moves.step();
  await w.line("ended");
  expect(w.library.tables.item.size).toBe(5);
  w.stop();
});

const progress = { total: 900, done: 900, added: 900, there: 0, failed: 0 };
const large = (over: Partial<Move>) =>
  ({ id: "mov_1", batchId: "bat_1", names: ["Years"], given: 1, progress, ...over }) as Move;

test("an undo that could not go on is no move that failed, and is not recorded a second time", async () => {
  const w = window([]);
  const record = vi.spyOn(w.undo, "record");
  w.library.moves.set(large({ state: "taking_back", back: { total: 900, done: 300, stayed: 0 } }));
  await w.line("taking_back");
  const back = { total: 900, done: 400, stayed: 0 };
  w.library.moves.set(large({ state: "ended", end: "failed", back }));
  await w.line("partly_back");
  expect(record).not.toHaveBeenCalled();
  // The answer to the undo comes after the move said so: it has nothing to add.
  w.store.undoing(large({})).onRefused(new CoreError({ code: "INTERNAL", message: "disk full" }));
  expect(w.store.get().line?.is).toBe("partly_back");
  expect(w.failed).toEqual([]);
  w.stop();
});

test("a folder answered with Bring In while another is looked through for its undo waits for it", async () => {
  const w = window(many("Two", 2));
  const undone = large({ state: "ended", end: "done" });
  // Sent, and the core has said nothing of it yet: it is still looking.
  w.store.undoing(undone).onSent();
  await w.give("Two");
  await w.asked();
  expect(w.store.get().running?.names).toEqual(["Years"]);
  w.store.bringIn();
  expect(w.store.get().line?.is).toBe("taking_back");
  expect(w.library.tables.item.size).toBe(0);
  // It is refused, and the one that waited begins.
  const changed = { code: "CONFLICT", message: "", details: { reason: "changed_since" } } as const;
  w.store.undoing(undone).onRefused(new CoreError(changed));
  await w.line("moving");
  expect(w.store.get().line?.move.names).toEqual(["Two"]);
  expect(w.failed).toEqual(["“Years” stays: something in it was changed since"]);
  w.stop();
});

test("a start the core refuses, as it is at another client's move, is asked for again", async () => {
  const w = window(many("Two", 2));
  await w.give("Two");
  await w.asked();
  const call = w.client.call.bind(w.client);
  let refusals = 2;
  vi.spyOn(w.client, "call").mockImplementation(((command: "moves.start", params: never) =>
    command === "moves.start" && refusals-- > 0
      ? Promise.reject(
          new CoreError({ code: "CONFLICT", message: "", details: { reason: "move_running" } }),
        )
      : call(command, params)) as typeof w.client.call);
  w.store.bringIn();
  await w.line("moving");
  expect(refusals).toBeLessThan(0);
  expect(w.failed).toEqual([]);
  w.stop();
});

test("the command line's folders are not asked about here, but the line tells of them", async () => {
  const w = window(many("Years", 3));
  const other = createCoreClient(
    inProcessTransport(w.library.connect({ kind: "cli", name: "squurl" })),
  );
  const { move } = await other.call("moves.look", { paths: [`${MOCK_GIVEN}/Years`] });
  await expect.poll(async () => (await other.call("moves.list", {})).moves[0]?.state).toBe("ready");
  expect(w.store.get().panel).toBeNull();
  await other.call("moves.start", { id: move.id });
  await w.line("moving");
  w.stop();
});

test("one that was cut short asks, and one that is taken back does not", async () => {
  for (const state of ["cut_short", "taking_back"] as const) {
    const w = window([]);
    const progress = { total: 9, done: 4, added: 4, there: 0, failed: 0 };
    w.library.moves.set({ id: "mov_1", state, names: ["Years"], given: 1, progress } as Move);
    await w.line(state);
    w.stop();
  }
});

test("the colors are said once, when nine in ten are there, after the end was read", async () => {
  const w = window(many("Years", 40));
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  w.store.setPending(40);
  w.library.moves.step();
  await w.line("ended");
  expect(w.store.get().colors).toBe("reading");
  w.store.passed();
  expect(w.store.get().line).toBeNull();
  w.store.setPending(5);
  expect(w.store.get().line).toBeNull();
  w.store.setPending(4);
  expect(w.store.get().line?.is).toBe("colors");
  w.store.passed();
  w.store.setPending(0);
  expect(w.store.get().line).toBeNull();
  w.stop();
});

test("the home folder is refused with words of its own", async () => {
  const w = window(many("Years", 1));
  const look = vi.spyOn(w.client, "call");
  await w.store.look({ paths: [w.library.home] });
  expect(look).toHaveBeenCalled();
  expect(w.store.get().panel).toMatchObject({ refused: { another: true } });
  w.stop();
});

test("stars are kept as tags when that was asked, also for the one that waits its turn", async () => {
  const eagle = (name: string): MockFile[] => [
    { path: `${name}.library/metadata.json`, text: '{ "folders": [] }' },
    {
      path: `${name}.library/images/K1.info/metadata.json`,
      text: JSON.stringify({ id: "K1", name, ext: "jpg", star: name === "Work" ? 5 : 3 }),
    },
    { path: `${name}.library/images/K1.info/${name}.jpg` },
  ];
  const w = window([...many("Years", 150), ...eagle("Work"), ...eagle("Home")]);
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  await w.give("Work.library");
  expect((await w.asked()).move.noPlace?.stars).toBe(1);
  w.store.bringIn({ starsAsTags: true });
  w.library.moves.step();
  w.library.moves.step();
  // It begins by itself after the first.
  await expect.poll(() => w.store.get().line?.move.names).toEqual(["Work"]);
  w.library.moves.step();
  const tags = async () => (await w.client.call("tags.list", {})).tags.map((t) => t.name);
  await expect.poll(tags).toEqual(["5 stars"]);
  // The answer was for that one alone.
  await w.line("ended");
  await w.give("Home.library");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  w.library.moves.step();
  await w.line("ended");
  expect(await tags()).toEqual(["5 stars"]);
  w.stop();
});

test("a small one is taken back to its end also when the line had gone", async () => {
  const w = window([...many("Years", 120), ...many("Type", 3)]);
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  w.library.moves.step();
  w.library.moves.step();
  await w.line("ended");
  // Its time is over: the core lists it no more, and will tell nothing of its undo.
  w.store.stop((w.store.get().line as { move: Move }).move.id);
  await expect.poll(async () => (await w.client.call("moves.list", {})).moves).toEqual([]);
  w.undo.undoLatest(w.client, null);
  await w.line("taken_back");
  expect(w.library.tables.item.size).toBe(0);
  // The next one does not wait behind it.
  expect(w.store.get().running).toBeNull();
  await w.give("Type");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  w.stop();
});

/** "Ring.squurl" of `count` pictures. */
const ring = (count: number, record: Record<string, unknown> = {}): MockFile => {
  const names = Array.from({ length: count }, (_, i) => `${i}.gif`);
  return {
    path: "Ring.squurl",
    collection: {
      record: {
        name: "Ring",
        items: names.map((file) => ({ kind: "file", file })),
        ...record,
      },
      entries: Object.fromEntries(names.map((name, i) => [name, { color: `#0000${10 + i}` }])),
    },
  };
};
const opened = async (w: ReturnType<typeof window>) => {
  await w.give("Ring.squurl");
  await expect.poll(() => w.store.get().opened?.move.state).toBe("ready");
};

test("a collection file is looked around in, and added when that is asked", async () => {
  const w = window([ring(40)]);
  await opened(w);
  expect(w.store.get().panel).toBeNull();
  expect(w.library.tables.item.size).toBe(0);
  w.clock.held = true;
  await w.store.add();
  expect(w.store.get().opened).toMatchObject({ adding: true, asks: null });
  await w.line("moving");
  w.library.moves.step();
  // All of it is in: its collection takes the page's place.
  await expect.poll(() => w.store.get().opened).toBeNull();
  const [collection] = [...w.library.tables.collection.values()];
  expect(w.added).toEqual([collection?.id]);
  expect(w.library.tables.item.size).toBe(40);
  await w.line("ended");
  w.undo.undoLatest(w.client, null);
  await w.line("taken_back");
  expect(w.library.tables.item.size).toBe(0);
  w.stop();
});

test("a large one is left for its collection once that takes long, and goes on there", async () => {
  const w = window([ring(250)]);
  await opened(w);
  w.clock.held = true;
  await w.store.add();
  await w.line("moving");
  // Too long, and nothing is in yet: there is no collection to go to.
  for (const run of w.waits.splice(0)) run();
  expect(w.store.get().opened).not.toBeNull();
  w.library.moves.step();
  await expect.poll(() => w.store.get().opened).toBeNull();
  expect(w.added).toHaveLength(1);
  expect(w.library.tables.item.size).toBeLessThan(250);
  expect(w.store.get().line?.is).toBe("moving");
  w.stop();
});

test("with a collection of its name it asks where it goes, and joins it or is a new one", async () => {
  for (const [to, names] of [
    ["join", ["Ring"]],
    ["new", ["Ring", "Ring 2"]],
  ] as const) {
    const w = window([ring(3)]);
    const { collection } = await w.client.call("collections.create", { name: "Ring" });
    await opened(w);
    await w.store.add();
    expect(w.store.get().opened?.asks?.map((c) => c.id)).toEqual([collection.id]);
    w.store.dontAsk();
    expect(w.store.get().opened).toMatchObject({ asks: null, adding: false });
    await w.store.add(to === "join" ? { into: collection.id } : { asNew: true });
    await w.line("moving");
    w.library.moves.step();
    await expect.poll(() => w.added.length).toBe(1);
    expect(w.added[0] === collection.id).toBe(to === "join");
    const all = [...w.library.tables.collection.values()].map((c) => c.name).sort();
    expect(all).toEqual(names);
    w.stop();
  }
});

test("each file keeps the collection it was dropped on, and goes there without a question", async () => {
  const second = { ...ring(3, { name: "Clasp" }), path: "Clasp.squurl" };
  const w = window([ring(3), second]);
  const make = async (name: string) =>
    (await w.client.call("collections.create", { name })).collection.id;
  const [mine, others] = [await make("Mine"), await make("Others")];
  await make("Ring");
  const drop = async (name: string, joins?: CollectionID) => {
    await w.store.look({ paths: [`${MOCK_GIVEN}/${name}.squurl`], joins });
    await expect.poll(() => w.store.get().opened?.move.names[0]).toBe(name);
    return w.store.get().opened;
  };
  expect(await drop("Ring", mine)).toMatchObject({ joins: mine, asks: null });
  expect(await drop("Clasp", others)).toMatchObject({ joins: others });
  // Opened from Finder it has none, whatever the one before it had.
  expect(await drop("Clasp")).toMatchObject({ joins: null });
  expect(await drop("Ring", mine)).toMatchObject({ joins: mine });
  await w.store.add({ into: mine });
  expect(w.store.get().opened?.asks).toBeNull();
  await w.line("moving");
  w.library.moves.step();
  await expect.poll(() => w.added).toEqual([mine]);
  expect(w.failed).toEqual([]);
  w.stop();
});

test("a collection of its name that was made since is asked about too", async () => {
  const w = window([ring(3)]);
  await opened(w);
  await w.client.call("collections.create", { name: "Ring" });
  await w.store.add();
  await expect.poll(() => w.store.get().opened?.asks?.length).toBe(1);
  expect(w.failed).toEqual([]);
  w.stop();
});

test("let go, nothing of it is left, and one that comes in goes on without its page", async () => {
  const w = window([ring(250)]);
  await opened(w);
  w.store.leaveFile();
  expect(w.store.get().opened).toBeNull();
  await expect.poll(async () => (await w.client.call("moves.list", {})).moves).toEqual([]);
  await opened(w);
  w.clock.held = true;
  await w.store.add();
  await w.line("moving");
  w.store.leaveFile();
  expect(w.store.get()).toMatchObject({ opened: null, line: { is: "moving" } });
  for (let i = 0; i < 9; i++) w.library.moves.step();
  await w.line("ended");
  expect(w.added).toEqual([]);
  expect(w.library.tables.item.size).toBe(250);
  w.stop();
});

test("a second file takes the first one's place, which is let go unless it comes in", async () => {
  const second = { ...ring(3, { name: "Clasp" }), path: "Clasp.squurl" };
  const w = window([ring(250), second]);
  const there = async () =>
    (await w.client.call("moves.list", {})).moves.map((m) => m.names[0]).sort();
  await opened(w);
  await w.give("Clasp.squurl");
  await expect.poll(() => w.store.get().opened?.move.names[0]).toBe("Clasp");
  await expect.poll(there).toEqual(["Clasp"]);
  await opened(w);
  w.clock.held = true;
  await w.store.add();
  await w.line("moving");
  await w.give("Clasp.squurl");
  await expect.poll(() => w.store.get().opened?.move.names[0]).toBe("Clasp");
  expect(w.store.get().opened).toMatchObject({ adding: false, asks: null });
  expect(await there()).toEqual(["Clasp", "Ring"]);
  for (let i = 0; i < 9; i++) w.library.moves.step();
  await w.line("ended");
  expect(w.library.tables.item.size).toBe(250);
  expect(w.store.get().opened?.move.names[0]).toBe("Clasp");
  w.stop();
});

test("while a folder comes in it can be looked at and not added", async () => {
  const w = window([...many("Years", 300), ring(3)]);
  await w.give("Years");
  await w.asked();
  w.store.bringIn();
  await w.line("moving");
  await opened(w);
  await w.store.add();
  expect(w.failed).toEqual(["“Years” is still coming in. Add this one after it"]);
  expect(w.store.get().opened?.adding).toBe(false);
  w.stop();
});

test("what cannot be opened says why, and what is empty is not shown", async () => {
  const w = window([
    ring(0),
    { path: "Late.squurl", collection: { reads: 99, record: {}, entries: {} } },
  ]);
  await w.give("Late.squurl");
  expect(w.store.get().panel).toMatchObject({
    refused: { title: "“Late” was made by a newer Squurl" },
  });
  w.store.dismiss();
  await w.give("Ring.squurl");
  await expect
    .poll(() => w.store.get().panel)
    .toMatchObject({ refused: { title: "Nothing to see in “Ring”" } });
  expect(w.store.get().opened).toBeNull();
  w.stop();
});
