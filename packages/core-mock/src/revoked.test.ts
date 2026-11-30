import type { ClientKind, Event } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

/** A library with agent access on, one revoked client labelled `twin`, and the app's events. */
async function revokedTwin(kind: ClientKind = "agent") {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const seen: Event[] = [];
  app.subscribe((e) => seen.push(e));
  const first = lib.connect({ kind, name: "Twin", label: "twin" });
  const call = async (command: string, params: unknown = {}) =>
    app.handle({ v: 1, id: command, command, params } as never);
  const revoked = await call("clients.revoke", { id: first.client.id });
  expect(revoked.status).toBe("ok");
  // Events are delivered after the current task.
  const prompts = async () => {
    await new Promise((r) => setTimeout(r, 0));
    return seen.flatMap((e) => (e.event === "client.pairingRequested" ? [e.request.label] : []));
  };
  const ask = (k: ClientKind = kind) =>
    lib.connect({ kind: k, name: "Twin", label: "twin", state: "pending" });
  const search = async (c: ReturnType<typeof ask>) =>
    c.handle({ v: 1, id: "q", command: "items.query", params: {} } as never);
  return { lib, id: first.client.id, call, prompts, ask, search };
}

for (const kind of ["agent", "cli"] as const) {
  test(`a revoked ${kind} label is refused as revoked, twice, until the record is removed`, async () => {
    const { id, call, prompts, ask, search } = await revokedTwin(kind);
    for (const program of [ask(), ask()]) {
      expect(program.client.refusal).toMatchObject({ reason: "revoked" });
      expect(program.client.refusal?.message).toContain("Twin");
      expect(await search(program)).toMatchObject({
        status: "error",
        error: { code: "ACCESS_DENIED", details: { reason: "revoked" } },
      });
    }
    expect(await prompts()).toEqual([]);
    expect(await call("clients.remove", { id })).toMatchObject({ status: "ok" });
    const fresh = ask();
    expect(fresh.client.refusal).toBeUndefined();
    expect(fresh.client.state).toBe("pending");
    expect(await prompts()).toEqual(["twin"]);
  });
}

test("an extension with a revoked label is refused as revoked", async () => {
  const { lib, search } = await revokedTwin("extension");
  const again = lib.connect({ kind: "extension", name: "Twin", label: "twin", state: "unpaired" });
  expect(await search(again)).toMatchObject({ error: { details: { reason: "revoked" } } });
});

test("another label is not touched, and a reset frees the revoked one", async () => {
  const { lib, call, prompts, ask } = await revokedTwin();
  lib.connect({ kind: "agent", name: "Twins", label: "twins", state: "pending" });
  expect(await prompts()).toEqual(["twins"]);
  expect(await call("clients.resetRegistry")).toMatchObject({ status: "ok" });
  expect(await call("clients.setAccess", { agentAccess: true })).toMatchObject({ status: "ok" });
  expect(ask().client.state).toBe("pending");
  expect(await prompts()).toEqual(["twins", "twin"]);
});

test("a declined label stays declined, not revoked", async () => {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const asker = lib.connect({ kind: "agent", name: "Other", label: "other", state: "pending" });
  const requestId = asker.client.pairingRequest;
  await app.handle({
    v: 1,
    id: "a",
    command: "clients.answerPairing",
    params: { requestId, allow: false },
  } as never);
  const again = lib.connect({ kind: "agent", name: "Other", label: "other", state: "pending" });
  expect(again.client.refusal).toBeUndefined();
  expect(again.client.state).toBe("unpaired");
});

test("a revoked label set up again belongs to the new record: no revoked answer, no prompt", async () => {
  const { lib, call, prompts, ask } = await revokedTwin();
  const created = await call("clients.create", {
    kind: "agent",
    label: "twin",
    name: "Twin",
    scopes: ["read"],
    setup: "manual",
  });
  expect(created).toMatchObject({ status: "ok", result: { client: { state: "active" } } });
  const lost = ask();
  expect(lost.client.refusal).toBeUndefined();
  expect(lost.client.state).toBe("unpaired");
  expect(await prompts()).toEqual([]);
  expect(lib.connect({ kind: "agent", name: "Twin", label: "twin" }).client.state).toBe("paired");
});
