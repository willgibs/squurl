import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchByName, PaletteSearch, paletteText } from "./index.ts";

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
    expect(calls[0]?.params).toEqual({ filter: { text: "pos" }, sort: "best_match", limit: 5 });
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
    expect(s.getSnapshot()).toEqual({ text: "pos", items: null, total: 0, coming: true });
    held.get("pos")?.();
    await vi.advanceTimersByTimeAsync(5);
    expect(titlesOf(s)).toEqual(["Poster"]);
    expect(s.getSnapshot().coming).toBeUndefined();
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

/**
 * A client in front of a mock library whose answers the test controls per call: `gate` returns
 * a promise the call waits for, or a function that throws instead of answering.
 */
async function gated(titles: string[]) {
  const { client: real, calls } = await setup(titles);
  type Gate = (command: string, text: string | undefined) => Promise<void> | undefined;
  let gate: Gate = () => undefined;
  const client: CoreClient = {
    subscribe: real.subscribe,
    call: (async (command: string, params?: unknown) => {
      const text = (params as { filter?: { text?: string } } | undefined)?.filter?.text;
      await gate(command, text);
      return (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params);
    }) as CoreClient["call"],
  };
  return { client, calls, setGate: (g: Gate) => (gate = g) };
}

const fail = (code: "CURSOR_EXPIRED" | "LIBRARY_LOCKED" | "INTERNAL") =>
  Promise.reject(new CoreError({ code, message: code }));

describe("PaletteSearch and the life of a query", () => {
  it("fast typing asks the core once, after the keys stop, and never pages a cursor", async () => {
    const { client, calls } = await setup(["Poster", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 120 });
    // 30 keys at 30 ms apart (faster than anyone types steadily), then a pause.
    const word = "posterposterposterposterposter";
    for (let i = 1; i <= word.length; i++) {
      s.setText(word.slice(0, i));
      await vi.advanceTimersByTimeAsync(30);
    }
    await vi.advanceTimersByTimeAsync(200);
    const queries = calls.filter((c) => c.command === "items.query");
    expect(queries).toHaveLength(1);
    // A first page of 5 with no cursor: the core keeps nothing the palette must release, and the
    // palette never continues a query, so it can never meet CURSOR_EXPIRED itself.
    expect(queries[0]?.params).toEqual({ filter: { text: word }, sort: "best_match", limit: 5 });
    expect(calls.some((c) => (c.params as { cursor?: string } | undefined)?.cursor)).toBe(false);
  });

  it("asks once per pause, however the pauses fall", async () => {
    const { client, calls } = await setup(["Poster"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 120 });
    for (const t of ["p", "po", "pos", "post"]) {
      s.setText(t);
      await vi.advanceTimersByTimeAsync(150);
    }
    // Back to text already asked for, then straight on: nothing new until a pause.
    s.setText("pos");
    s.setText("post");
    await vi.advanceTimersByTimeAsync(150);
    expect(calls.filter((c) => c.command === "items.query")).toHaveLength(4);
  });

  it("drops an items.get that answers after newer text was asked for", async () => {
    const { client, setGate } = await gated(["Poster", "Post office", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0, patienceMs: 10_000 });
    let releaseGet: () => void = () => {};
    let held = false;
    setGate((command) => {
      if (command !== "items.get" || held) return undefined;
      held = true;
      return new Promise<void>((r) => (releaseGet = r));
    });
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(5);
    expect(held).toBe(true);
    s.setText("chair");
    await vi.advanceTimersByTimeAsync(5);
    expect(titlesOf(s)).toEqual(["Chair"]);
    releaseGet();
    await vi.advanceTimersByTimeAsync(5);
    expect(s.getSnapshot().text).toBe("chair");
    expect(titlesOf(s)).toEqual(["Chair"]);
  });

  it.each(["CURSOR_EXPIRED", "LIBRARY_LOCKED", "INTERNAL"] as const)(
    "a %s answer shows the rest without saves, and the next text asks again",
    async (code) => {
      const { client, setGate } = await gated(["Poster", "Chair"]);
      vi.useFakeTimers();
      const s = new PaletteSearch(client, { debounceMs: 0 });
      setGate((command) => (command === "items.query" ? fail(code) : undefined));
      s.setText("pos");
      await vi.advanceTimersByTimeAsync(5);
      expect(s.getSnapshot()).toEqual({ text: "pos", items: null, total: 0 });
      setGate(() => undefined);
      s.setText("chair");
      await vi.advanceTimersByTimeAsync(5);
      expect(titlesOf(s)).toEqual(["Chair"]);
    },
  );

  it("a failed items.get shows the rest without saves", async () => {
    const { client, setGate } = await gated(["Poster"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0 });
    setGate((command) => (command === "items.get" ? fail("LIBRARY_LOCKED") : undefined));
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(5);
    expect(s.getSnapshot()).toEqual({ text: "pos", items: null, total: 0 });
  });

  it("a core that never answers: the rest shows after the patience, and new text still works", async () => {
    const { client, setGate } = await gated(["Poster", "Chair"]);
    vi.useFakeTimers();
    const s = new PaletteSearch(client, { debounceMs: 0, patienceMs: 400 });
    setGate((_c, text) => (text === "pos" ? new Promise<void>(() => {}) : undefined));
    s.setText("pos");
    await vi.advanceTimersByTimeAsync(399);
    expect(s.getSnapshot().text).toBe("");
    await vi.advanceTimersByTimeAsync(2);
    expect(s.getSnapshot()).toEqual({ text: "pos", items: null, total: 0, coming: true });
    s.setText("chair");
    await vi.advanceTimersByTimeAsync(5);
    expect(titlesOf(s)).toEqual(["Chair"]);
  });

  it("cuts long text by code point, never splitting an emoji", () => {
    const long = `${"a".repeat(499)}\u{1F600}tail`;
    const cut = paletteText(`  ${long}  `);
    expect(Array.from(cut)).toHaveLength(500);
    expect(cut.endsWith("\u{1F600}")).toBe(true);
    expect(paletteText("  pos ")).toBe("pos");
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
