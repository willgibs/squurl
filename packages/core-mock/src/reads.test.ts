// An agent's reads in the activity record (README, "Reads"). The 60 seconds are proven here with
// the mock clock; the conformance scenarios never wait on a clock.
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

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
    batchId: string | undefined = BATCH,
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
  return { lib, agent, app, call, history };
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

test("a read 60 seconds after the last one is a new activity", async () => {
  const { lib, agent, call, history } = open();
  await call(agent, "items.query", { limit: 5 });
  lib.advanceClock(60_000);
  await call(agent, "items.query", { limit: 5 });
  const reads = await history();
  expect(reads.map((a) => a.read)).toEqual([
    { calls: 1, items: 5 },
    { calls: 1, items: 5 },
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

test("a read in another client's batch is refused and not answered", async () => {
  const { agent, app, call } = open();
  await call(app, "items.add", { inputs: [{ kind: "note", text: "mine" }] });
  const [own] = (await call(app, "history.list", {}, undefined)).activities as {
    batchId: string;
  }[];
  const refused = await agent.handle({
    v: 1,
    id: "x",
    command: "items.get",
    params: { ids: ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"] },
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
  await call(agent, "items.query", { limit: 2 });
  const [read] = await history();
  const named = events.filter((e) => e.event === "agent.activity");
  expect(named.map((e) => [e.activityId, e.batchId])).toEqual([
    [read?.id, BATCH],
    [read?.id, BATCH],
  ]);
  expect(named.every((e) => e.touched === undefined)).toBe(true);
});
