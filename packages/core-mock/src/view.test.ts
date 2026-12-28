import type { Event, ResponseEnvelope } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

/** A window on a board with one thing selected, a program that may read, and one that may not see boards. */
async function onABoard() {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect({ kind: "app", name: "Squurl" });
  const agent = lib.connect({ kind: "agent", name: "Helper", scopes: ["read"] });
  const before = lib.connect({ kind: "agent", name: "Before", scopes: ["read"] });
  for (const row of lib.service.records.values()) if (row.name === "Before") row.consent = 1;
  const ask = async (as: typeof app, command: string, params: unknown = {}) => {
    const r = (await as.handle({ v: 1, id: "r", command, params })) as ResponseEnvelope;
    if (r.status !== "ok") throw new Error(JSON.stringify(r));
    return r.result as Record<string, unknown>;
  };
  const added = await ask(app, "items.add", { inputs: [{ kind: "note", text: "One" }] });
  const [{ id }] = added.outcomes as [{ id: string }];
  const made = await ask(app, "boards.create", { name: "Secret plans", itemIds: [id] });
  const [node] = made.nodes as [{ id: string }];
  const board = (made.board as { id: string }).id;
  return { lib, app, agent, before, ask, id, node: node.id, board };
}

test("an app that may not see boards is told the same whether one is open or not", async () => {
  const { app, before, ask, id, node, board } = await onABoard();
  await ask(app, "view.set", {});
  const nothing = await ask(before, "view.get");
  expect(nothing).toEqual({
    ...{ window: true, total: 0, itemIds: [], cursor: null, boardsNotAllowed: true },
  });
  await ask(app, "view.set", { boardId: board, selected: { kind: "nodes", ids: [node] } });
  expect(await ask(before, "view.get")).toEqual(nothing);
  // An item that is open large it may see, wherever that was opened from.
  await ask(app, "view.set", { boardId: board, itemId: id });
  expect(await ask(before, "view.get")).toEqual({ ...nothing, itemId: id });
});

test("nobody is told that something was selected: the only event is that somebody asked", async () => {
  const { app, agent, ask, node, board } = await onABoard();
  await Promise.resolve();
  const heard: Event[] = [];
  app.subscribe((e) => heard.push(e));
  agent.subscribe((e) => heard.push(e));
  await ask(app, "view.set", { boardId: board, selected: { kind: "nodes", ids: [node] } });
  await Promise.resolve();
  expect(heard).toEqual([]);
  await ask(agent, "view.get");
  await Promise.resolve();
  expect(new Set(heard.map((e) => e.event))).toEqual(new Set(["agent.activity"]));
});

test("saying the same again keeps a cursor good, and another selection does not", async () => {
  const { app, agent, ask } = await onABoard();
  const inputs = Array.from({ length: 5 }, (_, i) => ({ kind: "note", text: `Note ${i}` }));
  const added = await ask(app, "items.add", { inputs });
  const ids = (added.outcomes as { id: string }[]).map((o) => o.id);
  const say = (some: string[], more = {}) =>
    ask(app, "view.set", { selected: { kind: "items", ids: some }, ...more });
  await say(ids);
  const first = await ask(agent, "view.get", { limit: 2 });
  expect(first).toMatchObject({ total: 5, itemIds: ids.slice(0, 2) });
  // One was opened large.
  await say(ids, { itemId: ids[0] });
  const second = await ask(agent, "view.get", { limit: 2, cursor: first.cursor });
  expect(second).toMatchObject({ itemId: ids[0], itemIds: ids.slice(2, 4) });
  await say(ids.slice(1));
  await expect(ask(agent, "view.get", { cursor: second.cursor })).rejects.toThrow("CURSOR_EXPIRED");
  await expect(ask(agent, "view.get", { cursor: "made.up" })).rejects.toThrow("CURSOR_EXPIRED");
});

test("one window that closes takes only what it said itself", async () => {
  const { lib, app, agent, ask, id } = await onABoard();
  const second = lib.connect({ kind: "app", name: "Squurl" });
  await ask(app, "view.set", {});
  await ask(second, "view.set", { itemId: id });
  app.close();
  expect(await ask(agent, "view.get")).toMatchObject({ window: true, itemId: id });
  second.close();
  expect(await ask(agent, "view.get")).toMatchObject({ window: false });
});
