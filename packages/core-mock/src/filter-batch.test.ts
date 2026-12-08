// `batchId` in `ItemFilter` (contract 0.17.0): only the items a batch's changes added or changed,
// found from each activity's journal. The Swift core holds the same test names
// (native/Tests/SquurlCoreTests/FilterBatchCoreTests.swift).
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

let n = 0;
const BATCH = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3F01";

function open() {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const agent = lib.connect({ kind: "agent", name: "Claude Desktop" });
  const app = lib.connect();
  const call = async (as: typeof agent, command: string, params: unknown, batchId?: string) => {
    const r = await as.handle({
      v: 1,
      id: `r${n++}`,
      command,
      params,
      ...(batchId ? { batchId } : {}),
    } as never);
    if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
    return r.result as Record<string, unknown>;
  };
  const notes = async (texts: string[], as = app, batchId?: string) => {
    const inputs = texts.map((text) => ({ kind: "note", text }));
    const added = await call(as, "items.add", { inputs }, batchId);
    return (added.outcomes as { id: string }[]).map((o) => o.id);
  };
  const ids = async (filter: Record<string, unknown>) => {
    const got = await call(app, "items.query", { filter });
    return new Set((got.rows as [string][]).map((r) => r[0]));
  };
  return { agent, app, call, notes, ids };
}

test("a batch filter gives the items its changes added or changed", async () => {
  const { agent, call, notes, ids } = open();
  const [older, member, edited, other] = await notes(["older", "member", "edited", "untouched"]);
  const added = await notes(["one", "two"], agent, BATCH);
  await call(agent, "tags.add", { name: "kept", itemIds: [older] }, BATCH);
  const made = await call(agent, "collections.create", { name: "Picks" }, BATCH);
  const picks = (made.collection as { id: string }).id;
  await call(agent, "collections.addItems", { id: picks, itemIds: [member] }, BATCH);
  await call(agent, "items.update", { id: edited, title: "Renamed" }, BATCH);
  const found = await ids({ batchId: BATCH });
  expect(found).toEqual(new Set([...added, older, member, edited]));
  expect(found.has(other as string)).toBe(false);
});

test("reads in the batch count for nothing", async () => {
  const { agent, call, notes, ids } = open();
  const [seen, found] = await notes(["seen", "found"]);
  await call(agent, "items.get", { ids: [seen] }, BATCH);
  await call(agent, "items.query", { filter: { text: "found" } }, BATCH);
  expect(await ids({ batchId: BATCH })).toEqual(new Set());
  await call(agent, "tags.add", { name: "kept", itemIds: [found] }, BATCH);
  expect(await ids({ batchId: BATCH })).toEqual(new Set([found]));
});

test("a batch filter combines with kinds, tags and scope", async () => {
  const { agent, call, notes, ids } = open();
  const [older] = await notes(["older"]);
  const [one, two] = await notes(["one", "two"], agent, BATCH);
  const tagged = await call(agent, "tags.add", { name: "kept", itemIds: [older, one] }, BATCH);
  const kept = (tagged.tag as { id: string }).id;
  await call(agent, "items.hide", { ids: [two] }, BATCH);
  expect(await ids({ batchId: BATCH, tagIds: [kept] })).toEqual(new Set([older, one]));
  expect(await ids({ batchId: BATCH, kinds: ["image"] })).toEqual(new Set());
  expect(await ids({ batchId: BATCH, kinds: ["note"] })).toEqual(new Set([older, one]));
  expect(await ids({ batchId: BATCH, scope: "hidden" })).toEqual(new Set([two]));
  expect(await ids({ batchId: BATCH, scope: "all" })).toEqual(new Set([older, one, two]));
});

test("a trashed item of the batch shows only under the Trash scope", async () => {
  const { agent, call, notes, ids } = open();
  const [kept, gone] = await notes(["kept", "gone"], agent, BATCH);
  await call(agent, "items.trash", { ids: [gone] }, BATCH);
  expect(await ids({ batchId: BATCH })).toEqual(new Set([kept]));
  expect(await ids({ batchId: BATCH, scope: "all" })).toEqual(new Set([kept]));
  expect(await ids({ batchId: BATCH, scope: "trash" })).toEqual(new Set([gone]));
});

test("an unknown batch gives an empty result", async () => {
  const { agent, call, notes } = open();
  await notes(["one"], agent, BATCH);
  const got = await call(agent, "items.query", {
    filter: { batchId: "bat_01JD3R5V8Q2W6Y9Z0A1B2C3X01" },
  });
  expect(got).toMatchObject({ total: 0, rows: [], cursor: null });
});

test("after the batch is undone the filter gives what still exists", async () => {
  const { agent, call, notes, ids } = open();
  const [older] = await notes(["older"]);
  await notes(["one", "two", "three"], agent, BATCH);
  await call(agent, "tags.add", { name: "kept", itemIds: [older] }, BATCH);
  await call(agent, "history.undo", { target: { kind: "batch", id: BATCH } });
  expect(await ids({ batchId: BATCH, scope: "all" })).toEqual(new Set([older]));
  expect(await ids({ batchId: BATCH, scope: "trash" })).toEqual(new Set());
});

test("an activity sealed by a deletion forever no longer counts its other items", async () => {
  const { app, agent, call, notes, ids } = open();
  const [a, b, c] = await notes(["a", "b", "c"]);
  await call(agent, "tags.add", { name: "pair", itemIds: [a, b] }, BATCH);
  await call(agent, "tags.add", { name: "alone", itemIds: [c] }, BATCH);
  expect(await ids({ batchId: BATCH })).toEqual(new Set([a, b, c]));
  await call(app, "items.trash", { ids: [b] });
  await call(app, "items.deleteForever", { ids: [b] });
  expect(await ids({ batchId: BATCH })).toEqual(new Set([c]));
});

test("removing a tag or a membership in the batch counts its item", async () => {
  const { agent, app, call, notes, ids } = open();
  const [untagged, removed, dropped, other] = await notes(["a", "b", "c", "d"]);
  const kept = await call(app, "tags.add", { name: "kept", itemIds: [untagged] });
  const gone = await call(app, "tags.add", { name: "gone", itemIds: [dropped] });
  const made = await call(app, "collections.create", { name: "Picks" });
  const picks = (made.collection as { id: string }).id;
  await call(app, "collections.addItems", { id: picks, itemIds: [removed, other] });
  const keptId = (kept.tag as { id: string }).id;
  await call(agent, "tags.remove", { id: keptId, itemIds: [untagged] }, BATCH);
  await call(agent, "collections.removeItems", { id: picks, itemIds: [removed] }, BATCH);
  await call(agent, "tags.delete", { id: (gone.tag as { id: string }).id }, BATCH);
  expect(await ids({ batchId: BATCH })).toEqual(new Set([untagged, removed, dropped]));
});
