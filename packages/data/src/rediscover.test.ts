import type { UndoTarget } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { changeState } from "./actions.ts";
import { MET_DAYS, SET_MOST } from "./chain.ts";
import { addDays } from "./days.ts";
import { DAY, type Given, given, held, NOW, quiet, type Save } from "./given.fixture.ts";
import { holdsOld, Rediscover, type RediscoverMemory } from "./rediscover.ts";
import { MET_KEPT, type RediscoverKept, readKept } from "./rediscoverKept.ts";
import { undo } from "./undo.ts";

/** Keeps what is written as the app's preferences do: as text. */
function memory(start?: unknown): RediscoverMemory & { kept(): RediscoverKept; text: string } {
  const m = {
    text: start === undefined ? "null" : JSON.stringify(start),
    read: () => JSON.parse(m.text) as unknown,
    write: (kept: RediscoverKept) => {
      m.text = JSON.stringify(kept);
    },
    kept: () => JSON.parse(m.text) as RediscoverKept,
  };
  return m;
}

interface Place {
  r: Rediscover;
  /** Days that went by since the library was given. */
  days: number;
  memory: ReturnType<typeof memory>;
}
async function place(g: Given, at = memory(), days = 0): Promise<Place> {
  const p: Place = { days, memory: at, r: null as never };
  p.r = new Rediscover(g.library, {
    memory: at,
    now: () => ({ now: new Date(NOW + p.days * DAY), timeZone: "UTC", locale: "en-US" }),
    nameOf: (item) => item.title ?? "",
  });
  p.r.open();
  await quiet();
  return p;
}
/** Looks at the whole set: each one's name and line. */
async function walk(g: Given, r: Rediscover): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < 20 && !r.getSnapshot().end; i++) {
    const { current } = r.getSnapshot();
    seen.push(`${g.name(current?.id)}: ${current?.line}`);
    r.next();
    await quiet();
  }
  return seen;
}

/**
 * `n` old pictures, 5 weeks between: each 18 greys from the one before (past a near-copy, well
 * within alike), and after 14 of them the greys come round again, nearly the same.
 */
const old = (n: number, over: Save = {}): Record<string, Save> =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `old${i}`,
      { look: 18 * (i % 14) + Math.floor(i / 14), days: 40 + 35 * i, ...over },
    ]),
  );

describe("a day's set", () => {
  it("starts from what was added lately and goes on from each to the next", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(21) });
    const { r } = await place(g);
    expect(r.getSnapshot()).toMatchObject({
      of: 3,
      young: null,
      error: null,
      canGoBack: false,
      end: null,
      current: { number: 1, from: { id: g.id("new") } },
    });
    // The nearest first, but for old0 and old14: those are nearly the same picture as it.
    expect(await walk(g, r)).toEqual([
      "old1: From August 2026, like new, added yesterday",
      "old2: From July 2026, like the last one",
      "old3: From June 2026, like the last one",
    ]);
    const { end, current } = r.getSnapshot();
    expect(current).toBeNull();
    expect(end).toMatchObject({
      title: "Three from your library",
      line: "Tomorrow there are three others.",
      another: 3,
    });
    expect(end?.items.map((i) => i.title)).toEqual(["old1", "old2", "old3"]);
  });

  it("takes a page with a picture as a picture, not as the one link of a set", async () => {
    const page = (path: string, look: number): Save => ({
      kind: "url",
      url: `https://studio.example/${path}`,
      look,
      days: 60,
    });
    const g = await given({
      new: { look: 0, days: 1 },
      a: page("a", 18),
      b: page("b", 36),
      c: page("c", 54),
      // Nothing like any of them.
      ...old(21, { look: 230 }),
    });
    const { r } = await place(g);
    expect((await walk(g, r)).map((line) => line.split(":")[0])).toEqual(["a", "b", "c"]);
  });

  it("starts from this date in an earlier year when nothing is new, then without a reason", async () => {
    const g = await given({ ...old(9), anniversary: { look: 250, days: 365 } });
    const { r } = await place(g);
    const seen = await walk(g, r);
    expect(seen[0]).toBe("anniversary: Added a year ago today");
    // Nothing is like it: the one not met for longest, and no line says it is alike.
    expect(seen[1]).toBe("old8: From December 2025");
    expect(seen[2]).toBe("old7: From February 2026, like the last one");
  });

  it("holds one note, link or file, from the same week, and says what the next one is like", async () => {
    const g = await given({
      new: { look: 0, days: 1 },
      ...old(40),
      note: { kind: "note", days: 40 + 35 * 2 - 1 },
      link: { kind: "url", url: "https://a.example/", days: 40 + 35 * 3 - 1 },
    });
    const { r } = await place(g);
    const seen = await walk(g, r);
    expect(seen).toHaveLength(6);
    expect(seen.slice(0, 5)).toEqual([
      "old1: From August 2026, like new, added yesterday",
      "old2: From July 2026, like the last one",
      "note: From July 2026, the same week as the last one",
      "old3: From June 2026, like the one before the note",
      "old4: From May 2026, like the last one",
    ]);
    expect(seen.join()).not.toContain("link:");
  });

  it("never shows near-copies side by side or apart, nor three in a row of a collection", async () => {
    const saves: Record<string, Save> = { new: { look: 100, days: 1 } };
    for (let i = 0; i < 24; i++) {
      saves[`a${i}`] = { look: 60 + (i % 12) * 8, days: 40 + 25 * i, in: i % 2 ? ["A"] : ["B"] };
    }
    const g = await given(saves, ["A", "B"], {});
    for (let day = 0; day < 6; day++) {
      const { r } = await place(g, memory(), day);
      const looks: number[] = [];
      const collections: string[] = [];
      while (!r.getSnapshot().end) {
        const name = g.name(r.getSnapshot().current?.id);
        looks.push(saves[name]?.look ?? 0);
        collections.push(saves[name]?.in?.[0] ?? "");
        r.next();
        await quiet();
      }
      expect(looks).toHaveLength(3);
      expect(new Set(looks).size).toBe(3);
      expect(new Set(collections).size).toBe(2);
      r.dispose();
    }
  });
});

describe("any library", () => {
  it("with 20 old ones shows three a day: nearly all in a week, none twice within five days", async () => {
    const g = await given(old(20));
    const m = memory();
    const seen = new Map<string, number>();
    for (let day = 0; day < 7; day++) {
      const { r } = await place(g, m, day);
      expect(r.getSnapshot().of).toBe(3);
      for (const line of await walk(g, r)) {
        const name = line.split(":")[0] as string;
        const last = seen.get(name);
        if (last !== undefined) expect(day - last).toBeGreaterThan(5);
        seen.set(name, day);
      }
      r.dispose();
    }
    expect(seen.size).toBeGreaterThanOrEqual(18);
  });

  it("with nothing old says when the first will be ready", async () => {
    const g = await given({ a: { days: 2 }, b: { days: 10 }, c: { days: 12 }, d: { days: 20 } });
    const { r } = await place(g);
    // The third oldest, added on 3 November, is old 31 days later.
    expect(r.getSnapshot()).toMatchObject({
      of: 0,
      current: null,
      end: null,
      young:
        "Items come back here a month after they were added. The first are ready on December 4.",
    });
    const few = await place(await given({ a: { days: 2 } }));
    expect(few.r.getSnapshot().young).toBe("Items come back here a month after they were added.");
    expect((await place(await given({}))).r.getSnapshot().young).not.toBeNull();
  });

  it("holds something old from the day the first set can be made, hidden ones not counted", async () => {
    const g = await given({
      a: { days: 31 },
      b: { days: 31 },
      c: { days: 30 },
    });
    const holds = (days: number) =>
      holdsOld(g.library.client, { now: new Date(NOW + days * DAY), timeZone: "UTC" });
    expect([await holds(0), await holds(1)]).toEqual([false, true]);
    await g.library.client.call("items.hide", { ids: [g.id("a")] });
    expect(await holds(1)).toBe(false);
  });
  it("starts the set on the day the first are ready, not before", async () => {
    const g = await given({ a: { days: 2 }, b: { days: 10 }, c: { days: 12 }, d: { days: 20 } });
    const p = await place(g, memory(), 20);
    expect(p.r.getSnapshot().young).not.toBeNull();
    p.days = 21;
    p.r.wake();
    await quiet();
    expect(p.r.getSnapshot()).toMatchObject({ young: null, of: 3 });
  });

  it("with no pictures shows notes, links and files, each with a true line", async () => {
    const saves: Record<string, Save> = {};
    for (let i = 0; i < 21; i++) {
      const days = 40 + 3 * i;
      saves[`w${i}`] = [
        { kind: "note" as const, days },
        { kind: "url" as const, url: `https://a.example/${i}`, days },
        { kind: "file" as const, days },
      ][i % 3] as Save;
    }
    const g = await given(saves);
    const { r } = await place(g);
    // 13 November is a Friday. The oldest, w20, was added on 14 July, a Tuesday; w19 on that Friday.
    expect(await walk(g, r)).toEqual([
      "w20: From August 2026",
      "w19: From August 2026, the same week as the last one",
      "w18: From August 2026",
    ]);
  });

  it("imported in one day still follows look", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(21, { days: 90 }) });
    const { r } = await place(g);
    expect((await walk(g, r))[1]).toMatch(/^old\d+: From August 2026, like the last one$/);
  });
});

describe("coming back", () => {
  it("the same day finds the same place, in another window or after a restart", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    const first = await place(g);
    first.r.next();
    first.r.next();
    const before = first.r.getSnapshot();
    first.r.dispose();
    const second = await place(g, first.memory);
    expect(second.r.getSnapshot()).toMatchObject({
      of: before.of,
      ahead: before.ahead,
      current: { id: before.current?.id, line: before.current?.line, number: 3 },
    });
  });

  it("finishes a set that was cut short while it was made", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    const whole = await place(g);
    const kept = whole.memory.kept();
    const cut = await place(g, memory({ ...kept, set: kept.set.slice(0, 2) }));
    expect(cut.memory.kept().set).toEqual(kept.set);
  });

  it("the next day, by the person's calendar, brings others", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    const p = await place(g);
    const names = () => p.r.getSnapshot().ahead.map((i) => i.title);
    const today = names();
    await walk(g, p.r);
    // Still the same day an hour before midnight.
    p.days = 14 / 24;
    p.r.open();
    await quiet();
    expect(p.r.getSnapshot().end).not.toBeNull();
    p.days = 16 / 24;
    p.r.open();
    await quiet();
    expect(p.memory.kept().day).toBe("2026-11-14");
    expect(p.r.getSnapshot()).toMatchObject({ end: null, current: { number: 1 } });
    for (const name of names()) expect(today).not.toContain(name);
  });

  it("half way at midnight the set stays until the person comes back to the place", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    const p = await place(g);
    p.r.next();
    p.days = 1;
    p.r.wake();
    await quiet();
    expect(p.r.getSnapshot().current?.number).toBe(2);
    expect(p.memory.kept().day).toBe("2026-11-13");
    p.r.open();
    await quiet();
    expect(p.memory.kept().day).toBe("2026-11-14");
  });

  it("begins the next day's set though the last was only just finished", async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    const p = await place(g);
    // In one go: nothing it asked itself has been answered in between.
    while (!p.r.getSnapshot().end) p.r.next();
    p.days = 1;
    p.r.open();
    await quiet();
    expect(p.r.getSnapshot()).toMatchObject({ of: 7, current: { number: 1 } });
  });

  it("gives another set the same day, from another start, while there are others", async () => {
    const g = await given({ n1: { look: 0, days: 1 }, n2: { look: 200, days: 2 }, ...old(22) });
    const p = await place(g);
    const seen = [...(await walk(g, p.r))];
    let sets = 1;
    while (p.r.getSnapshot().end?.another) {
      p.r.another();
      await quiet();
      const more = await walk(g, p.r);
      if (sets++ === 1) expect(more[0]).toMatch(/like n2, added 2 days ago$/);
      seen.push(...more);
    }
    expect(sets).toBeGreaterThan(5);
    const names = seen.map((s) => s.split(":")[0]);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("what changes meanwhile", () => {
  const setup = async () => {
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) });
    return { g, p: await place(g) };
  };

  it("one that goes before it is shown is replaced, and what followed it is chosen anew", async () => {
    const { g, p } = await setup();
    const ahead = () => p.r.getSnapshot().ahead.map((i) => i.id);
    const [second, third] = ahead();
    await g.other.call("items.trash", { ids: [third as never] });
    await quiet();
    expect(p.r.getSnapshot().of).toBe(7);
    expect(ahead()).toHaveLength(6);
    expect(ahead()[0]).toBe(second);
    expect(ahead()).not.toContain(third);
    for (const line of (await walk(g, p.r)).slice(1)) expect(line).toMatch(/like the last one$/);
  });

  it("one trashed from the stage makes the set one smaller; put back, it stands there again", async () => {
    const { g, p } = await setup();
    p.r.next();
    const id = p.r.getSnapshot().current?.id as never;
    const trashed = await changeState(g.client, "trash", [id]);
    p.r.next();
    await quiet();
    // The person did just see the one it is like.
    expect(p.r.getSnapshot()).toMatchObject({ of: 6, current: { number: 2, from: { id } } });
    expect(p.r.getSnapshot().current?.line).toMatch(/like the last one$/);
    // Gone on and come back, the last one is another.
    p.r.next();
    p.r.back();
    expect(p.r.getSnapshot().current).toMatchObject({ from: null });
    expect(p.r.getSnapshot().current?.line).toMatch(/^From \w+ 20\d\d$/);
    await undo(g.client, trashed.undo as UndoTarget);
    await quiet();
    expect(p.r.getSnapshot()).toMatchObject({ of: 7, current: { id, number: 2 } });
  });

  it("the end holds what is left of the set, down to nothing", async () => {
    const { g, p } = await setup();
    await walk(g, p.r);
    const items = p.r.getSnapshot().end?.items ?? [];
    expect(items).toHaveLength(7);
    await g.client.call("items.trash", { ids: [items[2]?.id as never] });
    await quiet();
    expect(p.r.getSnapshot().end).toMatchObject({ title: "Six from your library" });
    expect(p.r.getSnapshot().end?.items).toHaveLength(6);
    // Put back, it is there again, and the end stays the end.
    await g.client.call("items.restore", { ids: [items[2]?.id as never] });
    await quiet();
    expect(p.r.getSnapshot().end?.items).toHaveLength(7);
    await g.client.call("items.trash", { ids: items.map((i) => i.id) });
    await quiet();
    expect(p.r.getSnapshot().end).toMatchObject({
      title: "Nothing is left of this set",
      items: [],
    });
  });

  it("one that goes while it is on the stage stays, and says so", async () => {
    const { g, p } = await setup();
    const id = p.r.getSnapshot().current?.id as never;
    await g.other.call("items.trash", { ids: [id] });
    await quiet();
    expect(p.r.getSnapshot()).toMatchObject({ of: 7, current: { id, item: { id } } });
    await g.client.call("items.deleteForever", { ids: [id] });
    await quiet();
    expect(p.r.getSnapshot().current).toMatchObject({ id, item: null, line: "" });
  });

  it("does not name a new picture that is gone", async () => {
    const { g, p } = await setup();
    await g.other.call("items.trash", { ids: [g.id("new")] });
    await quiet();
    expect(p.r.getSnapshot().current).toMatchObject({
      from: null,
      line: expect.stringMatching(/^From \w+ 20\d\d$/),
    });
  });

  it("finds what went while the app was closed", async () => {
    const { g, p } = await setup();
    const { current, ahead } = p.r.getSnapshot();
    p.r.next();
    p.r.dispose();
    await g.client.call("items.trash", { ids: [current?.id as never, ahead[3]?.id as never] });
    const again = await place(g, p.memory);
    expect(again.r.getSnapshot()).toMatchObject({
      of: 6,
      canGoBack: false,
      current: { number: 1 },
    });
    expect(again.r.getSnapshot().ahead).toHaveLength(5);
    expect(again.r.getSnapshot().ahead.map((i) => i.id)).not.toContain(ahead[3]?.id);
  });

  it("does not come back to one that went while the place was closed", async () => {
    const { g, p } = await setup();
    p.r.next();
    const id = p.r.getSnapshot().current?.id;
    await g.client.call("items.trash", { ids: [id as never] });
    p.r.dispose();
    const again = await place(g, p.memory);
    expect(again.r.getSnapshot()).toMatchObject({ of: 7, current: { number: 2 } });
    expect(again.r.getSnapshot().current?.id).not.toBe(id);
  });

  it("asks again by itself when the core did not answer", async () => {
    const h = held();
    const g = await given({ new: { look: 0, days: 1 }, ...old(49) }, [], { wrap: h.wrap });
    h.fail("items.similar");
    let retry: (() => void) | null = null;
    const r = new Rediscover(g.library, {
      memory: memory(),
      now: () => ({ now: new Date(NOW), timeZone: "UTC" }),
      clock: {
        now: () => 0,
        after: (_, fn) => {
          retry = fn;
          return () => {};
        },
      },
    });
    r.open();
    await quiet();
    expect(r.getSnapshot()).toMatchObject({
      error: new Error("items.similar failed"),
      current: null,
    });
    h.fail(null);
    (retry as (() => void) | null)?.();
    await quiet();
    expect(r.getSnapshot()).toMatchObject({ error: null, of: 7, current: { number: 1 } });
  });
});

describe("what is kept", () => {
  it("fits a preference after two months of a set a day", () => {
    const id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never;
    const kept: RediscoverKept = {
      day: "2026-11-13",
      of: SET_MOST,
      at: 3,
      set: Array(SET_MOST).fill({ id, why: { by: "look", to: id } }),
      starts: Array(20).fill(id),
      met: Array.from({ length: MET_DAYS }, (_, i) => [
        addDays("2026-11-13", -i),
        Array(MET_KEPT / MET_DAYS).fill(id),
      ]),
    };
    expect(MET_KEPT).toBe(MET_DAYS * SET_MOST);
    expect(JSON.stringify(kept).length).toBeLessThan(16_384);
    expect(readKept(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });

  it("reads anything, and keeps what it can", async () => {
    const empty = { day: "", of: 0, at: 0, set: [], starts: [], met: [] };
    for (const bad of [null, undefined, 3, "x", [], { set: 4, met: [1, ["no day", []]] }]) {
      expect(readKept(bad)).toEqual(empty);
    }
    expect(readKept({ day: "2026-13-40", at: 9, set: [{ id: "itm_x" }, null] })).toEqual(empty);
    const g = await given(old(20));
    const { r } = await place(g, memory({ day: "2026-11-13", of: 7, set: "?" }));
    expect(r.getSnapshot()).toMatchObject({ error: null, current: { number: 1 } });
  });
});
