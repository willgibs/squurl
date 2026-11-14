import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchByName, PaletteSearch } from "./index.ts";

afterEach(() => vi.useRealTimers());

/** A mock library holding notes with known titles, and a log of every call. */
async function setup(titles: string[]) {
  const library = new MockLibrary({ items: 0, seed: 1 });
  const real = createCoreClient(inProcessTransport(library.connect()));
  if (titles.length > 0) {
    await real.call("items.add", {
      inputs: titles.map((t) => ({ kind: "note" as const, text: t, title: t })),
    });
  }
  const calls: { command: string; params: unknown }[] = [];
  /** Answers for a held text wait until the test releases them. */
  const held = new Map<string, () => void>();
  const hold = new Set<string>();
  const client: CoreClient = {
    subscribe: real.subscribe,
    call: (async (command: string, params?: unknown) => {
      calls.push({ command, params });
      const text = (params as { filter?: { text?: string } } | undefined)?.filter?.text;
      if (command === "items.query" && text && hold.has(text)) {
        await new Promise<void>((r) => held.set(text, r));
      }
      return (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params);
    }) as CoreClient["call"],
  };
  return { client, calls, hold, held };
}

const titlesOf = (s: PaletteSearch) => s.getSnapshot().items?.map((i) => i.title) ?? null;

describe("PaletteSearch", () => {
  it("asks nothing for empty text and nothing until typing stops", async () => {
    const { client, calls } = await setup(["Poster one", "Poster two", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 100 });
    s.setText("   ");
    expect(s.getSnapshot()).toEqual({ text: "", items: [], total: 0 });
    s.setText("p");
    await vi.advanceTimersByTimeAsync(50);
    s.setText("po");
    await vi.advanceTimersByTimeAsync(50);
    s.setText("pos");
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(150);
    expect(calls.map((c) => c.command)).toEqual(["items.query", "items.get"]);
    expect(calls[0]?.params).toEqual({ filter: { text: "pos" }, sort: "newest", limit: 5 });
    expect(s.getSnapshot().text).toBe("pos");
    expect(titlesOf(s)?.sort()).toEqual(["Poster one", "Poster two"]);
    expect(s.getSnapshot().total).toBe(2);
  });

  it("asks for a small fixed number of rows, never the library", async () => {
    const { client, calls } = await setup(Array.from({ length: 30 }, (_, i) => `Poster ${i}`));
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0, limit: 4 });
    s.setText("poster");
    await vi.advanceTimersByTimeAsync(10);
    expect(titlesOf(s)).toHaveLength(4);
    expect(s.getSnapshot().total).toBe(30);
    expect((calls[1]?.params as { ids: string[] } | undefined)?.ids).toHaveLength(4);
  });

  it("drops an older answer that arrives after a newer one", async () => {
    const { client, hold, held } = await setup(["Poster", "Post office", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0, patienceMs: 10_000 });
    hold.add("pos");
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(5);
    s.setText("post o");
    await vi.advanceTimersByTimeAsync(5);
    expect(titlesOf(s)).toEqual(["Post office"]);
    held.get("pos")?.();
    await vi.advanceTimersByTimeAsync(5);
    expect(s.getSnapshot().text).toBe("post o");
    expect(titlesOf(s)).toEqual(["Post office"]);
  });

  it("drops an answer for text the person has typed past, before asking again", async () => {
    const { client, hold, held } = await setup(["Poster", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 100, patienceMs: 10_000 });
    hold.add("pos");
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(110);
    s.setText("ch");
    held.get("pos")?.();
    await vi.advanceTimersByTimeAsync(5);
    expect(s.getSnapshot().text).toBe("");
    await vi.advanceTimersByTimeAsync(110);
    expect(titlesOf(s)).toEqual(["Chair"]);
  });

  it("shows the rest without saves when the core is slow; empty text answers at once", async () => {
    const { client, hold, held } = await setup(["Poster"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0, patienceMs: 300 });
    hold.add("pos");
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(310);
    expect(s.getSnapshot()).toEqual({ text: "pos", items: null, total: 0 });
    held.get("pos")?.();
    await vi.advanceTimersByTimeAsync(5);
    expect(titlesOf(s)).toEqual(["Poster"]);
    s.setText("");
    expect(s.getSnapshot()).toEqual({ text: "", items: [], total: 0 });
  });

  it("stops writing once disposed", async () => {
    const { client } = await setup(["Poster"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0 });
    const seen = vi.fn();
    s.subscribe(seen);
    s.setText("pos");
    s.dispose();
    await vi.advanceTimersByTimeAsync(50);
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("matchByName", () => {
  const names = ["Interfaces", "Posters", "Type posters", "Compost", "Packaging"];
  const by = (t: string, max = 10) => matchByName(names, t, (n) => [n], max);

  it("ranks a leading match, then a word start, then anywhere", () => {
    expect(by("post")).toEqual(["Posters", "Type posters", "Compost"]);
  });
  it("ignores case and accents, and caps the count", () => {
    expect(matchByName(["Café", "Cafeteria"], "CAFE", (n) => [n], 1)).toEqual(["Café"]);
    expect(by("a", 2)).toHaveLength(2);
  });
  it("matches nothing for blank text", () => {
    expect(by("  ")).toEqual([]);
  });
  it("matches any of an entry's names (keywords)", () => {
    const cmds = [{ label: "Undo", keys: ["revert"] }];
    expect(matchByName(cmds, "rev", (c) => [c.label, ...c.keys], 5)).toEqual(cmds);
  });
});
