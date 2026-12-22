// The sample library as its two products open it: the real client and the real worker, the worker
// in this thread.
import type { ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openSampleCore } from "./client.ts";
import samples from "./library.json";
import { ThisThread } from "./thisThread.ts";

const DAY = 86_400_000;
const COUNT = samples.items.length;

beforeEach(() => {
  ThisThread.made = [];
  ThisThread.missing = false;
  vi.stubGlobal("Worker", ThisThread);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the samples are the pictures of library.json in its collections, each with its file", async () => {
  const core = openSampleCore();
  const api = createApi(core.client);
  const { rows, total } = await api.items.query({ filter: { scope: "library" }, limit: 200 });
  expect(total).toBe(COUNT);
  const { collections } = await api.collections.list({});
  expect(collections.map((c) => c.name)).toEqual(samples.collections.map((c) => c.name));
  const { items } = await api.items.get({ ids: rows.map((r) => r[0] as ItemID) });
  const files = samples.items.map((item) => item.file);
  expect(items.map((item) => core.pictureOf(item)).sort()).toEqual(files.sort());
  expect(core.pictureOf({})).toBeUndefined();
  expect(core.pictureOf({ sourceUrl: "https://example.com/" })).toBeUndefined();
  core.close();
});

test("development's samples are generated, as many as asked", async () => {
  const core = openSampleCore({ items: 40, latency: 0 });
  const { total } = await createApi(core.client).items.query({
    filter: { scope: "library" },
    limit: 1,
  });
  expect(total).toBeLessThanOrEqual(40);
  expect(total).toBeGreaterThan(30);
  core.close();
});

test.each(["2027-02-28T23:30:00Z", "2041-06-15T12:00:00Z"])(
  "opened on %s, its days are that day's: the samples are recent, the trash keeps 30 days",
  async (date) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(date) });
    const opened = Date.now();
    const api = createApi(openSampleCore().client);
    const { rows } = await api.items.query({ filter: { scope: "library" }, limit: 200 });
    const ids = rows.map((r) => r[0] as ItemID);
    const ages = (await api.items.get({ ids })).items
      .map((item) => (opened - Date.parse(item.addedAt)) / DAY)
      .sort((a, b) => a - b);
    // Newest within the day, oldest within the ninety, and every fortnight between has some.
    expect(ages[0]).toBeGreaterThan(0);
    expect(ages[0]).toBeLessThan(1);
    expect(ages.at(-1)).toBeLessThan(90);
    for (let from = 0; from < 84; from += 14)
      expect(
        ages.filter((age) => age >= from && age < from + 14).length,
        `${from}`,
      ).toBeGreaterThan(4);

    // Hours later, in the same session.
    vi.setSystemTime(opened + 5 * 3_600_000);
    const acted = Date.now();
    await api.items.trash({ ids: ids.slice(0, 1) });
    const trashed = (await api.items.get({ ids: ids.slice(0, 1) })).items[0]?.trashedAt ?? "";
    expect(Math.abs(Date.parse(trashed) - acted)).toBeLessThan(1000);
    await api.items.add({ inputs: [{ kind: "note", text: "Added now" }] });
    const found = await api.items.query({
      filter: { addedAfter: new Date(acted - 1000).toISOString() },
      limit: 10,
    });
    expect(found.total).toBe(1);

    // Left open for a month, it empties its trash as the real library does.
    vi.setSystemTime(acted + 31 * DAY);
    await api.library.info({});
    expect((await api.items.get({ ids: ids.slice(0, 1) })).items).toEqual([]);
  },
);

test("a worker that does not load refuses what waits; the next request starts another", async () => {
  ThisThread.missing = true;
  const core = openSampleCore();
  const asked = [core.client.call("library.info"), core.client.call("tags.list")];
  for (const call of asked) await expect(call).rejects.toThrow();
  expect(ThisThread.made.map((w) => w.ended)).toEqual([true]);
  await expect(core.client.call("library.info")).rejects.toThrow();
  ThisThread.missing = false;
  expect((await core.client.call("library.info")).itemCount).toBe(COUNT);
  expect(ThisThread.made).toHaveLength(3);

  // One that has answered is running: a later error of its own refuses nothing.
  const asking = core.client.call("library.info");
  ThisThread.made.at(-1)?.onerror?.();
  expect((await asking).itemCount).toBe(COUNT);
  core.close();
});

test("a page that may not start a worker is told so by its first request", async () => {
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        throw new Error("refused");
      }
    },
  );
  await expect(openSampleCore().client.call("library.info")).rejects.toThrow("refused");
});

test("closed, the samples end and answer nothing more", async () => {
  const core = openSampleCore();
  await core.client.call("library.info");
  core.close();
  expect(ThisThread.made.map((w) => w.ended)).toEqual([true]);
  let answered = false;
  const done = () => {
    answered = true;
  };
  core.client.call("library.info").then(done, done);
  await new Promise((r) => setTimeout(r, 10));
  expect(answered).toBe(false);
  expect(ThisThread.made).toHaveLength(1);
});
