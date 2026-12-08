import type { ClientRecord } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MOCK_BROWSERS_EACH_STATE, MockLibrary } from "./index.ts";

/** The app's session on a mock library, and its `extension` clients. */
function app() {
  const lib = new MockLibrary({ items: 0 });
  const session = lib.connect();
  const call = async (command: string, params: unknown = {}) =>
    session.handle({ v: 1, id: command, command, params } as never);
  const clients = async () => {
    const list = (await call("clients.list")) as { result: { clients: ClientRecord[] } };
    return list.result.clients.filter((c) => c.label === "extension");
  };
  return { lib, call, clients };
}

test("on makes the one extension client once; the last off revokes and removes it", async () => {
  const { lib, call, clients } = app();
  lib.service.browsers = MOCK_BROWSERS_EACH_STATE.map((b) => ({ ...b, enabled: false }));
  expect(await call("extension.setBrowser", { id: "arc", enabled: true })).toMatchObject({
    status: "ok",
    result: { browser: { id: "arc", name: "Arc", enabled: true } },
  });
  const made = await clients();
  expect(made).toMatchObject([{ kind: "extension", state: "active", scopes: ["read", "add"] }]);
  await call("extension.setBrowser", { id: "chrome", enabled: true });
  await call("extension.setBrowser", { id: "arc", enabled: true });
  expect((await clients()).map((c) => c.id)).toEqual(made.map((c) => c.id));
  await call("extension.setBrowser", { id: "arc", enabled: false });
  expect(await clients()).toHaveLength(1);
  await call("extension.setBrowser", { id: "chrome", enabled: false });
  expect(await clients()).toEqual([]);
  expect(await call("extension.setBrowser", { id: "chrome", enabled: false })).toMatchObject({
    status: "ok",
  });
});

test("answers in BrowserId's order, with each state a story sets", async () => {
  const { lib, call } = app();
  lib.service.browsers = [...MOCK_BROWSERS_EACH_STATE].reverse().map((b) => ({ ...b }));
  const listed = (await call("extension.browsers")) as {
    result: { browsers: { id: string }[]; blocked?: string };
  };
  expect(listed.result.browsers.map((b) => b.id)).toEqual(["chrome", "edge", "brave", "arc"]);
  // On and seen, off and seen before, off and never seen, on and never seen: as the story set them.
  expect(listed.result.browsers).toEqual(MOCK_BROWSERS_EACH_STATE);
  expect(listed.result.blocked).toBeUndefined();
});

test("refuses a browser not on this Mac, a blocked app and an unreadable registry", async () => {
  const { lib, call, clients } = app();
  expect(await call("extension.setBrowser", { id: "edge", enabled: true })).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  lib.service.browsersBlocked = "transient_place";
  expect(await call("extension.browsers")).toMatchObject({
    result: { blocked: "transient_place" },
  });
  expect(await call("extension.setBrowser", { id: "chrome", enabled: true })).toMatchObject({
    error: { code: "CONFLICT", details: { reason: "transient_place" } },
  });
  expect(await clients()).toEqual([]);
  lib.service.browsersBlocked = undefined;
  lib.service.registryUnavailable = true;
  expect(await call("extension.setBrowser", { id: "chrome", enabled: true })).toMatchObject({
    error: { code: "CONFLICT", details: { reason: "registry_unavailable" } },
  });
});

test("a reset keeps what was on and makes the extension client again", async () => {
  const { call, clients } = app();
  await call("extension.setBrowser", { id: "chrome", enabled: true });
  const before = await clients();
  expect(await call("clients.resetRegistry")).toMatchObject({ status: "ok" });
  const after = await clients();
  expect(after).toMatchObject([{ state: "active" }]);
  expect(after[0]?.id).not.toBe(before[0]?.id);
  expect(await call("extension.browsers")).toMatchObject({
    result: { browsers: [{ id: "chrome", enabled: true }] },
  });
});

test("revoking the extension client turns every browser off and removes the record", async () => {
  const { lib, call, clients } = app();
  lib.service.browsers = MOCK_BROWSERS_EACH_STATE.map((b) => ({ ...b, enabled: false }));
  await call("extension.setBrowser", { id: "arc", enabled: true });
  await call("extension.setBrowser", { id: "chrome", enabled: true });
  const [made] = await clients();
  const revoked = (await call("clients.revoke", { id: made?.id })) as {
    result: { client: ClientRecord };
  };
  expect(revoked.result.client).toMatchObject({ id: made?.id, state: "revoked" });
  expect(await clients()).toEqual([]);
  const listed = (await call("extension.browsers")) as {
    result: { browsers: { enabled: boolean }[] };
  };
  expect(listed.result.browsers.some((b) => b.enabled)).toBe(false);
});
