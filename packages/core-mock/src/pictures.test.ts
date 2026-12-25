import type { ItemID } from "@squurl/api/types";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMockCore, type LatePictures, MockLibrary } from "./index.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A library with one picture just added, and what it says of it. */
async function added(pictures?: LatePictures | false, path = "/given/Plinth.png") {
  const client = createMockCore({ items: 0, ...(pictures === undefined ? {} : { pictures }) });
  const told: string[] = [];
  client.subscribe((event) => {
    if (event.event === "media.ready") told.push(event.variants?.join("+") || "none");
    if (event.event === "analysis.ready") told.push("read");
  });
  const { outcomes } = await client.call("items.add", {
    inputs: [{ kind: "file", path }],
  });
  const [first] = outcomes;
  if (first?.status !== "added") throw new Error("not added");
  const ids: ItemID[] = [first.id];
  const now = async () => {
    const { rows } = await client.call("items.query", {});
    const { items } = await client.call("items.get", { ids });
    const { media, missing, pending } = await client.call("items.media", {
      ids,
      variant: "thumbnail",
    });
    const sized = [rows[0]?.[1], items[0]?.width].map((n) => (n ?? 0) > 0);
    return { sized, media: media.length, missing: missing.length, pending: pending.length };
  };
  return { client, ids, told, now };
}
const MADE = { sized: [true, true], media: 1, missing: 0, pending: 0 };

it("is late in a whole run that is, but for a library that has a lateness of its own", async () => {
  MockLibrary.latePictures = () => ({ after: 100 });
  try {
    expect(await (await added()).now()).not.toEqual(MADE);
    expect(await (await added(false)).now()).toEqual(MADE);
  } finally {
    MockLibrary.latePictures = undefined;
  }
});

it("has a picture with its save, unless it is asked to be late", async () => {
  const { now, told } = await added();
  expect(await now()).toEqual(MADE);
  expect(told[0]).toBe("thumbnail+large");
});

it("tells a late picture as pending, with the size the core reads as it stores it", async () => {
  const { now, told } = await added({ after: 1500 });
  await vi.advanceTimersByTimeAsync(1400);
  expect(await now()).toEqual({ sized: [true, true], media: 0, missing: 0, pending: 1 });
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(200);
  expect(await now()).toEqual(MADE);
  expect(told).toEqual(["thumbnail+large", "read"]);
});

it("tells what cannot be measured so soon as 0 by 0 until then", async () => {
  for (const path of ["/given/Catalog.pdf", "/given/Reel.mp4", "/given/Mark.svg"]) {
    const { now } = await added({ after: 100 }, path);
    expect((await now()).sized, path).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(150);
    expect((await now()).sized, path).toEqual([true, true]);
  }
});

it("makes what waits before its reading is finished, and does not tell it twice", async () => {
  for (const failsFirst of [false, true]) {
    const { client, now, told } = await added({ after: 100, failsFirst });
    client.library.finishAnalysis();
    expect(await now()).toEqual(MADE);
    await vi.advanceTimersByTimeAsync(300);
    expect(told).toEqual(["thumbnail+large", "read"]);
  }
});

it("can fail at first: there is none, and then there is", async () => {
  const { now, told } = await added({ after: 100, failsFirst: true });
  await vi.advanceTimersByTimeAsync(150);
  expect(await now()).toEqual({ sized: [true, true], media: 0, missing: 1, pending: 0 });
  await vi.advanceTimersByTimeAsync(100);
  expect(await now()).toEqual(MADE);
  expect(told).toEqual(["none", "thumbnail+large", "read"]);
});

it("keeps the size through an undo that puts back what was there before the picture", async () => {
  const { client, ids, now } = await added({ after: 100 }, "/given/Catalog.pdf");
  const { activityId } = await client.call("items.update", { id: ids[0] as ItemID, title: "Base" });
  await vi.advanceTimersByTimeAsync(200);
  if (!activityId) throw new Error("nothing was changed");
  await client.call("history.undo", { target: { kind: "activity", id: activityId } });
  expect(await now()).toEqual(MADE);
});
