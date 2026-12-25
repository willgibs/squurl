import type { ApiError, Item, ItemID, ItemsFetchPictureResult } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { describe, expect, test, vi } from "vitest";
import { onLeaving, watchChanges } from "../leaving.ts";
import { VisitsBoard, wantsPicture } from "./board.ts";
import { LinkRuns, named, type Run } from "./runs.ts";
import type { Tally } from "./words.ts";

const link = (id: string, url = `https://${id}.example/`, over: Partial<Item> = {}): Item =>
  ({ id: id as ItemID, kind: "url", url, width: 0, height: 0, ...over }) as Item;

const added: ItemsFetchPictureResult = { picture: "added", titled: false, activityId: null };

/** A core whose visits wait until a test answers them, and what was asked of it. */
function core() {
  const waiting = new Map<string, (r: ItemsFetchPictureResult | CoreError) => void>();
  const asked: string[] = [];
  const batches = new Set<string>();
  const stopped: string[] = [];
  const client = {
    call: vi.fn((command: string, params: { id: string; batchId: string }, o?: object) => {
      if (command === "items.stopPictures") {
        stopped.push(params.batchId);
        for (const id of [...waiting.keys()])
          answer(id, { picture: "stopped", titled: false, activityId: null });
        return Promise.resolve({ stopped: 0 });
      }
      asked.push(params.id);
      batches.add((o as { batchId: string }).batchId);
      return new Promise((done, fail) =>
        waiting.set(params.id, (r) => (r instanceof CoreError ? fail(r) : done(r))),
      );
    }),
  };
  const answer = (id: string, r: ItemsFetchPictureResult | CoreError = added) => {
    waiting.get(id)?.(r);
    waiting.delete(id);
  };
  return { client: client as unknown as CoreClient, asked, batches, stopped, waiting, answer };
}

function setup() {
  const c = core();
  const board = new VisitsBoard();
  const ended: [Run, Tally][] = [];
  const runs = new LinkRuns(c.client, board, { onEnded: (run, tally) => ended.push([run, tally]) });
  const settle = async (id: string, r?: ItemsFetchPictureResult | CoreError) => {
    c.answer(id, r);
    await new Promise((done) => setTimeout(done));
  };
  return { ...c, board, runs, ended, settle };
}

describe("the visits of one press", () => {
  test("a few at once and one to a site, whatever their order, so that other calls have a way", async () => {
    const t = setup();
    const links = [
      ...Array.from({ length: 30 }, (_, i) => link(`a${i}`, `https://a.example/${i}`)),
      ...["b", "c", "d", "e"].map((s) => link(s)),
    ];
    t.runs.press({ links, on: "cards" });
    expect(t.asked).toEqual(["a0", "b", "c", "d"]);
    await t.settle("b");
    expect(t.asked.at(-1)).toBe("e");
    for (const s of ["c", "d", "e"]) await t.settle(s);
    // What is left is of one site: one after another.
    expect(t.waiting.size).toBe(1);
    for (let i = 0; i < 30; i++) await t.settle(`a${i}`);
    expect(t.asked).toHaveLength(34);
    expect(t.batches.size).toBe(1);
    expect(t.ended.map(([, tally]) => [tally.pictures, tally.done])).toEqual([[34, 34]]);
    expect(t.board.get().waiting.size).toBe(0);
  });

  test("the cards say which wait, and a link that waits is not asked for twice", async () => {
    const t = setup();
    t.runs.press({ links: [link("a"), link("b")], on: "cards" });
    expect([...t.board.get().waiting]).toEqual(["a", "b"]);
    t.runs.press({ links: [link("b"), link("c")], on: "cards" });
    expect(t.asked).toEqual(["a", "b", "c"]);
    // The second press joined the first: one line, one Stop, one Undo.
    expect(t.runs.get()?.tally.total).toBe(3);
    expect(t.batches.size).toBe(1);
    for (const id of ["a", "b", "c"]) await t.settle(id);
    expect(t.ended).toHaveLength(1);
    // And one after the end is another.
    t.runs.press({ links: [link("d")], on: "cards" });
    expect(t.runs.get()?.tally).toMatchObject({ total: 1, going: true });
    expect(t.batches.size).toBe(2);
  });

  test("Stop ends what runs, begins nothing more, and keeps what came", async () => {
    const t = setup();
    t.runs.press({ links: Array.from({ length: 9 }, (_, i) => link(`s${i}`)), on: "cards" });
    await t.settle("s0");
    const run = t.runs.get()?.run as Run;
    t.runs.stop(run);
    await t.settle("none");
    expect(t.stopped).toEqual([run.batch]);
    expect(t.asked).toHaveLength(5);
    expect(
      t.ended.map(([, { pictures, stopped, going }]) => ({ pictures, stopped, going })),
    ).toEqual([{ pictures: 1, stopped: true, going: false }]);
    expect(t.board.get().waiting.size).toBe(0);
    // They can be asked for again.
    t.runs.press({ links: [link("s8")], on: "cards" });
    expect(t.asked.at(-1)).toBe("s8");
  });

  test("a link that is open has its own visit, its own Stop and no line", async () => {
    const t = setup();
    t.runs.press({ links: [link("many"), link("more")], on: "cards" });
    t.runs.press({ links: [link("open")], on: "page" });
    expect(t.runs.get()?.tally.total).toBe(2);
    expect([...t.board.get().alone]).toEqual(["open"]);
    t.runs.stopOne("many" as ItemID);
    expect(t.stopped).toEqual([]);
    await t.settle("open", {
      picture: "failed",
      titled: false,
      activityId: null,
      error: { code: "FETCH_FAILED", message: "", details: { reason: "timed_out" } } as ApiError,
    });
    expect(t.board.get().why.get("open" as ItemID)).toBe("open.example took too long to answer.");
    // Asked for again, nothing old is said meanwhile.
    t.runs.press({ links: [link("open")], on: "page" });
    expect(t.board.get().why.size).toBe(0);
    t.runs.stopOne("open" as ItemID);
    expect(t.stopped).toHaveLength(1);
  });

  test("the two lists name each page, and one deleted meanwhile is in neither", async () => {
    const t = setup();
    const url = "https://b.example/x";
    const links = [link("a", undefined, { title: "Ondel" }), link("b", url), link("c"), link("d")];
    t.runs.press({ links, on: "cards" });
    await t.settle("a", { picture: "none", titled: false, activityId: null });
    await t.settle("b", new CoreError({ code: "NOT_FOUND", message: "" }));
    await t.settle("c", new CoreError({ code: "INTERNAL", message: "" }));
    await t.settle("d", {
      picture: "unusable",
      titled: false,
      activityId: null,
      error: { code: "FETCH_FAILED", message: "", details: { reason: "too_large" } } as ApiError,
    });
    const run = t.ended[0]?.[0] as Run;
    expect(named(run, "there")).toEqual([{ id: "a", name: "Ondel", beside: "a.example" }]);
    expect(named(run, "failed").map(({ id, beside }) => [id, beside])).toEqual([
      ["c", "Not saved"],
      ["d", "Picture not usable"],
    ]);
    expect(t.ended[0]?.[1]).toMatchObject({ none: 1, failed: 2, pictures: 0, done: 4 });
  });

  test("the line goes once it is read or undone, never while the visits run", async () => {
    const t = setup();
    t.runs.press({ links: [link("a")], on: "cards" });
    t.runs.dismiss();
    expect(t.runs.get()).not.toBeNull();
    await t.settle("a");
    t.runs.undone(t.ended[0]?.[0] as Run);
    expect(t.runs.get()).toBeNull();
  });
});

test("a picture can be asked for a link on the web that has none", () => {
  expect(wantsPicture(link("a"))).toBe(true);
  expect(wantsPicture(link("a", "http://a.example/"))).toBe(true);
  for (const not of [
    undefined,
    link("a", undefined, { width: 1200, height: 630 }),
    link("a", undefined, { trashedAt: "2026-01-01T00:00:00Z" as never }),
    link("a", "ftp://a.example/"),
    link("a", "https://"),
    { ...link("a"), url: undefined } as unknown as Item,
    link("a", undefined, { kind: "image" }),
  ])
    expect(wantsPicture(not)).toBe(false);
});

describe("when the window is about to lose its library", () => {
  test("the visits are stopped: none is begun, none is waited for, and none is told as not saved", async () => {
    vi.stubGlobal("document", { activeElement: null });
    const c = core();
    const { client, leave } = watchChanges(c.client);
    const runs = new LinkRuns(client, new VisitsBoard(), { onEnded() {} });
    const off = onLeaving("items.fetchPicture", () => runs.stopAll());
    runs.press({ links: [link("open")], on: "page" });
    runs.press({ links: ["a", "b", "c", "d", "e", "f"].map((s) => link(s)), on: "cards" });
    const begun = [...c.asked];
    expect(begun).toEqual(["open", "a", "b", "c", "d"]);
    expect(await leave(1000)).toEqual([]);
    expect(c.asked).toEqual(begun);
    expect(c.stopped).toEqual([...c.batches]);
    expect(runs.get()?.tally).toMatchObject({ going: false, stopped: true });
    off();
    vi.unstubAllGlobals();
  });
});
