import { readFileSync } from "node:fs";
import type { Event } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { comparableName } from "./service.ts";

// The registry rules both cores share (conformance scenario 38). The Swift service's
// RegistryParityTests read the same table of names.
const table = JSON.parse(
  readFileSync(new URL("../../api/conformance/name-pairs.json", import.meta.url), "utf8"),
) as { pairs: [string, string, boolean][] };

const codes = (s: string) => Array.from(s, (c) => c.codePointAt(0));

test("names compare as the shared table says", () => {
  expect(table.pairs.length).toBeGreaterThan(20);
  for (const [a, b, same] of table.pairs) {
    expect(comparableName(a) === comparableName(b), `${codes(a)} vs ${codes(b)}`).toBe(same);
  }
});

test("edges of the name rule", () => {
  expect(comparableName("\u200B\u2060\uFEFF \u00AD\u180E")).toBe("");
  expect(comparableName("")).toBe("");
  expect(comparableName(" A \u200B B ")).toBe("a b");
  const long = "\uFDFA".repeat(120);
  expect(Array.from(comparableName(long)).length).toBe(120 * 18);
  expect(comparableName(`${long}\u200B`)).toBe(comparableName(long));
});

function library() {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect();
  const seen: Event[] = [];
  app.subscribe((e) => seen.push(e));
  const call = async (command: string, params: unknown = {}) =>
    app.handle({ v: 1, id: command, command, params } as never);
  const requests = async () => {
    await new Promise((r) => setTimeout(r, 0));
    return seen.flatMap((e) => (e.event === "client.pairingRequested" ? [e.request] : []));
  };
  return { lib, call, requests };
}

test("a request named only invisibly differently from a paired app is flagged", async () => {
  const { lib, requests } = library();
  lib.connect({ kind: "agent", name: "Twin", label: "twin" });
  lib.connect({ kind: "agent", name: "T\u200Bw\u00ADin\uFE0F", label: "hidden", state: "pending" });
  lib.connect({ kind: "agent", name: "\u0422win", label: "cyrillic", state: "pending" });
  lib.connect({ kind: "agent", name: "\u200B\u2060", label: "blank", state: "pending" });
  const byLabel = Object.fromEntries((await requests()).map((r) => [r.label, r.nameInUse]));
  expect(byLabel).toEqual({ hidden: true, cyrillic: undefined, blank: undefined });
});

test("a label asks once while its request waits, as the real service", async () => {
  const { lib, call, requests } = library();
  const first = lib.connect({ kind: "agent", name: "Twin", label: "twin", state: "pending" });
  const second = lib.connect({ kind: "agent", name: "Twin", label: "twin", state: "pending" });
  expect(first.client.state).toBe("pending");
  expect(second.client.refusal).toMatchObject({ reason: "pairing_busy" });
  expect((await requests()).map((r) => r.label)).toEqual(["twin"]);
  // Once the first is answered (here: it leaves), the label may ask again.
  first.close();
  const third = lib.connect({ kind: "agent", name: "Twin", label: "twin", state: "pending" });
  expect(third.client.refusal).toBeUndefined();
  const list = await call("clients.list");
  expect(list).toMatchObject({ status: "ok", result: { pending: [{ label: "twin" }] } });
});

test("revoking again replaces the older revoked record, so one removal frees the label", async () => {
  const { lib, call } = library();
  const first = lib.connect({ kind: "agent", name: "Twin", label: "twin" }).client.id;
  await call("clients.revoke", { id: first });
  const made = await call("clients.create", {
    kind: "agent",
    label: "twin",
    name: "Twin",
    scopes: ["read"],
    setup: "manual",
  });
  const second = (made as { result: { client: { id: string } } }).result.client.id;
  await call("clients.revoke", { id: second });
  const list = (await call("clients.list")) as { result: { clients: { id: string }[] } };
  expect(list.result.clients.map((c) => c.id)).toEqual([second]);
  expect(await call("clients.remove", { id: second })).toMatchObject({ status: "ok" });
  expect(await call("clients.remove", { id: first })).toMatchObject({
    status: "error",
    error: { code: "NOT_FOUND" },
  });
  const fresh = lib.connect({ kind: "agent", name: "Twin", label: "twin", state: "pending" });
  expect(fresh.client.refusal).toBeUndefined();
});
