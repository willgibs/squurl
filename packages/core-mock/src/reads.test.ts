// An agent's reads in the activity record (README, "Reads"). The 60 seconds are proven here with
// the mock clock; the conformance scenarios never wait on a clock.
import { ACTIVITY_KEEP_DAYS } from "@squurl/api";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { DAY_MS } from "./trash.ts";

const BATCH = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D9R";
let n = 0;

function open() {
  const lib = new MockLibrary({ items: 12, agentAccess: true });
  const agent = lib.connect({ kind: "agent", name: "Claude" });
  const app = lib.connect();
  const call = async (
    as: typeof agent,
    command: string,
    params: unknown,
    batchId: string | undefined = BATCH, // "" names no batch
  ) => {
    const r = await as.handle({
      v: 1,
      id: `r${n++}`,
      command,
      params,
      ...(batchId ? { batchId } : {}),
    });
    if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
    return r.result as Record<string, unknown>;
  };
  const history = async () =>
    (await call(app, "history.list", {}, undefined)).activities as Record<string, unknown>[];
  const firstId = async () =>
    ((await call(app, "items.query", { limit: 1 }, undefined)).rows as [string][])[0]?.[0];
  return { lib, agent, app, call, history, firstId };
}

test("reads of one command less than 60 seconds apart are one activity, counted call by call", async () => {
  const { lib, agent, call, history } = open();
  await call(agent, "items.query", { limit: 5 });
  lib.advanceClock(59_000);
  await call(agent, "items.query", { limit: 3 });
  const [read] = await history();
  expect(read).toMatchObject({
    command: "items.query",
    clientKind: "agent",
    read: { calls: 2, items: 8 },
    summary: "Searched the library 2 times",
  });
  expect(read?.touched).toBeUndefined();
});

test("a read 60 seconds after the last read of its command is a new activity", async () => {
  const { lib, agent, call, history, firstId } = open();
  const id = await firstId();
  await call(agent, "items.query", { limit: 5 });
  lib.advanceClock(30_000);
  await call(agent, "items.get", { ids: [id] });
  lib.advanceClock(30_000);
  await call(agent, "items.query", { limit: 5 });
  const reads = await history();
  expect(reads.map((a) => [a.command, a.read])).toEqual([
    ["items.query", { calls: 1, items: 5 }],
    ["items.get", { calls: 1, items: 1 }],
    ["items.query", { calls: 1, items: 5 }],
  ]);
});

test("a read joins the newest read of its command whatever its batch", async () => {
  const { lib, agent, app, call, history } = open();
  const other = lib.connect({ kind: "agent", name: "Codex" });
  await call(agent, "items.query", { limit: 2 });
  await call(agent, "items.query", { limit: 2 }, "");
  await call(agent, "items.query", { limit: 2 }, "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D8R");
  // Another client's change or read between two reads does not end the merging.
  await call(app, "items.add", { inputs: [{ kind: "note", text: "app" }] }, "");
  await call(other, "items.query", { limit: 1 }, "");
  await call(agent, "items.query", { limit: 2 }, "");
  const [, , mine] = await history();
  expect(mine).toMatchObject({ batchId: BATCH, read: { calls: 4, items: 8 } });
});

test("reads of one command join across reads of other commands", async () => {
  const { agent, call, history, firstId } = open();
  const id = await firstId();
  for (let i = 0; i < 3; i++) {
    await call(agent, "items.query", { limit: 2 }, "");
    await call(agent, "items.get", { ids: [id] }, "");
  }
  const reads = await history();
  expect(reads.map((a) => [a.command, a.read, a.summary])).toEqual([
    ["items.get", { calls: 3, items: 3 }, "Read 3 items"],
    ["items.query", { calls: 3, items: 6 }, "Searched the library 3 times"],
  ]);
});

test("a change by the client between two reads of one command keeps them apart", async () => {
  const { agent, call, history, firstId } = open();
  const id = await firstId();
  await call(agent, "items.query", { limit: 1 }, "");
  await call(agent, "items.get", { ids: [id] }, "");
  await call(agent, "items.add", { inputs: [{ kind: "note", text: "between" }] }, "");
  await call(agent, "items.get", { ids: [id] }, "");
  await call(agent, "items.query", { limit: 1 }, "");
  const rows = await history();
  expect(rows.map((a) => [a.command, (a.read as { calls: number } | undefined)?.calls])).toEqual([
    ["items.query", 1],
    ["items.get", 1],
    ["items.add", undefined],
    ["items.get", 1],
    ["items.query", 1],
  ]);
});

test("another client's reads never join", async () => {
  const { lib, agent, call, history } = open();
  const other = lib.connect({ kind: "agent", name: "Codex" });
  await call(agent, "items.query", { limit: 1 }, "");
  await call(other, "items.query", { limit: 1 }, "");
  await call(agent, "items.query", { limit: 1 }, "");
  await call(other, "items.query", { limit: 1 }, "");
  const rows = await history();
  expect(rows.map((a) => [a.clientName, a.read])).toEqual([
    ["Codex", { calls: 2, items: 2 }],
    ["Claude", { calls: 2, items: 2 }],
  ]);
});

test("a change by the client between two reads starts a new activity, in the batch named", async () => {
  const { agent, call, history } = open();
  await call(agent, "items.query", { limit: 1 }, "");
  await call(agent, "items.add", { inputs: [{ kind: "note", text: "between" }] });
  await call(agent, "items.query", { limit: 1 }, "");
  await call(agent, "items.query", { limit: 1 });
  const [after, change, before] = await history();
  expect([after?.read, change?.command, before?.read]).toEqual([
    { calls: 2, items: 2 },
    "items.add",
    { calls: 1, items: 1 },
  ]);
  expect(after?.batchId).not.toBe(BATCH);
  expect(before?.batchId).not.toBe(after?.batchId);
});

test("a read by the command line is recorded like an agent's", async () => {
  const { lib, call, history } = open();
  const cli = lib.connect({ kind: "cli", name: "squurl" });
  await call(cli, "items.query", { limit: 4 }, "");
  await call(cli, "items.query", { limit: 4 }, "");
  expect(await history()).toMatchObject([
    { clientKind: "cli", read: { calls: 2, items: 8 }, summary: "Searched the library 2 times" },
  ]);
});

test("the app's reads and the extension's are not recorded", async () => {
  const { lib, app, call, history } = open();
  const extension = lib.connect({
    kind: "extension",
    name: "Chrome",
    allowedCommands: ["items.query"],
  });
  await call(app, "items.query", {});
  await call(extension, "items.query", {}, undefined);
  expect(await history()).toEqual([]);
});

test("a read in another client's batch is refused and not answered, even one that would merge", async () => {
  const { agent, app, call } = open();
  await call(app, "items.add", { inputs: [{ kind: "note", text: "mine" }] });
  await call(agent, "items.query", { limit: 1 }, "");
  const own = (
    (await call(app, "history.list", {}, undefined)).activities as {
      batchId: string;
      command: string;
    }[]
  ).find((a) => a.command === "items.add");
  const refused = await agent.handle({
    v: 1,
    id: "x",
    command: "items.query",
    params: { limit: 1 },
    batchId: own?.batchId,
  });
  expect(refused).toMatchObject({
    status: "error",
    error: { code: "SCOPE_DENIED", details: { reason: "not_own_batch" } },
  });
});

test("agent.activity names the read's activity, merged or new, and its batch", async () => {
  const { agent, call, history } = open();
  const events: Record<string, unknown>[] = [];
  agent.subscribe((e) => events.push(e as never));
  await call(agent, "items.query", { limit: 2 });
  // Merged from a request that names no batch: the event names the read's batch.
  await call(agent, "items.query", { limit: 2 }, "");
  const [read] = await history();
  const named = events.filter((e) => e.event === "agent.activity");
  expect(named.map((e) => [e.activityId, e.batchId])).toEqual([
    [read?.id, BATCH],
    [read?.id, BATCH],
  ]);
  expect(named.every((e) => e.touched === undefined)).toBe(true);
});

test("a read is removed after thirty days like any other activity", async () => {
  const { lib, agent, call, history } = open();
  await call(agent, "items.query", { limit: 2 });
  lib.advanceClock(5 * DAY_MS);
  await call(agent, "items.query", { limit: 1 });
  lib.advanceClock((ACTIVITY_KEEP_DAYS - 5) * DAY_MS + 1000);
  expect((await history()).map((a) => a.read)).toEqual([{ calls: 1, items: 1 }]);
});
