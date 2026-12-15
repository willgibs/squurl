// Who moved an item to the trash, who undid an activity and what an undo reversed, and names
// that read the same (contract 0.16.0). The Swift cores hold the same test names
// (WhoAndTwinsTests, ServiceTwinsTests).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { prefixUnits } from "./sentences.ts";

let n = 0;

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
  const note = async (text: string) => {
    const added = await call(app, "items.add", { inputs: [{ kind: "note", text }] });
    return (added.outcomes as { id: string }[])[0]?.id as string;
  };
  const item = async (id: string) =>
    ((await call(app, "items.get", { ids: [id] })).items as Record<string, unknown>[])[0];
  const history = async () =>
    (await call(app, "history.list", {})).activities as Record<string, unknown>[];
  const undo = async (id: unknown, as = app) =>
    (await call(as, "history.undo", { target: { kind: "activity", id } })).activityIds as string[];
  return { lib, agent, app, call, note, item, history, undo };
}

test("an item an agent trashed names the agent", async () => {
  const { agent, call, note, item } = open();
  const id = await note("trashed by an agent");
  await call(agent, "items.trash", { ids: [id] });
  expect((await item(id))?.trashedBy).toEqual({
    clientId: agent.client.id,
    clientName: "Claude Desktop",
    clientKind: "agent",
  });
});

test("an item the app trashed names the app", async () => {
  const { app, call, note, item } = open();
  const id = await note("trashed by the app");
  await call(app, "items.trash", { ids: [id] });
  expect((await item(id))?.trashedBy).toEqual({
    clientId: app.client.id,
    clientName: "Squurl",
    clientKind: "app",
  });
});

test("restoring clears who trashed it", async () => {
  const { agent, app, call, note, item } = open();
  const id = await note("restored");
  await call(agent, "items.trash", { ids: [id] });
  await call(app, "items.restore", { ids: [id] });
  const row = await item(id);
  expect(row?.trashedAt).toBeUndefined();
  expect(row?.trashedBy).toBeUndefined();
});

test("undoing a trash clears it and redoing brings it back", async () => {
  const { agent, call, note, item, undo } = open();
  const id = await note("undone trash");
  const trashed = await call(agent, "items.trash", { ids: [id] });
  const [undoId] = await undo(trashed.activityId);
  expect((await item(id))?.trashedBy).toBeUndefined();
  await undo(undoId);
  expect((await item(id))?.trashedBy).toMatchObject({ clientId: agent.client.id });
});

test("undoing a restore brings back the first trasher", async () => {
  const { agent, app, call, note, item, undo } = open();
  const id = await note("restored, then not");
  await call(agent, "items.trash", { ids: [id] });
  await call(app, "items.trash", { ids: [id] }); // already in the trash: changes nothing
  const restored = await call(app, "items.restore", { ids: [id] });
  await undo(restored.activityId);
  expect((await item(id))?.trashedBy).toMatchObject({ clientId: agent.client.id });
});

test("an undone activity says who undid it and when", async () => {
  const { lib, agent, app, call, note, history, undo } = open();
  const id = await note("undone by the app");
  const trashed = await call(agent, "items.trash", { ids: [id] });
  lib.advanceClock(5000);
  const [undoId] = await undo(trashed.activityId);
  const rows = await history();
  const undone = rows.find((a) => a.id === trashed.activityId);
  const by = rows.find((a) => a.id === undoId);
  expect(undone).toMatchObject({
    undoneBy: undoId,
    undoneAt: by?.at,
    undoneByClient: { clientId: app.client.id, clientName: "Squurl", clientKind: "app" },
  });
  expect(undone?.undoneAt).not.toBe(undone?.at);
});

test("a redone activity says nothing of its undo", async () => {
  const { agent, call, note, history, undo } = open();
  const id = await note("redone");
  const trashed = await call(agent, "items.trash", { ids: [id] });
  const [undoId] = await undo(trashed.activityId);
  await undo(undoId);
  const redone = (await history()).find((a) => a.id === trashed.activityId);
  expect(redone).not.toHaveProperty("undoneBy");
  expect(redone).not.toHaveProperty("undoneAt");
  expect(redone).not.toHaveProperty("undoneByClient");
});

test("a page without the undo still says who undid it and when", async () => {
  const { agent, app, call, note, undo } = open();
  const id = await note("paged");
  const target = (await call(agent, "items.trash", { ids: [id] })).activityId;
  const [undoId] = await undo(target);
  for (const params of [
    { limit: 1, before: undoId },
    { limit: 1, before: undoId, changes: true },
    { clientId: agent.client.id },
  ]) {
    const rows = (await call(app, "history.list", params)).activities as Record<string, unknown>[];
    const row = rows.find((a) => a.id === target);
    expect(row?.undoneBy).toBe(undoId);
    expect(row?.undoneAt).toBeDefined();
    expect((row?.undoneByClient as { clientKind?: string })?.clientKind).toBe("app");
  }
});

test("an undo says the command and sentence it reversed", async () => {
  const { agent, call, note, history, undo } = open();
  const id = await note("reversed");
  const trashed = await call(agent, "items.trash", { ids: [id] });
  const [undoId] = await undo(trashed.activityId);
  expect((await history()).find((a) => a.id === undoId)).toMatchObject({
    command: "history.undo",
    undoes: trashed.activityId,
    undoesCommand: "items.trash",
    undoesSummary: "Moved 1 item to Trash",
    summary: "Undid: Moved 1 item to Trash",
  });
});

test("a batch undo names each reversed activity in its own undo", async () => {
  const { agent, app, call, note, history } = open();
  const a = await note("first of a batch");
  const b = await note("second of a batch");
  const batch = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D9R";
  const trashed = await call(agent, "items.trash", { ids: [a] }, batch);
  const hidden = await call(agent, "items.hide", { ids: [b] }, batch);
  const done = await call(app, "history.undo", { target: { kind: "batch", id: batch } });
  const rows = await history();
  const undos = (done.activityIds as string[]).map((id) => rows.find((r) => r.id === id));
  expect(undos).toHaveLength(2);
  const byTarget = Object.fromEntries(undos.map((u) => [u?.undoes, u?.undoesCommand]));
  expect(byTarget).toEqual({
    [trashed.activityId as string]: "items.trash",
    [hidden.activityId as string]: "items.hide",
  });
});

test("a deletion forever clears the copied sentence", async () => {
  const { agent, app, call, note, history, undo } = open();
  const id = await note("deleted forever later");
  const trashed = await call(agent, "items.trash", { ids: [id] });
  const [undoId] = await undo(trashed.activityId);
  await call(app, "items.trash", { ids: [id] });
  await call(app, "items.deleteForever", { ids: [id] });
  const sealed = (await history()).find((a) => a.id === undoId);
  expect(sealed).toMatchObject({ undoesCommand: "items.trash", cannotUndo: "needs_deleted_item" });
  expect(sealed).not.toHaveProperty("summary");
  expect(sealed).not.toHaveProperty("undoesSummary");
});

function registry() {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const call = async (command: string, params: unknown = {}) => {
    const r = await app.handle({ v: 1, id: command, command, params } as never);
    if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
    return r.result as Record<string, unknown>;
  };
  const shared = async () =>
    Object.fromEntries(
      ((await call("clients.list")).clients as { label: string; nameShared?: boolean }[]).map(
        (c) => [c.label, c.nameShared ?? false],
      ),
    );
  return { lib, call, shared };
}

test("two active clients whose names read the same are both marked nameShared", async () => {
  const { lib, shared } = registry();
  lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code" });
  lib.connect({ kind: "agent", name: "CLAUDE CODE", label: "claude-code-2" });
  lib.connect({ kind: "agent", name: "Cursor", label: "cursor" });
  expect(await shared()).toEqual({ "claude-code": true, "claude-code-2": true, cursor: false });
});

test("a revoked client is not compared", async () => {
  const { lib, call, shared } = registry();
  lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code" });
  const twin = lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code-2" });
  await call("clients.revoke", { id: twin.client.id });
  expect((await shared())["claude-code"]).toBe(false);
});

test("a rename that makes two names differ clears the mark", async () => {
  const { lib, call, shared } = registry();
  lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code" });
  const twin = lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code-2" });
  const renamed = await call("clients.update", { id: twin.client.id, name: "Claude Code (work)" });
  expect(renamed.client).not.toHaveProperty("nameShared");
  expect(await shared()).toEqual({ "claude-code": false, "claude-code-2": false });
});

test("look-alike and invisible-character twins are marked as name-pairs.json says", async () => {
  const { pairs } = JSON.parse(
    readFileSync(new URL("../../api/conformance/name-pairs.json", import.meta.url), "utf8"),
  ) as { pairs: [string, string, boolean][] };
  for (const [a, b, same] of pairs) {
    const { lib, shared } = registry();
    lib.connect({ kind: "agent", name: a, label: "first" });
    lib.connect({ kind: "agent", name: b, label: "second" });
    expect(await shared(), `${a} vs ${b}`).toEqual({ first: same, second: same });
  }
});

test("a long client name is listed within the contract, never cut inside a character", async () => {
  // Twenty-four family emoji: each is one character of five scalars and eight code units.
  const family = "\u{1F469}\u{200D}\u{1F469}\u{200D}\u{1F467}";
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const agent = lib.connect({ kind: "agent", name: family.repeat(24) });
  const app = lib.connect();
  const run = async (as: typeof agent, command: string, params: unknown) => {
    const r = await as.handle({ v: 1, id: `n${n++}`, command, params } as never);
    if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
    return r.result as Record<string, unknown>;
  };
  await run(agent, "items.add", { inputs: [{ kind: "note", text: "a" }] });
  const listed = await run(app, "history.list", { clientId: agent.client.id });
  const first = (listed.activities as Record<string, unknown>[])[0];
  expect(first?.clientName).toBe(family.repeat(15));
});

test("a name that ends mid-character at 120 units keeps only whole characters, as Swift does", () => {
  // Expected values are what Swift's `ActivitySentence.prefixUnits(_:120)` gives for each.
  const a = "a".repeat(119);
  expect(prefixUnits(`${a}\u{1F469}\u200D\u{1F469}\u200D\u{1F467}`, 120)).toBe(a);
  expect(prefixUnits(`${a}é̂̃`, 120)).toBe(a);
  expect(prefixUnits(`${"a".repeat(118)}éx`, 120)).toBe(`${"a".repeat(118)}é`);
  expect(prefixUnits("\u202Eab\u202C".repeat(40), 120)).toBe("\u202Eab\u202C".repeat(30));
  expect(prefixUnits("x\u200B\u2060\uFEFF".repeat(40), 120)).toBe("x\u200B\u2060\uFEFF".repeat(30));
  expect(prefixUnits("\u{1F1EB}\u{1F1F7}".repeat(40), 120)).toBe("\u{1F1EB}\u{1F1F7}".repeat(30));
  expect(prefixUnits("a".repeat(120), 120)).toBe("a".repeat(120));
});
