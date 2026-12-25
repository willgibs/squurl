import type { Move } from "@squurl/api/types";
import { expect, test } from "vitest";
import { PREFERENCES, readPreference } from "../preferences.ts";
import { BROUGHT_MOST, type Brought, withMove } from "./names.ts";

const NOW = Date.parse("2026-11-14T10:00:00.000Z");
const DAY = 86_400_000;
const move = (batch: string, over: Partial<Move> = {}): Move =>
  ({
    batchId: batch,
    state: "moving",
    names: ["Posters"],
    given: 1,
    startedAt: new Date(NOW).toISOString(),
    ...over,
  }) as Move;

test("a move that has begun is kept once, by its names alone", () => {
  const counted = move("bat_0", { state: "ready" });
  delete counted.startedAt;
  expect(withMove([], counted, NOW)).toEqual([]);
  const list = withMove([], move("bat_1"), NOW);
  expect(list).toEqual([["bat_1", NOW, 1, false, "Posters"]]);
  // It is heard of again, at its end and as it is undone: nothing is written.
  expect(withMove(list, move("bat_1", { state: "ended", end: "done" }), NOW)).toBe(list);
  expect(withMove(list, move("bat_1", { state: "taking_back" }), NOW)).toBe(list);
  const four = move("bat_2", { names: ["A", "B", "C", "D"], given: 4, from: "folders" });
  expect(withMove(list, four, NOW)[0]).toEqual(["bat_2", NOW, 4, false, "A", "B"]);
  expect(withMove([], move("bat_3", { from: "eagle" }), NOW)[0]?.[3]).toBe(true);
});

test("one the core lists only because it is being undone has no name to keep", () => {
  const back = { total: 9, done: 9, stayed: 0 };
  for (const over of [{ state: "taking_back" }, { state: "ended", back }] as Partial<Move>[])
    expect(withMove([], move("bat_1", { ...over, names: ["Folder"] }), NOW)).toEqual([]);
});

test("a name is cut, and cleaned of what turns it round", () => {
  const [one] = withMove([], move("bat_1", { names: [`\u202Egnp${"x".repeat(300)}`] }), NOW);
  const name = one?.[4] ?? "";
  expect(name).not.toContain("\u202E");
  expect(name.length).toBeLessThanOrEqual(44);
  expect(withMove([], move("bat_1", { names: ["\u200B"] }), NOW)).toEqual([]);
});

test("they go with their rows, and the oldest first when there are many", () => {
  const old: Brought = ["bat_old", NOW - 31 * DAY, 1, false, "Old"];
  const young: Brought = ["bat_young", NOW - 29 * DAY, 1, false, "Young"];
  expect(withMove([young, old], move("bat_young"), NOW)).toEqual([young]);
  let list: readonly Brought[] = [];
  for (let i = 0; i < BROUGHT_MOST + 5; i++) list = withMove(list, move(`bat_${i}`), NOW);
  expect(list).toHaveLength(BROUGHT_MOST);
  expect(list[0]?.[0]).toBe(`bat_${BROUGHT_MOST + 4}`);
  // As many as the Mac app takes, whatever they are written in.
  const long = { names: ["設".repeat(60), "計".repeat(60)], given: 2 };
  let wide: readonly Brought[] = [];
  for (let i = 0; i < BROUGHT_MOST; i++) wide = withMove(wide, move(`bat_${i}`, long), NOW);
  expect(new TextEncoder().encode(JSON.stringify(wide)).length).toBeLessThan(16_384);
  expect(wide.length).toBeGreaterThan(30);
  // What is kept is what is read.
  expect(readPreference(PREFERENCES.brought, JSON.stringify(list))).toEqual(list);
});
