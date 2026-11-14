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
