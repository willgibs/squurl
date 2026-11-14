import { MAX_REQUEST_BYTES } from "@squurl/api";
import type { Event } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore, MockLibrary } from "./index.ts";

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
});

test("50,000 items page through in order, every id once", async () => {
  const api = createApi(createMockCore({ items: 50_000 }));
  const seen = new Set<string>();
  let page = await api.items.query({ filter: { scope: "all" } });
  const total = page.total;
  let previous = "\uffff";
  for (;;) {
    for (const [id, w, h] of page.rows) {
      expect(w).toBeGreaterThan(0);
      expect(h).toBeGreaterThan(0);
      seen.add(id);
    }
    const first = page.rows[0]?.[0] ?? "";
    expect(first < previous).toBe(true); // newest first: ids descend
    previous = page.rows.at(-1)?.[0] ?? "";
    if (!page.cursor) break;
    page = await api.items.query({ cursor: page.cursor });
  }
  expect(seen.size).toBe(total);
  expect(total).toBeGreaterThan(48_000);
}, 30_000);

test("mutations emit changes events; agents also emit agent.activity", async () => {
  const lib = new MockLibrary({ items: 0 });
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
