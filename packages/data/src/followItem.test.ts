import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { expect, it } from "vitest";
import { type Clock, followItem, type ItemChange } from "./index.ts";

const ID = "itm_1" as ItemID;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A core of one save, whose answers come when they are let go. */
function started() {
  let title = "Harbor";
  let changed: (c: ItemChange) => void = () => {};
  const waits: { fn: () => void; ms: number }[] = [];
  const clock: Clock = {
    now: () => 0,
    after: (ms, fn) => {
      const wait = { fn, ms };
      waits.push(wait);
      return () => void waits.splice(waits.indexOf(wait), 1);
    },
  };
  const calls: ((ok: boolean) => void)[] = [];
  const client = {
    call: () =>
      new Promise((resolve, reject) =>
        calls.push((ok) =>
          ok ? resolve({ items: [{ id: ID, title }], missing: [] }) : reject(new Error("busy")),
        ),
      ),
  } as unknown as CoreClient;
  const seen: (string | undefined)[] = [];
  const stop = followItem(
    client,
    {
      onItemsChanged: (fn) => {
        changed = fn;
        return () => {
          changed = () => {};
        };
      },
    },
    ID,
    (item: Item | null) => seen.push(item?.title),
    clock,
  );
  const change = (itemIds: string[], truncated = false) =>
    changed({ itemIds: itemIds as ItemID[], truncated, entities: ["item"], atOnce: false });
  const answer = async (ok = true) => {
    calls.shift()?.(ok);
    await tick();
  };
  return {
    seen,
    calls,
    waits,
    stop,
    answer,
    rename: (to: string) => {
      title = to;
      change([ID]);
    },
    change,
  };
}

it("hands over the record now and after each change to it, and to no other", async () => {
  const t = started();
  await t.answer();
  t.change(["itm_2"]);
  expect(t.calls).toHaveLength(0);
  t.rename("Ferry");
  await t.answer();
  // A tag renamed names no item.
  t.change([], true);
  await t.answer();
  expect(t.seen).toEqual(["Harbor", "Ferry", "Ferry"]);
});

it("tries again a read that failed, so a rename is not missed", async () => {
  const t = started();
  await t.answer();
  t.rename("Ferry");
  await t.answer(false);
  expect(t.waits.map((w) => w.ms)).toEqual([1000]);
  t.waits.shift()?.fn();
  await t.answer(false);
  expect(t.waits.map((w) => w.ms)).toEqual([2000]);
  t.waits.shift()?.fn();
  await t.answer();
  expect(t.seen).toEqual(["Harbor", "Ferry"]);
  expect(t.waits).toEqual([]);
});

it("reads once more for all changes made while it reads", async () => {
  const t = started();
  for (const name of ["Ferry", "Quay", "Pier"]) t.rename(name);
  expect(t.calls).toHaveLength(1);
  await t.answer();
  expect(t.seen).toEqual([]);
  await t.answer();
  expect(t.seen).toEqual(["Pier"]);
  expect(t.calls).toHaveLength(0);
});

it("is silent once stopped", async () => {
  const t = started();
  t.stop();
  await t.answer();
  t.rename("Ferry");
  expect(t.seen).toEqual([]);
  expect(t.calls).toHaveLength(0);
});
