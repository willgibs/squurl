import { MAX_REQUEST_BYTES } from "@squurl/api";
import type { Event } from "@squurl/api/types";
import { createApi, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import {
  createMockCore,
  MOCK_APP_INFO,
  MOCK_LIBRARY_STORAGE,
  MOCK_LONG_LIBRARY_PATH,
  MockLibrary,
} from "./index.ts";

test("the same seed gives the same library, ids included", async () => {
  const a = createApi(createMockCore({ seed: 7, validate: true }));
  const b = createApi(createMockCore({ seed: 7 }));
  const c = createApi(createMockCore({ seed: 8 }));
  const pa = await a.items.query({ limit: 50 });
  expect(pa.rows).toEqual((await b.items.query({ limit: 50 })).rows);
  expect(pa.rows).not.toEqual((await c.items.query({ limit: 50 })).rows);
  expect(pa.total).toBeGreaterThan(150);
  const info = await a.library.info();
  expect(info.collectionCount).toBe(6);
  const cols = await a.collections.list();
  expect(cols.collections.some((x) => x.parentId)).toBe(true);
  const records = await a.items.get({ ids: pa.rows.slice(0, 20).map((r) => r[0]) });
  expect(records.items).toHaveLength(20);
  // A record holds the contract's fields only, not the mock's own (its size is spread in, lane NS1).
  for (const item of records.items) {
    expect(Object.keys(item)).not.toContain("contentKey");
    expect(Object.keys(item)).not.toContain("ingest");
  }
});

test("50,000 items page through in order, every id once", async () => {
  const api = createApi(createMockCore({ items: 50_000 }));
  const seen = new Set<string>();
  let page = await api.items.query({ filter: { scope: "all" } });
  const total = page.total;
  let previous = "\uffff";
  let sizeless = 0;
  for (;;) {
    for (const [id, w, h] of page.rows) {
      // Only the links and posts, the seeded document and video with no preview and the short
      // notes have no size, as in the real core (lanes LS1 and NS1).
      if (w === 0 && h === 0) sizeless++;
      else {
        expect(w).toBeGreaterThan(0);
        expect(h).toBeGreaterThan(0);
      }
      seen.add(id);
    }
    const first = page.rows[0]?.[0] ?? "";
    expect(first < previous).toBe(true); // newest first: ids descend
    previous = page.rows.at(-1)?.[0] ?? "";
    if (!page.cursor) break;
    page = await api.items.query({ cursor: page.cursor });
  }
  expect(seen.size).toBe(total);
  const links = await api.items.query({ filter: { scope: "all", kinds: ["url", "post"] } });
  expect(links.total).toBeGreaterThan(0);
  // The seeded notes are a few words each: every one is short.
  const notes = await api.items.query({ filter: { scope: "all", kinds: ["note"] } });
  expect(notes.total).toBeGreaterThan(0);
  expect(sizeless).toBe(2 + links.total + notes.total);
  expect(total).toBeGreaterThan(48_000);
  // Checks correctness, not speed (that is the benchmark's job): a loaded machine took 44 s.
}, 300_000);

test("mutations emit changes events; agents also emit agent.activity", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const agent = lib.connect({ kind: "agent", name: "Claude" });
  const events: Event[] = [];
  app.subscribe((e) => events.push(e));
  const reply = await agent.handle({
    v: 1,
    id: "1",
    command: "items.add",
    params: { inputs: [{ kind: "note", text: "hi" }] },
  });
  expect(reply.status).toBe("ok");
  await new Promise((r) => setTimeout(r, 0));
  const kinds = events.map((e) => e.event).sort();
  expect(kinds).toEqual(["agent.activity", "changes", "job.progress"]);
  const changes = events.find((e) => e.event === "changes");
  expect(changes?.event === "changes" && changes.clientId).toBe(agent.client.id);
});

test("agent access starts off and only the app's clients.setAccess turns it on", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: false });
  const app = lib.connect();
  // A paired agent connecting, an agent set up from Settings and an allowed pairing all leave it off.
  const agent = lib.connect({ kind: "agent", name: "Claude" });
  const asker = lib.connect({ kind: "cli", name: "Command line", state: "pending" });
  const call = (c: typeof app, command: string, params: unknown = {}) =>
    c.handle({ v: 1, id: "r", command, params });
  const reason = (r: Awaited<ReturnType<typeof call>>) =>
    r.status === "error" ? r.error.details?.reason : "ok";
  expect(reason(await call(agent, "library.info"))).toBe("agents_off");
  expect(reason(await call(agent, "clients.setAccess", { agentAccess: true }))).toBe("agents_off");
  await call(app, "clients.create", {
    kind: "agent",
    label: "cursor",
    name: "Cursor",
    scopes: ["read"],
    setup: "cursor",
  });
  const list = await call(app, "clients.list");
  const requestId =
    list.status === "ok"
      ? (list.result as { pending: { requestId: string }[] }).pending[0]?.requestId
      : "";
  expect(reason(await call(app, "clients.answerPairing", { requestId, allow: true }))).toBe("ok");
  expect(reason(await call(asker, "library.info"))).toBe("ok");
  const after = await call(app, "clients.list");
  expect(after.status === "ok" && (after.result as { agentAccess: boolean }).agentAccess).toBe(
    false,
  );
  expect(reason(await call(agent, "library.info"))).toBe("agents_off");
  await call(app, "clients.setAccess", { agentAccess: true });
  expect(reason(await call(agent, "library.info"))).toBe("ok");
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==";

test("adding an image emits media.ready for it; a note does not", async () => {
  const lib = new MockLibrary({ items: 0 });
  const app = lib.connect();
  const events: Event[] = [];
  app.subscribe((e) => events.push(e));
  const reply = await app.handle({
    v: 1,
    id: "1",
    command: "items.add",
    params: {
      inputs: [
        { kind: "data", mime: "image/png", base64: PNG },
        { kind: "note", text: "no media" },
      ],
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  expect(reply.status).toBe("ok");
  const added = (reply as { result: { outcomes: { id: string }[] } }).result.outcomes;
  const ready = events.filter((e) => e.event === "media.ready");
  expect(ready).toEqual([
    expect.objectContaining({
      itemIds: [added[0]?.id],
      truncated: false,
      variants: ["thumbnail", "large"],
    }),
  ]);
});

test("client.presence follows sessions opening and closing; the app is not listed", async () => {
  const lib = new MockLibrary({ items: 0 });
  const app = lib.connect();
  const events: Event[] = [];
  app.subscribe((e) => events.push(e));
  const a = lib.connect({ kind: "agent", name: "Claude" });
  const b = lib.connect({ kind: "agent", name: "Claude" });
  b.close();
  a.close();
  await new Promise((r) => setTimeout(r, 0));
  const presence = events.filter((e) => e.event === "client.presence");
  expect(presence.map((e) => e.event === "client.presence" && e.sessions)).toEqual([1, 2, 1, 0]);
  expect(a.client.id).toBe(b.client.id);
  const api = createApi(createMockCore({ items: 0 }));
  expect((await api.clients.list()).clients).toEqual([]);
});

test("the Inbox hook fills inbox.failed; retry and discard take entries out", async () => {
  const core = createMockCore({ items: 0, validate: true });
  const entry = {
    id: "01JD3T6W2K8M4N6P8Q0R2S4T6V",
    source: "extension" as const,
    createdAt: "2026-11-13T09:30:00.000Z",
    failedAt: "2026-11-13T09:31:00.000Z",
    reason: "bad_entry",
    message: "entry.json is not valid JSON",
    inputs: [],
  };
  core.library.service.fail(entry);
  core.library.service.fail({ ...entry, id: "20261113-093000-123456" });
  expect((await core.call("inbox.failed")).entries).toHaveLength(2);
  expect(await core.call("inbox.retry", { id: entry.id })).toEqual({ status: "queued" });
  expect(await core.call("inbox.discard", { id: "20261113-093000-123456" })).toEqual({});
  expect((await core.call("inbox.failed")).entries).toEqual([]);
});

test("unsorted and untagged queries and item records read only indexed links (50,000 items)", async () => {
  // Work done, not wall-clock time: link rows read through the indexes are counted.
  const core = createMockCore({ items: 50_000 });
  const t = core.library.tables;
  const reads = () => t.item_tag.visited + t.collection_item.visited;
  const before = reads();
  const unsorted = await core.call("items.query", { filter: { scope: "unsorted" } });
  const untagged = await core.call("items.query", { filter: { untagged: true }, limit: 100 });
  expect(unsorted.total).toBeGreaterThan(0);
  expect(untagged.total).toBeGreaterThan(0);
  // Counting and paging look at link counts per item, never at link rows.
  expect(reads()).toBe(before);
  const ids = unsorted.rows.slice(0, 500).map((r) => r[0]);
  const own = ids.reduce(
    (n, id) => n + t.item_tag.countForItem(id) + t.collection_item.countForItem(id),
    0,
  );
  await core.call("items.get", { ids });
  // Each record reads exactly its own links.
  expect(reads() - before).toBe(own);
  // Counts work, not time (speed is the benchmark's job), so load must not fail it.
}, 300_000);

test("the link indexes stay equal to a full scan through writes, rollback and undo", async () => {
  const lib = new MockLibrary({ items: 300 });
  const app = lib.connect();
  let n = 0;
  const call = async (command: string, params: unknown) => {
    const r = await app.handle({ v: 1, id: `r${++n}`, command, params });
    if (r.status !== "ok") throw new Error(`${command}: ${r.error.code} ${r.error.message}`);
    return r.result as Record<string, unknown>;
  };
  const check = () => {
    const t = lib.tables;
    for (const id of t.item.keys()) {
      const tags = [...t.item_tag.values()].filter((x) => x.itemId === id);
      const cols = [...t.collection_item.values()].filter((x) => x.itemId === id);
      expect(t.item_tag.forItem(id)).toEqual(tags);
      expect(t.collection_item.forItem(id)).toEqual(cols);
    }
    for (const id of t.tag.keys()) {
      const rows = [...t.item_tag].filter(([, x]) => x.tagId === id);
      expect(t.item_tag.forOwner(id)).toEqual(rows);
    }
    for (const id of t.collection.keys()) {
      const rows = [...t.collection_item].filter(([, x]) => x.collectionId === id);
      expect(t.collection_item.forOwner(id)).toEqual(rows);
    }
  };
  check();
  const page = (await call("items.query", { limit: 20 })) as { rows: [string][] };
  const ids = page.rows.map((r) => r[0]);
  const added = (await call("items.add", {
    inputs: [{ kind: "note", text: "fresh" }],
    tags: ["fresh"],
  })) as { outcomes: { id: string }[]; activityId: string };
  const tagged = await call("tags.add", { name: "Indexed", itemIds: ids });
  const col = (await call("collections.create", { name: "Indexed" })) as {
    collection: { id: string };
  };
  await call("collections.addItems", { id: col.collection.id, itemIds: ids });
  await call("collections.removeItems", { id: col.collection.id, itemIds: ids.slice(0, 5) });
  await call("items.trash", { ids: ids.slice(5, 10) });
  check();
  // A failing write rolls back.
  const bad = await app.handle({
    v: 1,
    id: "bad",
    command: "tags.add",
    params: { name: "x", itemIds: ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"] },
  });
  expect(bad.status).toBe("error");
  await call("tags.delete", { id: (tagged.tag as { id: string }).id });
  await call("collections.delete", { id: col.collection.id });
  check();
  await call("history.undo", { target: { kind: "activity", id: added.activityId }, force: true });
  const list = (await call("history.list", { limit: 3 })) as { activities: { id: string }[] };
  for (const a of list.activities.slice(1)) {
    await app.handle({
      v: 1,
      id: `u${++n}`,
      command: "history.undo",
      params: { target: { kind: "activity", id: a.id } },
    });
  }
  check();
});

test("app.info and library.storage answer what a story sets, within the contract", async () => {
  const core = createMockCore({ items: 0, validate: true });
  expect(await core.call("app.info")).toEqual(MOCK_APP_INFO);
  expect(await core.call("library.storage")).toEqual(MOCK_LIBRARY_STORAGE);
  for (const transientPlace of ["translocated", "temporary", "disk_image"] as const) {
    core.library.service.appInfo = { version: "0.0.0", transientPlace };
    expect(await core.call("app.info")).toEqual({ version: "0.0.0", transientPlace });
  }
  // The longest path the contract allows; a size not measured yet.
  expect(MOCK_LONG_LIBRARY_PATH).toHaveLength(1024);
  core.library.service.storage = { displayPath: MOCK_LONG_LIBRARY_PATH };
  expect(await core.call("library.storage")).toEqual({ displayPath: MOCK_LONG_LIBRARY_PATH });
  core.library.service.storage = { displayPath: `${MOCK_LONG_LIBRARY_PATH}x` };
  await expect(core.call("library.storage")).rejects.toThrow();
});

test("a phone is refused app.info and library.storage, even one that asks for settings", async () => {
  const lib = new MockLibrary({ items: 0 });
  const phone = lib.connect({ kind: "phone", name: "iPhone", scopes: ["add", "settings"] });
  for (const command of ["app.info", "library.storage"] as const) {
    const reply = await phone.handle({ v: 1, id: command, command, params: {} });
    expect(reply).toMatchObject({ status: "error", error: { code: "SCOPE_DENIED" } });
  }
});

test("latency is adjustable and the library can be locked", async () => {
  const core = createMockCore({ items: 0, latency: 30 });
  const t0 = performance.now();
  await core.call("library.info");
  expect(performance.now() - t0).toBeGreaterThanOrEqual(25);
  core.library.setLatency(0);
  core.library.locked = true;
  await expect(core.call("library.info")).rejects.toMatchObject({ code: "LIBRARY_LOCKED" });
});

test("a restarted feed expires old sync cursors", async () => {
  const core = createMockCore({ items: 0 });
  const { latestCursor } = await core.call("library.info");
  core.library.restartFeed();
  await expect(core.call("sync.changes", { cursor: latestCursor })).rejects.toMatchObject({
    code: "CURSOR_EXPIRED",
  });
});

/** `depth` arrays (or objects) around a 0, built without recursion. */
function nested(depth: number, objects: boolean): unknown {
  let v: unknown = 0;
  for (let i = 0; i < depth; i++) v = objects ? { a: v } : [v];
  return v;
}

test.each([100, 500, 5_000, 100_000])(
  "the mock refuses a request nested %i deep on receipt, with its id",
  async (depth) => {
    const app = new MockLibrary({ items: 0 }).connect();
    for (const objects of [false, true]) {
      for (const request of [
        { v: 1, id: "probe-1", command: "library.info", params: { deep: nested(depth, objects) } },
        { v: 1, id: "probe-1", command: "library.info", params: {}, extra: nested(depth, objects) },
      ]) {
        const reply = await app.handle(request);
        expect(reply).toMatchObject({
          status: "error",
          id: "probe-1",
          error: { code: "INVALID", issues: [{ path: "$" }], details: { reason: "too_deep" } },
        });
      }
    }
  },
);

test("the mock answers a request nested exactly MAX_JSON_DEPTH deep", async () => {
  const app = new MockLibrary({ items: 0 }).connect();
  const at = { v: 1, id: "r", command: "library.info", params: { deep: nested(62, true) } };
  expect(await app.handle(at)).toMatchObject({ status: "ok", id: "r" });
  const over = { v: 1, id: "r", command: "library.info", params: { deep: nested(63, true) } };
  expect(await app.handle(over)).toMatchObject({ error: { details: { reason: "too_deep" } } });
});

test("clients.create refuses kind app, as the Swift service does", async () => {
  const app = new MockLibrary({ items: 0 }).connect();
  const params = { kind: "app", label: "impostor", name: "App", scopes: ["read"], setup: "manual" };
  const reply = await app.handle({ v: 1, id: "c", command: "clients.create", params });
  expect(reply).toMatchObject({
    status: "error",
    id: "c",
    error: {
      code: "INVALID",
      details: { reason: "kind_not_allowed" },
      issues: [{ path: "$.params.kind" }],
    },
  });
  const list = await app.handle({ v: 1, id: "l", command: "clients.list", params: {} });
  expect(JSON.stringify(list)).not.toContain("impostor");
});

test("the mock refuses a request envelope over MAX_REQUEST_BYTES on receipt", async () => {
  const app = new MockLibrary({ items: 0 }).connect();
  const reply = await app.handle({
    v: 1,
    id: "big",
    command: "library.info",
    params: { junk: "x".repeat(MAX_REQUEST_BYTES) },
  });
  expect(reply).toMatchObject({
    status: "error",
    id: "big",
    error: { code: "INVALID", issues: [{ path: "$" }] },
  });
  expect(reply.status === "error" && reply.error.issues).toHaveLength(1);
});

test("pairing events reach the app only; a look-alike name and a disconnect show", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const agent = lib.connect({ kind: "agent", name: "Claude" });
  const seen: Event[] = [];
  const agentSeen: Event[] = [];
  app.subscribe((e) => seen.push(e));
  agent.subscribe((e) => agentSeen.push(e));
  lib.connect({ kind: "cli", name: "Shell" }).subscribe((e) => agentSeen.push(e));
  lib.connect({ kind: "extension", name: "Chrome" }).subscribe((e) => agentSeen.push(e));
  const twin = lib.connect({ kind: "agent", name: " claude ", label: "twin", state: "pending" });
  const other = lib.connect({
    kind: "cli",
    name: "Tool",
    state: "pending",
    executablePath: "/opt/tool/bin/tool",
  });
  twin.close();
  await new Promise((r) => setTimeout(r, 0));
  const requested = seen.flatMap((e) => (e.event === "client.pairingRequested" ? [e.request] : []));
  expect(requested).toMatchObject([
    { label: "twin", nameInUse: true, executablePath: "/usr/local/bin/twin" },
    { label: "tool", executablePath: "/opt/tool/bin/tool" },
  ]);
  expect(requested[1]).not.toHaveProperty("nameInUse");
  const resolved = seen.filter((e) => e.event === "client.pairingResolved");
  expect(resolved).toMatchObject([{ requestId: requested[0]?.requestId, outcome: "cancelled" }]);
  // Not to an agent, the CLI or the extension, though each is subscribed.
  expect(agentSeen.some((e) => e.event.startsWith("client.pairing"))).toBe(false);
  expect(agentSeen.length).toBeGreaterThan(0);
  other.close();
});

test("turning agent access off withdraws agents' requests as cancelled, once", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const seen: Event[] = [];
  app.subscribe((e) => seen.push(e));
  const agent = lib.connect({ kind: "agent", name: "Asker", state: "pending" });
  const cli = lib.connect({ kind: "cli", name: "Tool", state: "pending" });
  const access = (agentAccess: boolean) =>
    app.handle({ v: 1, id: "a", command: "clients.setAccess", params: { agentAccess } });
  await access(false);
  await access(false);
  agent.close();
  await new Promise((r) => setTimeout(r, 0));
  const requested = seen.flatMap((e) => (e.event === "client.pairingRequested" ? [e.request] : []));
  const resolved = seen.filter((e) => e.event === "client.pairingResolved");
  expect(resolved).toMatchObject([{ requestId: requested[0]?.requestId, outcome: "cancelled" }]);
  const list = await app.handle({ v: 1, id: "l", command: "clients.list", params: {} });
  expect(list.status === "ok" && list.result).toMatchObject({
    pending: [{ requestId: requested[1]?.requestId, kind: "cli" }],
  });
  cli.close();
});

test("reconnect() runs every connection's onReconnect handler", async () => {
  const lib = new MockLibrary({ items: 0 });
  let n = 0;
  const stop = lib.connect().onReconnect(() => n++);
  lib.reconnect();
  await new Promise((r) => setTimeout(r, 0));
  stop();
  lib.reconnect();
  await new Promise((r) => setTimeout(r, 0));
  expect(n).toBe(1);
});

test("an unreadable registry fails closed until the app resets it", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = createApi(createCoreClient(inProcessTransport(lib.connect())));
  const agent = createApi(createCoreClient(inProcessTransport(lib.connect({ kind: "agent" }))));
  lib.service.registryUnavailable = true;
  await expect(agent.library.info()).rejects.toMatchObject({
    code: "ACCESS_DENIED",
    error: { details: { reason: "registry_unavailable" } },
  });
  expect(await app.clients.list()).toMatchObject({
    clients: [],
    agentAccess: false,
    registryUnavailable: true,
  });
  await expect(app.clients.setAccess({ agentAccess: true })).rejects.toMatchObject({
    code: "CONFLICT",
    error: { details: { reason: "registry_unavailable" } },
  });
  expect((await app.clients.setupText({ setup: "claude_code" })).text).toContain(
    "claude mcp add-json --scope user squurl '",
  );
  await app.clients.resetRegistry();
  expect(await app.clients.list()).not.toHaveProperty("registryUnavailable");
  await expect(agent.library.info()).rejects.toMatchObject({
    error: { details: { reason: "not_paired" } },
  });
});

test("an unreadable registry refuses every other client and every clients write", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const seen: Event[] = [];
  const raw = lib.connect();
  raw.subscribe((e) => seen.push(e));
  const app = createApi(createCoreClient(inProcessTransport(raw)));
  const kinds = ["agent", "cli", "extension"] as const;
  const others = kinds.map((kind) =>
    createApi(createCoreClient(inProcessTransport(lib.connect({ kind })))),
  );
  const id = (await app.clients.list()).clients[0]?.id as Parameters<
    typeof app.clients.revoke
  >[0]["id"];
  lib.service.registryUnavailable = true;
  for (const other of others) {
    await expect(other.library.info()).rejects.toMatchObject({
      code: "ACCESS_DENIED",
      error: { details: { reason: "registry_unavailable" } },
    });
  }
  const writes = [
    () =>
      app.clients.create({ kind: "cli", label: "x", name: "X", scopes: ["read"], setup: "manual" }),
    () => app.clients.update({ id, name: "Y" }),
    () => app.clients.revoke({ id }),
    () => app.clients.setPaused({ id, paused: true }),
    () => app.clients.remove({ id }),
    () => app.clients.answerPairing({ requestId: "pair_1", allow: true }),
    () => app.clients.setAccess({ agentsPaused: true }),
  ];
  for (const write of writes) {
    await expect(write()).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "registry_unavailable" } },
    });
  }
  // A program that asks to pair meanwhile is not listed and not announced.
  lib.connect({ kind: "agent", name: "Late", state: "pending" });
  await new Promise((r) => setTimeout(r, 0));
  expect(seen.some((e) => e.event === "client.pairingRequested")).toBe(false);
  await app.clients.resetRegistry();
  expect(await app.clients.list()).toMatchObject({ clients: [], pending: [], agentAccess: false });
});

test("pausing or revoking a client refuses its requests already under way", async () => {
  const lib = new MockLibrary({
    items: 0,
    agentAccess: true,
    latency: (command) => (command === "library.info" ? 20 : 0),
  });
  const app = createApi(createCoreClient(inProcessTransport(lib.connect())));
  const one = createApi(createCoreClient(inProcessTransport(lib.connect({ kind: "agent" }))));
  const two = createApi(
    createCoreClient(inProcessTransport(lib.connect({ kind: "cli", name: "Two" }))),
  );
  const [a, b] = (await app.clients.list()).clients;
  const paused = one.library.info();
  const revoked = two.library.info();
  await app.clients.setPaused({ id: a?.id as NonNullable<typeof a>["id"], paused: true });
  await app.clients.revoke({ id: b?.id as NonNullable<typeof b>["id"] });
  await expect(paused).rejects.toMatchObject({
    code: "ACCESS_DENIED",
    error: { retryable: true, details: { reason: "paused" } },
  });
  await expect(revoked).rejects.toMatchObject({ error: { details: { reason: "revoked" } } });
});

test("a paused connection hears no event, and none is replayed after a resume", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = createApi(createCoreClient(inProcessTransport(lib.connect())));
  const heard = new Map<string, string[]>();
  const listen = (name: string, kind: "agent" | "cli" | "extension" | "phone") => {
    const seen: string[] = [];
    heard.set(name, seen);
    lib.connect({ kind, name }).subscribe((e) => {
      if (e.event === "changes") seen.push(e.activityId);
    });
  };
  const counts = () => Object.fromEntries([...heard].map(([name, seen]) => [name, seen.length]));
  let notes = 0;
  const note = async () => {
    notes += 1;
    await app.items.add({ inputs: [{ kind: "note", text: `Note ${notes}` }] });
    await new Promise((r) => setTimeout(r, 0));
  };
  listen("One", "agent");
  listen("Two", "cli");
  // The extension and a phone are not pausable: they hear every change.
  listen("Chrome", "extension");
  listen("iPhone", "phone");
  await note();
  expect(counts()).toEqual({ One: 1, Two: 1, Chrome: 1, iPhone: 1 });
  // Paused alone while connected.
  const idOf = async (name: string) => {
    const row = (await app.clients.list()).clients.find((c) => c.name === name);
    return row?.id as NonNullable<typeof row>["id"];
  };
  const id = await idOf("One");
  const chrome = await idOf("Chrome");
  await app.clients.setPaused({ id, paused: true });
  await app.clients.setPaused({ id: chrome, paused: true });
  await note();
  expect(counts()).toEqual({ One: 1, Two: 2, Chrome: 2, iPhone: 2 });
  await app.clients.setPaused({ id, paused: false });
  await app.clients.setPaused({ id: chrome, paused: false });
  expect(counts()).toEqual({ One: 1, Two: 2, Chrome: 2, iPhone: 2 });
  await note();
  expect(counts()).toEqual({ One: 2, Two: 3, Chrome: 3, iPhone: 3 });
  // Every agent paused while connected, and a client paused at `hello`.
  await app.clients.setAccess({ agentsPaused: true });
  listen("Three", "agent");
  await note();
  expect(counts()).toEqual({ One: 2, Two: 3, Chrome: 4, iPhone: 4, Three: 0 });
  await app.clients.setAccess({ agentsPaused: false });
  expect(counts()).toEqual({ One: 2, Two: 3, Chrome: 4, iPhone: 4, Three: 0 });
  await note();
  expect(counts()).toEqual({ One: 3, Two: 4, Chrome: 5, iPhone: 5, Three: 1 });
  expect(heard.get("Three")).toEqual(heard.get("One")?.slice(-1));
});
