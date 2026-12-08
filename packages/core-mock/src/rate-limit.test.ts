// The app-level service's rate limit (README, "Conventions"; contract 0.18.0): one bucket per
// agent or command-line client record, a burst of 120 refilled at 10 a second. Proven here with
// the service's own clock; no conformance scenario repeats a call.
import { expect, test } from "vitest";
import { type MockConnection, MockLibrary } from "./index.ts";

let n = 0;

function open() {
  const lib = new MockLibrary({ items: 4, agentAccess: true });
  let now = 1_000_000;
  lib.service.rateNow = () => now;
  const advance = (ms: number) => {
    now += ms;
  };
  const send = (as: MockConnection, command = "items.query", params: unknown = { limit: 1 }) =>
    as.handle({ v: 1, id: `r${n++}`, command, params });
  const burst = async (as: MockConnection, count: number) => {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const r = await send(as);
      out.push(r.status === "ok" ? "ok" : r.error.code);
    }
    return out;
  };
  return { lib, advance, send, burst };
}

test("an agent's 121st request in a burst is RATE_LIMITED, runs nothing and records nothing", async () => {
  const { lib, advance, send, burst } = open();
  const agent = lib.connect({ kind: "agent", name: "Claude" });
  const app = lib.connect();
  expect(new Set(await burst(agent, 120))).toEqual(new Set(["ok"]));
  const refused = await send(agent);
  expect(refused).toMatchObject({
    status: "error",
    id: expect.any(String),
    error: {
      code: "RATE_LIMITED",
      message: "Too many requests; wait 100 ms.",
      retryable: true,
      details: { retryAfterMs: 100 },
    },
  });
  // A service-layer command counts too.
  expect(await send(agent, "clients.list", {})).toMatchObject({
    error: { code: "RATE_LIMITED" },
  });
  const history = await app.handle({ v: 1, id: `r${n++}`, command: "history.list", params: {} });
  expect(history).toMatchObject({ result: { activities: [{ read: { calls: 120 } }] } });
  // Time refills the bucket: 100 ms is one request.
  advance(100);
  expect(await burst(agent, 2)).toEqual(["ok", "RATE_LIMITED"]);
});

test("two connections of one client share a bucket; another client has its own", async () => {
  const { lib, burst } = open();
  const a = lib.connect({ kind: "cli", name: "Command line" });
  const b = lib.connect({ kind: "cli", name: "Command line" });
  const other = lib.connect({ kind: "agent", name: "Claude" });
  await burst(a, 100);
  expect((await burst(b, 21)).slice(19)).toEqual(["ok", "RATE_LIMITED"]);
  expect(await burst(other, 1)).toEqual(["ok"]);
});

test("the app, the extension and a phone are never limited", async () => {
  const { lib, burst } = open();
  for (const client of [
    lib.connect(),
    lib.connect({ kind: "extension", name: "Chrome", allowedCommands: ["items.query"] }),
    lib.connect({ kind: "phone", name: "iPhone", scopes: ["read", "add"] }),
  ]) {
    // A phone may not read: it is refused for its scope, never for its rate.
    expect(await burst(client, 200)).not.toContain("RATE_LIMITED");
  }
});
