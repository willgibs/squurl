import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION } from "@squurl/api";
import { createApi, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { DAY_MS } from "./trash.ts";

function open(items = 0) {
  const lib = new MockLibrary({ items });
  const api = createApi(createCoreClient(inProcessTransport(lib.connect())));
  return { lib, api };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing");
  return value;
}

async function note(api: ReturnType<typeof open>["api"], text: string) {
  const added = await api.items.add({ inputs: [{ kind: "note", text }] });
  const outcome = added.outcomes[0];
  if (outcome?.status !== "added") throw new Error("not added");
  return outcome.id;
}

test("the contract states the days, and the sample library keeps its trash when it opens", () => {
  expect(TRASH_DAYS_BEFORE_DELETION).toBe(30);
  expect(ACTIVITY_KEEP_DAYS).toBe(30);
  const lib = new MockLibrary({ items: 200 });
  expect([...lib.tables.item.values()].some((r) => r.trashedAt !== undefined)).toBe(true);
});

test("an item in the trash for thirty days is deleted forever by Squurl at the daily check", async () => {
  const { lib, api } = open();
  const kept = await note(api, "kept in the trash");
  const old = await note(api, "old in the trash");
  await api.items.trash({ ids: [old] });
  lib.advanceClock(TRASH_DAYS_BEFORE_DELETION * DAY_MS - 10 * DAY_MS);
  await api.items.trash({ ids: [kept] });
  lib.advanceClock(10 * DAY_MS - 1000);
  // Not yet thirty days.
  expect((await api.items.get({ ids: [old] })).items).toHaveLength(1);
  lib.advanceClock(DAY_MS);
  // The first request of a new day runs the check.
  const got = await api.items.get({ ids: [old, kept] });
  expect(got.missing).toEqual([old]);
  const [expiry] = (await api.history.list({ limit: 1 })).activities;
  expect(expiry).toMatchObject({
    command: "trash.expire",
    clientName: "Squurl",
    deleted: 1,
    cannotUndo: "deleted_forever",
  });
  // Once a day: later requests the same day do not run it again.
  const count = lib.tables.activities.length;
  await api.library.info();
  expect(lib.tables.activities.length).toBe(count);
});

test("activity older than thirty days is removed, as is an undo of it just as old, and neither can be undone", async () => {
  const { lib, api } = open();
  const id = await note(api, "an old note");
  const trashed = await api.items.trash({ ids: [id] });
  const undo = await api.history.undo({
    target: { kind: "activity", id: must(trashed.activityId) },
  });
  lib.advanceClock(5 * DAY_MS);
  const young = await api.items.update({ id, title: "younger" });
  lib.advanceClock((ACTIVITY_KEEP_DAYS - 5) * DAY_MS + 1000);
  const { activities } = await api.history.list({});
  expect(activities.map((a) => a.id)).toEqual([young.activityId]);
  await expect(
    api.history.undo({ target: { kind: "activity", id: must(undo.activityIds[0]) } }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    api.history.undo({ target: { kind: "activity", id: must(trashed.activityId) } }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("a deletion's marker stays in the feed for thirty days; an older cursor then expires", async () => {
  const { lib, api } = open();
  const id = await note(api, "to be deleted");
  const start = (await api.library.info()).latestCursor;
  await api.items.trash({ ids: [id] });
  await api.items.deleteForever({ ids: [id] });
  lib.advanceClock(ACTIVITY_KEEP_DAYS * DAY_MS - 1000);
  const seen = await api.sync.changes({ cursor: start, entities: ["item"] });
  expect(seen.changes).toMatchObject([{ key: id, op: "delete" }]);
  lib.advanceClock(DAY_MS);
  await expect(api.sync.changes({ cursor: start })).rejects.toMatchObject({
    code: "CURSOR_EXPIRED",
  });
  // A cursor past the marker, or none, still works.
  await expect(api.sync.changes({ cursor: seen.cursor })).resolves.toBeTruthy();
  expect((await api.sync.changes({ entities: ["item"] })).changes).toEqual([]);
});

test("a tag the item lost before the trash still marks the activities that named it", async () => {
  const { api } = open();
  const gone = await note(api, "Quokka lantern");
  const tagged = await api.tags.add({ name: "brief", itemIds: [gone] });
  await api.tags.remove({ id: tagged.tag.id, itemIds: [gone] });
  await api.items.trash({ ids: [gone] });
  await api.items.deleteForever({ ids: [gone] });
  const { activities } = await api.history.list({ limit: 50 });
  expect(JSON.stringify(activities)).not.toContain("Quokka");
  for (const a of activities.filter((a) => a.command.startsWith("tags."))) {
    expect(a.cannotUndo).toBe("needs_deleted_item");
    await expect(
      api.history.undo({ target: { kind: "activity", id: a.id } }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "needs_deleted_item" } },
    });
  }
});

test("a younger undo of a removed activity stays listed and cannot be undone", async () => {
  const { lib, api } = open();
  const id = await note(api, "trashed, then brought back late");
  const trashed = must((await api.items.trash({ ids: [id] })).activityId);
  lib.advanceClock(29 * DAY_MS);
  const undo = must(
    (await api.history.undo({ target: { kind: "activity", id: trashed } })).activityIds[0],
  );
  lib.advanceClock(2 * DAY_MS);
  const { activities } = await api.history.list({});
  expect(activities).toEqual([expect.objectContaining({ id: undo, undoes: trashed })]);
  await expect(api.history.undo({ target: { kind: "activity", id: undo } })).rejects.toMatchObject({
    code: "NOT_FOUND",
    message: expect.stringContaining(trashed),
  });
  await expect(
    api.history.undo({ target: { kind: "batch", id: must(activities[0]).batchId } }),
  ).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining(trashed) });
});

test("trash.expire has a batch of its own that no undo of a person's batch meets", async () => {
  const { lib, api } = open();
  const old = await note(api, "old in the trash");
  const kept = await note(api, "kept");
  await api.items.trash({ ids: [old] });
  lib.advanceClock((TRASH_DAYS_BEFORE_DELETION - 1) * DAY_MS);
  await api.library.info(); // the day's check, with nothing due yet
  lib.advanceClock(DAY_MS - 1000);
  const batchId = `bat_${"0".repeat(25)}1` as never;
  await api.tags.add({ name: "before", itemIds: [kept] }, { batchId });
  lib.advanceClock(2000);
  // The first request of the new day runs the check, then this change joins the batch.
  await api.tags.add({ name: "after", itemIds: [kept] }, { batchId });
  const { activities } = await api.history.list({});
  const expiry = must(activities.find((a) => a.command === "trash.expire"));
  expect(expiry.batchId).not.toBe(batchId);
  expect(activities.filter((a) => a.batchId === batchId)).toHaveLength(2);
  const undone = await api.history.undo({ target: { kind: "batch", id: batchId } });
  expect(undone.undone).toHaveLength(2);
  expect(undone.undone).not.toContain(expiry.id);
  const after = (await api.history.list({})).activities.find((a) => a.id === expiry.id);
  expect(after).toMatchObject({ batchId: expiry.batchId });
  expect(after?.undoneBy).toBeUndefined();
  expect((await api.items.get({ ids: [old, kept] })).missing).toEqual([old]);
});
